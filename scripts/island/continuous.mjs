// Observe the normal desktop animation loop, with no fixed timestep,
// benchmark driver or per-frame GPU fences. Keep the route cuts in the
// sample. Use an empty frame in the same tab as a scheduling control.
export async function continuous(w,holder,note,views,count){
  const app=w.app,queue=app.renderer.device.queue,submit=queue.submit;
  let submitted=0,lastSubmit=0;
  const focused=()=>document.visibilityState==='visible'&&document.hasFocus();
  const segments=[];
  async function measure(win,view,n){
    const rows=[];
    const frame=()=>new Promise(resolve=>win.requestAnimationFrame(resolve));
    const idle=view==='Idle';
    if(!focused())throw Error('Keep this tab visible and focused');
    await note(idle?'Idle control · '+n+' intervals':'Live playback · '+view+' · '+n+' intervals');
    // Take one boundary reading so every interval has two timestamps.
    let stamp=await frame(),arrival=win.performance.now(),start=submitted,prior=lastSubmit;
    if(!idle&&app.view!==view)app.setView(view);
    for(let i=0;i<n;i++){
      const next=await frame(),entered=win.performance.now();
      rows.push([next-stamp,entered-arrival,idle?null:lastSubmit-prior]);
      stamp=next;arrival=entered;prior=lastSubmit;
    }
    const {width,height}=idle?{}:app.viewer.canvas;
    segments.push({view,rows,submissions:submitted-start,width,height,
      quality:idle?null:{...app.quality},missed:idle?0:app.query.missed,
      mapFailures:idle?0:app.query.mapFailures});
    if(!idle&&app.view!==view)throw Error('Unexpected camera '+app.view);
  }
  queue.submit=function(...args){
    lastSubmit=w.performance.now();submitted++;
    return submit.apply(this,args);
  };
  try {
    const deadline=performance.now()+60000;
    while(submitted<60){
      if(performance.now()>deadline)throw Error('No live animation loop');
      await new Promise(r=>w.requestAnimationFrame(r));
    }
    for(const view of views)await measure(w,view,count);
  } finally {queue.submit=submit;}
  const idle=document.createElement('iframe');
  const frame=holder.firstElementChild;
  idle.width=frame.width;idle.height=frame.height;idle.style.transform=frame.style.transform;
  holder.replaceChildren(idle);
  await measure(idle.contentWindow,'Idle',count*views.length);
  return {segments,focused:focused()};
}
