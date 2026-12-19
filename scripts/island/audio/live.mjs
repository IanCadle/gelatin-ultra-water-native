import BankWorker from './bank-worker.mjs?worker&inline';
import mixerCode from './mixer.mjs?raw';
import {soundField} from './control.mjs';

const worklet=mixerCode+`
class Coast extends AudioWorkletProcessor{
  constructor(){
    super();
    this.port.onmessage=({data})=>{
      if(data.sources){
        this.mix=createMixer(data,sampleRate);
        this.port.postMessage('ready');
      }else if(this.mix)this.mix.control(data);
    };
  }
  process(inputs,outputs){
    if(this.mix)this.mix.render(outputs[0][0],outputs[0][1]);
    return true;
  }
}
registerProcessor('coast',Coast);`;

function synthesize(){
  return new Promise((resolve,reject)=>{
    const worker=new BankWorker();
    worker.onmessage=({data})=>{
      worker.terminate();
      if(data.error)reject(new Error(data.error));else resolve(data);
    };
    worker.onerror=error=>{worker.terminate();reject(error);};
  });
}
const blocked='input,textarea,select,[contenteditable="true"],[role="slider"],#tuning';
export function mountSound(canvas,standalone){
  const field=soundField();
  const lifetime=new AbortController();
  const preference='ultra-water.sound.volume';
  let volume=82,previous=82,panel,save;
  try{
    const stored=localStorage.getItem(preference);
    if(stored!==null&&/^\d{1,3}$/.test(stored))volume=Math.min(100,Number(stored));
    if(volume)previous=volume;
  }catch{/* Private previews may have storage disabled. */}
  let ctx,node,master,preparing,button,monitor,last,delay=0,muted=false,wanted=false,ready=false,disposed=false;
  let state='off',pending;
  const bind=(el,k,f)=>el.addEventListener(k,f,{capture:true,signal:lifetime.signal});
  function announce(next){
    if(next===state)return;
    state=next;
    refreshButton(button,state);
    if(panel)panel.hidden=state!=='loading'&&state!=='on';
    api.onChange?.(state);
  }
  function fail(e){
    if(disposed)return;
    console.warn('Island audio unavailable',e);
    clearTimeout(pending);
    node?.disconnect();node=null;
    ctx?.close().catch(()=>{});ctx=null;
    ready=wanted=false;preparing=null;muted=true;
    announce('unavailable');
  }
  function fade(){
    clearTimeout(pending);
    if(!ctx||!master)return;
    const active=wanted&&!document.hidden;
    master.gain.setTargetAtTime(active?volume/100:0,ctx.currentTime,.022);
    if(!active)pending=setTimeout(()=>{
      if(!wanted||document.hidden)ctx?.suspend().catch(()=>{});
    },180);
  }
  async function prepare(context){
    if(!context.audioWorklet)throw Error('AudioWorklet requires localhost or HTTPS');
    const url=URL.createObjectURL(new Blob([worklet],{type:'text/javascript'}));
    try{
      const [bank]=await Promise.all([synthesize(),context.audioWorklet.addModule(url)]);
      if(context!==ctx||disposed)return;
      node=new AudioWorkletNode(context,'coast',{numberOfInputs:0,numberOfOutputs:1,outputChannelCount:[2]});
      node.onprocessorerror=()=>fail(Error('Audio processor stopped'));
      node.connect(master);
      node.port.onmessage=e=>{
        if(e.data!=='ready'||disposed)return;
        ready=true;
        if(last)node.port.postMessage(last);
        announce(wanted?'on':'off');
        fade();
      };
      node.port.postMessage(bank,bank.sources.flatMap(({left,right})=>[left.buffer,right.buffer]));
    }finally{URL.revokeObjectURL(url);}
  }
  function enable(){
    if(disposed)return;
    wanted=true;muted=false;delay=0;
    if(volume===0)setVolume(previous);
    try{
      if(!ctx){
        ctx=new AudioContext({latencyHint:'interactive'});
        master=ctx.createGain();master.gain.value=0;master.connect(ctx.destination);
      }
      ctx.resume().catch(fail);
      announce(ready?'on':'loading');
      fade();
      preparing??=prepare(ctx).catch(fail);
    }catch(e){fail(e);}
  }
  function toggle(){
    if(!wanted)return enable();
    wanted=false;muted=true;announce('off');fade();
  }
  function persist(){
    clearTimeout(save);
    try{localStorage.setItem(preference,String(volume));}catch{}
  }
  function setVolume(value){
    if(!Number.isFinite(value))return;
    volume=Math.max(0,Math.min(100,Math.round(value)));
    if(volume)previous=volume;
    clearTimeout(save);save=setTimeout(persist,160);
    api.onVolume?.(volume);
    if(volume&&!wanted)enable();
    else fade();
  }
  function connectVolume(input,label){
    api.onVolume=v=>{
      input.value=String(v);
      input.setAttribute('aria-valuetext',v+'%');
      input.style.setProperty('--level',v+'%');
      label.textContent=v+'%';
    };
    api.onVolume(volume);
    input.oninput=()=>setVolume(input.valueAsNumber);
    input.onchange=persist;
    input.onpointerup=()=>input.blur();
  }
  function gesture(e){
    if(wanted||muted||!volume||e.defaultPrevented||e.ctrlKey||e.altKey||e.metaKey)return;
    if(e.type==='keydown'&&!/^(Key[WASDQEJP]|Space)$/.test(e.code))return;
    if(e.code==='Space'&&e.target.closest?.('button,a'))return;
    if(e.target.closest?.(blocked))return;
    enable();
  }
  function shortcut(e){
    if(e.code!=='KeyM'||e.altKey||e.metaKey||e.ctrlKey||
       (e.target.type!=='range'&&e.target.closest?.(blocked)))return;
    e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)toggle();
  }
  function frame(dt,time,cam,wet,water,boat,playing){
    if(!wanted||!ready||document.hidden)return;
    delay-=dt;
    if(delay>0&&last&&!!last[45]===wet&&!!last[49]===playing&&Math.abs(time-last[48])<.1)return;
    delay=1/40;
    last=field.sample(time,cam.eye,cam.forward,wet,water,boat,playing);
    node.port.postMessage(last);
  }
  // Only the QA monitor requests a tap. The ordinary graph ends at master.
  function meter(){
    if(!ctx||!ready)return null;
    if(!monitor){monitor=ctx.createAnalyser();monitor.fftSize=2048;master.connect(monitor);}
    return monitor;
  }
  function dispose(){
    disposed=true;lifetime.abort();clearTimeout(pending);clearTimeout(save);button?.remove();panel?.remove();
    node?.disconnect();ctx?.close().catch(()=>{});ctx=null;last=null;
  }
  const api={frame,toggle,gesture,shortcut,dispose,meter,connectVolume,setVolume,get volume(){return volume;},get state(){return state;},
    get levels(){return last;},get running(){return ctx?.state==='running';}};
  bind(window,'pointerdown',e=>{if(e.target===canvas)gesture(e);});
  bind(window,'keydown',shortcut);bind(window,'keydown',gesture);
  bind(document,'visibilitychange',()=>{
    if(wanted&&!document.hidden)ctx?.resume().catch(fail);
    fade();
  });
  bind(window,'pagehide',e=>{if(!e.persisted)dispose();});
  if(standalone){
    const track=document.getElementById('track');
    if(track){
      button=document.createElement('button');button.type='button';button.className='icon';
      button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9H7L12 5V19L7 15H3Z"/><path class="signal" d="M16 8Q20 12 16 16M19 5Q26 12 19 19"/><path class="cross" d="M16 9L22 15M16 15L22 9"/></svg>';
      const row=document.createElement('div');row.style.cssText='position:relative;flex-shrink:0';
      panel=document.createElement('div');panel.hidden=true;
      panel.style.cssText='position:absolute;right:0;top:calc(100% + 7px);background:#07191ff2;padding:9px 12px;border:1px solid #fff2;border-radius:12px;z-index:5';
      panel.innerHTML='<label style="display:flex;align-items:center;gap:8px;color:white;font:600 12px system-ui"><input type="range" min="0" max="100" step="1" aria-label="Island volume" style="width:112px;accent-color:#a5f5dc;cursor:pointer"><span style="min-width:34px;text-align:right"></span></label>';
      row.append(button,panel);track.before(row);refreshButton(button,state);
      connectVolume(panel.querySelector('input'),panel.querySelector('span'));
      button.onclick=()=>{toggle();button.blur();};
    }
  }
  return api;
}
function refreshButton(button,state){
  if(!button)return;
  const active=state==='loading'||state==='on';
  button.setAttribute('aria-pressed',String(active));
  button.setAttribute('aria-keyshortcuts','M');
  button.title=state==='loading'?'Preparing sound':active?'Mute island (M)':'Enable island sound (M)';
  button.setAttribute('aria-label',button.title);
  button.querySelector('.signal').style.display=active?'':'none';
  button.querySelector('.cross').style.display=active?'none':'';
}
