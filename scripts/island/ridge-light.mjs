// One material response for the exterior ridge and the two shoulders of
// the gorge. All arguments come from the existing projections. No new
// terrain buffers, samplers or per-pixel reads are needed.
const upland = `
struct RidgeSkin {
  diffuse: vec3f,
  cover: f32,
  lip: f32
}

// Keep the dry-season line winding through the gullies. A shelf can hold
// topsoil and trees, but a sheer face only keeps lichen near a water seam.
fn ridgeSkin(p:vec3f, grade:f32, runoff:f32, n:vec3f, ribs:vec3f,
             plate:vec3f, detail:vec3f, ao:f32) -> RidgeSkin {
  let broken = max(ribs.g,.72*(1.-ao));
  let chute = smoothstep(.28,.84,runoff+.24*(ribs.g-.5)+.3*(.51-plate.g));
  let bed = dot(p,vec3f(.115,1.,-.078)) + 4.4*n.z + .79*plate.r;
  let split = fract(.074*bed + .21*ribs.r + .094*n.x);
  let line = 1.-smoothstep(.012,.078,abs(split-.52));
  let seam = line*smoothstep(.33,.71,plate.g+.24*ribs.b);
  let oxide = smoothstep(.41,.78,.62*plate.r+.37*ribs.r+.38*(n.z-.44)-.21*chute);
  let wash = smoothstep(.27,.84,.49*broken+.46*(1.-plate.g)+.52*chute);
  let rock = mix(vec3f(.069,.080,.084),vec3f(.336,.266,.198),oxide);
  let crust = linearPlate(plate)*mix(vec3f(1.27,1.19,1.13),vec3f(.69,.80,.86),wash);
  let grain = clamp(1.+1.62*(detail.g-.49)+.74*(ribs.r-.47),.52,1.44);
  let stone = mix(rock,crust,.59)*grain*(1.-.37*seam-.23*wash-.19*chute);

  let damp = .35*chute+.28*wash+.27*broken+.26*seam;
  let crown = .5*ribs.b+.28*plate.b+.65*detail.g-.38*detail.r;
  let debris = .32*(n.x-.5)+.22*(n.z-.5)+.47*(crown-.51);
  let soil = grade+.36*(n.y-.5)+debris+.18*runoff-.11*chute-.12*seam;
  let wood = smoothstep(.52,.71,soil)*(1.-smoothstep(78.,126.,p.y+14.*n.z));
  let moss = smoothstep(.27,.71,grade+.19*debris+.18*damp)
           * smoothstep(.47,.84,crown+.68*damp)*(.29+.51*damp);
  let cover = saturate(max(wood,moss));
  let sunlit = smoothstep(.21,.79,.42*n.x+.41*n.z+.34*crown-.36*runoff);
  let fern = mix(vec3f(.009,.039,.021),vec3f(.092,.145,.039),sunlit);
  let leaves = clamp(.79+2.11*(crown-.51)+.72*(n.y-.5),.28,1.57);
  let growth = fern*leaves*(1.-.47*seam-.17*broken);
  let cavity = clamp(.97+.74*(plate.g-.5)+.46*(ribs.b-.52)-.52*broken,.25,1.27);
  return RidgeSkin(mix(stone,growth,cover)*cavity,cover,seam);
}

// A high shoulder sees less salt aerosol than a beach at the same range.
// Apply this to the trees too so they stay in the same air as their roots.
fn ridgeDensity(h:f32) -> f32 {
  return u_w.opticsParams.w*(1.-.29*smoothstep(6.,36.,h))/(1.+.007*max(h,0.));
}
`;

const mainland = `
          let stream = clamp(1.-i.vCol.b,0.,1.);
          let clump = shotStone(weather,w,6,terrainDX*.213,terrainDY*.213).rgb;
          let grade = mix(flat_,abs(faceNormal.y),.12);
          let skin = ridgeSkin(i.wPos,grade,stream,vec3f(n1,n2,n3),ribs,jointRock,clump,pores.occlusion);
          tc = mix(tc,skin.diffuse,inland);
          let tangent = pores.offset-Ng*dot(pores.offset,Ng);
          let scarp = smoothstep(.21,.82,1.-grade);
          let bevel = inland*(1.-skin.cover)*(.054+.13*scarp+.15*skin.lip);
          // Salt and iron weather the projecting edge, while the joint
          // receives less diffuse sky and reflected light from the basin.
          grainSky *= 1.-inland*(.18*(1.-pores.occlusion)+.13*skin.lip);
          N = normalize(mix(Ng,faceNormal,bevel)+tangent*inland*(1.16-.49*skin.cover));`;

// The river runs towards +Z, then turns east. Soften the change of
// vegetation well inside both cut banks. Preserve the streambed and the
// rock spattered with water directly below the falls.
const apron = `
    let east = 54.*smoothstep(65.,125.,p.z);
    let bank = abs(p.x-east);
    let side = smoothstep(15.,25.,bank);
    let reach = max(smoothstep(117.,139.,-p.z),smoothstep(88.,117.,p.z));
    let flank = max(side,reach)*(1.-smoothstep(.12,.94,stream));
    let shore = smoothstep(76.,115.,p.z);
    var local = vec3f(.5);
    if(flank>0.) {
      local = vec3f(tn(p.xz*.08),tn(p.xz*.6),tn(p.xz*.013));
    }`;

export function transform(source,id) {
  if(id!=='scene/terrain.js')return source;
  let code=source;
  function edit(key,value) {
    if(!key||code.split(key).length!==2)throw Error('Check ridge lighting near '+key.slice(0,64));
    code=code.replace(key,()=>value);
  }
  // A comparison can omit the highlands stage altogether.
  if(!code.includes('ter.runoff'))return code;
  const start=code.indexOf('          let bed = vec3f(jointRock.g,1.-pores.occlusion,jointRock.r);');
  const end=code.indexOf('\n        }',start);
  if(start<0||end<=start)throw Error('Missing highland surface');
  edit(code.slice(start,end),mainland);
  const fn='fn valleyLight(';
  edit(fn,upland+fn);
  const stream='    let stream = select(0.0, i.vCol.b, surfaceMode() == 0u);';
  edit(stream,stream+apron);
  // Retain the original organic film sample near the falls. Where the
  // cliff opens to the island re-use that slot for the large mineral plate.
  // The film fades out before the layer changes, the plate fades in after.
  edit('let colony = shotStone(stonePos*3.67,axes,8,stoneDx*3.67,stoneDy*3.67).rgb;',`
    let outer = flank>.21;
    let mineralPoint = p*.067+vec3f(.083*local.z,.048*local.x,-.058*local.z);
    let freq = select(3.67,.067/.279,outer);
    let samplePoint = select(stonePos*3.67,mineralPoint,outer);
    let colony = shotStone(samplePoint,axes,select(8,21,outer),stoneDx*freq,stoneDy*freq).rgb;
    let film = 1.-smoothstep(0.,.21,flank);`);
  edit('let spores = smoothstep(.012,.173,colony.g-.5*(colony.r+colony.b));',
       'let spores = mix(.31,smoothstep(.012,.173,colony.g-.5*(colony.r+colony.b)),film);');
  edit('1.68*colony.g+.58*face.g','1.68*mix(.45,colony.g,film)+.58*face.g');
  const ambient='    ambient = (.50 + .32*bench) * (.47 + .56*cavity);';
  edit(ambient,ambient+`
    if(flank>0.) {
      let plate = mix(face.rgb,colony,smoothstep(.21,.74,flank));
      let skin = ridgeSkin(p,saturate(Ng.y),0.,local,base,plate,face.rgb,pores.occlusion);
      let sandLine = 1.7+1.45*local.z+.65*local.x+.46*(local.y-.5);
      let sand = mix(vec3f(.765,.656,.504),vec3f(.597,.444,.291),local.x);
      let toe = shore*smoothstep(.69,.94,Ng.y)*(1.-smoothstep(sandLine,sandLine+2.4,p.y));
      let dry = smoothstep(.4,4.2,p.y);
      let ground = mix(skin.diffuse,sand*mix(.54,1.,smoothstep(.02,.64,p.y)),toe);
      let fade = flank*max(toe,dry);
      color = mix(color,ground,fade);
      ambient = mix(ambient,.9,fade);
      specular *= 1.-.86*fade;
    }`);
  edit('marineMist(dist,u_w.opticsParams.w)),1.0);','marineMist(dist,ridgeDensity(p.y))),1.0);');
  edit('let pathDensity = u_w.opticsParams.w / (1.0 + 0.007 * max(hgt, 0.0));',
       'let pathDensity = ridgeDensity(hgt);');
  return code;
}
