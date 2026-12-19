#include "common.h"

#include <cmath>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <vector>

namespace {

// WebGPU's integer arguments use WebIDL EnforceRange. Keep byte offsets and
// lengths at 64 bits, including Dawn's special "rest of buffer" default.
uint32_t commandUInt(V value, uint32_t fallback = 0) {
    if (!value) return fallback;
    const double n = std::trunc(num(value, fallback));
    if (!(n >= 0 && n < 4294967296.0))
        throw std::runtime_error("GPU command argument out of uint32 range");
    return static_cast<uint32_t>(n);
}

uint64_t commandSize(V value, uint64_t fallback = 0) {
    if (nil(value)) return fallback;
    const double n = std::trunc(num(value));
    if (!(n >= 0 && n < 18446744073709551616.0))
        throw std::runtime_error("GPU command argument out of uint64 range");
    return static_cast<uint64_t>(n);
}

int32_t signedBaseVertex(V value) {
    if (nil(value)) return 0;
    const double n = std::trunc(num(value));
    if (!(n >= -2147483648.0 && n < 2147483648.0))
        throw std::runtime_error("baseVertex out of int32 range");
    return static_cast<int32_t>(n);
}

// Dawn borrows the label bytes for the duration of the descriptor call.
struct CommandLabel {
    std::string text;
    explicit CommandLabel(V descriptor)
        : text(nil(descriptor) ? std::string{} : str(get(descriptor, "label"))) {}
    wgpu::StringView view() const { return {text.data(), text.size()}; }
};

wgpu::LoadOp commandLoad(V value) {
    if (nil(value)) return wgpu::LoadOp::Undefined;
    const auto op = str(value);
    if (op == "clear") return wgpu::LoadOp::Clear;
    if (op == "load") return wgpu::LoadOp::Load;
    throw std::runtime_error("Invalid attachment load operation: " + op);
}

wgpu::StoreOp commandStore(V value) {
    if (nil(value)) return wgpu::StoreOp::Undefined;
    const auto op = str(value);
    if (op == "store") return wgpu::StoreOp::Store;
    if (op == "discard") return wgpu::StoreOp::Discard;
    throw std::runtime_error("Invalid attachment store operation: " + op);
}

wgpu::Color commandColor(V value) {
    wgpu::Color c{};
    if (nil(value)) return c;
    bool typed = false;
    check(napi_is_typedarray(env, value, &typed));
    if (array(value) || typed) {
        c.r = num(at(value, 0));
        c.g = num(at(value, 1));
        c.b = num(at(value, 2));
        c.a = num(at(value, 3));
    } else {
        c.r = num(get(value, "r"));
        c.g = num(get(value, "g"));
        c.b = num(get(value, "b"));
        c.a = num(get(value, "a"));
    }
    return c;
}

wgpu::TextureView attachmentView(V value) {
    if (is<wgpu::Texture>(value)) return obj<wgpu::Texture>(value).CreateView();
    return obj<wgpu::TextureView>(value);
}

const wgpu::PassTimestampWrites* passTimestamps(V descriptor, wgpu::PassTimestampWrites& out) {
    if (nil(descriptor)) return nullptr;
    const auto writes = get(descriptor, "timestampWrites");
    if (nil(writes)) return nullptr;
    out.querySet = obj<wgpu::QuerySet>(get(writes, "querySet"));
    out.beginningOfPassWriteIndex = commandUInt(get(writes, "beginningOfPassWriteIndex"), wgpu::kQuerySetIndexUndefined);
    out.endOfPassWriteIndex = commandUInt(get(writes, "endOfPassWriteIndex"), wgpu::kQuerySetIndexUndefined);
    return &out;
}

V beginNativeRenderPass(Args& a) {
    const V options = a[1];
    const CommandLabel label(options);
    wgpu::RenderPassDescriptor desc{};
    desc.label = label.view();
    const V colors = get(options, "colorAttachments");
    std::vector<wgpu::RenderPassColorAttachment> targets(len(colors));
    for (uint32_t i = 0; i < targets.size(); ++i) {
        const V src = at(colors, i);
        if (nil(src)) continue; // Null attachment slots retain their MRT indices.
        auto& dst = targets[i];
        dst.view = attachmentView(get(src, "view"));
        dst.depthSlice = commandUInt(get(src, "depthSlice"), wgpu::kDepthSliceUndefined);
        const V resolve = get(src, "resolveTarget");
        if (!nil(resolve)) dst.resolveTarget = attachmentView(resolve);
        dst.loadOp = commandLoad(get(src, "loadOp"));
        dst.storeOp = commandStore(get(src, "storeOp"));
        dst.clearValue = commandColor(get(src, "clearValue"));
    }
    desc.colorAttachmentCount = targets.size();
    desc.colorAttachments = targets.data();

    // A read-only aspect must keep load/store undefined. In particular, do
    // not turn a missing depth clear into zero on a conventional-Z pass.
    wgpu::RenderPassDepthStencilAttachment depth{};
    const V ds = get(options, "depthStencilAttachment");
    if (!nil(ds)) {
        depth.view = attachmentView(get(ds, "view"));
        depth.depthLoadOp = commandLoad(get(ds, "depthLoadOp"));
        depth.depthStoreOp = commandStore(get(ds, "depthStoreOp"));
        const V clear = get(ds, "depthClearValue");
        if (!nil(clear)) depth.depthClearValue = static_cast<float>(num(clear));
        depth.depthReadOnly = boolean(get(ds, "depthReadOnly"));
        depth.stencilLoadOp = commandLoad(get(ds, "stencilLoadOp"));
        depth.stencilStoreOp = commandStore(get(ds, "stencilStoreOp"));
        depth.stencilClearValue = commandUInt(get(ds, "stencilClearValue"));
        depth.stencilReadOnly = boolean(get(ds, "stencilReadOnly"));
        desc.depthStencilAttachment = &depth;
    }
    const V queries = get(options, "occlusionQuerySet");
    if (!nil(queries)) desc.occlusionQuerySet = obj<wgpu::QuerySet>(queries);
    wgpu::PassTimestampWrites timestamps{};
    desc.timestampWrites = passTimestamps(options, timestamps);
    wgpu::RenderPassMaxDrawCount limit{};
    const V maxDrawCount = get(options, "maxDrawCount");
    if (!nil(maxDrawCount)) {
        limit.maxDrawCount = commandSize(maxDrawCount);
        desc.nextInChain = &limit;
    }
    return handle(obj<wgpu::CommandEncoder>(a[0]).BeginRenderPass(&desc));
}

V createNativeBundleEncoder(Args& a) {
    const V options = a[1];
    const CommandLabel label(options);
    wgpu::RenderBundleEncoderDescriptor desc{};
    desc.label = label.view();
    const V colors = get(options, "colorFormats");
    std::vector<wgpu::TextureFormat> formats(len(colors), wgpu::TextureFormat::Undefined);
    for (uint32_t i = 0; i < formats.size(); ++i) {
        const V value = at(colors, i);
        if (!nil(value)) formats[i] = format(value);
    }
    desc.colorFormatCount = formats.size();
    desc.colorFormats = formats.data();
    const V depth = get(options, "depthStencilFormat");
    if (!nil(depth)) desc.depthStencilFormat = format(depth);
    desc.depthReadOnly = boolean(get(options, "depthReadOnly"));
    desc.stencilReadOnly = boolean(get(options, "stencilReadOnly"));
    desc.sampleCount = commandUInt(get(options, "sampleCount"), 1);
    return handle(obj<wgpu::Device>(a[0]).CreateRenderBundleEncoder(&desc));
}

wgpu::TexelCopyBufferInfo bufferCopyInfo(V value) {
    wgpu::TexelCopyBufferInfo result{};
    result.buffer = obj<wgpu::Buffer>(get(value, "buffer"));
    result.layout = layout(value);
    return result;
}

// Render passes and bundles share the same draw commands. Compute passes
// additionally share bind groups, while command encoders also accept markers.
template<typename F>
void withRenderEncoder(V receiver, const F& visit) {
    if (is<wgpu::RenderPassEncoder>(receiver)) visit(obj<wgpu::RenderPassEncoder>(receiver));
    else visit(obj<wgpu::RenderBundleEncoder>(receiver));
}

template<typename F>
void withPassEncoder(V receiver, const F& visit) {
    if (is<wgpu::ComputePassEncoder>(receiver)) visit(obj<wgpu::ComputePassEncoder>(receiver));
    else withRenderEncoder(receiver, visit);
}

template<typename F>
void withAnyEncoder(V receiver, const F& visit) {
    if (is<wgpu::CommandEncoder>(receiver)) visit(obj<wgpu::CommandEncoder>(receiver));
    else withPassEncoder(receiver, visit);
}

V setNativeBindGroup(Args& a) {
    const uint32_t index = commandUInt(a[1]);
    const wgpu::BindGroup empty;
    const auto& group = nil(a[2]) ? empty : obj<wgpu::BindGroup>(a[2]);
    const V offsets = a[3];
    withPassEncoder(a[0], [&](const auto& encoder) {
        if (nil(offsets)) {
            encoder.SetBindGroup(index, group);
        } else if (array(offsets)) {
            const uint32_t count = len(offsets);
            std::vector<uint32_t> values;
            values.reserve(count);
            for (uint32_t i = 0; i < count; ++i) values.push_back(commandUInt(at(offsets, i)));
            encoder.SetBindGroup(index, group, count, values.data());
        } else {
            // The start and length are in Uint32 elements, relative to the
            // supplied view (including a subarray), never to its backing store.
            // Resolve the receiver and convert all arguments before borrowing
            // the pointer. No JS call can detach the view before Dawn reads it.
            const uint64_t start = commandSize(a[4]);
            const bool explicitCount = !nil(a[5]);
            const uint32_t requested = commandUInt(a[5]);
            napi_typedarray_type type{};
            size_t length = 0;
            void* raw = nullptr;
            if (napi_get_typedarray_info(env, offsets, &type, &length, &raw, nullptr, nullptr) != napi_ok ||
                type != napi_uint32_array || start > length) {
                throw std::runtime_error("Invalid setBindGroup dynamic offset view or start");
            }
            const size_t remaining = length - static_cast<size_t>(start);
            const size_t count = explicitCount ? requested : remaining;
            if (count > remaining || (count && !raw))
                throw std::runtime_error("setBindGroup dynamic offset slice exceeds its view");
            const auto* data = count ? static_cast<const uint32_t*>(raw) + start : nullptr;
            encoder.SetBindGroup(index, group, count, data);
        }
    });
    return undef();
}

} // namespace

void installCommands(napi_value exports) {
    bind(exports, "createCommandEncoder", [](Args& a) {
        const CommandLabel label(a[1]);
        wgpu::CommandEncoderDescriptor desc{};
        desc.label = label.view();
        return handle(obj<wgpu::Device>(a[0]).CreateCommandEncoder(&desc));
    });
    bind(exports, "createRenderBundleEncoder", createNativeBundleEncoder);
    bind(exports, "beginComputePass", [](Args& a) {
        const CommandLabel label(a[1]);
        wgpu::ComputePassDescriptor desc{};
        desc.label = label.view();
        wgpu::PassTimestampWrites timestamps{};
        desc.timestampWrites = passTimestamps(a[1], timestamps);
        return handle(obj<wgpu::CommandEncoder>(a[0]).BeginComputePass(&desc));
    });
    bind(exports, "beginRenderPass", beginNativeRenderPass);
    bind(exports, "end", [](Args& a) {
        if (is<wgpu::ComputePassEncoder>(a[0])) obj<wgpu::ComputePassEncoder>(a[0]).End();
        else obj<wgpu::RenderPassEncoder>(a[0]).End();
        return undef();
    });
    bind(exports, "finish", [](Args& a) {
        const CommandLabel label(a[1]);
        if (is<wgpu::CommandEncoder>(a[0])) {
            wgpu::CommandBufferDescriptor desc{};
            desc.label = label.view();
            return handle(obj<wgpu::CommandEncoder>(a[0]).Finish(&desc));
        }
        wgpu::RenderBundleDescriptor desc{};
        desc.label = label.view();
        return handle(obj<wgpu::RenderBundleEncoder>(a[0]).Finish(&desc));
    });
    bind(exports, "setPipeline", [](Args& a) {
        if (is<wgpu::ComputePassEncoder>(a[0])) {
            obj<wgpu::ComputePassEncoder>(a[0]).SetPipeline(obj<wgpu::ComputePipeline>(a[1]));
        } else {
            withRenderEncoder(a[0], [&](const auto& encoder) {
                encoder.SetPipeline(obj<wgpu::RenderPipeline>(a[1]));
            });
        }
        return undef();
    });
    bind(exports, "setBindGroup", setNativeBindGroup);
    bind(exports, "setIndexBuffer", [](Args& a) {
        const auto name = str(a[2]);
        const auto kind = name == "uint16" ? wgpu::IndexFormat::Uint16 :
                          name == "uint32" ? wgpu::IndexFormat::Uint32 :
                          throw std::runtime_error("Invalid index format: " + name);
        withRenderEncoder(a[0], [&](const auto& encoder) {
            encoder.SetIndexBuffer(obj<wgpu::Buffer>(a[1]), kind, commandSize(a[3]), commandSize(a[4], wgpu::kWholeSize));
        });
        return undef();
    });
    bind(exports, "setVertexBuffer", [](Args& a) {
        const wgpu::Buffer empty;
        const auto& buffer = nil(a[2]) ? empty : obj<wgpu::Buffer>(a[2]);
        withRenderEncoder(a[0], [&](const auto& encoder) {
            encoder.SetVertexBuffer(commandUInt(a[1]), buffer, commandSize(a[3]), commandSize(a[4], wgpu::kWholeSize));
        });
        return undef();
    });
    bind(exports, "setViewport", [](Args& a) {
        obj<wgpu::RenderPassEncoder>(a[0]).SetViewport(
            static_cast<float>(num(a[1])), static_cast<float>(num(a[2])),
            static_cast<float>(num(a[3])), static_cast<float>(num(a[4])),
            static_cast<float>(num(a[5])), static_cast<float>(num(a[6], 1)));
        return undef();
    });
    bind(exports, "setScissorRect", [](Args& a) {
        obj<wgpu::RenderPassEncoder>(a[0]).SetScissorRect(
            commandUInt(a[1]), commandUInt(a[2]), commandUInt(a[3]), commandUInt(a[4]));
        return undef();
    });
    bind(exports, "setStencilReference", [](Args& a) {
        obj<wgpu::RenderPassEncoder>(a[0]).SetStencilReference(commandUInt(a[1]));
        return undef();
    });
    bind(exports, "setBlendConstant", [](Args& a) {
        const auto color = commandColor(a[1]);
        obj<wgpu::RenderPassEncoder>(a[0]).SetBlendConstant(&color);
        return undef();
    });
    bind(exports, "draw", [](Args& a) {
        withRenderEncoder(a[0], [&](const auto& encoder) {
            encoder.Draw(commandUInt(a[1]), commandUInt(a[2], 1), commandUInt(a[3]), commandUInt(a[4]));
        });
        return undef();
    });
    bind(exports, "drawIndexed", [](Args& a) {
        withRenderEncoder(a[0], [&](const auto& encoder) {
            encoder.DrawIndexed(commandUInt(a[1]), commandUInt(a[2], 1), commandUInt(a[3]),
                                signedBaseVertex(a[4]), commandUInt(a[5]));
        });
        return undef();
    });
    bind(exports, "drawIndirect", [](Args& a) {
        withRenderEncoder(a[0], [&](const auto& encoder) {
            encoder.DrawIndirect(obj<wgpu::Buffer>(a[1]), commandSize(a[2]));
        });
        return undef();
    });
    bind(exports, "drawIndexedIndirect", [](Args& a) {
        withRenderEncoder(a[0], [&](const auto& encoder) {
            encoder.DrawIndexedIndirect(obj<wgpu::Buffer>(a[1]), commandSize(a[2]));
        });
        return undef();
    });
    bind(exports, "executeBundles", [](Args& a) {
        const uint32_t n = len(a[1]);
        std::vector<wgpu::RenderBundle> bundles;
        bundles.reserve(n);
        for (uint32_t i = 0; i < n; ++i) bundles.push_back(obj<wgpu::RenderBundle>(at(a[1], i)));
        obj<wgpu::RenderPassEncoder>(a[0]).ExecuteBundles(bundles.size(), bundles.data());
        return undef();
    });
    bind(exports, "dispatchWorkgroups", [](Args& a) {
        obj<wgpu::ComputePassEncoder>(a[0]).DispatchWorkgroups(
            commandUInt(a[1]), commandUInt(a[2], 1), commandUInt(a[3], 1));
        return undef();
    });
    bind(exports, "dispatchWorkgroupsIndirect", [](Args& a) {
        obj<wgpu::ComputePassEncoder>(a[0]).DispatchWorkgroupsIndirect(obj<wgpu::Buffer>(a[1]), commandSize(a[2]));
        return undef();
    });
    bind(exports, "clearBuffer", [](Args& a) {
        obj<wgpu::CommandEncoder>(a[0]).ClearBuffer(obj<wgpu::Buffer>(a[1]), commandSize(a[2]),
                                                   commandSize(a[3], wgpu::kWholeSize));
        return undef();
    });
    bind(exports, "copyBufferToBuffer", [](Args& a) {
        const auto& src = obj<wgpu::Buffer>(a[1]);
        const bool shortForm = is<wgpu::Buffer>(a[2]);
        const auto& dst = obj<wgpu::Buffer>(shortForm ? a[2] : a[3]);
        const uint64_t srcOffset = shortForm ? 0 : commandSize(a[2]);
        const uint64_t dstOffset = shortForm ? 0 : commandSize(a[4]);
        const V requested = shortForm ? a[3] : a[5];
        uint64_t size = commandSize(requested);
        if (nil(requested)) {
            const uint64_t total = src.GetSize();
            size = srcOffset <= total ? total - srcOffset : 0;
        }
        obj<wgpu::CommandEncoder>(a[0]).CopyBufferToBuffer(src, srcOffset, dst, dstOffset, size);
        return undef();
    });
    bind(exports, "copyBufferToTexture", [](Args& a) {
        const auto src = bufferCopyInfo(a[1]);
        const auto dst = texCopy(a[2]);
        const auto size = extent(a[3]);
        obj<wgpu::CommandEncoder>(a[0]).CopyBufferToTexture(&src, &dst, &size);
        return undef();
    });
    bind(exports, "copyTextureToBuffer", [](Args& a) {
        const auto src = texCopy(a[1]);
        const auto dst = bufferCopyInfo(a[2]);
        const auto size = extent(a[3]);
        obj<wgpu::CommandEncoder>(a[0]).CopyTextureToBuffer(&src, &dst, &size);
        return undef();
    });
    bind(exports, "copyTextureToTexture", [](Args& a) {
        const auto src = texCopy(a[1]);
        const auto dst = texCopy(a[2]);
        const auto size = extent(a[3]);
        obj<wgpu::CommandEncoder>(a[0]).CopyTextureToTexture(&src, &dst, &size);
        return undef();
    });
    bind(exports, "resolveQuerySet", [](Args& a) {
        obj<wgpu::CommandEncoder>(a[0]).ResolveQuerySet(
            obj<wgpu::QuerySet>(a[1]), commandUInt(a[2]), commandUInt(a[3]), obj<wgpu::Buffer>(a[4]), commandSize(a[5]));
        return undef();
    });
    bind(exports, "writeTimestamp", [](Args& a) {
        const auto& queries = obj<wgpu::QuerySet>(a[1]);
        const uint32_t index = commandUInt(a[2]);
        if (is<wgpu::CommandEncoder>(a[0])) obj<wgpu::CommandEncoder>(a[0]).WriteTimestamp(queries, index);
        else if (is<wgpu::ComputePassEncoder>(a[0])) obj<wgpu::ComputePassEncoder>(a[0]).WriteTimestamp(queries, index);
        else obj<wgpu::RenderPassEncoder>(a[0]).WriteTimestamp(queries, index);
        return undef();
    });
    bind(exports, "beginOcclusionQuery", [](Args& a) {
        obj<wgpu::RenderPassEncoder>(a[0]).BeginOcclusionQuery(commandUInt(a[1]));
        return undef();
    });
    bind(exports, "endOcclusionQuery", [](Args& a) {
        obj<wgpu::RenderPassEncoder>(a[0]).EndOcclusionQuery();
        return undef();
    });
    bind(exports, "insertDebugMarker", [](Args& a) {
        const auto text = str(a[1]);
        withAnyEncoder(a[0], [&](const auto& encoder) {
            encoder.InsertDebugMarker(wgpu::StringView{text.data(), text.size()});
        });
        return undef();
    });
    bind(exports, "pushDebugGroup", [](Args& a) {
        const auto text = str(a[1]);
        withAnyEncoder(a[0], [&](const auto& encoder) {
            encoder.PushDebugGroup(wgpu::StringView{text.data(), text.size()});
        });
        return undef();
    });
    bind(exports, "popDebugGroup", [](Args& a) {
        withAnyEncoder(a[0], [](const auto& encoder) { encoder.PopDebugGroup(); });
        return undef();
    });
}
