// Packed photographic albedo/roughness layers have a matching tangent
// normal, occlusion and relative relief map. Remaining layers hold detail.
// Keep water transport and lighting in linear space.
const helpers = `
fn coveLight(p: vec2f, fw: vec2f) -> f32 {
  let uv = (p - vec2f(-44.,103.)) / vec2f(74.,64.);
  let dist = min(uv, 1. - uv);
  let fade = smoothstep(0.,.055,min(dist.x,dist.y));
  if(fade <= 0.) {return 1.;}
  let lod = min(4.,log2(max(1.,8.*max(fw.x,fw.y))));
  let open = textureSampleLevel(sandTex,linClampSmp,uv,21,lod).a;
  return mix(1.,open,.83*fade);
}
fn linearPlate(c: vec3f) -> vec3f {
  return c * (c * (c * .305306 + .6821711) + .0125229);
}
fn shotStone(point: vec3f, axis: vec3f, layer: i32, dx: vec3f, dy: vec3f) -> vec4f {
  let x = textureSampleGrad(sandTex,linRepSmp,point.zy,layer,dx.zy,dy.zy);
  let y = textureSampleGrad(sandTex,linRepSmp,point.xz,layer,dx.xz,dy.xz);
  let z = textureSampleGrad(sandTex,linRepSmp,point.xy,layer,dx.xy,dy.xy);
  return x * axis.x + y * axis.y + z * axis.z;
}
struct PhotoRelief { offset: vec3f, occlusion: f32 };
fn surfaceSlope(point: vec3f, axis: vec3f, layer: i32, dx: vec3f, dy: vec3f) -> PhotoRelief {
  let x = textureSampleGrad(sandTex,linRepSmp,point.zy,layer,dx.zy,dy.zy).rgb;
  let y = textureSampleGrad(sandTex,linRepSmp,point.xz,layer,dx.xz,dy.xz).rgb;
  let z = textureSampleGrad(sandTex,linRepSmp,point.xy,layer,dx.xy,dy.xy).rgb;
  let gx = vec3f(0.,x.g-.5,x.r-.5);
  let gy = vec3f(y.r-.5,0.,y.g-.5);
  let gz = vec3f(z.r-.5,z.g-.5,0.);
  return PhotoRelief(2. * (gx * axis.x + gy * axis.y + gz * axis.z), dot(vec3f(x.b,y.b,z.b),axis));
}
`;
export function transform(code,id) {
  if(id!=='scene/terrain.js') return code;
  function edit(a,b){
    if(code.split(a).length!==2) throw Error('Check photographic terrain hook near '+a);
    code=code.replace(a,()=>b);
  }
  function after(a,b){edit(a,a+'\n'+b)}
  edit('fn stoneDetail(',helpers+'\nfn stoneDetail(');
  edit('let skyVisibility = select(1.0, i.vCol.r, surfaceMode() == 0u);',`
  var skyVisibility = 1.;
  if (surfaceMode() == 0u) { skyVisibility = i.vCol.r * coveLight(i.wPos.xz,fwXZ); }`);
  edit('bed * (sky * 0.9 + light)','bed * (sky * (.9*coveLight(i.wPos.xz,fwXZ)) + light)');
  // Keep colour sorting and drift attached to the shore. Mineral grit uses
  // a second orientation and scale so the larger ripple train can disappear
  // under the film without the chips disappearing too.
  edit('let fine = textureSampleGrad(sandTex,linRepSmp, p * 1.21 + .04 * n2, 0, ax * 5.8, ay * 5.8);',`
          let wetLine = (1. - smoothstep(.19,.64,dampHeight - .19 * sorted));
          let bankUV = uvA * vec2f(1.41,1.17) + vec2f(.031 * n2,.08 * n3);
          let bankDX = ax * vec2f(1.41,1.17);
          let bankDY = ay * vec2f(1.41,1.17);
          // Skip the absent material at either end of the blend.
          var highSand = vec4f(0.);
          var bedNormal = vec4f(0.);
          var dampSand = vec4f(0.);
          var wetNormal = vec4f(0.);
          if(wetLine<1.) {
            highSand = textureSampleGrad(sandTex, linRepSmp, bankUV, 2, bankDX, bankDY);
            bedNormal = textureSampleGrad(sandTex,linRepSmp,bankUV,3,bankDX,bankDY);
          }
          if(wetLine>0.) {
            dampSand = textureSampleGrad(sandTex, linRepSmp, uvB*.71, 4, bx*.71, by*.71);
            wetNormal = textureSampleGrad(sandTex,linRepSmp,uvB*.71,5,bx*.71,by*.71);
          }
          let exposed = mix(highSand,dampSand,wetLine);
          let grainUV = uvB * 1.55 + vec2f(.13,.55);
          // Fade the finest grit to the measured mip tail when viewed
          // through a metre of water. Recover it during a dive.
          let gritResolve=1. - smoothstep(.39,1.08,wdepth)*smoothstep(-.12,.42,camPos.y);
          var coarse = vec4f(.783,.688,.570,.852);
          var granular = vec4f(.50,.50,.949,.50);
          if(gritResolve>0.) {
            coarse=mix(coarse,textureSampleGrad(sandTex,linRepSmp,grainUV,10,bx*1.55,by*1.55),gritResolve);
            granular=mix(granular,textureSampleGrad(sandTex,linRepSmp,grainUV,11,bx*1.55,by*1.55),gritResolve);
          }
          let crystal = mix(bedNormal,wetNormal,wetLine);
          let silica = linearPlate(exposed.rgb);
          let limestone = linearPlate(coarse.rgb);
          let matte = mix(vec3f(1.04,1.20,1.39),vec3f(1.43,1.8,2.25),wetLine);
          let tintSand = mix(silica * matte,limestone*vec3f(1.15,1.24,1.44),.24+.19*n2);
          let reefMask = 1. - smoothstep(.21,2.68,wdepth);
          let settled = tintSand * mix(.92,1.12,n1) * (.58+.42*crystal.b) * granular.b;
          albedo = mix(albedo,settled,sandMask * (.21+.64*reefMask));
          let fine = vec4f(granular.rg, dot(coarse.rgb, vec3f(.25,.55,.2)) - .218, crystal.a);`);
  edit('let grain = .38 * (sandA.b - .51) + .64 * (sandB.b - .51) + 1.26 * (fine.b - .51);',
    'let grain = .29 * (sandA.b - .51) + .54 * (sandB.b - .51) + .77 * (fine.b - .51);');
  edit('let g = (fine.rg - .5) * .42 + (sandA.rg - 0.5) * (0.55 * ripple)',
  `rough = mix(rough,exposed.a,.63 * sandMask);
          let flank = mix(bedNormal.rg - .5, transpose(turn) * (wetNormal.rg - .5),wetLine);
          let g = -.92 * flank - transpose(turn) * (fine.rg - .5) * .79 + (sandA.rg - 0.5) * (.44 * ripple)`);
  edit('vec3f(.43, .376, .318)','vec3f(.64,.57,.51)');
  // Where the wave covers the rock, retain the algae community and switch
  // to a smoother, much darker microfacet response. Both are triplanar.
  edit('let grain = stoneDetail(p * 1.48 + vec3f(0.17, 0.32, 0.23), Ng);',`
        // Project in metres. Keep the fine relief from distorting its
        // own sampling footprint, especially on the seams of a joint.
        let rockUV = p * vec3f(.41,.47,.41) + vec3f(.1,.3,.6) + vec3f(.017,.032,.019) * r2;
        let dxR = dpdx(rockUV);
        let dyR = dpdy(rockUV);
        let face = shotStone(rockUV,w,6,dxR,dyR);
        let stoneN = surfaceSlope(rockUV,w,7,dxR,dyR);
        // Upper faces and the deep bottom receive no tidal organisms.
        // Save all six algae lookups there without breaking derivatives.
        var patinaSample = face;
        var barnacles = stoneN;
        if (tide > 0.) {
          patinaSample = shotStone(rockUV*1.38,w,8,dxR*1.38,dyR*1.38);
          barnacles = surfaceSlope(rockUV*1.38,w,9,dxR*1.38,dyR*1.38);
        }
        let grain = vec3f(.26 + face.g*.69,1. - stoneN.occlusion,.29 + face.r*.75);`);
  after('albedo = mix(albedo, vec3f(0.55, 0.51, 0.38), 0.61 * shell);',`
        let bandKelp = tide * smoothstep(.21,.68,.32*crag.r + .82*patinaSample.g + .18*r2);
        let basalt = linearPlate(face.rgb) * vec3f(1.35,1.52,1.73) * mix(.70,1.29,r1);
        let kelpBed = linearPlate(patinaSample.rgb) * vec3f(1.14,1.22,1.18);
        let dryRock = mix(basalt,kelpBed,bandKelp);
        let cavityAO = mix(stoneN.occlusion,barnacles.occlusion,bandKelp);
        let planes = clamp(.54 + .94*crag.r - .54*crag.g - .61*crack,.15,1.45);
        albedo = mix(albedo,dryRock * planes * cavityAO,.74);
        let rind = smoothstep(.43,.78,face.r + .3*crag.g - .2*crack) * (1.-tide);
        albedo *= mix(vec3f(.88,.96,1.04),vec3f(1.22,.96,.74),rind);
        albedo = mix(albedo,vec3f(.52,.46,.35), .33*salt*rind);
        mineralRough = mix(face.a,patinaSample.a,bandKelp);`);
  after('var useRunoff = false;', '  var mineralRough = .76;');
  after('N = normalize(Ng - tangent * inverseSqrt(1.0 + 3.2 * dot(tangent, tangent)));',`
        let offsetN = mix(stoneN.offset,barnacles.offset,bandKelp);
        N = normalize(N + .81 * (offsetN - Ng * dot(Ng,offsetN)));`);
  edit('rough = mix(0.81, 0.40, wet) + 0.11 * (1.0 - flat_) - 0.14 * film;',
       'rough = mix(mineralRough,.24 + .15 * mineralRough, wet) + .06 * (1. - flat_) - .095 * film;');
  // Both skin mixes are exactly zero on the untagged stones sharing
  // this pipeline. The texture gradients are already taken outside.
  after('let dermis = smoothstep(.074,.25,i.vCol.r - 2.39 * i.vCol.g);',`
      if (dermis > 0.) {
        let skin = textureSampleGrad(sandTex,linRepSmp,uv * 4.1,19,du * 4.1,dv * 4.1);
        let scales = linearPlate(skin.rgb);
        albedo = mix(albedo, scales * vec3f(1.16,.94,.85), .63 * dermis);`);
  after('dermis * (.27 + .48 * max(pits, plates)));','      }');
  after('albedo = mix(albedo, dust, tidal * salt * (0.22 - 0.16 * polish));', `
      let shard = textureSampleGrad(sandTex,linRepSmp,uv * 1.84,20,du*1.84,dv*1.84);
      let pebble = linearPlate(shard.rgb);
      albedo *= 1. + (.38 - .30 * dermis) * (pebble - vec3f(.31,.24,.17));`);
  // Timber fibres follow individual piles and beams.
  after('albedo = mix(albedo * (1.0 - 0.28 * wet), bleach, 0.68 * wood * salt);',`
    let plankUV = uv.yx * vec2f(1.18,.52) + vec2f(.027,.008) * ring.r;
    let plank = textureSample(sandTex,linRepSmp,plankUV,14);
    let plankRelief = textureSample(sandTex,linRepSmp,plankUV,15);
    let grainColour = linearPlate(plank.rgb) * mix(vec3f(.65,.50,.37),vec3f(.89,.87,.81),pores.g);
    albedo = mix(albedo,grainColour*plankRelief.b*(.92-.51*wet)*(.80+.52*ring.a),wood*.81);`);
  after('rough = select(mix(0.57 + 0.23 * ring.a, 0.29, wet), 0.22 + 0.14 * ring.b, steel);',`
    let fibres = (plankRelief.xy-.5)*wood;
    let grainN = select(vec3f(fibres.x, fibres.y,.79*fibres.x),vec3f(fibres.y,fibres.x,0.),horizontal);
    N = normalize(N + .85*(grainN - Ng*dot(Ng,grainN)));
    rough = mix(rough,plank.a,.68 * (1.-wet) * wood);`);
  after('let tissue = mix(c, chlorophyll, .17 * smoothstep(.0,.067,c.g - c.r));',`
  let plantUV = select(vec2f(blade.x*.43,blade.y*1.2),vec2f(across*.84,p.y*.76),bark);
  let plate = textureSample(sandTex,linRepSmp,plantUV,select(18,16,bark));
  let stem = linearPlate(plate.rgb) * grain * vec3f(.97,1.02,1.10);
  let leafPhoto = linearPlate(plate.rgb);
  let leafHue = mix(tissue, leafPhoto * vec3f(.88,1.24,1.68), .33 * smoothstep(-.01,.046,c.g-c.r));`);
  edit('return PlantTissue(select(tissue * mottling, mix(wood, trunk, .26), bark), bark);',
       'return PlantTissue(select(leafHue * mottling, mix(wood, stem, .79), bark), bark);');
  after('albedo = plant.pigment;',`
    let localStem = i.jetLocal;
    let stemT = (localStem.y+.5)/11.5;
    let stemS = localStem.x+.73*localStem.z - stemT*(4.69-2.58*stemT);
    let stemGeom = textureSample(sandTex,linRepSmp,vec2f(stemS*.84,localStem.y*.76),17);
    if (plant.bark) {
      let ribs = vec3f(stemGeom.r-.5,stemGeom.g-.5, .73*(stemGeom.r-.5));
      N = normalize(N + .84*(ribs-N*dot(ribs,N)));
      albedo *= stemGeom.b;
    }`);
  // Reef and cliff faces retain their physical growth masks.
  after('N = materialNormal(p, Ng, relief);',`
    let reefUV = vec2f(p.x + .47*p.y,p.z + .61*p.y) * .77;
    let lime = textureSample(sandTex,linRepSmp,reefUV,12);
    let porosity = textureSample(sandTex,linRepSmp,reefUV,13);
    let limeHue = linearPlate(lime.rgb);
    albedo = mix(albedo,limeHue, select(.53,.06,living)) * (.47+.53*porosity.b);
    let coralN = vec3f(porosity.r-.5,.47*(porosity.r-.5)+.61*(porosity.g-.5),porosity.g-.5);
    N = normalize(N + .87*(coralN-Ng*dot(coralN,Ng)));`);
  // Two intersecting sets of joints. Weight by the wall's inclination
  // so a plane nearly perpendicular to the rock cannot paint long smears.
  // The second exposure is wider and cooler where it collects runoff.
  edit('tc = mix(tc, mix(basalt, canopy, scrub) * cavity, inland);',`
          let jointPlane = mat3x2f(vec2f(.059,.009),vec2f(.004,.074),vec2f(.015,-.005));
          let crossPlane = mat3x2f(vec2f(-.012,.011),vec2f(-.006,.049),vec2f(.042,.003));
          let skew = vec2f(.17*n3+.029*n1,.08*n3-.028*n1);
          let jointFace = textureSampleGrad(sandTex,linRepSmp,jointPlane*i.wPos+skew,21,jointPlane*terrainDX,jointPlane*terrainDY).rgb;
          let crossFace = textureSampleGrad(sandTex,linRepSmp,crossPlane*i.wPos-skew.yx,21,crossPlane*terrainDX,crossPlane*terrainDY).rgb;
          let crossWeight = smoothstep(.06,.94,w.x+.42*w.y);
          let jointRock = mix(jointFace,crossFace,crossWeight);
          let gullies = smoothstep(.38,.77, .84*ribs.g + .47*(1.-jointRock.g) + .14*n3);
          let mineral = linearPlate(jointRock) * mix(vec3f(1.95,1.76,1.58),vec3f(.74,.94,1.06),gullies);
          let stone = mix(basalt, mineral, .76);
          let rain = .46*gullies*(1.-smoothstep(.36,.74,flat_));
          let moss = smoothstep(.17,.64,flat_+.32*pocket) * smoothstep(.26,.64,leaves+.27*gullies);
          let plantCover = clamp(scrub + (1.-scrub)*(.46*moss+.14*gullies),0.,1.);
          let growth = canopy * mix(vec3f(.51,.69,.88),vec3f(1.14,1.24,.82),smoothstep(.24,.55,jointRock.g+.18*pocket));
          tc = mix(tc,mix(stone,growth,plantCover)*cavity*(1.-rain),inland);`);
  after('color *= 1.0 - 0.43 * wet;',`
    let valleyUV = vec2f(p.x+.67*p.z,p.y+.24*p.z)*.24;
    let talus = textureSample(sandTex,linRepSmp,valleyUV,12);
    color = mix(color,linearPlate(talus.rgb)*(.6+.51*cavity)*(1.-.58*wet),.45*(1.-growth));`);
  return code;
}
