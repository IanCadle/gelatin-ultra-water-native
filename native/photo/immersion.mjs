// Shared submerged view. Keep submerged surfaces registered with the depth
// buffer. Refraction belongs at the air/water boundary, not at every pixel.
export function transform(code, id) {
  if (!['engine/PostFX.js','water/UnderwaterPass.js','water/MarineSnow.js','water/OceanSurface.js','scene/shoal.js','scene/terrain.js'].includes(id)) return code;
  code = code.replaceAll('\r\n','\n');
  function edit(a, b) {
    if (code.split(a).length !== 2) throw Error('Update submerged pass in '+id+' near '+a.slice(0,65));
    code = code.replace(a, () => b);
  }
  function region(first,last,b) {
    const start = code.indexOf(first), end = code.indexOf(last,start);
    if (start < 0 || end < start) throw Error('Missing '+first+' in '+id);
    edit(code.slice(start,end),b);
  }
  if (id === 'water/UnderwaterPass.js') {
    // Two-term Henyey-Greenstein phase function. The broad return lobe
    // makes shafts visible when looking away from the sun. Filter the
    // existing caustic map with the footprint of the marching interval.
    region('    let g = 0.7;', '    let dbase =', `
    let cosine = clamp(mu,-1.,1.);
    let forward = .5644*pow(1.4356-1.32*cosine,-1.5);
    let backward = .8775*pow(1.1225+.70*cosine,-1.5);
    let phase = mix(forward,backward,.23)/(4.*PI);
`);
    edit('acc += waveCaustic(entry, pd, lod) * lit * transmission * smoothstep(0.0, 0.6, pd);', `
      let flux = waveCaustic(entry, pd, max(1.,lod-.49));
      let contrast = .31+.69*smoothstep(.05,1.45,pd);
      let focused = max(0.,1.+(flux-1.)*(1.+.62*contrast));
      acc += focused * lit * transmission * smoothstep(.0,.38,pd);`);
  }
  if (id === 'water/MarineSnow.js') {
    edit('let col = tint * light * exp(u_w.absorptionSkyLod.xyz * p.y) * 4.0 * (0.4 + fract(aSeed.y * 37.1));',`
  let sun = -refract(-u_w.sunDirBias.xyz,vec3f(0.,1.,0.),.75019);
  let glimmer = max(0.,dot(normalize(p-camPos),sun));
  let grain = fract(aSeed.y * 37.1);
  let glint = 1. + glimmer*glimmer*glimmer*2.6;
  let col = tint * light * exp(u_w.absorptionSkyLod.xyz * p.y) * glint*(1.75+7.1*grain*grain);`);
  }
  if (id === 'engine/PostFX.js') {
    region('  // WebGPU Y-down UV: map to upstream', '  let ndc = vec2f(uv.x', `
  // The camera and scene share the medium. Reuse the exact depth-tagged
  // sample at the lens so the pier, fish and grains cannot shear apart.
  let uv = uv0;
  let pxI = vec2i(gid.xy);
  var col = src.rgb;
  let tagA = src.a;

`);
    // Integrate the diffuse field along the ray. At distance s the light
    // has already been filtered by d - s * dir.y metres of overlying water.
    // Coefficients are per metre. The directional shafts are integrated in
    // a separate pass and account for the focused part of the sunlight.
    region('  let fogCol = u_w.scatterGlint.xyz', '  if (u_w.underParams.y > 0.0)', `
  let kd = .72 * absorption;
  let incident = exp(-kd * d);
  let terminal = exp(-kd * max(0., d - dir.y * dist));
  let T = exp(-sigT * dist);
  let integral = clamp((incident - T * terminal) * sigT /
                       max(sigT - kd * dir.y, vec3f(1e-6)), vec3f(0.), 1. - T);
  let diffuse = ambient + u_w.sunColorFloatBias.xyz * (.54 * max(u_w.sunDirBias.y, 0.));
  let bounce = mix(.47, 1.36, .5 * dir.y + .5);
  let returning = u_w.scatterGlint.xyz * vec3f(1.11,.93,1.17);
  col = col * T + returning * diffuse * integral * bounce;
`);
    edit('u_w.underParams.x * u_w.underParams.y);','u_w.underParams.x * u_w.underParams.y * 2.12);');
  }
  if (id === 'water/OceanSurface.js') {
    edit('exp(-absorption * path) * (.77 * trust)', 'exp(-(absorption + vec3f(u_w.underParams.x)) * path) * (.90 * trust)');
    edit('let COS_CRIT = 0.6614;', 'let COS_CRIT = sqrt(1. - 1. / (1.332 * 1.332));');
    // Refract from water into air. Compute both Fresnel polarizations and
    // use the resulting transmitted direction to project the above-water
    // scene. Reject geometry between the camera and the water boundary.
    region('      var Tdir = refract(-V, Nu, 1.33);', '      let aT = max(alpha * 1.4, 0.03);', `
      let etaExit = 1.332;
      let ci = clamp(cosI, 0., 1.);
      let ct = sqrt(max(0., 1. - etaExit * etaExit * (1. - ci * ci)));
      let Tdir = normalize(-etaExit * (V + ci * Nrm) + ct * Nrm);
      let amplitudes = vec2f(etaExit * ci - ct, ci - etaExit * ct) /
                       max(vec2f(etaExit * ci + ct, ci + etaExit * ct), vec2f(.0001));
      let Fu = .5 * dot(amplitudes, amplitudes);
      // Aim at the local pier/shore height. Bound parallax for very
      // oblique air rays, where the colour buffer runs out of coverage.
      let reachAir = clamp((1.72 - i.worldPos.y) / max(.1,Tdir.y), .25, 8.);
      let projectedAir = u_w.viewProj * vec4f(i.worldPos + reachAir * Tdir, 1.);
      let offsetAir = .5 + vec2f(.5,-.5) * projectedAir.xy / max(.02,projectedAir.w) - uv;
      let wuv = uv + offsetAir * (.24 * inverseSqrt(.0576 + dot(offsetAir,offsetAir)));
      let margin = max(abs(wuv.x - .5), abs(wuv.y - .5));
      let aboveD = sampleSceneDepthRZ(wuv, resI);
      let visibleAir = aboveD > 1e-6 && margin < .5 && projectedAir.w > .02 &&
                       linearDepthRZ(aboveD, nearP, farP) > -vp.z + .008;
      var above: vec3f;
      if (visibleAir) {
        above = textureSampleLevel(sceneColorTex, linClampSmp, wuv, 0.).rgb;
      } else {
        above = skyLod(Tdir, clamp(log2(max(alpha * 900., 1.)), 0., skyMaxLod));
      }
`);
    edit('sunColor * sunLobe * shade, deep, Fu)', 'sunColor * sunLobe * shade * select(1.,0.,visibleAir), deep, Fu)');
    // Integrate the entrained air below a breaking wave along the ray.
    // Near-surface bubbles travel with the overturning lip. Older parcels
    // lag its advance and spread below it. The coastal history carries
    // them onto the trailing face. Stop at the eye on a lens crossing.
    edit('    let cover = max(foam, shoreFoam);', `
    let rolling = max(shore.lip,.72*shore.foam*exposure);
    let crushing = (1.-smoothstep(.18,.85,jac))*smoothstep(.03,.49,i.worldPos.y);
    let plunging = clamp(max(rolling,crushing)+.39*residual,0.,1.);
    let cover = clamp(max(max(foam,shoreFoam),.46*plunging),0.,1.);`);
    region('    let air = foamTint * (ambientU','    // Encode underside tag', `
    if(cover>.006) {
      // Filter both scales on the actual water-surface footprint. Move
      // the lookup in world space to keep parallax when diving past a pile.
      let density = smoothstep(.012,.82,cover);
      let spread = .048+.66*plunging+.19*density;
      let slant = min(dist,min(1.62,spread/max(.27,abs(cosI))));
      let drift = (V.xz-.51*shore.dir)*slant;
      let fracTime = tTime*.16;
      let cells = textureSampleGrad(foamPhoto,linRepSmp,
          (i.vXZ+.18*drift)*.59+shore.dir*fracTime,dxXZ*.59,dyXZ*.59);
      let suspended = textureSampleGrad(foamTex,linRepSmp,
          (i.worldPos.xz+.76*drift)*.36+.23*(cells.ba-.5)-vec2f(.19,.27)*fracTime,
          dxW*.36,dyW*.36);
      let lacy = smoothstep(.21,.81,.66*cells.r+.34*cells.g+.44*(suspended.g-.5));
      let cloud = smoothstep(.19,.81,suspended.r+.37*(cells.g-.5));
      let plume = (.15+.85*cloud)*(.35+1.44*plunging)*slant;
      let mist = 1.-exp(-cover*(plume*2.03+lacy*2.38+.18));
      let foamLight = ambientU*.34+sunColor*(shade*(.12+.31*max(NoL,0.)));
      let filtering = exp(-absorption*(.13+.91*slant));
      let air = foamTint*foamLight*filtering*vec3f(.73,.93,1.02)*(.61+.68*lacy+.22*cloud);
      colU = mix(colU, air, mist);
    }
`);
  }
  if (id === 'scene/terrain.js') {
    // Give the landing hardware the same salt line as the piles. The
    // weathering is mounted in pier space so no screen noise crawls over
    // the rails. Reuse filtered timber pore samples for abrasion.
    const clearCoat = 'varnish = select(max(0.36 * wet, 0.0), 0.72, steel);';
    edit(clearCoat, clearCoat + `
    if (steel) {
      let polished = smoothstep(.21,.36,albedo.r);
      let patina = min(1., .60*algae + .74*salt + .20*scars);
      rough = mix(.36, .141, polished) + .066 * pores.a + .21 * patina;
      metal = .95 - .68 * patina;
      albedo = mix(albedo, vec3f(.17,.18,.094) * (.6+.6*pores.r), patina);
      varnish *= 1. - .81 * patina;
    } else if (wood < .03 && albedo.r > .18) {
      let wear = smoothstep(.46,.74,pores.b+.22*scars);
      albedo = mix(albedo, vec3f(.63,.52,.39), .26*wear);
      albedo *= .84 + .26 * plankRelief.b;
      rough = .54 + .22*wear;
      varnish = .16 * (1. - wear);
    }`);
    const spec = 'var envSpec = textureSampleLevel(skyPrefCube, linClampSmp, R, rough * 4.0).rgb * envScale;';
    edit(spec, spec + `
  if (surfaceMode() == 5u && metal > .42) {
    let polished = 1. - smoothstep(.16,.42,rough);
    let angular = textureSampleLevel(skyCube,linClampSmp,R,2.65+rough*6.).rgb;
    let colourBelow = u_w.scatterGlint.xyz * (envDiff + sunColor * max(sunDir.y,0.));
    let shoreLight = mix(angular, colourBelow, .64 * smoothstep(.015,.39,-R.y));
    envSpec = mix(envSpec, shoreLight, polished);
  }`);
  }
  if (id === 'scene/shoal.js') {
    // The fork flexes behind the peduncle. Let the tips lag the root and
    // rotate the membrane normals with that flex. No extra vertex stream.
    edit('  let world = pose.xyz + abs(pose.w) * (basis * local);', `
  if (p.w > .99) {
    let span = max(0., -.35 - p.x);
    let finPhase = a - .6 * abs(p.y) - 1.7 * span;
    local.z -= span * .24 * cos(finPhase);
    rotated.x += .24 * cos(finPhase) * rotated.z;
  }
  let world = pose.xyz + abs(pose.w) * (basis * local);`);
    // Reduce the flat, opaque look of the fins using broad backlighting.
    // The head and belly get a filtered silvery flank under the lateral line.
    edit('  let ambient = vec3f(.42,.57,.64) * (.8 + .56 * n.y);', `
  let tilt = clamp(.5 + .5 * n.y, 0., 1.);
  let dome = mix(vec3f(.15,.21,.19), vec3f(.56,.78,.93), tilt);
  let ambient = dome * mix(vec3f(1.), trans, .44);
  let sheen = flank * (1. - shoulder) * (.5 + .5 * scale);
  let nacre = mix(vec3f(.20,.38,.48), vec3f(.98,.92,.69), flash);
  skin = mix(skin, nacre, .45 * sheen * select(1.,0.,fin > 0.));
  if (fin > 0.) {
    let back = max(dot(-view,sun),0.);
    let membrane = smoothstep(.015,.09,abs(uv.y));
    skin = mix(skin, vec3f(.33,.50,.56), membrane * (.18 + .45 * back));
  }`);
    edit('glint * .63 + .036 * rim + (.139 + .115 * flank) * flash', 'glint * .69 + .045 * rim + (.08 + .20 * flank) * flash');
  }
  return code;
}
