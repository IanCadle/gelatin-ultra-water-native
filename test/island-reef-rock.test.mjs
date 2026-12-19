import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {buildTerrain,computeVertexNormals} from '../src/scene/terrainGeometry.js';
import {transform as coral} from '../scripts/island/reef-garden.mjs';
import {transform as rocks} from '../scripts/island/reef-rock.mjs';

const id='scene/reef.js';
const src=readFileSync(new URL('../src/'+id,import.meta.url),'utf8').replaceAll('\r','');
const {heightAt}=buildTerrain();
function build(source){
  const code=source.replace(/^import .*;/,'').replace('export function buildReef','function buildReef');
  return Function('computeVertexNormals',code+'\nreturn buildReef;')(computeVertexNormals)(heightAt);
}
const garden=coral(src,id),withStone=rocks(garden,id);
const prev=build(garden),next=build(withStone);
const {positions:p,indices,colors,normals:n}=next.garden;
const first=prev.garden.positions.length/3;
const start=prev.garden.indices.length;

test('additional substrate leaves original visibility bake and coral unchanged',()=>{
  for(const key of ['positions','colors','indices','normals']){
    assert.deepEqual(next[key],prev[key]);
    assert.deepEqual(next.garden[key].subarray(0,prev.garden[key].length),prev.garden[key]);
  }
  assert.ok(p.length/3<65536&&p.length/3-first<12000);
  assert.ok(indices.length-start<3*22000);
  assert.deepEqual(next.garden,build(withStone).garden);
});

test('submerged spurs are anchored, oriented and clear of the shoal',()=>{
  const links=new Map(),reached=new Set();
  let tissue=0;
  for(let i=first;i<p.length/3;i++){
    const k=i*3,x=p[k],y=p[k+1],z=p[k+2];
    assert.ok(x>=-25&&x<=25&&y>=-10&&y<-.25&&z>=214&&z<=265);
    if(Math.abs(x)<5.1&&z>243.35&&z<248.25)assert.ok(y< -5.04,'rock in shoal');
    assert.ok(Math.abs(Math.hypot(n[k],n[k+1],n[k+2])-1)<1e-5);
    if(colors[k+1]<0){tissue++;continue;}
    links.set(i,new Set());
    if(y<heightAt(x,z))reached.add(i);
  }
  for(let j=start;j<indices.length;j+=3){
    const a=3*indices[j],b=3*indices[j+1],c=3*indices[j+2];
    const u=[0,1,2].map(k=>p[b+k]-p[a+k]),v=[0,1,2].map(k=>p[c+k]-p[a+k]);
    const cross=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
    assert.ok(cross.reduce((dot,q,k)=>dot+q*(n[a+k]+n[b+k]+n[c+k]),0)>0,'folded face');
    assert.ok(colors[a+1]*colors[b+1]>0&&colors[a+1]*colors[c+1]>0);
    if(colors[a+1]<0)continue;
    links.get(a/3).add(b/3);
    links.get(b/3).add(c/3);
    links.get(c/3).add(a/3);
  }
  for(const id of reached)for(const neighbour of links.get(id))reached.add(neighbour);
  assert.equal(reached.size,links.size,'floating outcrop');
  assert.ok(tissue>500);
});

test('the shelter is open front to back under a continuous stone roof',()=>{
  function intersections(x,axis){
    const q=[x,-5.52,240.45],b=(axis+1)%3,d=(axis+2)%3;
    const hits=[];
    for(let i=start;i<indices.length;i+=3){
      const a=3*indices[i],l=3*indices[i+1],m=3*indices[i+2];
      if(colors[a+1]<0)continue;
      const dx=q[b]-p[a+b],dz=q[d]-p[a+d];
      const bx=p[l+b]-p[a+b],bz=p[l+d]-p[a+d],cx=p[m+b]-p[a+b],cz=p[m+d]-p[a+d];
      const det=bx*cz-bz*cx;
      if(Math.abs(det)<1e-9)continue;
      const u=(dx*cz-dz*cx)/det,v=(dz*bx-dx*bz)/det;
      if(u<0||v<0||u+v>1)continue;
      hits.push(p[a+axis]*(1-u-v)+p[l+axis]*u+p[m+axis]*v);
    }
    return hits.sort((a,b)=>a-b);
  }
  for(let x=2.8;x<4.12;x+=.11){
    assert.deepEqual(intersections(x,2),[],'blocked entrance');
    const [under,over]=intersections(x,1);
    assert.ok(under> -5.5&&over-under>.29,'thin or absent roof');
  }
  for(const x of [2.5,4.39])assert.ok(intersections(x,2).length>=2,'missing foot');
});
