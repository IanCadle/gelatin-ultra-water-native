// The CPU only rejects entire bands that cannot contain a root. Decide
// coverage from each individual tree's world transform in the vertex stage.
// The three bands use the same screen threshold, with complementary tests.
// No frame counter, history texture, alpha sorting or per-tree draw calls.
export function groveBands(eye,patch){
  const {cx,cy,cz,r,template,proxy}=patch;
  if(!eye||template===proxy)return 2;
  const x=eye[0]-cx,y=eye[1]-cy,z=eye[2]-cz,d=Math.sqrt(x*x+y*y+z*z);
  const near=d-r,far=d+r;
  const a=template.leafRange?22:14;
  const close=template.closeLeaves;
  const high=close&&near<a+13;
  const mid=(!close||far>a)&&near<(proxy?150:91);
  const low=proxy&&far>104;
  // Only grass fades to empty. All other single ranges are fully opaque.
  return (high?1:0)|(mid?2:0)|(low?4:0)|(!proxy&&far>67&&mid?8:0);
}

export function rootBounds(group,instances){
  let x=0,y=0,z=0;
  for(const p of instances){x+=p.x;y+=p.y;z+=p.z;}
  x/=instances.length;y/=instances.length;z/=instances.length;
  let r=0;
  for(const p of instances)r=Math.max(r,(p.x-x)**2+(p.y-y)**2+(p.z-z)**2);
  group.cx=x;group.cy=y;group.cz=z;group.r=Math.sqrt(r)+.01;
  return group;
}

const vertex=/* wgsl */`
    if (surfaceMode()==3u && (ii>>20u)!=0u) {
      let band=ii>>20u;
      let d=distance(u_w.camPosTime.xyz,m[3].xyz);
      let lo=select(14.,22.,(band&8u)!=0u);
      let inner=smoothstep(lo,lo+13.,d);
      let outer=smoothstep(104.,150.,d);
      let kind=band&3u;
      if(kind==1u){groveMask=vec2f(inner,1.);}
      if(kind==2u){
        let start=select(0.,outer,(band&16u)!=0u);
        let end=select(1.,inner,(band&4u)!=0u);
        groveMask=select(vec2f(start,end),vec2f(smoothstep(67.,91.,d),end),(band&32u)!=0u);
      }
      if(kind==3u){groveMask=vec2f(0.,outer);}
    }`;

const pixel=/* wgsl */`
fn groveSample(i:TerOut) -> bool {
  let gradient=fract(52.9829189*fract(dot(floor(i.clip.xy),vec2f(.06711056,.00583715))));
  return gradient>=i.groveMask.x && gradient<i.groveMask.y;
}
// Ordinary opaque foliage keeps its early-Z pipeline outside the overlap.
@fragment fn fs_grove_transition(i:TerOut) -> @location(0) vec4f {
  let layer=shadeTerrain(i,false).color;
  if(!groveSample(i)){discard;}
  return layer;
}
`;

// Use the high bits of firstInstance for draw metadata. The foliage
// pipeline reads instancing from a storage buffer, never a vertex stream.
// Static shadows and reflections keep their original geometry and indices.
const draw=`
    let current=3,flags=0;
    const eye=reflection||shadow?null:this.ridgeEye;
    for (const patch of scene.groups) {
      if (!visible(planes, patch.bounds) || this.hiddenByRidge(this.ridgeEye,patch.bounds)) continue;
      const {template,proxy}=patch;
      const mask=reflection||shadow?(proxy?4:0):groveBands(eye,patch);
      for(let bit=1;bit<=4;bit*=2){
        if(!(mask&bit))continue;
        const range=bit===1?template.closeLeaves:bit===2?template:proxy;
        const tag=mask===bit?0:(bit===4?3:bit)|(template.closeLeaves?4:0)|
          (template.leafRange?8:0)|(proxy?16:32);
        if (range !== last || tag!==flags || start + count !== patch.first) {
          if(last)drawGroveRun(pass,plantPlanes,scene.groveBoxes,last,start,count,flags);
          const next=template.leafRange?(bit===1?9:10):tag?11:3;
          if(!shadow&&next!==current){
            pass.setPipeline(this.getPipeline(msaa,true,next,!reflection&&!valley,reflection&&!valley));
            current=next;
          }
          start=patch.first;count=0;last=range;flags=tag;
        }
        count+=patch.count;
      }
    }
    if(last)drawGroveRun(pass,plantPlanes,scene.groveBoxes,last,start,count,flags);
`;

export function transform(source,id){
  if(id!=='scene/terrain.js')return source;
  let code=source;
  function edit(from,to){
    if(code.split(from).length!==2)throw Error('Check tree transition near '+from);
    code=code.replace(from,()=>to);
  }
  edit('groups.push({ template, proxy, first, count: patch.length, bounds: b, limit });',
    'groups.push(rootBounds({template,proxy,first,count:patch.length,bounds:b,limit},patch));');
  edit('function drawGroveRun(pass, planes, b, range, first, count) {',
    groveBands.toString()+'\n'+rootBounds.toString()+'\nfunction drawGroveRun(pass, planes, b, range, first, count, flags=0) {');
  edit('i-gap-first,range.firstIndex,range.baseVertex,first);','i-gap-first,range.firstIndex,range.baseVertex,first+(flags<<20));');
  edit('end - first, range.firstIndex, range.baseVertex, first);','end - first, range.firstIndex, range.baseVertex, first+(flags<<20));');
  const start=code.indexOf('    let current=3;'),end=code.indexOf('    if (shadow) {',start);
  if(start<0||end<start||!code.slice(start,end).includes('patch.template.leafRange'))throw Error('Tree draw block changed');
  code=code.slice(0,start)+draw+code.slice(end);
  edit('  @location(4) @interpolate(perspective, centroid) paint: vec3f,',
    '  @location(4) @interpolate(perspective, centroid) paint: vec3f,\n  @location(5) @interpolate(flat) groveMask: vec2f,');
  edit('  var materialPoint = v.pos;', '  var materialPoint = v.pos;\n  var groveMask=vec2f(0.,1.);');
  edit('    var m = models[u_draw.baseInst + ii];',
    '    var m = models[u_draw.baseInst + select(ii,ii&0xfffffu,surfaceMode()==3u)];'+vertex);
  edit('surfaceMode() == 3u), col);','surfaceMode() == 3u), col,groveMask);');
  edit('@fragment\nfn fs_terrain(',pixel+'\n@fragment\nfn fs_terrain(');
  for(const fn of ['sprayColor','crownSurface']){
    edit('  return '+fn+'(i);','  let layer='+fn+'(i);\n  if(!groveSample(i)){discard;}\n  return layer;');
  }
  edit('if(c.a<.46){discard;}','if(c.a<.46 || !groveSample(i)){discard;}');
  edit('if(layer.a<.45){discard;}','if(layer.a<.45 || !groveSample(i)){discard;}');
  edit('mode===9||mode===10?3:mode','mode===9||mode===10||mode===11?3:mode');
  edit("grains ? 'fs_grains' : mode===10", "grains ? 'fs_grains' : mode===11 ? 'fs_grove_transition' : mode===10");
  edit('    for(const tree of [9,10]){',`    for(const coast of [true,false]){
      this.getPipeline(msaa,true,11,coast);
      this.getPipeline(1,true,11,coast);
    }
    for(const tree of [9,10]){`);
  return code;
}
