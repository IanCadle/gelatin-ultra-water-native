#pragma once
#include <node_api.h>
#include <webgpu/webgpu_cpp.h>
#include <array>
#include <string>
#include <span>
#include <stdexcept>
#include <vector>
#include <cmath>
#include <cstdint>
#include <memory>
#include <algorithm>
#include <typeinfo>

using V = napi_value;
// One V8 isolate owns all WebGPU objects. Dawn callback threads must never
// touch this environment. See the completion queue in host.cpp.
extern napi_env env;
inline void check(napi_status status) {
    if (status != napi_ok) throw std::runtime_error("Invalid argument to native WebGPU binding ("+std::to_string(status)+")");
}
inline V undef(){ V v; check(napi_get_undefined(env,&v)); return v; }
inline V object(){ V v; check(napi_create_object(env,&v)); return v; }
inline V number(double n){ V v; check(napi_create_double(env,n,&v)); return v; }
inline V flag(bool n){ V v; check(napi_get_boolean(env,n,&v)); return v; }
inline V string(const std::string& s){ V v; check(napi_create_string_utf8(env,s.data(),s.size(),&v)); return v; }
inline V arrayOf(uint32_t n){ V v; check(napi_create_array_with_length(env,n,&v)); return v; }
inline napi_valuetype typeOf(V v){ if (!v) return napi_undefined; napi_valuetype t; check(napi_typeof(env,v,&t)); return t; }
inline bool nil(V v){ auto t=typeOf(v); return t==napi_null||t==napi_undefined; }
inline void set(V v,const char* name,V value){ check(napi_set_named_property(env,v,name,value)); }
inline void put(V v,uint32_t i,V value){ check(napi_set_element(env,v,i,value)); }
inline V get(V v,const char* name){ if(nil(v)) return nullptr; V out; check(napi_get_named_property(env,v,name,&out)); return out; }
inline V at(V v,uint32_t i){ if(nil(v)) return nullptr; V out; check(napi_get_element(env,v,i,&out)); return out; }
inline bool array(V v){ bool b=false; if(v) check(napi_is_array(env,v,&b)); return b; }
inline double num(V v,double def=0){
    if(!v) return def;
    double n;
    if(napi_get_value_double(env,v,&n)==napi_ok) return n;
    if(nil(v)) return def;
    V coerced; check(napi_coerce_to_number(env,v,&coerced)); check(napi_get_value_double(env,coerced,&n)); return n;
}
inline uint32_t len(V v){ if(nil(v))return 0; return static_cast<uint32_t>(num(get(v,"length"))); }
inline V keys(V v){ V a; check(napi_get_property_names(env,v,&a)); return a; }
inline bool boolean(V v,bool def=false){
    if(nil(v)) return def; bool b; V c; check(napi_coerce_to_bool(env,v,&c)); check(napi_get_value_bool(env,c,&b)); return b;
}
inline std::string str(V v,const char* def=""){
    if(nil(v)) return def;
    V s=v; if(typeOf(s)!=napi_string) check(napi_coerce_to_string(env,v,&s));
    size_t n=0; check(napi_get_value_string_utf8(env,s,nullptr,0,&n));
    std::string out(n,'\0'); check(napi_get_value_string_utf8(env,s,out.data(),n+1,&n)); return out;
}
inline std::span<uint8_t> bytes(V v) {
    void* p=nullptr; size_t length=0; bool yes=false;
    check(napi_is_typedarray(env,v,&yes));
    if(yes) {
        check(napi_get_typedarray_info(env,v,nullptr,nullptr,&p,nullptr,nullptr));
        length=static_cast<size_t>(num(get(v,"byteLength")));
    } else {
        check(napi_is_dataview(env,v,&yes));
        if(yes) check(napi_get_dataview_info(env,v,&length,&p,nullptr,nullptr));
        else check(napi_get_arraybuffer_info(env,v,&p,&length));
    }
    return {static_cast<uint8_t*>(p),length};
}
struct Args {
    V argv[16]{}; size_t n=16;
    V operator[](size_t i) const { return i<n?argv[i]:nullptr; }
    size_t size() const { return n; }
};
using Handler=V(*)(Args&);
void bind(V exports,const char* name,Handler fn);

// The only external values created by this add-on are typed Dawn handles.
// Each handle owns a native reference until its JS wrapper is collected.
struct BaseHandle { virtual ~BaseHandle() = default; };
template<class T> struct Box final : BaseHandle { T ref; explicit Box(T v):ref(std::move(v)){} };
template<class T> V handle(T value) {
    if(!value) throw std::runtime_error("Dawn returned an empty GPU handle");
    auto box=std::make_unique<Box<T>>(std::move(value)); V v;
    check(napi_create_external(env,box.get(),[](napi_env,void* p,void*){delete static_cast<BaseHandle*>(p);},nullptr,&v));
    box.release();
    return v;
}
inline BaseHandle* unbox(V v) {
    if(!v)return nullptr;
    if(typeOf(v)==napi_object) v=get(v,"__gpu");
    void* p=nullptr;
    if(!v||napi_get_value_external(env,v,&p)!=napi_ok)return nullptr;
    return static_cast<BaseHandle*>(p);
}
template<class T> bool is(V v){return dynamic_cast<Box<T>*>(unbox(v))!=nullptr;}
template<class T> T& obj(V v){
    auto* b=dynamic_cast<Box<T>*>(unbox(v));
    if(!b) throw std::runtime_error(std::string("Expected ")+typeid(T).name());
    return b->ref;
}

wgpu::TextureFormat format(V);
wgpu::CompareFunction compare(V);
wgpu::TextureAspect aspect(V);
wgpu::Extent3D extent(V);
wgpu::Origin3D origin(V);
wgpu::TexelCopyTextureInfo texCopy(V);
wgpu::TexelCopyBufferLayout layout(V);
void installResources(V);
void installCommands(V);
void installPipelines(V);
