// The pinned Dawn Windows archive uses six newer STL accelerator symbols.
// VS 2022 v143 lacks them. Use its scalar implementations with the same ABI.
#define _USE_STD_VECTOR_ALGORITHMS 0
#include <algorithm>
#include <cstdint>
extern "C" {
void __stdcall __std_rotate(void* first, void* mid, void* last) noexcept {
    std::rotate(static_cast<char*>(first), static_cast<char*>(mid), static_cast<char*>(last));
}
const void* __stdcall __std_min_element_4u(const void* first, const void* last) noexcept {
    return std::min_element(static_cast<const uint32_t*>(first), static_cast<const uint32_t*>(last));
}
const void* __stdcall __std_min_element_8u(const void* first, const void* last) noexcept {
    return std::min_element(static_cast<const uint64_t*>(first), static_cast<const uint64_t*>(last));
}
const void* __stdcall __std_max_element_4u(const void* first, const void* last) noexcept {
    return std::max_element(static_cast<const uint32_t*>(first), static_cast<const uint32_t*>(last));
}
void* __stdcall __std_unique_4(void* first, void* last) noexcept {
    return std::unique(static_cast<uint32_t*>(first), static_cast<uint32_t*>(last));
}
void* __stdcall __std_unique_8(void* first, void* last) noexcept {
    return std::unique(static_cast<uint64_t*>(first), static_cast<uint64_t*>(last));
}
}
