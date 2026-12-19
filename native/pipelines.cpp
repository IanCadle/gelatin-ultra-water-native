#include "common.h"

#include <cmath>
#include <cstdint>
#include <initializer_list>
#include <stdexcept>
#include <string>
#include <string_view>
#include <type_traits>
#include <utility>
#include <vector>

namespace {

// Dawn borrows strings and array storage until Create* returns. Every descriptor
// below is submitted while its label, stage data and nested arrays are in scope.
wgpu::StringView viewOf(const std::string& s) {
    return {s.data(), s.size()};
}

template<class E>
E option(V value, const char* fallback, std::initializer_list<std::pair<std::string_view, E>> choices) {
    const std::string name = str(value, fallback);
    for (const auto& [key, result] : choices) {
        if (key == name) return result;
    }
    throw std::runtime_error("Unsupported WebGPU pipeline option '" + name + "'");
}

template<class T>
T integer(V value, const char* field, T fallback = 0) {
    const double v = num(value, static_cast<double>(fallback));
    constexpr double low = std::is_signed_v<T> ? -2147483648.0 : 0.0;
    constexpr double high = sizeof(T) > 4 ? 9007199254740991.0 :
                            std::is_signed_v<T> ? 2147483647.0 : 4294967295.0;
    if (!(v >= low && v <= high) || v != std::trunc(v))
        throw std::runtime_error(std::string("Invalid WebGPU ") + field);
    return static_cast<T>(v);
}

uint32_t u32Field(V src, const char* field, uint32_t fallback = 0) {
    return integer<uint32_t>(get(src, field), field, fallback);
}

wgpu::TextureViewDimension bindingDimension(V src) {
    using D = wgpu::TextureViewDimension;
    return option<D>(get(src, "viewDimension"), "2d", {
        {"1d", D::e1D}, {"2d", D::e2D}, {"2d-array", D::e2DArray},
        {"cube", D::Cube}, {"cube-array", D::CubeArray}, {"3d", D::e3D},
    });
}

wgpu::VertexFormat vertexFormat(V src) {
    using F = wgpu::VertexFormat;
    return option<F>(src, "", {
        {"uint8", F::Uint8}, {"uint8x2", F::Uint8x2}, {"uint8x4", F::Uint8x4},
        {"sint8", F::Sint8}, {"sint8x2", F::Sint8x2}, {"sint8x4", F::Sint8x4},
        {"unorm8", F::Unorm8}, {"unorm8x2", F::Unorm8x2}, {"unorm8x4", F::Unorm8x4},
        {"snorm8", F::Snorm8}, {"snorm8x2", F::Snorm8x2}, {"snorm8x4", F::Snorm8x4},
        {"uint16", F::Uint16}, {"uint16x2", F::Uint16x2}, {"uint16x4", F::Uint16x4},
        {"sint16", F::Sint16}, {"sint16x2", F::Sint16x2}, {"sint16x4", F::Sint16x4},
        {"unorm16", F::Unorm16}, {"unorm16x2", F::Unorm16x2}, {"unorm16x4", F::Unorm16x4},
        {"snorm16", F::Snorm16}, {"snorm16x2", F::Snorm16x2}, {"snorm16x4", F::Snorm16x4},
        {"float16", F::Float16}, {"float16x2", F::Float16x2}, {"float16x4", F::Float16x4},
        {"float32", F::Float32}, {"float32x2", F::Float32x2},
        {"float32x3", F::Float32x3}, {"float32x4", F::Float32x4},
        {"uint32", F::Uint32}, {"uint32x2", F::Uint32x2},
        {"uint32x3", F::Uint32x3}, {"uint32x4", F::Uint32x4},
        {"sint32", F::Sint32}, {"sint32x2", F::Sint32x2},
        {"sint32x3", F::Sint32x3}, {"sint32x4", F::Sint32x4},
        {"unorm10-10-10-2", F::Unorm10_10_10_2}, {"snorm10-10-10-2", F::Snorm10_10_10_2},
        {"unorm8x4-bgra", F::Unorm8x4BGRA},
    });
}

wgpu::BlendFactor blendFactor(V src, const char* fallback) {
    using F = wgpu::BlendFactor;
    return option<F>(src, fallback, {
        {"zero", F::Zero}, {"one", F::One},
        {"src", F::Src}, {"one-minus-src", F::OneMinusSrc},
        {"src-alpha", F::SrcAlpha}, {"one-minus-src-alpha", F::OneMinusSrcAlpha},
        {"dst", F::Dst}, {"one-minus-dst", F::OneMinusDst},
        {"dst-alpha", F::DstAlpha}, {"one-minus-dst-alpha", F::OneMinusDstAlpha},
        {"src-alpha-saturated", F::SrcAlphaSaturated},
        {"constant", F::Constant}, {"one-minus-constant", F::OneMinusConstant},
        {"src1", F::Src1}, {"one-minus-src1", F::OneMinusSrc1},
        {"src1-alpha", F::Src1Alpha}, {"one-minus-src1-alpha", F::OneMinusSrc1Alpha},
    });
}

wgpu::BlendComponent blendComponent(V src) {
    using O = wgpu::BlendOperation;
    wgpu::BlendComponent out{};
    if (nil(src)) return out;
    out.operation = option<O>(get(src, "operation"), "add", {
        {"add", O::Add}, {"subtract", O::Subtract}, {"reverse-subtract", O::ReverseSubtract},
        {"min", O::Min}, {"max", O::Max},
    });
    out.srcFactor = blendFactor(get(src, "srcFactor"), "one");
    out.dstFactor = blendFactor(get(src, "dstFactor"), "zero");
    return out;
}

wgpu::StencilOperation stencilOp(V src) {
    using O = wgpu::StencilOperation;
    return option<O>(src, "keep", {
        {"keep", O::Keep}, {"zero", O::Zero}, {"replace", O::Replace}, {"invert", O::Invert},
        {"increment-clamp", O::IncrementClamp}, {"decrement-clamp", O::DecrementClamp},
        {"increment-wrap", O::IncrementWrap}, {"decrement-wrap", O::DecrementWrap},
    });
}

wgpu::StencilFaceState stencilFace(V src) {
    wgpu::StencilFaceState face{};
    if (nil(src)) return face;
    V test = get(src, "compare");
    face.compare = nil(test) ? wgpu::CompareFunction::Always : compare(test);
    face.failOp = stencilOp(get(src, "failOp"));
    face.depthFailOp = stencilOp(get(src, "depthFailOp"));
    face.passOp = stencilOp(get(src, "passOp"));
    return face;
}

wgpu::DepthStencilState depthState(V src) {
    wgpu::DepthStencilState out{};
    out.format = format(get(src, "format"));
    if (V write = get(src, "depthWriteEnabled"); !nil(write)) out.depthWriteEnabled = boolean(write);
    if (V test = get(src, "depthCompare"); !nil(test)) out.depthCompare = compare(test);
    out.stencilFront = stencilFace(get(src, "stencilFront"));
    out.stencilBack = stencilFace(get(src, "stencilBack"));
    out.stencilReadMask = u32Field(src, "stencilReadMask", 0xffffffffu);
    out.stencilWriteMask = u32Field(src, "stencilWriteMask", 0xffffffffu);
    out.depthBias = integer<int32_t>(get(src, "depthBias"), "depthBias");
    out.depthBiasSlopeScale = static_cast<float>(num(get(src, "depthBiasSlopeScale")));
    out.depthBiasClamp = static_cast<float>(num(get(src, "depthBiasClamp")));
    return out;
}

wgpu::PrimitiveState primitiveState(V src) {
    using T = wgpu::PrimitiveTopology;
    using F = wgpu::FrontFace;
    using C = wgpu::CullMode;
    using I = wgpu::IndexFormat;
    wgpu::PrimitiveState out{};
    if (nil(src)) return out;
    out.topology = option<T>(get(src, "topology"), "triangle-list", {
        {"point-list", T::PointList}, {"line-list", T::LineList}, {"line-strip", T::LineStrip},
        {"triangle-list", T::TriangleList}, {"triangle-strip", T::TriangleStrip},
    });
    out.frontFace = option<F>(get(src, "frontFace"), "ccw", {{"ccw", F::CCW}, {"cw", F::CW}});
    out.cullMode = option<C>(get(src, "cullMode"), "none", {
        {"none", C::None}, {"front", C::Front}, {"back", C::Back},
    });
    if (V index = get(src, "stripIndexFormat"); !nil(index)) {
        out.stripIndexFormat = option<I>(index, "", {{"uint16", I::Uint16}, {"uint32", I::Uint32}});
    }
    out.unclippedDepth = boolean(get(src, "unclippedDepth"));
    return out;
}

wgpu::PipelineLayout pipelineLayout(V src) {
    if (nil(src)) return nullptr;
    if (is<wgpu::PipelineLayout>(src)) return obj<wgpu::PipelineLayout>(src);
    if (str(src) == "auto") return nullptr;
    throw std::runtime_error("Expected a GPUPipelineLayout or 'auto'");
}

struct StageStorage {
    std::string entryPoint;
    std::vector<std::string> names;
    std::vector<wgpu::ConstantEntry> constants;

    template<class Stage>
    void read(V src, Stage& out) {
        out.module = obj<wgpu::ShaderModule>(get(src, "module"));
        if (V name = get(src, "entryPoint"); !nil(name)) {
            entryPoint = str(name);
            out.entryPoint = viewOf(entryPoint);
        }
        V overrides = get(src, "constants");
        if (nil(overrides)) return;
        V props = keys(overrides);
        names.resize(len(props));
        constants.resize(names.size());
        for (uint32_t i = 0; i < names.size(); ++i) {
            names[i] = str(at(props, i));
            constants[i].key = viewOf(names[i]);
            constants[i].value = num(get(overrides, names[i].c_str()));
        }
        out.constantCount = constants.size();
        out.constants = constants.data();
    }
};

struct VertexStorage {
    std::vector<wgpu::VertexBufferLayout> buffers;
    std::vector<std::vector<wgpu::VertexAttribute>> attributes;

    void read(V src, wgpu::VertexState& out) {
        if (nil(src)) return;
        buffers.resize(len(src));
        attributes.resize(buffers.size());
        for (uint32_t i = 0; i < buffers.size(); ++i) {
            V layout = at(src, i);
            if (nil(layout)) continue;
            auto& buffer = buffers[i];
            using M = wgpu::VertexStepMode;
            buffer.stepMode = option<M>(get(layout, "stepMode"), "vertex", {
                {"vertex", M::Vertex}, {"instance", M::Instance},
            });
            buffer.arrayStride = integer<uint64_t>(get(layout, "arrayStride"), "arrayStride");
            V list = get(layout, "attributes");
            auto& attrs = attributes[i];
            attrs.resize(len(list));
            for (uint32_t j = 0; j < attrs.size(); ++j) {
                V attr = at(list, j);
                attrs[j].format = vertexFormat(get(attr, "format"));
                attrs[j].offset = integer<uint64_t>(get(attr, "offset"), "vertex attribute offset");
                attrs[j].shaderLocation = u32Field(attr, "shaderLocation");
            }
            buffer.attributeCount = attrs.size();
            buffer.attributes = attrs.data();
        }
        out.bufferCount = buffers.size();
        out.buffers = buffers.data();
    }
};

struct TargetStorage {
    std::vector<wgpu::ColorTargetState> targets;
    std::vector<wgpu::BlendState> blends;

    void read(V src, wgpu::FragmentState& out) {
        if (nil(src)) return;
        targets.resize(len(src));
        blends.resize(targets.size());
        for (uint32_t i = 0; i < targets.size(); ++i) {
            V target = at(src, i);
            auto& color = targets[i];
            if (nil(target)) {
                color.writeMask = wgpu::ColorWriteMask::None;
                continue;
            }
            color.format = format(get(target, "format"));
            if (V mask = get(target, "writeMask"); !nil(mask))
                color.writeMask = static_cast<wgpu::ColorWriteMask>(integer<uint32_t>(mask, "writeMask"));
            if (V blend = get(target, "blend"); !nil(blend)) {
                blends[i].color = blendComponent(get(blend, "color"));
                blends[i].alpha = blendComponent(get(blend, "alpha"));
                color.blend = &blends[i];
            }
        }
        out.targetCount = targets.size();
        out.targets = targets.data();
    }
};

V createShaderModule(Args& a) {
    V src = a[1];
    const auto label = str(get(src, "label"));
    const auto code = str(get(src, "code"));
    wgpu::ShaderSourceWGSL source{};
    source.code = viewOf(code);
    wgpu::ShaderModuleCompilationOptions options{};
    if (V strict = get(src, "strictMath"); !nil(strict)) {
        options.strictMath = boolean(strict);
        source.nextInChain = &options;
    }
    wgpu::ShaderModuleDescriptor desc{};
    desc.label = viewOf(label);
    desc.nextInChain = &source;
    return handle(obj<wgpu::Device>(a[0]).CreateShaderModule(&desc));
}

V createBindGroupLayout(Args& a) {
    V src = a[1], list = get(src, "entries");
    const auto label = str(get(src, "label"));
    std::vector<wgpu::BindGroupLayoutEntry> entries(len(list));
    std::vector<wgpu::ExternalTextureBindingLayout> external;
    for (uint32_t i = 0; i < entries.size(); ++i) {
        V item = at(list, i);
        auto& out = entries[i];
        out.binding = u32Field(item, "binding");
        out.visibility = static_cast<wgpu::ShaderStage>(u32Field(item, "visibility"));
        out.bindingArraySize = u32Field(item, "bindingArraySize");
        if (V buffer = get(item, "buffer"); !nil(buffer)) {
            using T = wgpu::BufferBindingType;
            out.buffer.type = option<T>(get(buffer, "type"), "uniform", {
                {"uniform", T::Uniform}, {"storage", T::Storage}, {"read-only-storage", T::ReadOnlyStorage},
            });
            out.buffer.hasDynamicOffset = boolean(get(buffer, "hasDynamicOffset"));
            out.buffer.minBindingSize = integer<uint64_t>(get(buffer, "minBindingSize"), "minBindingSize");
        } else if (V sampler = get(item, "sampler"); !nil(sampler)) {
            using T = wgpu::SamplerBindingType;
            out.sampler.type = option<T>(get(sampler, "type"), "filtering", {
                {"filtering", T::Filtering}, {"non-filtering", T::NonFiltering}, {"comparison", T::Comparison},
            });
        } else if (V texture = get(item, "texture"); !nil(texture)) {
            using T = wgpu::TextureSampleType;
            out.texture.sampleType = option<T>(get(texture, "sampleType"), "float", {
                {"float", T::Float}, {"unfilterable-float", T::UnfilterableFloat},
                {"depth", T::Depth}, {"sint", T::Sint}, {"uint", T::Uint},
            });
            out.texture.viewDimension = bindingDimension(texture);
            out.texture.multisampled = boolean(get(texture, "multisampled"));
        } else if (V storage = get(item, "storageTexture"); !nil(storage)) {
            using T = wgpu::StorageTextureAccess;
            out.storageTexture.access = option<T>(get(storage, "access"), "write-only", {
                {"write-only", T::WriteOnly}, {"read-only", T::ReadOnly}, {"read-write", T::ReadWrite},
            });
            out.storageTexture.viewDimension = bindingDimension(storage);
            out.storageTexture.format = format(get(storage, "format"));
        } else if (!nil(get(item, "externalTexture"))) {
            if (external.empty()) external.resize(entries.size());
            out.nextInChain = &external[i];
        } else {
            throw std::runtime_error("Missing resource type for binding " + std::to_string(out.binding));
        }
    }
    wgpu::BindGroupLayoutDescriptor desc{};
    desc.label = viewOf(label);
    desc.entryCount = entries.size();
    desc.entries = entries.data();
    return handle(obj<wgpu::Device>(a[0]).CreateBindGroupLayout(&desc));
}

V createBindGroup(Args& a) {
    V src = a[1], list = get(src, "entries");
    const auto label = str(get(src, "label"));
    std::vector<wgpu::BindGroupEntry> entries(len(list));
    std::vector<wgpu::ExternalTextureBindingEntry> external;
    for (uint32_t i = 0; i < entries.size(); ++i) {
        V item = at(list, i), resource = get(item, "resource");
        auto& out = entries[i];
        out.binding = u32Field(item, "binding");
        if (is<wgpu::TextureView>(resource)) {
            out.textureView = obj<wgpu::TextureView>(resource);
        } else if (is<wgpu::Sampler>(resource)) {
            out.sampler = obj<wgpu::Sampler>(resource);
        } else if (is<wgpu::Buffer>(resource)) {
            out.buffer = obj<wgpu::Buffer>(resource);
        } else if (is<wgpu::Texture>(resource)) {
            out.textureView = obj<wgpu::Texture>(resource).CreateView();
        } else if (is<wgpu::ExternalTexture>(resource)) {
            if (external.empty()) external.resize(entries.size());
            external[i].externalTexture = obj<wgpu::ExternalTexture>(resource);
            out.nextInChain = &external[i];
        } else if (V buffer = get(resource, "buffer"); !nil(buffer)) {
            out.buffer = obj<wgpu::Buffer>(buffer);
            out.offset = integer<uint64_t>(get(resource, "offset"), "buffer binding offset");
            // An omitted size means the remainder of the buffer after offset.
            if (V size = get(resource, "size"); !nil(size))
                out.size = integer<uint64_t>(size, "buffer binding size");
        } else {
            throw std::runtime_error("Invalid resource for binding " + std::to_string(out.binding));
        }
    }
    wgpu::BindGroupDescriptor desc{};
    desc.label = viewOf(label);
    desc.layout = obj<wgpu::BindGroupLayout>(get(src, "layout"));
    desc.entryCount = entries.size();
    desc.entries = entries.data();
    return handle(obj<wgpu::Device>(a[0]).CreateBindGroup(&desc));
}

V createPipelineLayout(Args& a) {
    V src = a[1], list = get(src, "bindGroupLayouts");
    const auto label = str(get(src, "label"));
    std::vector<wgpu::BindGroupLayout> groups(len(list));
    for (uint32_t i = 0; i < groups.size(); ++i) {
        if (V group = at(list, i); !nil(group)) groups[i] = obj<wgpu::BindGroupLayout>(group);
    }
    wgpu::PipelineLayoutDescriptor desc{};
    desc.label = viewOf(label);
    desc.bindGroupLayoutCount = groups.size();
    desc.bindGroupLayouts = groups.data();
    desc.immediateSize = u32Field(src, "immediateSize");
    return handle(obj<wgpu::Device>(a[0]).CreatePipelineLayout(&desc));
}

V createComputePipeline(Args& a) {
    V src = a[1];
    const auto label = str(get(src, "label"));
    wgpu::ComputePipelineDescriptor desc{};
    desc.label = viewOf(label);
    desc.layout = pipelineLayout(get(src, "layout"));
    StageStorage compute;
    compute.read(get(src, "compute"), desc.compute);
    return handle(obj<wgpu::Device>(a[0]).CreateComputePipeline(&desc));
}

V createRenderPipeline(Args& a) {
    V src = a[1], vertex = get(src, "vertex");
    const auto label = str(get(src, "label"));
    wgpu::RenderPipelineDescriptor desc{};
    desc.label = viewOf(label);
    desc.layout = pipelineLayout(get(src, "layout"));
    StageStorage vertexStage, fragmentStage;
    vertexStage.read(vertex, desc.vertex);
    VertexStorage vertices;
    vertices.read(get(vertex, "buffers"), desc.vertex);
    desc.primitive = primitiveState(get(src, "primitive"));

    wgpu::DepthStencilState depth{};
    if (V state = get(src, "depthStencil"); !nil(state)) {
        depth = depthState(state);
        desc.depthStencil = &depth;
    }
    if (V samples = get(src, "multisample"); !nil(samples)) {
        desc.multisample.count = u32Field(samples, "count", 1);
        desc.multisample.mask = u32Field(samples, "mask", 0xffffffffu);
        desc.multisample.alphaToCoverageEnabled = boolean(get(samples, "alphaToCoverageEnabled"));
    }

    wgpu::FragmentState fragment{};
    TargetStorage targets;
    if (V state = get(src, "fragment"); !nil(state)) {
        fragmentStage.read(state, fragment);
        targets.read(get(state, "targets"), fragment);
        desc.fragment = &fragment;
    }
    return handle(obj<wgpu::Device>(a[0]).CreateRenderPipeline(&desc));
}

V getBindGroupLayout(Args& a) {
    const uint32_t index = integer<uint32_t>(a[1], "bind group index");
    if (is<wgpu::ComputePipeline>(a[0]))
        return handle(obj<wgpu::ComputePipeline>(a[0]).GetBindGroupLayout(index));
    return handle(obj<wgpu::RenderPipeline>(a[0]).GetBindGroupLayout(index));
}

} // namespace

void installPipelines(napi_value exports) {
    bind(exports, "createShaderModule", createShaderModule);
    bind(exports, "createBindGroupLayout", createBindGroupLayout);
    bind(exports, "createBindGroup", createBindGroup);
    bind(exports, "createPipelineLayout", createPipelineLayout);
    bind(exports, "createComputePipeline", createComputePipeline);
    bind(exports, "createRenderPipeline", createRenderPipeline);
    bind(exports, "getBindGroupLayout", getBindGroupLayout);
}
