#include "common.h"
#include <unordered_map>

napi_env env;
namespace {
struct Binding { const char* name; Handler run; };
std::vector<std::unique_ptr<Binding>> bindings;
V call(napi_env e,napi_callback_info info) {
    Args a;
    void* raw=nullptr;
    if(napi_get_cb_info(e,info,&a.n,a.argv,nullptr,&raw)!=napi_ok) return nullptr;
    auto* b=static_cast<Binding*>(raw);
    try {return b->run(a);}
    catch(const std::exception& err) {
        bool pending=false;
        napi_is_exception_pending(e,&pending);
        if(!pending) napi_throw_error(e,nullptr,(std::string(b->name)+": "+err.what()).c_str());
        return nullptr;
    }
}
}
void bind(V exports,const char* name,Handler fn){
    V function;
    auto b=std::make_unique<Binding>(Binding{name,fn});
    check(napi_create_function(env,name,NAPI_AUTO_LENGTH,call,b.get(),&function));
    bindings.emplace_back(std::move(b)); set(exports,name,function);
}

wgpu::TextureFormat format(V v) {
    using F=wgpu::TextureFormat;
    static const std::unordered_map<std::string,F> formats={
#define COLOR(js, native) {js,F::native}
        COLOR("r8unorm",R8Unorm),COLOR("r8snorm",R8Snorm),COLOR("r8uint",R8Uint),COLOR("r8sint",R8Sint),
        COLOR("r16float",R16Float),COLOR("r16uint",R16Uint),COLOR("r16sint",R16Sint),
        COLOR("rg8unorm",RG8Unorm),COLOR("rg8uint",RG8Uint),COLOR("rg8sint",RG8Sint),COLOR("rg8snorm",RG8Snorm),
        COLOR("rg16float",RG16Float),COLOR("rg16uint",RG16Uint),COLOR("rg16sint",RG16Sint),
        COLOR("r32uint",R32Uint),COLOR("r32sint",R32Sint),COLOR("r32float",R32Float),
        COLOR("rg32uint",RG32Uint),COLOR("rg32sint",RG32Sint),COLOR("rg32float",RG32Float),
        COLOR("rgba8unorm",RGBA8Unorm),COLOR("rgba8unorm-srgb",RGBA8UnormSrgb),
        COLOR("rgba8snorm",RGBA8Snorm),COLOR("rgba8uint",RGBA8Uint),COLOR("rgba8sint",RGBA8Sint),
        COLOR("bgra8unorm",BGRA8Unorm),COLOR("bgra8unorm-srgb",BGRA8UnormSrgb),
        COLOR("rgba16float",RGBA16Float),COLOR("rgba16uint",RGBA16Uint),COLOR("rgba16sint",RGBA16Sint),
        COLOR("rgba32float",RGBA32Float),COLOR("rgba32uint",RGBA32Uint),COLOR("rgba32sint",RGBA32Sint),
        COLOR("rgb10a2unorm",RGB10A2Unorm),COLOR("rg11b10ufloat",RG11B10Ufloat),
        COLOR("depth16unorm",Depth16Unorm),COLOR("depth24plus",Depth24Plus),
        COLOR("depth24plus-stencil8",Depth24PlusStencil8),COLOR("depth32float",Depth32Float),
        COLOR("depth32float-stencil8",Depth32FloatStencil8),COLOR("stencil8",Stencil8),
#undef COLOR
    };
    auto name=str(v);auto it=formats.find(name);
    if(it==formats.end()) throw std::runtime_error("Unsupported texture format "+name);
    return it->second;
}
wgpu::CompareFunction compare(V v){
    using F=wgpu::CompareFunction;
    auto s=str(v);
    if(s=="never")return F::Never;
    if(s=="less")return F::Less;
    if(s=="equal")return F::Equal;
    if(s=="less-equal")return F::LessEqual;
    if(s=="greater")return F::Greater;
    if(s=="not-equal")return F::NotEqual;
    if(s=="greater-equal")return F::GreaterEqual;
    if(s=="always")return F::Always;
    throw std::runtime_error("Invalid comparison "+s);
}
wgpu::TextureAspect aspect(V v){
    const auto s=str(v,"all");
    if (s=="all") return wgpu::TextureAspect::All;
    if (s=="depth-only")return wgpu::TextureAspect::DepthOnly;
    if (s=="stencil-only")return wgpu::TextureAspect::StencilOnly;
    throw std::runtime_error("Invalid texture aspect "+s);
}
wgpu::Extent3D extent(V v){
    bool seq=array(v);wgpu::Extent3D d{};
    d.width=uint32_t(num(seq?at(v,0):get(v,"width")));
    d.height=uint32_t(num(seq?at(v,1):get(v,"height"),1));
    d.depthOrArrayLayers=uint32_t(num(seq?at(v,2):get(v,"depthOrArrayLayers"),1));return d;
}
wgpu::Origin3D origin(V v){
    bool seq=array(v);wgpu::Origin3D d{};
    d.x=uint32_t(num(seq?at(v,0):get(v,"x")));
    d.y=uint32_t(num(seq?at(v,1):get(v,"y")));
    d.z=uint32_t(num(seq?at(v,2):get(v,"z")));return d;
}
wgpu::TexelCopyTextureInfo texCopy(V v){
    wgpu::TexelCopyTextureInfo d{};
    d.texture=obj<wgpu::Texture>(get(v,"texture"));
    d.mipLevel=uint32_t(num(get(v,"mipLevel")));
    d.origin=origin(get(v,"origin"));d.aspect=aspect(get(v,"aspect"));return d;
}
wgpu::TexelCopyBufferLayout layout(V v){
    wgpu::TexelCopyBufferLayout d{};
    d.offset=uint64_t(num(get(v,"offset")));
    d.bytesPerRow=uint32_t(num(get(v,"bytesPerRow"),wgpu::kCopyStrideUndefined));
    d.rowsPerImage=uint32_t(num(get(v,"rowsPerImage"),wgpu::kCopyStrideUndefined));return d;
}
