// WebGPU consumes each pass dictionary synchronously at begin*Pass. Keep
// attachments with their target instead of allocating fresh dictionaries,
// arrays and clear colours each frame. The timer ring still advances per pass.
export function transform(source,id){
  if(!['main.js','engine/PostFX.js','engine/PlanarReflection.js','water/Caustics.js','scene/floaterShadow.js'].includes(id))return source;
  let code=source.replaceAll('\r\n','\n');
  function edit(from,to){
    if(code.split(from).length!==2)throw Error('Check web pass in '+id+' near '+from);
    code=code.replace(from,()=>to);
  }
  function render(label,owner,count=1){
    const pattern=/^( *)const pass = encoder\.beginRenderPass\(\{\n +timestampWrites: (timer\??\.writes\('(\w+)'\)),\n([\s\S]*?)^\1\}\);/gm;
    let found=0;
    code=code.replace(pattern,(full,indent,stamp,name,attachments)=>{
      if(name!==label)return full;
      found++;
      const lines=['const passDesc = '+owner+' ??= {',
        '  timestampWrites: undefined,',attachments.slice(indent.length,-1),'};',
        'passDesc.timestampWrites = '+stamp+';'];
      if(label==='composite')lines.push('passDesc.colorAttachments[0].view = swapView;');
      lines.push('const pass = encoder.beginRenderPass(passDesc);');
      // The swapchain supplies a new texture every frame.
      if(label==='composite')lines.push('passDesc.colorAttachments[0].view = null;');
      return indent+lines.join('\n'+indent);
    });
    if(found!==count)throw Error('Check web render pass '+label+' in '+id);
  }
  if(id==='main.js'){
    const frame='function registerFrameGraphPasses(msaaCount) {';
    edit(frame,frame+'\n  let compositeDesc;\n  const oceanDesc = {}, mipsDesc = {};');
    for(const name of ['ocean','mips']){
      const stamp="timer.writes('"+name+"')";
      edit('const cp = encoder.beginComputePass({ timestampWrites: '+stamp+' });',
        name+'Desc.timestampWrites = '+stamp+';\n      const cp = encoder.beginComputePass('+name+'Desc);');
    }
    render('composite','compositeDesc');
  }
  if(id==='engine/PostFX.js'){
    edit("const pass = encoder.beginComputePass({ timestampWrites: timer?.writes('post') });",
      "const postDesc = this._postDesc ??= {};\n    postDesc.timestampWrites = timer?.writes('post');\n    const pass = encoder.beginComputePass(postDesc);");
  }
  if(id==='engine/PlanarReflection.js'){
    edit('_releaseTargets() {','_releaseTargets() {\n    this._reflectionDesc = null;');
    render('reflection','this._reflectionDesc');
  }
  if(id==='water/Caustics.js'){
    // The clear colour changes at sunset. Keep a descriptor for each state
    // on each near/deep target, so resolve views never cross between bands.
    const clear='up ? { r: 0, g: 0, b: 0, a: 1 } : { r: 1, g: 1, b: 1, a: 1 }';
    edit('    const clearVal = '+clear+';\n','');
    edit('clearValue: clearVal,','clearValue: '+clear+',');
    render('caustics',"t[up ? '_litPass' : '_neutralPass']");
  }
  if(id==='scene/floaterShadow.js'){
    render('sunShadow','this._sunDesc');
    render('floaterShadow','this._floatDesc',2);
  }
  return code;
}
