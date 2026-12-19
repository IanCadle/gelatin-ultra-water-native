// Shared by the browser and native player. Run after realism/ocean.mjs and photo/atlas.mjs.
// The relief map stores lace, local bubble density and a signed gradient.
// Keep the existing procedural macro texture for wind and large-scale breakup.
export function transform(code, id) {
  const change = (source, replacement) => {
    const start = code.indexOf(source);
    if (start < 0 || code.indexOf(source, start + source.length) >= 0)
      throw new Error('Foam patch failed in ' + id + ' at ' + source.slice(0, 68));
    code = code.slice(0, start) + replacement + code.slice(start + source.length);
  };
  const span = (start, end, replacement) => {
    const a = code.indexOf(start);
    const b = code.indexOf(end, a);
    if (a < 0 || b <= a) throw new Error('Foam patch lost ' + start + ' in ' + id);
    change(code.slice(a, b), replacement);
  };
  if (id === 'water/OceanSurface.js') ocean(change, span);
  if (id === 'water/Spray.js') spray(change);
  if (id === 'scene/terrain.js') strand(change, span);
  return code;
}

function ocean(change, span) {
  const texture = '@group(0) @binding(10) var foamTex: texture_2d<f32>;';
  change(texture, texture + '\n@group(0) @binding(16) var foamPhoto: texture_2d<f32>;');
  const slot = "{ binding: 10, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },";
  change(slot, slot + '\n        ' + slot.replace('binding: 10', 'binding: 16'));
  const resource = '{ binding: 10, resource: foamView },';
  change(resource, resource + '\n        { binding: 16, resource: shore.foamPhoto },');

  change('let foamSampleA = textureSampleGrad(foamTex,', 'let foamSampleA = textureSampleGrad(foamPhoto,');
  change('let churn = textureSampleGrad(foamTex,', 'let churn = textureSampleGrad(foamPhoto,');
  // A thin collar on a piling and a broader wake in the shallows share
  // one flow field. Keep the object out of the offshore whitecap path.
  span('  // Shoreline & obstacle contact foam', '  let vth = thick * viewSlope;', '');
  span('      let skin = textureSampleGrad(foamTex,', '      let band = smoothstep(0.0, 0.027, thick)', '');
  change('collar = immersion * band * smoothstep(0.41, 0.73, skin.r * 0.69 + skin.g * 0.31);',
    'collar = immersion * band;');
  span('    if (contact > 0.0) {', '    // The front gathers bubbles', `    collar = max(collar, (0.55 + 0.65 * obst) * contact);
`);
  change('  // --- Lighting & Atlas SSS ---', `  if (collar > 0.0) {
    // Anchor to the displaced waterline and carry the cells past the post.
    // A varying local velocity times absolute time would stretch the lace.
    let skin = textureSampleGrad(foamPhoto, linRepSmp, i.worldPos.xz * 0.53 - u_w.shoreParams.zw * (0.091 * tTime),
                                 dxW * 0.53, dyW * 0.53);
    collar *= smoothstep(0.32, 0.81, skin.r * 0.73 + skin.g * 0.27);
  }

  // --- Lighting & Atlas SSS ---`);
  change('max(0.64 * collar, crestLace)', 'max(0.73 * collar, crestLace)');
  change('  var runTravel = vec2f(0.0);', `  var runTravel = vec2f(0.0);
  var backwash = 0.0;`);
  span('    runTravel = stream * (shallow * excursion);', '    // The foam follows', `    runTravel = stream * (shallow * excursion);
    // Broad shallow sheet decays after the leading bubbles have passed.
    // Follow the same swash phase and local exposure as the moving shore.
    let head = smoothstep(0.15, 0.48, u_w.shoreWave.x) * smoothstep(0.02, 0.17, i.coast.x);
    let runUp = smoothstep(0.005, 0.18, runPhase) * (1.0 - smoothstep(0.32, 0.97, runPhase));
    backwash = shallow * head * exposure * (0.19 + 0.81 * runUp);
  }
  if (shoreFoam > 0.0 || leadingEdge > 0.0 || backwash > 0.0) {
`);
  span('    let trace = i.vXZ - runTravel;', '    let rockWash = i.flow.z;', `    let trace = i.vXZ - runTravel + localSlope * 0.075;
    let b0 = textureSampleGrad(foamPhoto, linRepSmp, (trace - drift * (f0 - 0.5)) * 0.22 + uv0,
                               dxXZ * 0.22, dyXZ * 0.22);
    let b1 = textureSampleGrad(foamPhoto, linRepSmp, turn * (trace - drift * (f1 - 0.5)) * 0.27 + uv1,
                               turn * dxXZ * 0.27, turn * dyXZ * 0.27);
    // Coarse billows survive the mip levels where individual bubbles
    // disappear. Use their height and gradient to light the same ridges.
    let billows = textureSampleGrad(foamTex, linRepSmp, trace * 0.059 + 0.5, dxXZ * 0.059, dyXZ * 0.059);
    // Restore contrast as a new parcel of film replaces the old one.
    let contrast = 1.0 + 1.46 * wb * (1.0 - wb);
    let film = clamp(0.5 + (mix(b0.r, b1.r, wb) - 0.5) * contrast, 0.0, 1.0);
    let sh_ = clamp(0.5 + (mix(b0.g, b1.g, wb) - 0.5) * contrast, 0.0, 1.0);
    let sPattern = film * 0.69 + sh_ * 0.31 + (billows.r - 0.5) * 0.42;
    let laceScale = 1.0 - smoothstep(0.04, 0.21, footprint);
    // Thrown whitewater is dense inside the tumbling lip. Farther back
    // connected filaments thin out, revealing windows onto the wave face.
    let crown = smoothstep(0.55, 1.14, i.worldPos.y / max(0.33, shore.wave0.x))
              * smoothstep(0.07, 0.33, shore.wave0.x);
    let breaking = max(crown, max(leadingEdge, i.flow.z));
    let spill = min(1.0, shoreFoam * (0.83 + 0.42 * breaking) + 0.19 * shore.lip * exposure * smoothstep(0.0, 0.15, shoreFoam));
    let filled = smoothstep(0.68, 1.0, spill);
    let net = smoothstep(0.75 - 0.61 * spill, 1.14 - 0.61 * spill, sPattern);
    let pockets = smoothstep(0.045, 0.49, film + 0.25 * (sh_ - 0.5));
    let boil = filled * (1.0 - laceScale * (0.14 + 0.66 * (1.0 - pockets)));
    var sCover = max(net * sqrt(spill), boil) * (0.86 + 0.14 * breaking);
    // Gather bubbles into a denser line on the advancing toe, then
    // stretch and separate them into lace on the draining sheet.
    let rim = leadingEdge * (1.0 - 0.71 * laceScale * (1.0 - pockets));
    let washPower = max(0.65 * backwash, max(0.70 * wash, leadingEdge));
    let ribbons = smoothstep(0.78 - 0.43 * washPower, 1.04 - 0.43 * washPower, sPattern);
    sCover = max(sCover, max(rim, ribbons * sqrt(washPower) * (0.58 + 0.4 * max(leadingEdge, wash))));
`);
  // Foam rebounds off the incident face and thins as the pressure fades.
  // Retain a little whitewater in the trough beside the boulder.
  change('smoothstep(0.06, 0.66, rockWash) * smoothstep(0.28, 0.64, lace + 0.14 * rockWash)',
    'smoothstep(0.018, 0.54, rockWash) * smoothstep(0.27, 0.75, lace + 0.12 * rockWash)');
  change('pat = sPattern; fh = sh_; dens = max(shoreFoam, rim);', `pat = sPattern;
      fh = clamp(sh_ + 0.39 * (billows.g - 0.5), 0.0, 1.0);
      dens = max(spill, max(rim, sCover));`);
  change('fg = mix(n0, n1, wb) * contrast;',
    'fg = mix(n0, n1, wb) * contrast + 2.75 * (billows.ba - 0.5);');
  // BA stores a negative height derivative. Convert to the positive
  // derivative expected by the original normal perturbation.
  change('(64.0 * 0.15);', '(-7.3);');
  change('(64.0 * 0.17);', '(-8.1);');
  change('fg = (foamSampleA.ba - 0.5)', 'fg = (0.5 - foamSampleA.ba)');
  change('transpose(rot) * (micro.ba - 0.5)', 'transpose(rot) * (0.5 - micro.ba)');

  span('    let r0 = textureSampleGrad(foamTex,', '    // Old bubbles', `    let r0 = textureSampleGrad(foamPhoto, linRepSmp, (i.worldPos.xz - drift * (fpRes - 0.5)) * 0.13 + shiftA, dxW * 0.13, dyW * 0.13).r;
    let r1 = textureSampleGrad(foamPhoto, linRepSmp, (i.worldPos.xz - drift * (fract(spent + 0.5) - 0.5)) * 0.16 + shiftB, dxW * 0.16, dyW * 0.16).r;
    let rp = mix(r0, r1, smoothstep(0.0, 1.0, abs(2.0 * fpRes - 1.0)));
    let strand = smoothstep(0.85 - 0.65 * residual, 1.05 - 0.65 * residual, rp) * residual;
`);
  change('pat = rp; fh = 0.5;', 'pat = rp; fh = 0.24 + 0.51 * rp;');
  change('let micro = textureSampleGrad(foamTex,', 'let micro = textureSampleGrad(foamPhoto,');
  change('edge * (micro.r - 0.45) * 0.88', 'edge * (micro.r - 0.49) * 0.57');
  change('0.83 * holes * drainage * resolveCells', '0.62 * holes * drainage * resolveCells');
  change('(0.03 + 0.12 * dens)', '(0.05 + 0.18 * dens)');
  change('let ao = mix(0.45, 1.0, smoothstep(0.15, 0.75, fh));',
    'let ao = mix(0.32, 1.0, smoothstep(0.23, 0.98, fh));');
  change('mix(ao, 1.0, 0.4) + ambient * 1.1 * ao',
    'mix(ao, 1.0, 0.21) + ambient * vec3f(0.86, 1.02, 1.18) * ao');
  change('vec3f(0.93, 0.92, 0.88)', 'vec3f(0.935, 0.954, 0.965)');
  change('let shallowFoam = leadingEdge * smoothstep(0.21, 0.82, cover);',
    'let shallowFoam = max(leadingEdge, 0.28 * shallow) * smoothstep(0.19, 0.82, cover);');
  change('(sun * max(sunDir.y, 0.0) * 0.61 + ambient * (1.06 - 0.63 * ao));',
    '(sun * max(sunDir.y, 0.0) * (0.14 + 0.21 * ao) + ambient * (0.67 - 0.41 * ao));');
  change('    col = mix(col, foamCol, cover * mix(0.8, 1.0, solid));',
    `    // Contact shadow on the bed through translucent gaps in the toe.
    // The white caps, deeper water and bare sand remain unaffected.
    col *= 1.0 - 0.58 * cover * (1.0 - cover) * max(leadingEdge, i.flow.z);
    col = mix(col, foamCol, cover * mix(0.8, 1.0, solid));`);
}

function spray(change) {
  // Keep wind-borne mist close to the moving lip. Narrow the billboard
  // across its trajectory and stretch along it, at lower total pixel area.
  change('packet.y > 0.27), DROP, packet.y > 0.73', 'packet.y > 0.42), DROP, packet.y > 0.76');
  change('let up = (1.4 + 2.4 * r3) * sqrt(min(a, 1.7));',
    'let up = (1.4 + 2.4 * r3) * sqrt(min(a, 1.7)) * select(1.0, 0.66, kind == MIST);');
  // A fixed multiple of peak amplitude leaves a horizontal necklace of
  // droplets floating in front of a piling after the crest has dropped.
  // Retain a small fraction of the launch height as the water recedes.
  change('y0 = 1.16 * sw.wave0.x;',
    'y0 = sw.disp.y + min(0.085, 0.36 * age) + 0.028 * r3;');
  change('vec3f(origin.x, 1.18 * a, origin.y)',
    'vec3f(origin.x, a * select(1.18, 1.02, kind == MIST), origin.y)');
  change('0.007, 0.052 + 0.067 * age, kind == FILAMENT', '0.006, 0.039 + 0.057 * age, kind == FILAMENT');
  change('0.115 + 0.19 * age, kind == MIST', '0.103 + 0.157 * age, kind == MIST');
  change('let opacity = select(0.68, 0.22, kind == MIST) * strength',
    'let opacity = select(select(0.62, 0.46, kind == FILAMENT), 0.23, kind == MIST) * strength');
  change('  let size = max(vec2f(0.85), vec2f(extent, width));',
    `  let aspect = select(vec2f(1.0), vec2f(1.25, 0.80), kind == MIST && !jet);
  let size = max(vec2f(0.85), vec2f(extent, width) * aspect);`);
  // The backlit drops from the incident rock face looked like sparks.
  // Shorten the camera exposure and redistribute light into the impact fan.
  change('select(0.014, 0.0032, drop)', 'select(0.009, 0.0019, drop)');
  change('select(1.0, 1.6, kind == FILAMENT)', 'select(1.0, 1.33, kind == FILAMENT)');
  change('0.006 + 0.011 * r1, strand, filament', '0.0045 + 0.009 * r1, strand, filament');
  change('select(select(0.83, 0.40, filament), 0.048, mist)',
    'select(select(0.62, 0.39, filament), 0.12, mist)');
}

function strand(change, span) {
  change('  let fwXZ = fwidth(i.wPos.xz);', `  let fwXZ = fwidth(i.wPos.xz);
  let filmDx = dpdx(i.wPos.xz);
  let filmDy = dpdy(i.wPos.xz);`);
  span('    let fwP = max(fwXZ.x, fwXZ.y);', '    let drying = smoothstep(0.46, 0.99, history.z)', `    if (sw.y > 0.0) {
      // The landward fringe is a layer of stranded bubbles, left on the
      // sand as the sheet recedes. Match the relief used on the sea.
      let fringe = textureSampleGrad(sandTex, linRepSmp, i.wPos.xz * 0.38, 1, filmDx * 0.38, filmDy * 0.38);
      let lace = smoothstep(0.68 - 0.5 * sw.y, 0.95 - 0.47 * sw.y, fringe.r);
      let foamBed = mix(vec3f(0.39,0.45,0.46), vec3f(0.92,0.93,0.91), fringe.g);
      albedo = mix(albedo, foamBed, min(sw.y * 1.6, 1.0) * lace * 0.91);
    }
`);
}
