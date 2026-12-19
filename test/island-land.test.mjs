import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb} from '../scripts/island-web.mjs';

const photo=await loadStages(),root=new URL('../src/',import.meta.url).href;
const hook=registerHooks({
  load(url,context,next) {
    const file=next(url,context);
    if(!url.startsWith(root)||!url.endsWith('.js'))return file;
    const id=url.slice(root.length);
    return {...file,source:islandWeb(photo(Buffer.from(file.source).toString(),id),id)};
  }
});
const [{buildGroves,fallLeaves},{buildForegroundRock,TERRAIN_WGSL:shader}]=await Promise.all([
  import('../src/scene/groves.js'),import('../src/scene/terrain.js'),
]).finally(()=>hook.deregister());

function checkMesh({positions:p,normals:n,indices:ix,colors:c}) {
  assert.ok(p.length>0 && p.length===n.length && p.length===c.length);
  assert.ok(p.every(Number.isFinite)&&c.every(Number.isFinite));
  for(let j=0;j<n.length;j+=3)assert.ok(Math.abs(Math.hypot(n[j],n[j+1],n[j+2])-1)<1e-5);
  for(let j=0;j<ix.length;j+=3){
    const a=3*ix[j],b=3*ix[j+1],c=3*ix[j+2];
    const x=p[b]-p[a], y=p[b+1]-p[a+1], z=p[b+2]-p[a+2];
    const u=p[c]-p[a], v=p[c+1]-p[a+1], w=p[c+2]-p[a+2];
    assert.ok(Math.hypot(y*w-z*v,z*u-x*w,x*v-y*u)>1e-11);
  }
}

test('palm collars and weathered leaves have finite seams, mapped surfaces and open splits',()=>{
  const {close,thicket,bracken}=buildGroves(()=>0,[]);
  const roots=close.closeLeaves;
  assert.ok(roots.barkUV.length>close.barkUV.length);
  assert.ok(roots.barkUV.every(Number.isFinite));
  assert.deepEqual(roots.positions.subarray(0,3*close.barkUV.length/2),
    close.positions.subarray(0,3*close.barkUV.length/2));
  for(const mesh of [roots,thicket.closeLeaves,bracken.closeLeaves]) {
    checkMesh(mesh);
    assert.equal(mesh.leafUV.length/4+(mesh.barkUV?.length??0)/2,mesh.positions.length/3);
  }
  // Six broad blades have 22 rows of three points plus their tips
  // and three common roots. Each tear adds its two lips and notch.
  const tears=(thicket.closeLeaves.positions.length/3-6*(22*3+1)-3)/3;
  assert.ok(Number.isInteger(tears)&&tears>=5);
});

test('fallen leaves fit the beach in world coordinates and retain a stable contact mask',()=>{
  const height=(x,z)=>1.8-.17*x-.09*(z-121);
  const groves={palms:[{x:0,y:1.8,z:121,size:1}]};
  const leaves=fallLeaves(groves,height);
  assert.deepEqual(leaves,fallLeaves(groves,height));
  assert.equal(fallLeaves({palms:[]},height),null);
  checkMesh(leaves);
  const {positions:p,bounds:b,shade}=leaves;
  let anchors=0;
  for(let j=0;j<p.length;j+=3) {
    for(let axis=0;axis<3;axis++)assert.ok(p[j+axis]>=b[axis]&&p[j+axis]<=b[axis+3]);
    const gap=p[j+1]-height(p[j],p[j+2]);
    assert.ok(gap>.0029&&gap<.101);
    if(gap<.0031)anchors++;
  }
  assert.ok(anchors>=10&&shade.length>=anchors*3);
  assert.match(shader,/if\(ii!=0u\)\{wp\.x \+= gust/);
});

test('coastal rock fracture preserves a closed surface for wave and shadow queries',()=>{
  const rock=buildForegroundRock();
  checkMesh(rock);
  const edges=new Set(),count=rock.positions.length/3;
  for(let j=0;j<rock.indices.length;j+=3){
    for(let i=0;i<3;i++) edges.add(rock.indices[j+i]*count+rock.indices[j+(i+1)%3]);
  }
  assert.equal(edges.size,rock.indices.length);
  for(const edge of edges) assert.ok(edges.has((edge%count)*count+Math.floor(edge/count)));
  assert.match(shader,/let calcite = vein/);
  assert.match(shader,/let skin = shotStone\(chipPosition/);
});

test('the restricted mineral search includes every possible camera and sun ray hit',()=>{
  assert.match(shader,/let ahead=min\(radius\+\.46\*travel,projection\+\.055\*travel\)/);
  // Compare with the exhaustive three-column interval, for all projected
  // slopes admitted by either cosine bound and both centre extremes.
  for(const floor of [0,.027,.21,.28,.4,.453]) for(let i=-100;i<=100;i++) {
    const slope=i/(100*.51), cap=Math.max(0,floor-.055)*2.5;
    const radius=.66*Math.sqrt(1-cap*cap);
    const travel=Math.abs(slope), projection=Math.hypot(.66,.4*travel);
    const ahead=Math.min(radius+.46*travel,projection+.055*travel), behind=radius-floor*travel;
    const extent=.5*(ahead+behind)-.12;
    const shift=.5*Math.sign(slope)*(ahead-behind);
    // A circular slice at any height represents the broadest possible
    // cross-section of any clipped grain at this height.
    for(let h=floor;h<.455;h+=.0005) {
      const r=.66*Math.sqrt(1-(Math.max(0,h-.055)/.4)**2);
      assert.ok(Math.abs(h*slope-shift)+r<=extent+.12+1e-12);
    }
    for(let n=0;n<251;n++) {
      const origin=n/251-.23*slope, x=origin+shift;
      const first=x<=extent?-1:0, last=x+extent>=1?1:0;
      for(let k=-2;k<=2;k++) {
        const min=k+.12,max=k+.88;
        if(x+extent+.12<min+1e-12||x-extent-.12>max-1e-12)continue;
        assert.ok(k>=first&&k<=last);
      }
    }
  }
});

test('the compressed quadratic has the same signs and roots as the unit ellipsoid',()=>{
  assert.match(shader,/let a=slope2\+extra\*across\*across\+vertical/);
  for(let i=0;i<1100;i++){
    const major=.22+.44*(i%43)/42, squash=.57+.43*(i%67)/66;
    const lift=.11+.29*(i%53)/52, centre=.055*Math.sin(i*.08);
    const axis=[Math.cos(i),Math.sin(i)], slope=[1.18*Math.cos(i*.3),.79*Math.sin(i*.61)];
    const delta=[.57*Math.sin(i*.8),.4*Math.cos(i*.55)];
    const dot=(u,v)=>u[0]*v[0]+u[1]*v[1];
    const raw=axis.map(v=>v*(.00001+.5*Math.abs(Math.sin(i*.61))));
    const sq=squash*squash, extra=(1-sq)/(sq*dot(raw,raw)),vertical=major*major/(lift*lift);
    const across=dot(slope,raw),base=dot(delta,raw);
    const a=dot(slope,slope)+extra*across*across+vertical;
    const b=dot(slope,delta)+extra*across*base-vertical*centre;
    const c=dot(delta,delta)+extra*base*base+vertical*centre*centre-major*major;
    for(const t of [0,.11,.23,.37,.46]){
      const d=delta.map((v,k)=>v+t*slope[k]);
      const s=d.map((v,k)=>(v+axis[k]*(1/squash-1)*dot(axis,d))/major);
      const reference=dot(s,s)+((t-centre)/lift)**2-1;
      assert.ok(Math.abs((a*t*t+2*b*t+c)/(major*major)-reference)<1e-10);
    }
  }
});

test('every removed grain ray step is above the filtered bed',()=>{
  assert.match(shader,/let first=i32\(\.125\/stride\)/);
  assert.match(shader,/let bedHeight=\.71\*fine.a\+\.14\*grit.a/);
  assert.match(shader,/let tipHeight=1\.34\*grit.a-\.54/);
  for(let a=0;a<=255;a++)for(let b=0;b<=255;b++) {
    const bed=(.71*a+.14*b)/255,tip=1.34*b/255-.54;
    const t=Math.max(0,Math.min(1,.5+(tip-bed)/.32));
    const h=(1-t)*bed+t*tip+.16*t*(1-t);
    assert.ok(h>=0&&h<.869);
    assert.ok(h+(1-h)*.88>.869);
  }
  for(let n=600;n<=2400;n++) {
    const stride=100/n;
    assert.ok(1-Math.floor(.125/stride)*stride>.869);
  }
});
