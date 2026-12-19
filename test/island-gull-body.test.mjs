import assert from 'node:assert/strict';
import test from 'node:test';
import {buildGullBody} from '../scripts/island/gull-body.mjs';

function mesh(){
  const vertices=[],faces=[];
  buildGullBody((...p)=>vertices.push(p)-1,(...f)=>faces.push(f));
  return {vertices,faces};
}
const {vertices,faces}=mesh();
const group=m=>vertices.filter(p=>p[6]===m);
const range=(points,k)=>[Math.min(...points.map(p=>p[k])),Math.max(...points.map(p=>p[k]))];

test('gull geometry is repeatable, finite and consistently wound at renderer precision',()=>{
  assert.deepEqual(mesh(),{vertices,faces});
  assert.ok(vertices.length<8000&&faces.length<12000);
  const packed=vertices.map(v=>{
    assert.equal(v.length,10);
    assert.ok(v.every(Number.isFinite));
    const [, , ,nx,ny,nz,m,u,w,s]=v;
    assert.ok(Math.abs(Math.hypot(nx,ny,nz)-1)<1.e-6);
    assert.ok(Number.isInteger(m)&&m>=0&&m<16);
    assert.ok(Math.min(u,w,s)>=0&&Math.max(u,w,s)<=1);
    return v.map((x,i)=>i<6?Math.round(x*32767)/32767:x);
  });
  for(const face of faces){
    const [a,b,c]=face.map(id=>packed[id]);
    assert.ok(a&&b&&c&&a[6]===b[6]&&a[6]===c[6]);
    const u=[0,1,2].map(i=>b[i]-a[i]),v=[0,1,2].map(i=>c[i]-a[i]);
    const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
    assert.ok(n.reduce((sum,d,i)=>sum+d*(a[i+3]+b[i+3]+c[i+3]),0)>0);
  }
});

test('full-size adult gull has a fan of twelve overlapping tail feathers and tucked feet',()=>{
  const [tail,bill]=range(vertices,0);
  assert.ok(bill-tail>.58&&bill-tail<.61);
  const fan=group(10);
  const feathers=new Set(fan.map(p=>p[9]));
  assert.equal(feathers.size,12);
  const [l,r]=range(fan.filter(p=>p[7]>.84),2);
  assert.ok(l<-.081&&r>.081);
  for(const f of feathers){
    const set=fan.filter(p=>p[9]===f);
    assert.ok(set.some(p=>p[0]<-.298)&&set.some(p=>p[0]>-.155));
  }
  for(const id of [8,11,15]){
    const legs=group(id);
    assert.ok(legs.length>0&&legs.every(([x,y,z])=>x<-.07&&x>-.222&&y<-.015&&Math.abs(z)<.04));
  }
});

test('the head retains paired eye details, nostrils, a decurved bill and a red lower mandible spot',()=>{
  for(const side of [-1,1]){
    const eye=id=>group(id).filter(p=>p[2]*side>.026);
    for(const id of [2,3,4,9])assert.ok(eye(id).length>3);
    assert.ok(group(7).some(([x,y,z])=>x>.24&&y<.03&&z*side>.004));
    assert.ok(group(5).some(([x,y,z])=>x>.212&&y>.041&&z*side>.006));
  }
  assert.ok(group(6).some(([x,y])=>x>.257&&y<.026));
});

test('contour feather normals point away from the flanks',()=>{
  for(const id of [13,14]){
    const flank=group(id).filter(([x])=>x>-.118);
    assert.ok(flank.length>380);
    for(const [,y,z,,ny,nz] of flank)assert.ok((y+.005)*ny+z*nz>.012);
  }
});
