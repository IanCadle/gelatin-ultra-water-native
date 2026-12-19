// Run the local HTML's unmodified ES module on the player's Dawn device.
// This tests render code and uploaded data. It cannot test a browser UI,
// worker launch, Chromium's GPU process, or on-screen presentation timing.
import {readFileSync, writeFileSync, mkdirSync, unlinkSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import {join, resolve} from 'node:path';
import assert from 'node:assert/strict';
import {installScene} from '../scene.mjs';

// Small DOM for lil-gui and the loading overlay. Every WebGPU call goes
// through the actual player, including pipeline compilation and readback.
function installControls(scene, plates) {
  const {document,window} = globalThis;
  const {canvas} = scene;
  const noop = () => {};
  class Element extends EventTarget {
    constructor(tag='div') {
      super();
      this.tagName = this.nodeName = tag.toUpperCase();
      this.nodeType = 1;
      this.ownerDocument = document;
      this.style = {setProperty:noop,removeProperty:noop};
      this.children = [];
      this.classList = {add:noop,remove:noop,toggle:noop,contains:()=>false};
      this.dataset = {};
      this.options = [];
      this.hidden = false;
      this.attributes = {};
      this.value = '';
    }
    append(...nodes) { for (const node of nodes) this.appendChild(node); }
    appendChild(node) {
      if (typeof node==='string') node=document.createTextNode(node);
      this.children.push(node);
      node.parentNode=node.parentElement=this;
      return node;
    }
    prepend(...nodes) { this.children.unshift(...nodes); }
    insertBefore(node) { return this.appendChild(node); }
    removeChild(node) { this.children=this.children.filter(n=>n!==node); return node; }
    remove() { this.parentNode?.removeChild(this); }
    set textContent(value) {
      this.text=value;
      if (this.id==='phase'||this.tagName==='PRE') console.log(value);
    }
    get textContent() { return this.text??''; }
    replaceChildren(...nodes) { this.children=[]; this.append(...nodes); }
    setAttribute(k,v) { this.attributes[k]=v; }
    getAttribute(k) { return this.attributes[k]??null; }
    hasAttribute(k) { return k in this.attributes; }
    removeAttribute(k) { delete this.attributes[k]; }
    getBoundingClientRect() { return {x:0,y:0,top:0,left:0,width:window.innerWidth,height:window.innerHeight}; }
    getContext(k) { return k==='2d'?new Proxy({},{get:(t,k)=>t[k]??noop}):null; }
    get clientWidth() { return window.innerWidth; }
    get clientHeight() { return window.innerHeight; }
    get firstChild() { return this.children[0]??null; }
    get lastChild() { return this.children.at(-1)??null; }
    querySelector() { return new Element(); }
    querySelectorAll() { return []; }
    focus() {}
    blur() {}
    contains() { return false; }
  }
  const ids=new Map();
  const globals = {
    HTMLElement:Element,Element,Node:Element,HTMLCanvasElement:class extends Element{},devicePixelRatio:1,
    matchMedia:()=>({matches:false,addEventListener:noop,addListener:noop}),
    getComputedStyle:()=>({getPropertyValue:()=>'',position:'relative'}),
    ResizeObserver:class { observe(){} disconnect(){} unobserve(){} },
    innerWidth:window.innerWidth,innerHeight:window.innerHeight,
  };
  Object.assign(globalThis,globals);
  Object.assign(window,globals,{URL,Blob,performance});
  Object.assign(canvas,{style:{},classList:new Element().classList,nodeName:'CANVAS',nodeType:1,
    setAttribute:noop,removeAttribute:noop,focus:noop,attributes:{},children:[],dataset:{}});
  Object.setPrototypeOf(canvas,globals.HTMLCanvasElement.prototype);
  Object.assign(document,{
    head:new Element('head'),body:new Element('body'),documentElement:new Element('html'),readyState:'complete',
    createElement:t=>t==='canvas'?canvas:new Element(t),
    createElementNS:(_,t)=>new Element(t),
    createTextNode:text=>Object.assign(new Element(),{textContent:text}),
    querySelector:()=>null,querySelectorAll:()=>[],
    getElementById(id) {
      if(!ids.has(id)) ids.set(id,Object.assign(new Element(id==='pGraph'?'canvas':'div'),{id}));
      return ids.get(id);
    },
  });
  document.getElementById('water-materials').textContent=plates;
}

const build = resolve('.vite/native-build');
const html = readFileSync('preview/Ultra-Water.html','utf8');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const module = html.match(/<script type="module">([\s\S]+?)<\/script>/)?.[1];
const materials = html.match(/id="water-materials">([\w+/=]+)<\/script>/)?.[1];
assert.ok(module && materials, 'Expected a self-contained Photo build');
const folder = resolve('native/dist/PhotoReview');
const output = join(folder,'Web','Dawn');
mkdirSync(output,{recursive:true});
const name = 'web-host-'+randomUUID();
const gpu = readFileSync('native/webgpu.mjs','utf8').replace('export function installGpu','function installGpu');
let player = readFileSync('native/player.cjs','utf8');
function edit(a,b) {
  assert.equal(player.split(a).length,2,a);
  player=player.replace(a,()=>b);
}
edit('const host = { width',`if (process.env.TEST_MOBILE==='1') {
    query.delete('desktop'); query.set('mobile','1'); query.set('memoryCheck','1');
  }
  const host = { width`);
edit('await bootWater();',`
  installControls(scene, fs.readFileSync(path.join(__dirname,'${name}.base64'),'utf8'));
  await import('./${name}.mjs');
  if (process.env.TEST_MOBILE==='1') { running=false; return; }`);
// The HTML leaves MessageChannels alive after all readbacks. Exit only
// once the synchronous writes have finished and stdout has been flushed.
edit('main().catch(', 'main().then(()=>process.stdout.write("",()=>process.exit(0))).catch(');
const src = [gpu,installScene.toString(),installControls.toString(),player].join('\n');
const file = ext=>join(build,name+'.'+ext);
function run(mobile, args) {
  const result=spawnSync(join(build,'node.exe'),[file('cjs'),...args],{
    windowsHide:true,timeout:240000,encoding:'utf8',env:{...process.env,TEST_MOBILE:mobile?'1':'0'},
  });
  if(result.error) throw result.error;
  if(result.status!==0) throw Error(result.stdout.slice(-500)+'\n'+result.stderr.slice(-1800));
  if(/validation error|device lost/i.test(result.stderr)) throw Error(result.stderr.slice(-1400));
  console.log(result.stdout.trim().split(/\r?\n/).slice(-3).join('\n'));
  return result.stdout;
}
const read = (path)=>JSON.parse(readFileSync(join(path,'captures.json'),'utf8'));
const saved=[];
try {
  for(const [ext,data] of [['mjs',module],['base64',materials],['cjs',src]]) {
    writeFileSync(file(ext),data,{flag:'wx'});
    saved.push(file(ext));
  }
  const native = read(join(folder,'DirectX'));
  const args = ['--backend',native.backend];
  run(false,[...args,'--review','--out',output]);
  const web = read(output);
  assert.deepEqual(web.adapter,native.adapter);
  assert.equal(web.shots.length,25);
  const results=[];
  for (const shot of web.shots) {
    const match = native.shots.find(s=>s.file===shot.file);
    assert.ok(match && /^[a-z0-9-]+\.png$/.test(shot.file));
    const sameCamera = ['view','elapsed','eye','forward','triangles','width','height','quality'].every(
      key=>JSON.stringify(shot[key])===JSON.stringify(match[key]));
    assert.equal(shot.missed+shot.mapFailures+match.missed+match.mapFailures,0);
    const a=digest(readFileSync(join(output,shot.file)));
    const b=digest(readFileSync(join(folder,'DirectX',shot.file)));
    results.push({file:shot.file,sameCamera,identical:a===b,web:a,native:b});
  }
  const mobile=run(true,['--backend','vulkan','--capture','--width','1280','--height','720','--frames','1']);
  assert.match(mobile,/VRAM check passed.*mobile/);
  const report={html:digest(html),player:digest(readFileSync('native/dist/UltraWaterPhoto/player.cjs')),
    adapter:web.adapter,backend:web.backend,mobile:mobile.slice(mobile.indexOf('VRAM check passed')).trim(),results};
  writeFileSync(join(folder,'Web','Parity.json'),JSON.stringify(report,null,2));
  console.log(results.filter(r=>r.identical).length,'of',results.length,'byte-identical PNGs');
  if(results.some(r=>!r.identical||!r.sameCamera)) process.exitCode=1;
} finally {
  for (const f of saved) unlinkSync(f);
}
