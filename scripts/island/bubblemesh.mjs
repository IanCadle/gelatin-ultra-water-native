// Close water has a separate fragment entry so the ordinary ocean keeps
// hardware early Z. Only the close entry can change the depth of a sample.
const caps=`
struct BubblePixel {
  @location(0) color: vec4f,
  @builtin(frag_depth) depth: f32,
}
struct RaftHit {
  cap: vec4f,
  occlusion: f32,
}

// A cap is the part of a sphere above the moving tangent plane. The eye
// ray starts on the resolved water triangle, with positive t towards the
// lens. Its last intersection is the first film visible from the camera.
// Work in units of one cell for precision and share the origin between
// neighbours. Return the outward normal and distance along the ray.
fn raftSphere(p:vec2f,ray:vec3f,light:vec3f,rise:f32,drain:f32)->RaftHit {
  let origin=floor(p+.22*ray.xz/ray.y);
  let local=p-origin;
  // Project the upper hemispheres towards both the eye and the sun.
  // Each axis can reach R backwards, or R*sqrt(1+slope^2) forwards.
  // Include the soft-shadow penumbra sqrt(.516²+.017) and the 0.14
  // inset of each centre. Clipping the original 3x3 support to these
  // bounds skips hashing, ray tests and soft shadows for unreachable
  // cells. Keep the same unbounded world-space seeds in all views.
  let eyeSlope=ray.xz/ray.y;
  let sunSlope=light.xz/max(.08,light.y);
  let left=max(vec2f(0.),max(-eyeSlope,-sunSlope));
  let right=max(vec2f(0.),max(eyeSlope,sunSlope));
  let lo=select(vec2i(0),vec2i(-1),local<=.534*sqrt(1.+left*left)-.139);
  let hi=select(vec2i(0),vec2i(1),1.-local<=.534*sqrt(1.+right*right)-.139);
  let baseCell=bitcast<vec2u>(vec2i(origin)+lo);
  var row=baseCell.x*1597334677u+baseCell.y*3812015801u+1176323u;
  var first=vec4f(0.);
  var lee=0.;
  for(var j=lo.y;j<=hi.y;j++){
    var slot=row;
    row+=3812015801u;
    for(var k=lo.x;k<=hi.x;k++){
      var h=slot;
      slot+=1597334677u;
      h=(h^(h>>16u))*2246822519u;
      h=(h^(h>>13u))*3266489917u;
      h=h^(h>>16u);
      let seed=vec3f(vec3u(h,h>>10u,h>>20u)&vec3u(1023u))/1023.;
      let r=.149+.367*seed.z;
      let centre=(vec2f(f32(k),f32(j))-local)+.14+.72*seed.xy;
      // The thinnest films give way first. Seed the drainage threshold
      // per moving cell, so the whole dome subsides through the surface
      // together without a temporal hash or a hard visibility change.
      let support=clamp(1.+2.7*seed.x-1.82*drain,0.,1.);
      let C=vec3f(centre.x,r*(rise*(.78+.21*seed.y)*support-1.),centre.y);
      let along=dot(C,ray);
      let base=r*r-dot(C,C);
      let disc=base+along*along;
      if(disc>0.){
        let t=along+sqrt(disc);
        if(t>first.w){first=vec4f((ray*t-C)/r,t);}
      }
      // Cast a second ray from the water toward the sun. A soft edge
      // represents scattering through the side of the translucent film.
      let towards=dot(C,light);
      let chord2=base+towards*towards;
      lee=max(lee,support*smoothstep(.01,.16,towards)*smoothstep(-.017,.064,chord2));
    }
  }
  return RaftHit(first,lee);
}

@fragment
fn fs_ocean_caps(i: OceanVsOut, @builtin(front_facing) ff: bool) -> BubblePixel {
  var hitDepth=i.clip.z;
`;
const film=`
    // Preserve clear water, hull wakes, underwater alpha tags and holes
    // in the wash. Cap centres move with the same backtrace as the foam.
    if(raftPos.z>0. && cover>.12 && footprint<.00112 && dist<.93){
      let plane=normalize(vec3f(-localSlope.x,1.,-localSlope.y));
      let ny=dot(plane,V);
      if(ny>.36){
        let detail=(1.-smoothstep(.00039,.00112,footprint))*(1.-smoothstep(.48,.93,dist))
                  *smoothstep(.36,.56,ny);
        let wet=smoothstep(.12,.57,cover)*smoothstep(.0004,.004,interfaceDepth);
        let rise=detail*wet;
        let tangent=normalize(vec3f(plane.y,-plane.x,0.));
        let side=cross(tangent,plane);
        let ray=vec3f(dot(V,tangent),ny,dot(V,side));
        let turnCaps=mat2x2f(vec2f(.8,-.6),vec2f(.6,.8));
        let rayXZ=turnCaps*ray.xz;
        let lightXZ=turnCaps*vec2f(dot(sunDir,tangent),dot(sunDir,side));
        let light=vec3f(lightXZ.x,dot(plane,sunDir),lightXZ.y);
        let pitch=.00383;
        let samples=raftSphere(turnCaps*raftPos.xy/pitch,vec3f(rayXZ.x,ny,rayXZ.y),light,rise,shallow*ebb);
        let hit=samples.cap;
        let lee=samples.occlusion*rise*shadow*smoothstep(.08,.47,light.y);
        col*=1.-.27*lee;
        // ny>.36 limits the footprint of a grazing sphere to one
        // neighbour each side of the shifted ray origin above.
        if(hit.w>0.){
          let offset=transpose(turnCaps)*hit.xz;
          let normal=normalize(tangent*offset.x+plane*hit.y+side*offset.y);
          let nv=clamp(dot(normal,V),0.,1.);
          let nl=clamp(dot(normal,sunDir),0.,1.);
          let nh=clamp(dot(normal,H),0.,1.);
          let reflection=reflect(-V,normal);
          let edge=1.-nv;
          let fresnel=.021+.979*edge*edge*edge*edge*edge;
          // Darker transmitted sand at the crown, white return along
          // the contact ring and a small specular lobe on the sunward arc.
          let margin=1.-smoothstep(.19,.68,hit.y);
          let wall=foamCol*(.54+.97*nl)+ambient*vec3f(.16,.24,.30);
          let clear=mix(liquid,col,.27+.26*solid)*(.51+.47*nl)*(1.-.32*lee);
          let dome=mix(clear,wall,.057+.86*margin);
          let skyCap=skyLod(vec3f(reflection.x,max(.012,reflection.y),reflection.z),2.2);
          // Broaden unresolved highlights while preserving lobe energy.
          // A thin wet film reflects at the front and inner interfaces.
          let power=mix(123.,31.,smoothstep(.038,.20,footprint/pitch));
          let glint=sun*(.023*power*pow(nh,power)+.11*pow(nh,15.));
          let capLight=mix(dome,skyCap,fresnel*(2.-fresnel))+glint;
          let visible=smoothstep(0.,max(.018,footprint*.46/pitch),hit.w);
          col=mix(col,capLight,visible*detail*sqrt(wet));
          // Project the front intersection into the same reversed-Z
          // buffer as the terrain. The following spray draw tests this
          // value, so a drop behind a bubble remains occluded.
          let advance=viewCos*hit.w*pitch;
          let zHit=max(nearP,waterDepth-advance);
          hitDepth=min(1.,i.clip.z+(i.clip.z+nearP/(farP-nearP))*advance/zHit);
        }
      }
    }`;

export function transform(source,id){
  if(id!=='water/OceanSurface.js'&&id!=='main.js')return source;
  let code=source.replaceAll('\r\n','\n');
  function edit(old,updated){
    if(code.split(old).length!==2)throw Error('Check close bubble stage '+id+' near '+old.slice(0,58));
    code=code.replace(old,()=>updated);
  }
  if(id==='main.js'){
    const side='  surface.params.camSide = camY > camWater + 0.5 ? -1 : camY < camWater - 0.5 ? 1 : 0;';
    edit(side,side+`
  surface.closeFoam = !tracking && !touring && !terrain.inland && Math.abs(camY-camWater)<1.09;`);
    return code;
  }
  // Generate two shader strings from one source so normal cameras do
  // not compile any extra arithmetic into their fragment entry.
  function vary(anchor,macro){
    edit(anchor,'${withCaps?'+JSON.stringify(macro)+':'+JSON.stringify(anchor)+'}');
  }
  edit('export const OCEAN_SURFACE_WGSL = /* wgsl */','const oceanShader = withCaps => /* wgsl */');
  vary('@fragment\nfn fs_ocean(i: OceanVsOut, @builtin(front_facing) ff: bool) -> @location(0) vec4f {',caps);
  vary('return vec4f(colU, -clamp(dist, 0.01, 50000.0));',
    'return BubblePixel(vec4f(colU,-clamp(dist,.01,50000.)),hitDepth);');
  vary('  var runTravel = vec2f(0.0);','  var runTravel = vec2f(0.0);\n  var raftPos=vec3f(0.);');
  vary('      let big=textureSampleGrad(foamBubbles,','      raftPos=vec3f(parcel,1.);\n      let big=textureSampleGrad(foamBubbles,');
  const composite='    col=mix(col,foamCol,cover*mix(filmOpacity,.987,solid));';
  vary(composite,'    let liquid=col;\n'+composite+film);
  vary('return vec4f(col, 2.0);','return BubblePixel(vec4f(col,2.),hitDepth);');
  edit('export class OceanSurface {',`export const OCEAN_SURFACE_WGSL=oceanShader(false);
export const CAP_OCEAN_WGSL=oceanShader(true);

export class OceanSurface {`);
  edit('const makeSurface = (cullMode, noWakeOrDebug = 0, skipDebug = 1)',
       'const makeSurface = (cullMode, noWakeOrDebug = 0, skipDebug = 1, caps = false)');
  edit("        module: mod,\n        entryPoint: 'fs_ocean',",`        module: caps ? device.createShaderModule({code:CAP_OCEAN_WGSL}) : mod,
        entryPoint: caps ? 'fs_ocean_caps' : 'fs_ocean',`);
  edit('    this.noWake = false;',`    this.noWake = false;
    this.closeFoam = false;
    this.capSurface = makeSurface('none', 1, 1, true);`);
  edit('    renderPass.setPipeline(side < -0.5 ? p.pipeline : side > 0.5 ? p.underside : p.crossing);',`    const capView = this.closeFoam && side <= .5 && p === this.noWakePipelines;
    renderPass.setPipeline(capView ? this.capSurface : side < -0.5 ? p.pipeline : side > 0.5 ? p.underside : p.crossing);`);
  return code;
}
