// At a distance the fine veins fall below the pixel footprint. Integrate
// their colour over each leaf pair, retaining cutouts, backlighting, gusts,
// sky irradiance, terrain shadows and the same coastal aerial perspective.
const crown=/* wgsl */`
fn crownSurface(i:TerOut) -> vec4f {
  let d=fwidth(i.jetLocal.xy);
  let uv=i.jetLocal.xy;
  let clump=i.jetLocal.z>39.;
  let pair=sprayLeaf(uv);
  let axis=1.-smoothstep(.01,.11,abs(pair.y));
  let detail=sprayCoverage(uv,d);
  // A wide central lobe reaches full coverage. Constant half coverage
  // would cancel the same MSAA samples on every overlapping branch.
  let t=uv.x-.47;
  let fill=1.-smoothstep(.42,.94,abs(uv.y)+1.14*t*t);
  let distant=smoothstep(.045,.174,d.x+.25*d.y);
  let alpha=select(1.,mix(detail,fill,distant),clump);
  let L=u_w.sunDirBias.xyz;
  let sun=u_w.sunColorFloatBias.xyz;
  let eye=select(u_w.camPosTime.xyz,u_cam.eyeFlags.xyz,COAST_MIRROR);
  let v=i.wPos-eye;
  let len=max(length(v),.0001);
  let ray=v/len;
  let n=normalize(i.wNrm);
  let normal=select(n,-n,dot(n,ray)>0.);
  let nl=dot(normal,L);
  let fold=1.-smoothstep(.04,.19,d.x+.28*d.y);
  let hue=vec3f(.84,.96,.91)+vec3f(.24,.11,.02)*pair.w;
  let tissue=hue*(.78+.21*pair.x+.22*axis*fold+.12*pair.w);
  let albedo=i.paint*select(vec3f(.53,.47,.42),tissue,clump);
  let vis=sampleCombinedShadow(i.wPos+normal*.045);
  let forward=max(0.,dot(ray,L));
  // Match the two-sided leaf lighting in shadeTerrain. In particular a
  // canopy viewed from below should transmit the same afternoon sun.
  let backlight=select(0.,.16-.47*nl,clump);
  let through=select(0.,smoothstep(.02,.87,-nl),clump);
  let beam=max(nl,backlight)*(.17+.83*vis);
  let env=textureSampleLevel(skyIrrCube,linClampSmp,normal,0.).rgb;
  let tint=vec3f(1.)+through*vec3f(.31,.163,-.053);
  let diffuse=albedo*tint*(env*1.43+sun*(beam+.085+.035*forward*forward))/PI;
  let sky=textureSampleLevel(skyCube,linClampSmp,vec3f(0.,1.,0.),u_w.absorptionSkyLod.w).rgb;
  let mist=marineMist(len,ridgeDensity(i.wPos.y));
  return vec4f(mix(diffuse,marineLight(ray,L,sun,sky),mist*.91),alpha);
}
@fragment fn fs_crown(i:TerOut) -> @location(0) vec4f {
  return crownSurface(i);
}
@fragment fn fs_crown_single(i:TerOut) -> @location(0) vec4f {
  let c=crownSurface(i);
  if(c.a<.46){discard;}
  return vec4f(c.rgb,1.);
}
`;

export function transform(source,id){
  if(id!=='scene/terrain.js')return source;
  function edit(a,b){
    if(source.split(a).length!==2)throw Error('Check canopy pass near '+a);
    source=source.replace(a,()=>b);
  }
  edit('fn sprayColor(',crown+'fn sprayColor(');
  // At the overlap, both meshes use exactly the same lighting and leaf
  // cutouts. Bring back the close material, veins and bark progressively.
  edit('  if(i.jetLocal.z<=39.) { return lit; }\n  return vec4f(lit.rgb,sprayCoverage(i.jetLocal.xy,footprint));',`
  let alpha=select(lit.a,sprayCoverage(i.jetLocal.xy,footprint),i.jetLocal.z>39.);
  let crownMix=smoothstep(7.5,21.5,distance(u_w.camPosTime.xyz,i.wPos));
  return mix(vec4f(lit.rgb,alpha),crownSurface(i),crownMix);`);
  // Only the rainforest needs coverage masks. Traditional palms/ferns
  // keep the ordinary early-depth path. 9 and 10 are pipeline keys only.
  edit('const constants = { SURFACE: mode,','const constants = { SURFACE: mode===9||mode===10?3:mode,');
  edit('constants: { ...constants, COAST_BED: Number(submerged) }',
    'constants: mode===10 ? { COAST_MIRROR: constants.COAST_MIRROR } : { ...constants, COAST_BED: Number(submerged) }');
  edit("mode===3 ? (msaa>1?'fs_sprays':'fs_sprays_single')",
    "mode===10 ? (msaa>1?'fs_crown':'fs_crown_single') : mode===9 ? (msaa>1?'fs_sprays':'fs_sprays_single')");
  edit('alphaToCoverageEnabled: msaa>1 && mode===3','alphaToCoverageEnabled: msaa>1 && (mode===9||mode===10)');
  edit('    for (const mode of [0, 1, 3]) {',`    for(const tree of [9,10]){
      this.getPipeline(msaa,true,tree,true);
      this.getPipeline(1,true,tree,true);
    }
    this.getPipeline(1,true,10,false,true);
    for (const mode of [0, 1, 3]) {`);
  edit('    for (const patch of scene.groups) {',`    let current=3;
    for (const patch of scene.groups) {`);
  edit('        if (last) drawGroveRun(pass, plantPlanes, scene.groveBoxes, last, start, count);\n        start = patch.first;',
    `        if (last) drawGroveRun(pass, plantPlanes, scene.groveBoxes, last, start, count);
        const next=patch.template.leafRange?(range===patch.template.closeLeaves?9:10):3;
        if(!shadow&&next!==current){
          pass.setPipeline(this.getPipeline(msaa,true,next,!reflection,reflection));
          current=next;
        }
        start = patch.first;`);
  return source;
}
