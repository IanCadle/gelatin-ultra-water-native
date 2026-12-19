#include "common.h"

#include <cmath>
#include <cstdint>
#include <stdexcept>
#include <string>
#include <string_view>
#include <vector>

namespace {

// Reject out-of-range numbers before converting them to unsigned sizes or
// using them as offsets into memory owned by the JS caller.
uint64_t unsignedSize(V value, const char* field, uint64_t limit = 9007199254740991ULL,
                      uint64_t fallback = 0) {
    const double n = num(value, static_cast<double>(fallback));
    if (!(n >= 0 && n <= static_cast<double>(limit)) || n != std::trunc(n))
        throw std::runtime_error(std::string("Invalid WebGPU ") + field);
    return static_cast<uint64_t>(n);
}

uint32_t field32(V desc, const char* name, uint32_t fallback = 0) {
    return static_cast<uint32_t>(unsignedSize(get(desc, name), name, UINT32_MAX, fallback));
}

wgpu::TextureDimension resourceDimension(V value) {
    const auto s = str(value, "2d");
    if (s == "2d") return wgpu::TextureDimension::e2D;
    if (s == "1d") return wgpu::TextureDimension::e1D;
    if (s == "3d") return wgpu::TextureDimension::e3D;
    throw std::runtime_error("Invalid texture dimension: " + s);
}

wgpu::TextureViewDimension resourceViewDimension(V value) {
    if (nil(value)) return wgpu::TextureViewDimension::Undefined;
    const auto s = str(value);
    if (s == "2d") return wgpu::TextureViewDimension::e2D;
    if (s == "2d-array") return wgpu::TextureViewDimension::e2DArray;
    if (s == "cube") return wgpu::TextureViewDimension::Cube;
    if (s == "cube-array") return wgpu::TextureViewDimension::CubeArray;
    if (s == "1d") return wgpu::TextureViewDimension::e1D;
    if (s == "3d") return wgpu::TextureViewDimension::e3D;
    throw std::runtime_error("Invalid texture view dimension: " + s);
}

wgpu::AddressMode samplerAddress(V value) {
    const auto s = str(value, "clamp-to-edge");
    if (s == "clamp-to-edge") return wgpu::AddressMode::ClampToEdge;
    if (s == "repeat") return wgpu::AddressMode::Repeat;
    if (s == "mirror-repeat") return wgpu::AddressMode::MirrorRepeat;
    throw std::runtime_error("Invalid sampler address mode: " + s);
}

template<class Mode>
Mode samplerFilter(V value) {
    const auto s = str(value, "nearest");
    if (s == "nearest") return Mode::Nearest;
    if (s == "linear") return Mode::Linear;
    throw std::runtime_error("Invalid sampler filter: " + s);
}

// writeBuffer's optional range is in typed-array elements. ArrayBuffer and
// DataView use bytes. bytes() already accounts for a view's own byteOffset.
size_t sourceLength(V source, size_t byteLength) {
    bool typed = false;
    if (napi_is_typedarray(env, source, &typed) != napi_ok)
        throw std::runtime_error("Invalid writeBuffer source");
    if (!typed) return byteLength;
    size_t elements = 0;
    if (napi_get_typedarray_info(env, source, nullptr, &elements, nullptr, nullptr, nullptr) != napi_ok)
        throw std::runtime_error("Cannot read writeBuffer source length");
    return elements;
}

} // namespace

void installResources(napi_value exports) {
    bind(exports, "createBuffer", [](Args& a) {
        const V desc = a[1];
        const auto label = str(get(desc, "label"));
        wgpu::BufferDescriptor d{};
        d.label = std::string_view(label);
        d.size = unsignedSize(get(desc, "size"), "buffer size");
        d.usage = static_cast<wgpu::BufferUsage>(field32(desc, "usage"));
        d.mappedAtCreation = boolean(get(desc, "mappedAtCreation"));
        return handle(obj<wgpu::Device>(a[0]).CreateBuffer(&d));
    });

    bind(exports, "createTexture", [](Args& a) {
        const V desc = a[1];
        const auto label = str(get(desc, "label"));
        wgpu::TextureDescriptor d{};
        d.label = std::string_view(label);
        d.size = extent(get(desc, "size"));
        d.format = format(get(desc, "format"));
        d.usage = static_cast<wgpu::TextureUsage>(field32(desc, "usage"));
        d.dimension = resourceDimension(get(desc, "dimension"));
        d.mipLevelCount = field32(desc, "mipLevelCount", 1);
        d.sampleCount = field32(desc, "sampleCount", 1);
        std::vector<wgpu::TextureFormat> formats;
        if (V views = get(desc, "viewFormats"); !nil(views)) {
            const auto count = len(views);
            formats.reserve(count);
            for (uint32_t i = 0; i < count; ++i) formats.push_back(format(at(views, i)));
            d.viewFormatCount = formats.size();
            d.viewFormats = formats.data();
        }
        return handle(obj<wgpu::Device>(a[0]).CreateTexture(&d));
    });

    bind(exports, "createView", [](Args& a) {
        auto& texture = obj<wgpu::Texture>(a[0]);
        const V desc = a[1];
        if (nil(desc)) return handle(texture.CreateView());
        const auto label = str(get(desc, "label"));
        wgpu::TextureViewDescriptor d{};
        d.label = std::string_view(label);
        if (V f = get(desc, "format"); !nil(f)) d.format = format(f);
        d.dimension = resourceViewDimension(get(desc, "dimension"));
        d.baseMipLevel = field32(desc, "baseMipLevel");
        d.mipLevelCount = field32(desc, "mipLevelCount", wgpu::kMipLevelCountUndefined);
        d.baseArrayLayer = field32(desc, "baseArrayLayer");
        d.arrayLayerCount = field32(desc, "arrayLayerCount", wgpu::kArrayLayerCountUndefined);
        if (V v = get(desc, "aspect"); !nil(v)) d.aspect = aspect(v);
        d.usage = static_cast<wgpu::TextureUsage>(field32(desc, "usage"));
        return handle(texture.CreateView(&d));
    });

    bind(exports, "createSampler", [](Args& a) {
        auto& device = obj<wgpu::Device>(a[0]);
        const V desc = a[1];
        if (nil(desc)) return handle(device.CreateSampler());
        const auto label = str(get(desc, "label"));
        wgpu::SamplerDescriptor d{};
        d.label = std::string_view(label);
        d.addressModeU = samplerAddress(get(desc, "addressModeU"));
        d.addressModeV = samplerAddress(get(desc, "addressModeV"));
        d.addressModeW = samplerAddress(get(desc, "addressModeW"));
        d.magFilter = samplerFilter<wgpu::FilterMode>(get(desc, "magFilter"));
        d.minFilter = samplerFilter<wgpu::FilterMode>(get(desc, "minFilter"));
        d.mipmapFilter = samplerFilter<wgpu::MipmapFilterMode>(get(desc, "mipmapFilter"));
        d.lodMinClamp = static_cast<float>(num(get(desc, "lodMinClamp"), 0));
        d.lodMaxClamp = static_cast<float>(num(get(desc, "lodMaxClamp"), 32));
        if (V v = get(desc, "compare"); !nil(v)) d.compare = compare(v);
        d.maxAnisotropy = static_cast<uint16_t>(
            unsignedSize(get(desc, "maxAnisotropy"), "maxAnisotropy", UINT16_MAX, 1));
        return handle(device.CreateSampler(&d));
    });

    bind(exports, "createQuerySet", [](Args& a) {
        const V desc = a[1];
        const auto label = str(get(desc, "label"));
        wgpu::QuerySetDescriptor d{};
        d.label = std::string_view(label);
        const auto type = str(get(desc, "type"));
        if (type == "timestamp") d.type = wgpu::QueryType::Timestamp;
        else if (type == "occlusion") d.type = wgpu::QueryType::Occlusion;
        else throw std::runtime_error("Invalid query type: " + type);
        d.count = field32(desc, "count");
        return handle(obj<wgpu::Device>(a[0]).CreateQuerySet(&d));
    });

    bind(exports, "destroy", [](Args& a) {
        if (is<wgpu::Buffer>(a[0])) obj<wgpu::Buffer>(a[0]).Destroy();
        else if (is<wgpu::Texture>(a[0])) obj<wgpu::Texture>(a[0]).Destroy();
        else if (is<wgpu::QuerySet>(a[0])) obj<wgpu::QuerySet>(a[0]).Destroy();
        else throw std::runtime_error("Expected a buffer, texture or query set");
        return undef();
    });

    bind(exports, "writeBuffer", [](Args& a) {
        auto& queue = obj<wgpu::Queue>(a[0]);
        auto& buffer = obj<wgpu::Buffer>(a[1]);
        const auto destination = unsignedSize(a[2], "bufferOffset");
        auto data = bytes(a[3]);
        if (!nil(a[4]) || !nil(a[5])) {
            const size_t count = sourceLength(a[3], data.size());
            const size_t stride = count ? data.size() / count : 1;
            const size_t first = static_cast<size_t>(unsignedSize(a[4], "dataOffset", count));
            const size_t size = static_cast<size_t>(unsignedSize(a[5], "write size", count - first, count - first));
            data = data.subspan(first * stride, size * stride);
        }
        if (data.size() % 4) throw std::runtime_error("writeBuffer size must be a multiple of four bytes");
        queue.WriteBuffer(buffer, destination, data.data(), data.size());
        return undef();
    });

    bind(exports, "writeTexture", [](Args& a) {
        auto& queue = obj<wgpu::Queue>(a[0]);
        const auto destination = texCopy(a[1]);
        const auto source = layout(a[3]);
        const auto size = extent(a[4]);
        // Unlike writeBuffer, the layout offset and row stride are always
        // byte counts relative to the supplied view, including for uint16.
        const auto data = bytes(a[2]);
        queue.WriteTexture(&destination, data.data(), data.size(), &source, &size);
        return undef();
    });
}
