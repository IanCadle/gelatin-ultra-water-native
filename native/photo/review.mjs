// Keep every frame as captured. The tour and close-up cameras use separate
// capture schedules. A moving ski can change camera height between builds.
import {readFileSync,writeFileSync,copyFileSync,mkdirSync,existsSync} from 'node:fs';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
const root='native/dist/PhotoReview';
const frames=dir=>JSON.parse(readFileSync(join(dir,'captures.json'),'utf8'));
const opening='beach-walk-0001.png';
const tracking=new Set(['Jet ski chase','Surf run','Bow approach','Chine contact','Wake astern']);
const catalog=[];
function checkPng(file){
  const data=readFileSync(file);
  assert.equal(data.readUInt32BE(0),0x89504e47,file);
  assert.equal(data.readUInt32BE(16),1920,file);
  assert.equal(data.readUInt32BE(20),1080,file);
}
function addGroup(folder,count,sources) {
  const dir=join(root,folder), current=frames(dir), close=folder==='CloseAfter';
  assert.equal(current.backend,'dx12');
  assert.equal(current.shots.length,count);
  const pairs=new Map();
  if(!close){
    checkPng(join(root,'Opening.png'));
    copyFileSync(join(root,'Opening.png'),join(dir,opening));
    pairs.set(opening,{file:opening,folder,title:'Opening frame · Beach walk',history:[]});
  }
  for (const shot of current.shots) {
    assert.equal(shot.missed+shot.mapFailures,0,shot.file);
    assert.match(shot.file,/^[a-z0-9-]+\.png$/);
    assert.ok(!pairs.has(shot.file),'Duplicate '+shot.file);
    checkPng(join(dir,shot.file));
    const title=shot.view+' · '+Number(shot.file.slice(-8,-4));
    pairs.set(shot.file,{file:shot.file,folder,title,history:[]});
  }
  for (const [name,baseline,source=join(root,baseline)] of sources){
    if(name!=='Previous' && !existsSync(join(source,'captures.json')))continue;
    const original=frames(source), dest=join(root,baseline);
    const copy=resolve(source)!==resolve(dest);
    assert.equal(original.backend,current.backend);
    assert.equal(original.adapter.device,current.adapter.device);
    // A copy keeps the comparison portable when the PhotoReview directory
    // is moved. The page only uses paths relative to its own directory.
    if(copy){
      mkdirSync(dest,{recursive:true});
      copyFileSync(join(source,'captures.json'),join(dest,'captures.json'));
    }
    if(!close){
      // Only the retired Realism pass has a separately archived opening.
      const file=name==='Realism'&&!existsSync(join(source,opening))?join(dest,opening):join(source,opening);
      if(existsSync(file)){
        checkPng(file);
        if(resolve(file)!==resolve(dest,opening))copyFileSync(file,join(dest,opening));
        pairs.get(opening).history.push({name,folder:baseline,drift:0});
      }
    }
    for(const old of original.shots){
      const shot=current.shots.find(s=>s.file===old.file);
      assert.ok(shot,old.file);
      for(const key of ['view','frames','elapsed','width','height','quality','adapter']){
        assert.deepEqual(shot[key],old[key],shot.file+' '+key);
      }
      assert.equal(old.missed+old.mapFailures,0,shot.file);
      const distance=key=>Math.hypot(...shot[key].map((v,j)=>v-old[key][j]));
      assert.ok(distance('forward')<1e-9,shot.file+' look direction changed');
      const drift=distance('eye');
      if(drift>1e-9)assert.ok(tracking.has(shot.view)&&drift<1,shot.file+' camera shift: '+drift);
      checkPng(join(source,shot.file));
      if(copy)copyFileSync(join(source,shot.file),join(dest,shot.file));
      const history=pairs.get(shot.file).history;
      assert.ok(!history.some(h=>h.name===name),shot.file+' duplicate '+name);
      history.push({name,folder:baseline,drift:drift<1e-9?0:drift,crossing:shot.submerged!==old.submerged});
    }
  }
  for(const p of pairs.values()){
    assert.equal(p.history[0]?.name,'Previous','Missing previous capture '+p.file);
    catalog.push(p);
  }
}
addGroup('DirectX',28,[
  ['Previous','Previous','native/dist/Review-1621/DirectX'],
  ['First Photo pass','FirstPass/DirectX'],
  ['Realism','Before','native/dist/RealismReview/After'],
  ['Original','Original','native/dist/RealismReview/Before'],
]);
addGroup('CloseAfter',17,[['Previous','CloseBefore']]);
for(const label of ['Starfish','Tide-star','Boulder-wash']){
  const file=label.toLowerCase()+'-0060.png';
  copyFileSync(join(root,'DirectX',file),join(root,label+'.png'));
}
const page=readFileSync(new URL('compare.html',import.meta.url),'utf8')
  .replace('/*SHOTS*/[]',()=>JSON.stringify(catalog).replaceAll('<','\\u003c'));
assert.ok(existsSync(join(root,'Shoreline.mp4')));
assert.ok(page.includes('const pairs=[{'));
new Function(page.split('<script>')[1].split('</script>')[0]);
writeFileSync(join(root,'Compare.html'),page);
console.log(catalog.length,'frames',catalog.reduce((n,p)=>n+p.history.length,0),'comparisons',
  catalog.filter(p=>p.history.some(h=>h.drift)).length,'moving-camera views');
