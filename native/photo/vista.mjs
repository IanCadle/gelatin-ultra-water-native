// Shared HDR lighting. Reproject the sky study into two overlapping weather
// banks at bake time. Real cloud edges drive radiance and transmission, while
// the atmospheric LUT supplies the horizon, haze, zenith and solar aureole.
// The six faces, reflections, diffuse irradiance and specular mips share it.
const bank = `
@group(0) @binding(7) var cloudPlate: texture_2d<f32>;

fn oceanWeather(d: vec3f, sunDir: vec3f, clear: vec3f, volume: vec4f, coverage: f32, dusk: f32) -> vec4f {
  // Pole and horizon rays use the analytic atmosphere. The angle discontinuity
  // on the far meridian is hidden in the centre of the opposite projection.
  let day = smoothstep(.08, .33, sunDir.y) * (.75 + .25 * u_atmo.sunColor.w);
  let skyWeight = (day + dusk) * smoothstep(.0, .048, d.y) * (1. - smoothstep(.50, .68, d.y));
  if (skyWeight < .00001 || coverage <= .0) { return volume; }
  let axis = vec2f(.94551858, .32556815);
  let front = dot(d.xz, axis);
  let side = dot(d.xz, vec2f(-axis.y, axis.x));
  let a = atan2(side, front) / PI;
  let b = a + select(1., -1., a > 0.);
  let elevation = asin(d.y);
  let farBank = smoothstep(.438, .562, abs(a));

  // Different condensation heights and directions on the seaward and inland
  // sides of the island. Keep the dominant bank above the pier and breakers.
  let drift = textureSampleLevel(clouds, repeatSmp, d * .31 + vec3f(.17, .66, .45), 0.).rg - .5;
  let u = .5 + .84 * a + .08 * sin(2. * PI * a);
  let v = .995 - elevation * (1.49 + .04 * drift.x);
  let s = .446 - .71 * b - .047 * sin(2. * PI * b);
  let t = .998 - elevation * (1.26 + .18 * drift.y + .14 * cos(5. * b));
  let east = textureSampleLevel(cloudPlate, linSmp, vec2f(u, v), 0.).rgb;
  let west = textureSampleLevel(cloudPlate, linSmp, vec2f(s, t), 0.).rgb;
  let srgb = mix(east, west, farBank);
  let rgb = select(srgb / 12.92, pow((srgb + .055) / 1.055, vec3f(2.4)), srgb > vec3f(.04045));

  // Recover brighter-than-white scattering on the sunlit crowns. Retain
  // the measured cool undersides, without duplicating the analytic sun.
  let cloud = clamp(dot(rgb, vec3f(1., .19, -.15)) - .005, .0, 1.);
  let crown = cloud * cloud * cloud;
  let mu = max(.0, dot(d, sunDir));
  let silver = .08 / (1.08 - mu);
  let light = (.72 + .39 * sunDir.y) * (.95 + .33 * silver);
  let exposed = mix(rgb, vec3f(dot(rgb, vec3f(.25, .53, .22))), .145);
  let hdr = exposed * vec3f(1.025, 1., .971) * (3.02 + 1.63 * cloud + 8.74 * crown) * light;
  let aerosol = clear * (.34 - .21 * cloud + .68 * silver);
  let sunlight = 1. - .89 * smoothstep(.16, .93, cloud) * (1. - smoothstep(.947, .999, mu));
  let amount = skyWeight * clamp(.865 + .62 * (coverage - .26), .0, .953);
  var bankLight = hdr + aerosol;
  if (dusk > .0) {
    // At low sun use only the density and rim detail from the plate. Light
    // it with the reddened beam and leave the original solar halo visible.
    let thickness = smoothstep(.09,.77,cloud) * smoothstep(.036,.16,d.y);
    let rim = (.047 * cloud + .71 * crown) * (.42 + 1.07 * silver);
    let evening = clear * (1. - .49 * thickness) + u_atmo.sunColor.rgb * rim;
    bankLight = mix(bankLight, evening, dusk / (day + dusk));
  }
  return mix(volume, vec4f(bankLight, sunlight), amount);
}
`;

export function transform(code,id) {
  function edit(before,after) {
    if (code.split(before).length !== 2) throw new Error('Check native sky adapter for '+id+' near '+before);
    code=code.replace(before,()=>after);
  }
  if (id==='scene/sky.js') {
    const entry = '@compute @workgroup_size(8, 8, 1)\nfn cs_bake_sky_cube';
    code=code.replaceAll('\r\n','\n');
    edit(entry,bank+'\n'+entry);
    const declaration = "{ binding: 6, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },";
    edit(declaration,declaration+"\n        { binding: 7, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },");
    const binding = '{ binding: 6, resource: cloudSampler },';
    edit(binding,binding+'\n        { binding: 7, resource: globalThis.__photoSky },');
    // The projected bank supplies the daylight low clouds. Keep a thinner
    // procedurally modelled upper deck, strongest above the zenith blend.
    edit('var col = sampleSkyView(d, sunDir);','let clearSky = sampleSkyView(d, sunDir);\n  var col = clearSky;');
    // Save the 24-step march along low rays covered by the photograph.
    // A smooth blend joins the two layers above the trade-wind inversion.
    edit('if (d.y > 0.025 && cloudCov > 0.0)',`let dusk = smoothstep(-.07,.04,sunDir.y) * (1. - smoothstep(.08,.33,sunDir.y));
  let bankDepth = max(dusk,u_atmo.sunColor.w);
  let bankTop = .29 * bankDepth;
  if (d.y > max(.025, bankTop) && cloudCov > 0.0)`);
    edit('smoothstep(0.034, 0.161, d.y), u_atmo.sunColor.w);',
      'smoothstep(0.034, 0.161, d.y), u_atmo.sunColor.w) * smoothstep(bankTop, bankTop + .15 * bankDepth + .001, d.y);');
    edit('vis = mix(1.0, layer.a, fade);\n  }', `vis = mix(1.0, layer.a, fade);
  }
  let bankLight = oceanWeather(d, sunDir, clearSky, vec4f(col, vis), cloudCov, dusk);
  col = bankLight.rgb;
  vis = bankLight.a;`);
    edit('let layer = cloudLayer(d, sunDir, sun, up, cloudCov);',
      'let layer = cloudLayer(d, sunDir, sun, up, cloudCov * (1. - .49 * bankDepth * (1. - smoothstep(.44,.73,d.y))));');
    edit('1 + .125 * p.daylight','1 + .225 * p.daylight');
    edit('1 + .096 * p.daylight','1 + .176 * p.daylight');
    edit('1 + .053 * p.daylight','1 + .102 * p.daylight');
  }
  if (id==='main.js') {
    // Let the detail camera use the parent beach meter too. Atmospheric
    // light is shared with the sea surface and the planar reflection.
    edit("ui.view === 'Beach walk' ? 1.19 : 1", "(inspection[ui.view] ?? ui.view) === 'Beach walk' ? 1.23 : 1");
    edit('1 - .24 * sky.params.daylight / airPath', '1 - .10 * sky.params.daylight / airPath');
  }
  if (id==='engine/PostFX.js') {
    // Compensate the eye adaptation for bright cloud banks. Keep the
    // colour response gentle in the shoulder and in blue shadow detail.
    edit('1 + 0.43 * daylight','1 + 0.58 * daylight');
    edit('0.125 * daylight','0.151 * daylight');
    edit('0.028 * daylight','0.061 * daylight');
  }
  if (id==='scene/terrain.js') {
    // Keep the same phase in the main and reflection paths. Vary the
    // material coordinates only, so the branch and its shadow stay put.
    edit('var col = v.col;', 'var col = v.col;\n  var materialPoint = v.pos;');
    const phase = 'let warmth = fract(phase * 5.37) - 0.5;';
    edit(phase, phase + `
      materialPoint.x += .86 * warmth;
      materialPoint.y += (.19 * v.pos.y + 1.07) * warmth;`);
    edit('select(vec3f(0.0), v.pos, surfaceMode() == 6u || surfaceMode() == 3u)',
      'select(vec3f(0.0), materialPoint, surfaceMode() == 6u || surfaceMode() == 3u)');
    // Keep scar relief registered with the warped bark grain. Reuse the
    // existing noise samples, and the roughness in the leaf plate alpha.
    edit('struct PlantTissue { pigment: vec3f, bark: bool }',
      'struct PlantTissue { pigment: vec3f, bark: bool, uv: vec2f, roughness: f32 }');
    edit('vec2f(across*.84,p.y*.76),bark);', `vec2f(across*.84,
    p.y * (.84 - .113 * t) + .069 * a.a + .028 * b.r + .06 * across),bark);`);
    edit('leafPhoto * vec3f(.88,1.24,1.68)', 'leafPhoto * vec3f(.91,1.13,1.80)');
    edit('mix(wood, stem, .79), bark), bark);',
      'mix(wood, stem, .56), bark), bark, plantUV, plate.a);');
    edit(`    let localStem = i.jetLocal;
    let stemT = (localStem.y+.5)/11.5;
    let stemS = localStem.x+.73*localStem.z - stemT*(4.69-2.58*stemT);
    let stemGeom = textureSample(sandTex,linRepSmp,vec2f(stemS*.84,localStem.y*.76),17);
    if (plant.bark) {`,`    let stemDX = dpdx(plant.uv);
    let stemDY = dpdy(plant.uv);
    if (plant.bark) {
      let stemGeom = textureSampleGrad(sandTex, linRepSmp, plant.uv, 17, stemDX, stemDY);`);
    edit('rough = select(0.72, 0.83, plant.bark);',
      'rough = mix(select(.68,.82,plant.bark), plant.roughness, .42);');
    edit('through * vec3f(0.26, 0.10, -0.18)', 'through * vec3f(.355,.068,-.11)');
    const haze = 'outgoing = mix(outgoing, marineLight(fdir, sunDir, sunColor, skyLight), fogAmt);';
    edit(haze,`// Long paths through the marine layer get a cool skylight return.
  // Sand bounce warms the underside of the shaded pier and low fronds.
  let seaDay = smoothstep(.08,.42,sunDir.y);
  if (surfaceMode() == 3u || surfaceMode() == 5u) {
    let shadeReturn = (1. - smoothstep(.0, .72, nl)) * (1. - smoothstep(1.5, 14., hgt));
    outgoing += albedo * sunColor * vec3f(.059,.049,.029) * seaDay * shadeReturn * (1. - under);
  }
  let mist = marineLight(fdir, sunDir, sunColor, skyLight);
  // Keep contrast on the first line of palms. Moisture still accumulates
  // along long sight lines over the bay, below the distant ridges.
  let lowHaze = seaDay * smoothstep(61., 190., dist) * (1. - smoothstep(18., 85., hgt));
  outgoing = mix(outgoing, mist * mix(vec3f(1.), vec3f(.86,1.08,1.28), lowHaze),
                 min(1., fogAmt * (1. - .13 * seaDay + .46 * lowHaze)));`);
  }
  return code;
}
