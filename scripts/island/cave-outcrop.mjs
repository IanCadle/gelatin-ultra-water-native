// Shared by the heightfield and the overhanging shell. Projection is in
// headland metres. The second row of each transform follows the dip of
// the rock beds, with independent lateral orientations for the two scales.
export const crustWGSL=/* wgsl */`
const CLIFF_BASE=mat3x3f(vec3f(.124,-.008,-.026),vec3f(.009,.133,.014),vec3f(.025,-.019,.123));
const CLIFF_BED=mat3x3f(vec3f(.067,-.004,.021),vec3f(.006,.072,.009),vec3f(-.021,-.01,.067));
const CLIFF_WASH=vec3f(.158,.12,.155);
const CLIFF_PORE=.633;
fn cliffFlow(p:vec3f)->vec3f{
  // Deflect fabric around the broader joints. The small derivative
  // relative to CLIFF_BASE prevents the projection folding back on itself.
  return .048*sin(.26*p.yzx+.19*p.zxy)+.017*sin(.48*p-.24*p.zxy);
}
fn cliffWeights(g:vec3f)->vec3f {
  // Both sides of a smooth edge must sample the same material. A face
  // derivative here can swap entire texture layers across a diagonal.
  // Keep the fourth-power falloff and cull grazing axes continuously.
  let sq=g*g;
  let weights=max(vec3f(0.),sq*sq-.002);
  return weights/max(1.e-6,dot(weights,vec3f(1.)));
}
// One sun texel covers 27 cm of the desktop coast. Comparing all four
// depths against a single value creates false ribs on a sloping wall.
// Reconstruct each tap on the common receiver plane. Interpolate the
// geometric normal so even the bias is continuous across smooth edges.
// Fine relief is independent of this coarse occlusion calculation.
fn cliffShadow(p:vec3f,n:vec3f)->f32 {
  let m=u_w.sunShadowMatrix;
  let sc=m*vec4f(p,1.);
  let uv=vec2f(.5+.5*sc.x,.5-.5*sc.y);
  let mobile=sampleFloatShadow(p);
  if(any(uv<=vec2f(0.))||any(uv>=vec2f(1.))||sc.z<=0.||sc.z>=1.){ return mobile; }
  let size=vec2f(textureDimensions(sunShadowTex));
  let local=(m*vec4f(n,0.)).xyz;
  let sx=vec3f(m[0].x,m[1].x,m[2].x);
  let sz=vec3f(m[0].z,m[1].z,m[2].z);
  // The matrix is orthographic, with equal horizontal and vertical
  // scales. In screen coordinates the vertical axis is inverted.
  let tilt=2.*dot(sz,sz)/max(1.e-16,dot(sx,sx)*max(abs(local.z),.000024));
  let slope=vec2f(-local.x,local.y)*(sign(local.z)*tilt)/size;
  let pt=uv*size-.5;
  let a=fract(pt);
  let bias=u_w.sunDirBias.w;
  let originZ=sc.z-1.2*bias-dot(slope,a);
  // Use explicit depth loads. The existing sky sampler is filtering,
  // which is incompatible with a non-comparison depth gather in WebGPU.
  let low=vec2i(floor(pt));
  let hi=vec2i(size)-1;
  let p0=clamp(low,vec2i(0),hi);
  let p1=clamp(low+1,vec2i(0),hi);
  let z=vec4f(textureLoad(sunShadowTex,vec2i(p0.x,p1.y),0),
              textureLoad(sunShadowTex,p1,0),
              textureLoad(sunShadowTex,vec2i(p1.x,p0.y),0),
              textureLoad(sunShadowTex,p0,0));
  // A narrow depth penumbra suppresses self-shadow flicker when the
  // receiver spans a gentle bend. Fully lit flat surfaces stay at 1.
  let fade=vec4f(max(1.e-8,.92*bias));
  let tapDepth=originZ+vec4f(slope.y,slope.x+slope.y,slope.x,0.);
  let lit=smoothstep(-fade,fade,z-tapDepth);
  return min(mobile,mix(mix(lit.w,lit.z,a.x),mix(lit.x,lit.y,a.x),a.y));
}
fn cliffWater(y:f32,slab:vec3f,shale:vec3f,mineral:vec3f)->f32 {
  let level=y+.51*(mineral.g-.36)+.43*(slab.g-shale.g);
  let tide=1.-smoothstep(.21,1.35,level);
  let weep=smoothstep(.18,.35,shale.r-slab.g+.17*mineral.g);
  return max(tide,.41*weep);
}
fn seaCliff(p:vec3f,g:vec3f,bend:vec3f,slab:vec3f,shale:vec3f,mineral:vec3f,
            detail:f32,wet:f32,deposit:f32,fracture:f32,exposure:f32)->vec3f {
  // Cross-cut the beds with broad channels draining from the upper
  // faces. The vertical joints interrupt the inclined cleavage, leaving
  // irregular islands of exposed core between the oxidised patches.
  let runoff=sin(.52*p.x-.071*p.y+.31*p.z+16.*bend.y+1.23*shale.g);
  let joint=dot(bend,vec3f(8.,-5.,11.));
  let dip=p.y-.06*p.x-.14*p.z+.65*joint;
  let seam=sin(.78*dip+.82*joint+1.24*shale.r);
  let shelter=1.-smoothstep(.28,.94,exposure);
  let hollow=1.-smoothstep(.17,.49,shale.g);
  let course=smoothstep(.23,.92,runoff+.5*hollow+.17*shelter);
  let worn=smoothstep(-.81,.85,joint+.23*seam-.48*course+1.69*(shale.r-.32)+.22*g.y);
  let oxide=smoothstep(.027,.156,shale.r-shale.b+.074*slab.r)*worn;
  let fresh=vec3f(.043,.05,.058);
  let bleached=vec3f(.202,.192,.179);
  let rind=mix(fresh,bleached,.09+.81*worn+.10*deposit);
  let ash=mix(rind,vec3f(.238,.151,.089),.67*oxide);
  let grain=clamp(.4+1.04*slab.g+.49*shale.r+.2*(detail-.5),.4,1.47);
  let damp=shelter*course;
  let colour=ash*grain*(.42+.58*fracture)*(1.-.37*damp);
  // Splash leaves a pale, broken salt line above the darker tide mark.
  let spray=1.-smoothstep(.21,1.21,abs(p.y-1.42+.62*(slab.r-.37)));
  let salt=.28*spray*smoothstep(.31,.61,shale.g+.17*deposit);
  let stone=mix(colour,vec3f(.269,.253,.217),salt)*(1.-.52*wet);
  // Only the pockets on upward shelves can retain a bed of wet soil.
  // The green plate describes individual fronds inside these colonies;
  // it is not a broad wetness mask on sunlit vertical stone.
  let shelf=smoothstep(.19,.69,g.y+.17*hollow+.31*damp);
  let spores=.53*mineral.g+1.21*(mineral.g-mineral.r)+.22*hollow+.22*course+.18*shelter+.13*wet;
  let growth=smoothstep(.32,.64,spores)*shelf*smoothstep(1.3,3.65,p.y);
  let moss=mix(vec3f(.018,.035,.011),vec3f(.093,.131,.032),smoothstep(.21,.6,mineral.g));
  return mix(stone,moss,.87*growth);
}
`;
