// Browser verifier only. The renderer normally discards its transparent
// depth after the final spray draw. Preserve it for this one readback, with
// the same format, load op, depth test, shaders and MSAA resolve as playback.
export function prepareDepthReadback(app) {
  const {device,_rt:rt}=app.renderer;
  const {td,tdv,od}=rt;
  if(!td||!od||[td,od].some(t=>t.format!=='depth32float'||t.width!==1920||t.height!==1080||t.sampleCount!==1))
    throw Error('Expected resolved opaque and transparent depth');
  const extent=[1920,1080],bytesPerRow=1920*4,size=bytesPerRow*1080;
  const buffered=device.createTexture({size:extent,format:td.format,usage:td.usage|GPUTextureUsage.COPY_SRC});
  const original=device.createCommandEncoder;
  let stores=0;
  rt.td=buffered;
  rt.tdv=buffered.createView();
  device.createCommandEncoder=function(...args){
    const encoder=original.apply(this,args),start=encoder.beginRenderPass;
    encoder.beginRenderPass=function(desc){
      if(desc.depthStencilAttachment?.view===rt.tdv&&!desc.depthStencilAttachment.depthReadOnly){
        stores++;
        return start.call(this,{...desc,depthStencilAttachment:{...desc.depthStencilAttachment,depthStoreOp:'store'}});
      }
      return start.call(this,desc);
    };
    return encoder;
  };
  return async function read(post,file){
    device.createCommandEncoder=original;
    rt.td=td;rt.tdv=tdv;
    try{
      if(stores!==1)throw Error('Missing or duplicate transparent render pass '+stores);
      for(const [kind,texture] of [['opaque',od],['surface',buffered]]){
        const buffer=device.createBuffer({size,usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.MAP_READ});
        try{
          const enc=device.createCommandEncoder();
          enc.copyTextureToBuffer({texture,aspect:'depth-only'},{buffer,bytesPerRow},extent);
          device.queue.submit([enc.finish()]);
          await buffer.mapAsync(GPUMapMode.READ);
          const payload=new Blob([buffer.getMappedRange()]);
          buffer.unmap();
          await post(file+'.'+kind,payload);
        }finally{buffer.destroy();}
      }
    }finally{buffered.destroy();}
  };
}
