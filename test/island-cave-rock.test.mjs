import assert from 'node:assert/strict';
import test from 'node:test';
import {caveRock,cenote,roofHeight} from '../scripts/island/cave-rock.mjs';

// Weld only by exact position. Normals may split at a joint, the mesh may not.
const points=[], normals=[], faces=[], keys=new Map();
let low=1, high=0;
caveRock((x,y,z,nx,ny,nz,ao,kind)=>{
  assert.equal(kind,0);
  assert.ok(Number.isFinite(x+y+z)&&ao>=0&&ao<=1);
  assert.ok(Math.abs(Math.hypot(nx,ny,nz)-1)<1e-6);
  low=Math.min(low,ao);
  high=Math.max(high,ao);
  const key=[x,y,z].join(',');
  if(!keys.has(key)){
    keys.set(key,points.length);
    points.push([x,y,z]);
  }
  faces.push(keys.get(key));
  normals.push([nx,ny,nz]);
});

test('headland is one outward-facing solid with a skylight and a second vent',()=>{
  assert.ok(faces.length%3===0&&faces.length/3<80000);
  assert.ok(low<.5&&high>.97);
  const edges=new Set(), parent=points.map((_,i)=>i);
  function root(i){
    while(parent[i]!==i)i=parent[i]=parent[parent[i]];
    return i;
  }
  let volume=0;
  for(let i=0;i<faces.length;i+=3){
    const a=points[faces[i]],b=points[faces[i+1]],c=points[faces[i+2]];
    const [u,v,w]=b.map((n,k)=>n-a[k]), [p,q,r]=c.map((n,k)=>n-a[k]);
    const x=v*r-w*q,y=w*p-u*r,z=u*q-v*p;
    assert.ok(Math.hypot(x,y,z)>1e-5);
    volume+=(x*a[0]+y*a[1]+z*a[2])/6;
    for(let k=0;k<3;k++){
      const [nx,ny,nz]=normals[i+k];
      assert.ok(x*nx+y*ny+z*nz>0);
      const from=faces[i+k],to=faces[i+(k+1)%3];
      parent[root(from)]=root(to);
      edges.add(from*points.length+to);
    }
  }
  assert.ok(volume>0);
  assert.equal(edges.size,faces.length,'duplicate directed edge');
  for(const edge of edges){
    const a=Math.floor(edge/points.length),b=edge%points.length;
    assert.ok(edges.has(b*points.length+a),'open boundary');
  }
  assert.ok(parent.every((_,i)=>root(i)===root(0)),'detached rock');
  assert.equal(points.length-edges.size/2+faces.length/3,-2,'unexpected number of tunnels');
});

test('fractured edges survive the packed web position and normal precision',()=>{
  const packed=points.map(p=>p.map(x=>Math.round((x+24)*1024)));
  assert.equal(new Set(packed.map(p=>p.join(','))).size,points.length);
  for(let i=0;i<faces.length;i+=3){
    const a=packed[faces[i]],b=packed[faces[i+1]],c=packed[faces[i+2]];
    const [u,v,w]=b.map((n,k)=>n-a[k]), [p,q,r]=c.map((n,k)=>n-a[k]);
    const x=v*r-w*q,y=w*p-u*r,z=u*q-v*p;
    for(let k=0;k<3;k++){
      const [nx,ny,nz]=normals[i+k];
      assert.ok(x*Math.round(nx*127)+y*Math.round(ny*127)+z*Math.round(nz*127)>0);
    }
  }
});

// Intersect an axis-parallel line with the finished triangles. The probes
// test actual clearances after remeshing, including any accidental caps.
function section(axis,x,y,vertices=points){
  const j=(axis+1)%3,k=(axis+2)%3, hits=[];
  for(let i=0;i<faces.length;i+=3){
    const a=vertices[faces[i]],b=vertices[faces[i+1]],c=vertices[faces[i+2]];
    const u=b[j]-a[j],v=b[k]-a[k],s=c[j]-a[j],t=c[k]-a[k];
    const det=u*t-v*s;
    if(Math.abs(det)<1e-12)continue;
    const l=((x-a[j])*t-(y-a[k])*s)/det,m=((y-a[k])*u-(x-a[j])*v)/det;
    if(l>=0&&m>=0&&l+m<=1)hits.push(a[axis]+l*(b[axis]-a[axis])+m*(c[axis]-a[axis]));
  }
  return hits.sort((a,b)=>a-b);
}

test('wave-cut entrance expands into a flooded chamber and ends in rock',()=>{
  const [,left,right]=section(0,0,1.5);
  assert.ok(left< -5&&right>5&&right-left<14);
  const [,west,east]=section(0,0,13);
  assert.ok(east-west>15);
  const [,bed,lip]=section(1,.5,0);
  assert.ok(bed< -2&&lip>6&&lip<8);
  for(const x of [-2,0,2])for(const y of [-1.5,1,4]){
    const [back]=section(2,x,y);
    assert.ok(back>23&&back<29);
  }
});

test('the cenote exposes the pool to the sky, with a continuous irregular rim',()=>{
  for(let i=0;i<24;i++){
    const a=i*Math.PI/12;
    function roof(r){
      const x=cenote.x+cenote.rx*r*Math.sin(a), z=cenote.z+cenote.rz*r*Math.cos(a);
      return [roofHeight(x,z),section(1,z,x).filter(y=>y>0).at(-1)];
    }
    assert.equal(roof(.71)[0],null);
    assert.ok((roof(.71)[1]??0)<5);
    const [solid,outer]=roof(1.31);
    assert.ok(solid>8 && outer>8,'missing rim at angle '+a);
    assert.ok(Math.abs(outer-solid)<1.6);
  }
});

test('the low water camera sees continuous sky through the finished aperture',()=>{
  // Project the actual mesh along each sight line. A vertical opening
  // can still be completely occluded by the entrance soffit.
  const [eyeX,eyeY,eyeZ]=[-1.6,.72,3.65];
  for(const [x,z] of [[-4.3,14.1],[.65,14.1],[5.8,14.1],[0,11],[0,18.4]]){
    const dx=(x-eyeX)/(cenote.y-eyeY),dz=(z-eyeZ)/(cenote.y-eyeY);
    const sheared=points.map(([a,b,c])=>[a-dx*(b-eyeY),b,c-dz*(b-eyeY)]);
    const hits=section(1,eyeZ,eyeX,sheared).filter(h=>h>eyeY);
    assert.deepEqual(hits,[],JSON.stringify({x,z,hits}));
  }
});

test('the spring starts on basalt, impacts the split shelf, and lands in deep water',()=>{
  const roof=(x,z)=>section(1,z/1.4,x/1.24).map(h=>h*1.34);
  for(const x of [2.55,3.5,4.4,5.35,6.2]){
    const atSource=roof(x,29.62).at(-1);
    assert.ok(atSource>16.5&&atSource<17.05);
    assert.ok(roof(x,27.8).at(-1)<7,'fall must clear the upper rim');
  }
  for(const x of [5.85,6.24,6.6,7.3]){
    const shelf=roof(x,27.37).filter(y=>y<10).at(-1);
    assert.ok(shelf>5.6&&shelf<6.45);
    assert.ok(roof(x,25.54).at(-1)<1.9,'lower cascade must clear the overhang');
  }
  for(const x of [2.74,3.69,4.5,5.1]){
    const below=roof(x,26.45);
    assert.ok(below.at(-1)<-2.68);
  }
});
