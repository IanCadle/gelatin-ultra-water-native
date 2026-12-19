import assert from 'node:assert/strict';
import test from 'node:test';
import {caveApron,caveTalus} from '../scripts/island/cave-talus.mjs';
import {storeAxis,expandAxis} from '../scripts/island/cave-site.mjs';

// Examine the geometry at the precision of the packed vertex buffer.
function build(){
  const vertices=[];
  caveTalus((...v)=>vertices.push(v.map(Math.fround)));
  return vertices;
}
const vertices=build();
const faces=Array.from({length:vertices.length/3},(_,i)=>vertices.slice(3*i,3*i+3));
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const counts=[0,0,0,0];

test('sea cave talus retains the navigation channel, pool and embedded shoulders',()=>{
  assert.ok(faces.length<=34000);
  assert.equal(vertices.length%3,0);
  const lobes=new Set();
  for(const face of faces){
    const [a,b,c]=face;
    const n=cross(sub(b,a),sub(c,a));
    assert.ok(Math.hypot(...n)>1e-8);
    const kind=a[7];
    counts[kind]++;
    for(const v of face){
      assert.equal(v.length,8);
      assert.ok(v.every(Number.isFinite));
      const [x,y,z,nx,ny,nz,ao,k]=v;
      assert.ok(k===kind && Number.isInteger(k) && k>=0 && k<4);
      assert.ok(ao>=.1 && ao<=1);
      assert.ok(Math.abs(Math.hypot(nx,ny,nz)-1)<1e-6);
      assert.ok(nx*n[0]+ny*n[1]+nz*n[2]>0);
      assert.ok(Math.abs(x)>3 && Math.abs(x)<16 && y> -3.5 && y<3 && z> -2 && z<27);
      assert.ok(Math.hypot(x+2,z-13)>3.3);
      if(y>0)lobes.add(Math.sign(x)+':'+Math.floor(z/3));
      if(k>=2)assert.ok(y>-.5 && y<.65 && z<15);
    }
  }
  assert.ok(lobes.size>=11);
  assert.ok(counts[0]>1800 && counts[1]>10000 && counts[2]>3000 && counts[3]>400);
  assert.deepEqual(vertices,build());
});

// Verify support below each detached slab, independently of the height
// lookup the generator used to place it. The two lowest rings of the side
// banks meet the buried floor. Subsequent closed pieces embed a centre
// vertex in the previously built geometry.
test('each stone is a closed oriented solid seated in the bank or another stone',()=>{
  const ids=new Map(),edges=new Map(),parent=[];
  function index(p){
    const key=p.slice(0,3).join(',');
    if(!ids.has(key)){ids.set(key,parent.length);parent.push(parent.length);}
    return ids.get(key);
  }
  function root(i){
    while(parent[i]!==i){parent[i]=parent[parent[i]];i=parent[i];}
    return i;
  }
  const stoneFaces=faces.filter(([a])=>a[7]<2);
  for(const face of stoneFaces){
    const ix=face.map(index);
    for(let j=0;j<3;j++){
      const a=ix[j],b=ix[(j+1)%3];
      parent[root(a)]=root(b);
      const key=Math.min(a,b)*1e6+Math.max(a,b);
      const item=edges.get(key)??{count:0,balance:0,v:face[j]};
      item.count++;item.balance+=a<b?1:-1;
      edges.set(key,item);
    }
  }
  const parts=new Map();
  for(const face of stoneFaces){
    const key=root(index(face[0]));
    if(!parts.has(key))parts.set(key,[]);
    parts.get(key).push(face);
  }
  const [left,right,...blocks]=parts.values();
  const banks=[left,right].map(part=>root(index(part[0][0])));
  assert.ok(blocks.length>500);
  for(const {count,balance,v} of edges.values()){
    if(count===1){assert.ok(banks.includes(root(index(v))));continue;}
    assert.equal(count,2);
    assert.equal(balance,0);
  }
  const before=[...left,...right];
  assert.ok(before.some(([a])=>a[1]<-3.4));
  for(const block of blocks){
    const [x,y,z]=block[0][0];
    const top=Math.max(...block.flat().map(p=>p[0]===x&&p[2]===z?p[1]:-Infinity));
    const supported=before.some(([a,b,c])=>{
      if(x<Math.min(a[0],b[0],c[0])||x>Math.max(a[0],b[0],c[0]))return false;
      if(z<Math.min(a[2],b[2],c[2])||z>Math.max(a[2],b[2],c[2]))return false;
      const e=sub(b,a),f=sub(c,a);
      const det=e[0]*f[2]-e[2]*f[0];
      const u=((x-a[0])*f[2]-(z-a[2])*f[0])/det;
      const v=((z-a[2])*e[0]-(x-a[0])*e[2])/det;
      const h=a[1]+u*e[1]+v*f[1];
      return u>=0&&v>=0&&u+v<=1&&h>=y&&h<=top;
    });
    assert.ok(supported,'Unsupported centre at '+[x,y,z].join(', '));
    before.push(...block);
  }
});

test('the cave mouth has two flanks of rooted sea stacks and a clear central approach',()=>{
  const apron=[], shoulders=[], graph=new Map(), roots=[], flanks=new Set();
  caveApron((...v)=>apron.push(v.map(Math.fround)),(...v)=>shoulders.push(v.map(Math.fround)));
  const points=apron.concat(shoulders);
  assert.equal(points.length%3,0);
  assert.ok(apron.length<=5200*3);
  assert.ok(shoulders.length<=6400*3);
  for(const side of [-1,1])assert.ok(shoulders.some(([x,y])=>side*x>13&&y>9));
  for(let i=0;i<points.length;i+=3){
    const [a,b,c]=points.slice(i,i+3);
    const n=cross(sub(b,a),sub(c,a));
    const keys=[a,b,c].map(p=>p.slice(0,3).join(','));
    for(const [j,p] of [a,b,c].entries()){
      const [x,y,z,nx,ny,nz,ao,kind]=p;
      assert.ok(Math.abs(x)>5.2 && x*a[0]>0);
      if(i<apron.length){
        assert.ok(x>=-19 && x<=18 && z>=-8 && z<=3 && y>=-3.5 && y<=2.901);
      }else{
        assert.ok(Math.abs(x)<25.8 && z>=-8.55 && z<=7 && y>=-3.5 && y<=10.81);
      }
      assert.ok(Math.abs(Math.hypot(nx,ny,nz)-1)<1e-6);
      assert.ok(nx*n[0]+ny*n[1]+nz*n[2]>0 && ao>=.1 && ao<=1);
      if(y>0)flanks.add(Math.sign(x)+':'+kind);
      const key=keys[j];
      if(!graph.has(key))graph.set(key,new Set());
      if(y< -3.25)roots.push(key);
      for(const k of keys)graph.get(key).add(k);
    }
  }
  assert.deepEqual(flanks,new Set(['-1:0','-1:1','1:0','1:1']));
  const reached=new Set(roots);
  for(const k of reached)for(const neighbor of graph.get(k))reached.add(neighbor);
  assert.equal(reached.size,graph.size,'each stack must reach the seabed');
});

test('scree extends from both shoulders and remains within the packed shadow and main frusta',()=>{
  const blocks=[];
  caveApron(()=>{},()=>{},(...p)=>blocks.push(p));
  assert.equal(blocks.length%3,0);
  assert.ok(blocks.length<=17300*3);
  const extents=[32,24,12],left=new Set(),right=new Set();
  for(const v of blocks){
    const [x,y,z]=v;
    assert.ok(Math.abs(x)<50&&y>-5&&y<37&&z> -23&&z<52);
    for(let a=0;a<3;a++){
      const packed=Math.round((storeAxis(v[a],a)+extents[a])*1024);
      assert.ok(packed>=0&&packed<65536);
      const p=expandAxis(packed/1024-extents[a],a);
      assert.ok(Math.abs(p-v[a])<.002);
    }
    if(y>0)(x>0?left:right).add(Math.floor(Math.abs(x)/5));
  }
  for(let i=3;i<=8;i++)assert.ok(left.has(i)&&right.has(i),'missing debris at '+5*i);
  assert.ok(blocks.some(([x,y,z])=>x>16&&y>24&&z<0));
  assert.ok(blocks.every(([x,y])=>x> -30||y<6));
  // Keep the smaller millimetre step throughout the navigable chamber.
  for(let i=-24;i<=24;i+=.125)assert.equal(storeAxis(i,0),i);
  for(let i=-8;i<=51;i+=.125)assert.equal(storeAxis(i,2),i);
});

test('both exposed banks share normals along smooth edges and retain sharp ledges',()=>{
  const inner=[],outer=[];
  caveApron(()=>{},(...v)=>inner.push(v),(...v)=>outer.push(v));
  for(const layer of [inner,outer]){
    const edges=new Map();
    let smooth=0,creases=0,split=0;
    const position=v=>v.slice(0,3).join('/');
    const same=(a,b)=>a[3]===b[3]&&a[4]===b[4]&&a[5]===b[5];
    for(let i=0;i<layer.length;i+=3){
      if(layer[i][7]!==0)continue;
      const tri=layer.slice(i,i+3);
      const n=cross(sub(tri[1],tri[0]),sub(tri[2],tri[0]));
      for(let j=0;j<3;j++){
        const a=tri[j],b=tri[(j+1)%3];
        const other=edges.get(position(b)+'|'+position(a));
        if(!other){edges.set(position(a)+'|'+position(b),{a,b,n});continue;}
        const cosine=n.reduce((s,v,k)=>s+v*other.n[k],0)/(Math.hypot(...n)*Math.hypot(...other.n));
        const joined=same(a,other.b)&&same(b,other.a);
        if(cosine>.95){smooth++;assert.ok(joined,'split plane at '+position(a));}
        if(cosine<.02){creases++;if(!joined)split++;}
      }
    }
    assert.ok(smooth>6000&&creases>200&&split>.97*creases);
  }
});

test('each bedrock course is one closed folded bank per side after packing',()=>{
  const inner=[],outer=[];
  caveApron(()=>{},(...v)=>inner.push(v),(...v)=>outer.push(v));
  for(const layer of [inner,outer])for(const side of [-1,1]){
    const vertices=new Map(),edges=new Set();
    let count=0;
    for(let i=0;i<layer.length;i+=3){
      if(layer[i][7]||side*layer[i][0]<0)continue;
      const packed=layer.slice(i,i+3).map(p=>p.slice(0,3).map((v,k)=>
        expandAxis(Math.round(storeAxis(v,k)*1024)/1024,k)));
      const [a,b,c]=packed;
      const n=cross(sub(b,a),sub(c,a));
      assert.ok(Math.hypot(...n)>1.e-6,'collapsed bank');
      const keys=packed.map(p=>p.join('/'));
      for(let j=0;j<3;j++){
        const key=keys[j],other=keys[(j+1)%3],v=layer[i+j];
        assert.ok(n[0]*v[3]+n[1]*v[4]+n[2]*v[5]>0,'inverted slope');
        if(!vertices.has(key))vertices.set(key,new Set());
        vertices.get(key).add(other);
        edges.add(key+'|'+other);
      }
      count++;
    }
    assert.equal(edges.size,3*count);
    for(const e of edges)assert.ok(edges.has(e.split('|').reverse().join('|')),'open bank');
    const reached=new Set([vertices.keys().next().value]);
    for(const key of reached)for(const neighbor of vertices.get(key))reached.add(neighbor);
    assert.equal(reached.size,vertices.size,'detached stack');
    assert.equal(vertices.size-edges.size/2+count,2);
  }
});
