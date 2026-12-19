#include "window.h"
#include <dawn/native/DawnNative.h>
#include <filesystem>
#include <mutex>
#include <deque>
#include <limits>
#include <utility>
#include <cstring>

namespace {
using namespace wgpu;
Instance instance;
Device device;
Surface surface;
Texture current;
bool offscreen=false;
int width=0,height=0;
std::mutex guard;
struct Result { napi_deferred ticket; bool ok,scope; std::string message; };
std::deque<Result> ready;
std::string fault;
std::string textOf(StringView s){return s.data ? std::string(std::string_view(s)) : std::string();}
void error(std::string text){
    std::lock_guard lock(guard);
    if(fault.empty()) fault=std::move(text);
}
void complete(napi_deferred ticket,bool ok,StringView message,bool scope=false) {
    std::lock_guard lock(guard);
    ready.push_back({ticket,ok,scope,textOf(message)});
}
void checkErrors(){
    std::lock_guard lock(guard);
    if(!fault.empty()) throw std::runtime_error(std::exchange(fault,{}));
}
V pump(Args&){
    if(instance) instance.ProcessEvents();
    std::deque<Result> completed;
    {std::lock_guard lock(guard); ready.swap(completed);}
    for(const auto& r:completed) {
        if(r.scope){
            V value; check(napi_get_null(env,&value));
            check(napi_resolve_deferred(env,r.ticket,r.ok?value:string(r.message)));
        } else if(r.ok) check(napi_resolve_deferred(env,r.ticket,undef()));
        else {
            V err; check(napi_create_error(env,nullptr,string(r.message.empty()?"Native GPU operation failed":r.message),&err));
            check(napi_reject_deferred(env,r.ticket,err));
        }
    }
    checkErrors();
    return undef();
}
void wait(Future future){
    if(instance.WaitAny(future,UINT64_MAX)!=WaitStatus::Success)
        throw std::runtime_error("Unable to wait for native device");
    checkErrors();
}
void stop(void*){
    current=nullptr;
    if(surface) { if(width)surface.Unconfigure();surface=nullptr; }
    if(device){ device.Destroy(); device=nullptr; }
    instance=nullptr;
    closeWindow();
}

V init(Args& a){
    if(instance) throw std::runtime_error("Player already running");
    const bool hidden=boolean(a[4]);
    offscreen=boolean(a[2]);
    const auto backend=str(a[3],"dx12");
    InstanceFeatureName timed=InstanceFeatureName::TimedWaitAny;
    InstanceDescriptor descriptor{}; descriptor.requiredFeatureCount=1;descriptor.requiredFeatures=&timed;
    // Vulkan comes from the installed display driver. Resolve the system
    // loader explicitly, without depending on the caller's search path.
    dawn::native::DawnInstanceDescriptor nativeOptions;
    std::u8string loaderRoot;
    std::string_view searchPath;
    if(backend=="vulkan") {
        wchar_t dir[MAX_PATH];
        const auto n=GetSystemDirectoryW(dir,MAX_PATH);
        if(!n || n>=MAX_PATH)throw std::runtime_error("Cannot locate Windows system directory");
        loaderRoot=(std::filesystem::path(dir) / "").u8string();
        searchPath=std::string_view(reinterpret_cast<const char*>(loaderRoot.data()),loaderRoot.size());
        nativeOptions.additionalRuntimeSearchPaths={&searchPath,1};
        descriptor.nextInChain=&nativeOptions;
    }
    instance=CreateInstance(&descriptor);
    if(!instance) throw std::runtime_error("Dawn startup failed");
    check(napi_add_env_cleanup_hook(env,stop,nullptr));
    if(!offscreen){
        auto hwnd=makeWindow(int(num(a[0])),int(num(a[1])),hidden);
        if(!hwnd) throw std::runtime_error("Cannot create Ultra Water window");
        SurfaceSourceWindowsHWND src{};
        src.hwnd=hwnd;src.hinstance=GetModuleHandleW(nullptr);
        SurfaceDescriptor sd{};sd.nextInChain=&src;
        surface=instance.CreateSurface(&sd);
        if(!surface) throw std::runtime_error("Windows GPU surface unavailable");
    }
    RequestAdapterOptions options{};
    options.powerPreference=PowerPreference::HighPerformance;
    options.backendType=backend=="vulkan"?BackendType::Vulkan:BackendType::D3D12;
    options.compatibleSurface=surface;
    Adapter adapter;
    wait(instance.RequestAdapter(&options,CallbackMode::WaitAnyOnly,[&](RequestAdapterStatus s,Adapter found,StringView msg){
        if(s==RequestAdapterStatus::Success) adapter=std::move(found);
        else error("No hardware "+backend+" adapter: "+textOf(msg));
    }));
    if(!adapter) throw std::runtime_error("No adapter found");
    AdapterInfo info;
    adapter.GetInfo(&info);
    if(info.adapterType==AdapterType::CPU) throw std::runtime_error("A hardware adapter is required");
    V result=object(), properties=object(), features=arrayOf(0);
    set(properties,"vendor",string(textOf(info.vendor)));
    set(properties,"architecture",string(textOf(info.architecture)));
    set(properties,"description",string(textOf(info.device)));
    set(properties,"device",string(textOf(info.device)));
    set(properties,"driver",string(textOf(info.description)));
    set(result,"info",properties);
    set(result,"backend",string(backend));
    std::vector<FeatureName> enabled;
    auto requireIfPresent=[&](FeatureName feature,const char* label){
        if(adapter.HasFeature(feature)){
            put(features,(uint32_t)enabled.size(),string(label));
            enabled.push_back(feature);
        }
    };
    requireIfPresent(FeatureName::TimestampQuery,"timestamp-query");
    requireIfPresent(FeatureName::Float32Filterable,"float32-filterable");
    requireIfPresent(FeatureName::Float32Blendable,"float32-blendable");
    requireIfPresent(FeatureName::ShaderF16,"shader-f16");
    requireIfPresent(FeatureName::IndirectFirstInstance,"indirect-first-instance");
    requireIfPresent(FeatureName::RG11B10UfloatRenderable,"rg11b10ufloat-renderable");
    requireIfPresent(FeatureName::BGRA8UnormStorage,"bgra8unorm-storage");
    requireIfPresent(FeatureName::DepthClipControl,"depth-clip-control");
    requireIfPresent(FeatureName::Subgroups,"subgroups");
    requireIfPresent(FeatureName::PrimitiveIndex,"primitive-index");
    set(result,"features",features);
    DeviceDescriptor dd{};
    dd.requiredFeatureCount=enabled.size();dd.requiredFeatures=enabled.data();
    Limits limits{};adapter.GetLimits(&limits);
    dd.requiredLimits=&limits;
    dd.SetDeviceLostCallback(CallbackMode::AllowProcessEvents,[](const Device&,DeviceLostReason reason,StringView msg){
        if(reason!=DeviceLostReason::Destroyed)error("Device lost: "+textOf(msg));
    });
    dd.SetUncapturedErrorCallback([](const Device&,ErrorType,StringView msg){error(textOf(msg));});
    // Desktop timestamps are only used by offline benchmarks, in nanoseconds.
    const char* disabled[]={"timestamp_quantization"};
    DawnTogglesDescriptor optionsDawn{};optionsDawn.disabledToggleCount=1;
    optionsDawn.disabledToggles=disabled;
    dd.nextInChain=&optionsDawn;
    wait(adapter.RequestDevice(&dd,CallbackMode::WaitAnyOnly,[](RequestDeviceStatus status,Device d,StringView msg){
        if(status!=RequestDeviceStatus::Success)error("Cannot start Dawn device: "+textOf(msg));
        else device=std::move(d);
    }));
    if(!device)throw std::runtime_error("Device creation failed");
    device.GetLimits(&limits);
    V caps=object();
#define LIMIT(x) set(caps,#x,number(double(limits.x)))
    LIMIT(maxTextureDimension1D); LIMIT(maxTextureDimension2D); LIMIT(maxTextureDimension3D);
    LIMIT(maxTextureArrayLayers); LIMIT(maxBindGroups); LIMIT(maxBindingsPerBindGroup);
    LIMIT(maxDynamicUniformBuffersPerPipelineLayout); LIMIT(maxDynamicStorageBuffersPerPipelineLayout);
    LIMIT(maxSampledTexturesPerShaderStage); LIMIT(maxSamplersPerShaderStage);
    LIMIT(maxStorageBuffersPerShaderStage); LIMIT(maxStorageTexturesPerShaderStage);
    LIMIT(maxUniformBuffersPerShaderStage); LIMIT(maxUniformBufferBindingSize); LIMIT(maxStorageBufferBindingSize);
    LIMIT(minUniformBufferOffsetAlignment); LIMIT(minStorageBufferOffsetAlignment); LIMIT(maxVertexBuffers);
    LIMIT(maxBufferSize); LIMIT(maxVertexAttributes); LIMIT(maxVertexBufferArrayStride); LIMIT(maxInterStageShaderVariables);
    LIMIT(maxColorAttachments); LIMIT(maxColorAttachmentBytesPerSample); LIMIT(maxComputeWorkgroupStorageSize);
    LIMIT(maxComputeInvocationsPerWorkgroup); LIMIT(maxComputeWorkgroupSizeX); LIMIT(maxComputeWorkgroupSizeY);
    LIMIT(maxComputeWorkgroupSizeZ); LIMIT(maxComputeWorkgroupsPerDimension);
#undef LIMIT
    set(result,"limits",caps);
    set(result,"device",handle(device));
    set(result,"queue",handle(device.GetQueue()));
    return result;
}
V configure(Args& a){
    width=int(num(a[0]));height=int(num(a[1]));
    if(width<=0||height<=0||width>16384||height>16384) throw std::runtime_error("Invalid render size");
    auto usage=static_cast<TextureUsage>(uint64_t(num(a[2],16)))|TextureUsage::RenderAttachment;
    current=nullptr;
    if(offscreen){
        TextureDescriptor d{};
        d.size={uint32_t(width),uint32_t(height),1};
        d.format=TextureFormat::BGRA8Unorm;
        d.usage=usage|TextureUsage::CopySrc;
        current=device.CreateTexture(&d);
    }else{
        SurfaceConfiguration c{}; c.device=device;c.format=TextureFormat::BGRA8Unorm;
        c.width=width;c.height=height;c.usage=usage;
        c.presentMode=PresentMode::Fifo;
        surface.Configure(&c);
    }
    checkErrors();return undef();
}
V acquire(Args&){
    if(!current&&surface){
        SurfaceTexture t{};surface.GetCurrentTexture(&t);
        if(t.status!=SurfaceGetCurrentTextureStatus::SuccessOptimal &&
            t.status!=SurfaceGetCurrentTextureStatus::SuccessSuboptimal)
            throw std::runtime_error("Swapchain acquisition failed ("+std::to_string(int(t.status))+")");
        current=std::move(t.texture);
    }
    return handle(current);
}
V submit(Args& a){
    std::vector<CommandBuffer> buffers;
    auto n=len(a[1]);buffers.reserve(n);
    for(uint32_t i=0;i<n;i++)buffers.push_back(obj<CommandBuffer>(at(a[1],i)));
    obj<Queue>(a[0]).Submit(buffers.size(),buffers.data());
    checkErrors();return undef();
}
V snapshot(Args&){
    if(!offscreen||!current)throw std::runtime_error("Capture requires an offscreen render target");
    const uint32_t stride=(width*4+255)&~255;
    BufferDescriptor bd{};bd.size=uint64_t(stride)*height;bd.usage=BufferUsage::MapRead|BufferUsage::CopyDst;
    auto pixels=device.CreateBuffer(&bd);
    TexelCopyTextureInfo from{};from.texture=current;
    TexelCopyBufferInfo to{};to.buffer=pixels;to.layout.bytesPerRow=stride;
    Extent3D size={uint32_t(width),uint32_t(height),1};
    auto enc=device.CreateCommandEncoder();
    enc.CopyTextureToBuffer(&from,&to,&size);auto command=enc.Finish();
    device.GetQueue().Submit(1,&command);
    wait(pixels.MapAsync(MapMode::Read,0,bd.size,CallbackMode::WaitAnyOnly,[](MapAsyncStatus s,StringView msg){
        if(s!=MapAsyncStatus::Success)error("Snapshot failed: "+textOf(msg));
    }));
    V ret; void* dest;
    check(napi_create_buffer(env,size_t(width)*height*4,&dest,&ret));
    const auto* src=static_cast<const uint8_t*>(pixels.GetConstMappedRange());
    if(!src)throw std::runtime_error("Cannot read image");
    for(int y=0;y<height;y++){
        auto* out=static_cast<uint8_t*>(dest)+size_t(y)*width*4;const auto* p=src+size_t(y)*stride;
        for(int x=0;x<width;x++,p+=4,out+=4){
            out[0]=p[2]; out[1]=p[1]; out[2]=p[0]; out[3]=255;
        }
    }
    pixels.Unmap();return ret;
}
V initialize(napi_env e,V exports){
    env=e;
    installCommands(exports); installPipelines(exports); installResources(exports);
    bind(exports,"init",init); bind(exports,"poll",pump);bind(exports,"submit",submit);
    bind(exports,"configure",configure); bind(exports,"acquire",acquire);bind(exports,"snapshot",snapshot);
    bind(exports,"events",[](Args&){return pumpWindow();});
    bind(exports,"title",[](Args& a){setTitle(str(a[0]));return undef();});
    bind(exports,"present",[](Args&){
        if(surface&&current){surface.Present();current=nullptr;}
        checkErrors();return undef();
    });
    bind(exports,"onSubmittedWorkDone",[](Args& a){
        napi_deferred ticket;V promise;
        check(napi_create_promise(env,&ticket,&promise));
        obj<Queue>(a[0]).OnSubmittedWorkDone(CallbackMode::AllowProcessEvents,[ticket](QueueWorkDoneStatus s,StringView msg){
            complete(ticket,s==QueueWorkDoneStatus::Success,msg);
        });
        return promise;
    });
    bind(exports,"mapAsync",[](Args& a){
        auto& b=obj<Buffer>(a[0]); auto offset=size_t(num(a[2]));
        auto size=size_t(num(a[3],double(b.GetSize()-offset)));
        napi_deferred ticket;V promise;
        check(napi_create_promise(env,&ticket,&promise));
        b.MapAsync(static_cast<MapMode>(uint64_t(num(a[1]))),offset,size,CallbackMode::AllowProcessEvents,
            [ticket](MapAsyncStatus s,StringView msg){complete(ticket,s==MapAsyncStatus::Success,msg);});
        return promise;
    });
    bind(exports,"getMappedRange",[](Args& a){
        auto& b=obj<Buffer>(a[0]); size_t offset=size_t(num(a[1])),size=size_t(num(a[2],double(b.GetSize()-offset)));
        if(offset>b.GetSize()||size>b.GetSize()-offset) throw std::runtime_error("Invalid buffer range");
        const void* src=b.GetConstMappedRange(offset,size);
        if(!src)throw std::runtime_error("Mapped range unavailable");
        V out;void* p;
        check(napi_create_arraybuffer(env,size,&p,&out));
        if(size)memcpy(p,src,size);
        return out;
    });
    bind(exports,"unmap",[](Args& a){
        auto& b=obj<Buffer>(a[0]);
        for(uint32_t i=0,n=len(a[1]);i<n;i++){
            V r=at(a[1],i);auto offset=size_t(num(get(r,"offset")));auto src=bytes(get(r,"data"));
            void* p=b.GetMappedRange(offset,src.size());
            if(!p)throw std::runtime_error("Mapped range is not writable");
            if(src.size())memcpy(p,src.data(),src.size());
        }
        b.Unmap();return undef();
    });
    bind(exports,"pushErrorScope",[](Args& a){
        auto f=str(a[1]);obj<Device>(a[0]).PushErrorScope(f=="out-of-memory"?ErrorFilter::OutOfMemory:
            f=="internal"?ErrorFilter::Internal:ErrorFilter::Validation);return undef();
    });
    bind(exports,"popErrorScope",[](Args& a){
        napi_deferred ticket;V promise;
        check(napi_create_promise(env,&ticket,&promise));
        obj<Device>(a[0]).PopErrorScope(CallbackMode::AllowProcessEvents,[ticket](PopErrorScopeStatus s,ErrorType t,StringView msg){
            complete(ticket,s==PopErrorScopeStatus::Success&&t==ErrorType::NoError,msg,true);
        });
        return promise;
    });
    return exports;
}
}
NAPI_MODULE(ultra,initialize)
