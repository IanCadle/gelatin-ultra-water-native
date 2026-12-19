// The loading screen needs a chance to paint and accept input before each
// expensive stage. A promise resolved inside rAF runs before that paint.
export function yieldIslandBoot(){
  if(typeof globalThis.scheduler?.yield==='function')return globalThis.scheduler.yield();
  return new Promise(resolve=>setTimeout(resolve,0));
}

// Pipelines start in parallel with the shore worker. Only claim progress for
// actual completions, including jobs that finished while building terrain.
export function watchIslandPipelines(progress,show){
  if(!progress.total)return;
  function update(done,total){
    show(60+Math.floor(16*done/total),'Preparing graphics · '+done+' / '+total);
  }
  progress.onChange=update;
  update(progress.done,progress.total);
}

export function transform(source,id){
  if(id!=='main.js')return source;
  let code=source.replaceAll('\r\n','\n');
  function edit(from,to){
    if(code.split(from).length!==2)throw Error('Check island startup near '+from);
    code=code.replace(from,()=>to);
  }
  const setter='function setBootProgress(';
  edit(setter,yieldIslandBoot.toString()+'\n'+watchIslandPipelines.toString()+'\n'+setter);
  edit('return new Promise(resolve => requestAnimationFrame(() => resolve()));',
       'return new Promise(resolve => requestAnimationFrame(() => resolve(yieldIslandBoot())));');
  const photo='const photoFoam = globalThis.__uploadPhoto(device,mipgen);';
  edit(photo,"await setBootProgress(22, 'Unpacking island materials…', true);\n"+photo);
  const sky='const sky = new SkySystem(';
  edit(sky,"if(showBootPaint)await yieldIslandBoot();\n"+sky);
  const cave='const grotto = await createGrotto(';
  edit(cave,"await setBootProgress(54, 'Building the sea cave…', true);\n"+cave);
  edit("setBootProgress(68, 'Building surf, reef & post-FX",
       "setBootProgress(58, 'Building surf, reef & post-FX");
  const wait='const waterCompileError=await oceanPipelines.ready;';
  edit(wait,'if(showBootPaint)watchIslandPipelines(pipelineProgress,setBootProgress);\n'+wait+
    '\nif(waterCompileError)pipelineProgress.onChange=null;');
  const land='const landCompileError=await landPipelines.ready;';
  edit(land,land+'\npipelineProgress.onChange=null;');
  const submit='await viewer.setScene(emptyScene);';
  edit(submit,"await setBootProgress(77, 'Preparing the first views…', true);\n"+submit);
  const retire='await retireFrame(timer.submitted(),sprayReadback);';
  edit(retire,retire+"\n  if(showBootPaint)await yieldIslandBoot();");
  const grotto='await retireFrame(timer.submitted(),caveReadback);';
  edit(grotto,grotto+"\n  if(showBootPaint)await yieldIslandBoot();");
  return code;
}
