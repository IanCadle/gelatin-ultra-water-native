// Photo optical pass. Runs after native/realism/ocean.mjs. One set of water
// normals feeds reflection, transmission and glitter. No new resources or
// scene-depth lookups. The original below-water and foam shaders stay intact.
export function transform(code, id) {
  if (id !== 'water/OceanSurface.js') return code;
  code = code.replaceAll('\r\n','\n');
  function edit(a, b) {
    const pos = code.indexOf(a);
    if (pos < 0 || pos !== code.lastIndexOf(a)) throw Error('Update native water optics near ' + a.slice(0,70));
    code = code.slice(0,pos) + b + code.slice(pos+a.length);
  }
  function block(a, b, replacement) {
    const start = code.indexOf(a), end = code.indexOf(b,start);
    if (start < 0 || end < 0) throw Error('Missing native optics block ' + a);
    edit(code.slice(start,end),replacement);
  }

  // Shore displacement fades in thin water but surface tension still
  // carries the shortest wind train. Keep the 2.1 m FFT slope and its
  // second moment coupled. Do not restore the long waves over dry sand.
  edit('    s3 = textureSampleGrad(slopeArray, linRepSmp, uv3, 3, gx3, gy3) * damp.z;', `
    let littleWaves = damp.z + 0.41 * (1. - damp.z) * smoothstep(.008,.31,damp.z);
    s3 = textureSampleGrad(slopeArray, linRepSmp, uv3, 3, gx3, gy3) * littleWaves;`);
  edit('s3.z *= damp.z; s3.w *= damp.z;', 's3.z *= littleWaves; s3.w *= littleWaves;');
  // Keep a centimetre-scale wind pattern on the long curved shoulders.
  // The texture gradients use the same windScale and horizontal orbit.
  edit('let windScale = vec2f(0.76, 0.45);','let windScale = vec2f(.69, 1.08);');
  edit('let capillary = mix(0.076, 0.153, slick) * (1.0 - 0.52 * smoothstep(0.0, 0.88, depthBelow) + 1.42 * fetch);',
    `let eddyStrength = smoothstep(.015,.42,dot(localSlope,localSlope));
    let capillary = mix(.109, .246, slick) * (1.02 + .79 * fetch + .86 * eddyStrength);`);
  edit('slope += (wind.ba - 0.5) * (resolve * capillary);',
    'slope += (wind.ba - .5) * vec2f(.72, 1.18) * (resolve * capillary);');

  // Retain some lateral Snell displacement at walking height. Its depth
  // rejection remains in place for piles or rocks crossing the ray.
  edit('let radius = 0.0017 + 0.11 * incidence * incidence;',
    'let radius = .0018 + .0058 * smoothstep(.055,.24,viewSlope) + .096 * incidence * incidence;');
  // A projected hit above sea level is not valid bed colour. In a
  // sloping breaker this used to stretch dry beach up the wave face.
  // Recover height from the existing depth read and the screen shift.
  edit('let edge = max(abs(ruv.x - 0.5), abs(ruv.y - 0.5));', `
      let dyView = 2. * (uv.y - ruv.y) / u_w.projMat[1].y;
      let hitY = camPos.y + hit * (dyView * u_w.camWorld[1].y - V.y / viewCos);
      let edge = max(abs(ruv.x - 0.5), abs(ruv.y - 0.5));`);
  edit('* smoothstep(0.015, 0.12, hit - waterDepth)',
    '* smoothstep(.015, .12, hit - waterDepth) * (1. - smoothstep(.015,.21,hitY - i.worldPos.y))');
  edit('T = exp(-absorption * opticalPath);', `
    // Red dies off first along the sloping shelf. Turbulent troughs
    // extinguish a little more of the bottom through the sheet of water.
    let agitation = min(1., .55 * abs(i.worldPos.y) + .4 * shoreFoam + .36 * residual);
    let aeration = min(1., shore.lip + .65 * bubbles + .45 * shoreFoam);
    let extinction = absorption * vec3f(1.2, 1.035, 1.08) * (1. + .38 * agitation);
    T = exp(-(extinction + .063 * aeration) * opticalPath);`);

  // Shape the response along the moving breaker. The base is shadowed
  // even when the crest is white. Below it a thin green band transmits
  // direct sun along short paths through water on the lip of the curl.
  block('  // Resolve a sunlit turquoise shelf', '  var body = refracted * T', `
  let h = max(i.worldPos.y, 0.);
  let shelf = 1. - smoothstep(.83, 9.5, depthBelow);
  let steep = 1. - Nrm.y*Nrm.y;
  let run = smoothstep(.045,.49,shore.wave0.x);
  let relative = i.worldPos.y / max(.31, shore.wave0.x);
  let shoulder = smoothstep(.17, 1.13, relative);
  let lee = smoothstep(-.12,.56,dot(Nrm.xz,shore.dir));
  let core = run * (.26 + .74 * lee) * (1. - shoulder);
  let scatterLight = ambient + sunColor * ((.13 + .87*shadow) * max(sunDir.y, 0.));
  let waterTint = mix(vec3f(.53,.385,.776), vec3f(.95,1.19,1.02), shelf);
  let daylight = smoothstep(.06,.41,sunDir.y);
  let loss = 1. - daylight * (.38 * core + .21 * (1. - smoothstep(-.1,.78,NoL)));
  let shallows = 1. + .76 * exp(-.48 * max(depthBelow, 0.));
  var inscatter = (scatterCol * scatterLight * waterTint * shallows + .008 * ambient) * loss;
  let alignment = clamp(-dot(sunDir,V), 0., 1.);
  let wrap = clamp(.42 - .58 * dot(sunDir,V),0.,1.);
  let forwardLight = wrap * wrap * wrap;
  let backFace = clamp(.5 - .5*NoL,0.,1.);
  let k1 = u_w.sssParams.x * h * (alignment*alignment*alignment*alignment) * backFace*backFace*backFace;
  let k2 = u_w.sssParams.y * NoV * NoV;
  var sss = (k1 + k2 + u_w.sssParams.z * max(NoL,0.)) * scatterCol * sun;
  let compression = max(shore.lip, (1. - smoothstep(.08,.72,jac)) * smoothstep(.01,.32,h));
  let thin = max(compression, run * shoulder * (.43 + .57 * lee));
  if (thin > .001) {
    let chord = mix(2.66, .27, min(1., .75*thin + .43*steep));
    let beam = sun * exp(-absorption * chord);
    let volume = scatterCol * vec3f(.85,1.46,1.18) * (.79 + 2.26 * forwardLight);
    let entrained = max(shore.lip, crestLace) * (.36 + .64 * steep);
    let cloudy = foamTint * entrained * (.023 + .107 * forwardLight);
    sss += beam * (volume * thin + cloudy);
  }
`);
  edit('    let ext = 0.7 * turb;', '    let ext = .88 * turb;');
  edit('    body = mix(body, milky, 0.24 * suspension);',
    '    body = mix(body, milky, (.13 + .18 * shoulder) * suspension);');
  edit('  // Light returned from submerged bubbles persists after the lace dissolves.',
    `  // Crests shelter the adjacent trough from direct sunlight.
  // Leave the thin run-up sheet clear over the sand.
  body *= 1. - daylight * core * smoothstep(.06,.55,column) * vec3f(.32,.24,.125);
  // Light returned from submerged bubbles persists after the lace dissolves.`);

  // Air-water Fresnel is strong at the beach's glancing angles. Keep the
  // reflected horizon broken by waves and retain sharp pier fragments.
  edit('let F90 = max(1.0 - 0.7 * sqrt(alpha), F0);',`
  // The filtered capillary map loses slope variance beyond its first
  // few mips. Broaden the reflected cone on exposed, rough water.
  let windVariance = min(1., damp.z + dot(localSlope,localSlope)) * (.0014 + .0024 * slick);
  let cone = sqrt(alpha2 + windVariance);
  let F90 = max(1. - .54 * sqrt(cone), F0);`);
  // Integrate the narrow grazing lobe over the pixel's unresolved slope
  // variance. The actual direction of the refraction ray is unchanged.
  edit('let rs = (eta * NoV - cosT) / (eta * NoV + cosT);',`
  let grazing = (1. - smoothstep(.12,.40,NoV));
  let fCos = min(1.,sqrt(NoV*NoV + grazing*(.004 * smoothstep(.025,.16,footprint) + .38*cone*cone)));
  let transCos = sqrt(1. - eta*eta*(1. - fCos*fCos));
  let rs = (eta * fCos - transCos) / (eta * fCos + transCos);`);
  edit('let rp = (NoV - eta * cosT) / (NoV + eta * cosT);',
    'let rp = (fCos - eta * transCos) / (fCos + eta * transCos);');
  // Project a point along the reflected ray using the mirrored camera.
  // Intersecting the true scene would need reflected depth. Instead use
  // shore distance to estimate the ray length, shortened near a piling.
  // A flat surface keeps exactly the original planar UV at every range.
  block('  let skyView = smoothstep(', '  // GGX sun specular', `
  let horizon = R.y + .052 * min(i.worldPos.y, 0.);
  let skyView = smoothstep(-.105 - 1.31*cone, .13 + 1.31*cone, horizon);
  let adjacent = body * (1. - .22 * smoothstep(0.,.35,-horizon));
  var refl = adjacent;
  if (skyView > 0.) {
    var planar = vec4f(0.);
    if (u_w.underFlags.w > .5 && depthBelow > -.26) {
      let span = clamp(2.2 + .86 * sh.y, 2.2, 32.) * (1. - .8*immersion);
      let origin = vec3f(-toCam.x, camPos.y, -toCam.z);
      let ray = origin + R * (span * (13.7 * u_w.opticsParams.z));
      let pc = u_w.reflMatrix * vec4f(ray, 0.);
      let puv = pc.xy / max(.001, pc.w);
      let edge = max(abs(puv.x - .5), abs(puv.y - .5));
      if (edge < .5 && pc.w > .001) {
        let exposureP = (1. - smoothstep(.452,.5,edge)) * smoothstep(-.26,.22,depthBelow);
        let level = clamp(log2(max(cone * 82., 1.)),0.,6.);
        planar = textureSampleLevel(reflTex, linClampSmp, puv, level)
               * (exposureP * planarFade(camPos.y));
      }
    }
    var incoming = planar.rgb;
    if (planar.a < 1.) {
      let lod = clamp(log2(max(cone * 408., 1.)), 0., skyMaxLod);
      incoming += skyLod(R,lod) * (1. - planar.a);
    }
    refl = mix(adjacent, incoming, skyView);
  }

`);
  // Preserve fine, needle-bright sun points while reducing the chalky
  // white swath from rough lobes covering the whole side of a wave.
  edit('  let aS = max(alpha, 0.015);', '  let aS = max(cone * (.91 + .09*smoothstep(.13,.32,cone)), .015);');
  edit('  let reflected = F * mix(0.45, 1.0, max(immersion, smoothstep(0.08, 0.8, vth)));',
    `  let reflected = F * mix(.73, 1., max(immersion, smoothstep(.03,.53,vth)));
  spec *= (1. - .24 * daylight * smoothstep(.018, .11, cone))
        * smoothstep(-.043, .064, dot(Nrm,V));`);
  edit('mix(0.12, 0.025, max(wash, immersion))', 'mix(.063, .023, max(wash, immersion))');
  return code;
}
