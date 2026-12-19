// Replace the free surface and its analytic normal together. This shared
// WGSL is used by the polar grid, spray, coastal memory and hull queries.
// Camera-dependent displacement would leave boats and foam behind.
export function transform(code, id) {
  if (!['water/waterWgsl.js','water/Spray.js','water/OceanSurface.js','scene/terrain.js','main.js'].includes(id)) return code;
  code = code.replaceAll('\r\n', '\n');
  function change(from, to, count = 1) {
    const hits = code.split(from).length - 1;
    if (hits !== count) throw new Error('Check native wave adapter in ' + id + ' near ' + from + ' (' + hits + ')');
    code = code.replaceAll(from, () => to);
  }
  if (id === 'main.js') {
    // Preserve the sheltered lagoon, pier route and jet handling. Also
    // restore the controls on leaving the beach, including on tour cuts.
    change("shoreUi.amplitude = inland ? 0 : inCove ? .81 : parent === 'Lagoon' ? .145 : .55;",
      `shoreUi.amplitude = inland ? 0 : parent === 'Beach walk' ? .88 : inCove ? .81 : parent === 'Lagoon' ? .145 : .55;
  shoreUi.steepness = parent === 'Beach walk' ? 1.13 : 1;`);
    return code;
  }
  // Evaluate the same oblique train for pressure on the wall, the spray
  // launched in response to that pressure and the draining film on stone.
  if (id === 'water/Spray.js' || id === 'scene/terrain.js') {
    const source = id === 'water/Spray.js' ? 'launch' : 'phase';
    const offset = id === 'water/Spray.js' ? 'incidentPhase' : 'offset';
    change('(' + source + ' - ' + offset + ') * inverseSqrt(0.61) + ' + offset + ' * 1.37 + 2.1',
      'shortPhase(e, ' + source + ')');
    return code;
  }
  if (id === 'water/OceanSurface.js') {
    // A screen pixel can span many metres at grazing angles. Using that
    // footprint for the lip's pitch made the normal change abruptly when
    // the camera tilted. Use the polar mesh spacing that shaped the lip.
    change('@location(5) flow: vec4f,', '@location(6) spacing: f32,\n  @location(5) flow: vec4f,');
    change('xz, vec4f(6.0, 0.0, 0.5, 0.5), vec4f(0.0), vec4f(0.0), vec4f(0.0));',
      'xz, vec4f(6.0, 0.0, 0.5, 0.5), vec4f(0.0), vec4f(0.0), cell, vec4f(0.0));');
    change('wake, water.contact, vec4f(water.flow,', 'wake, water.contact, cell, vec4f(water.flow,');
    change('shoreWavesFrag(i.vXZ, sh, i.coast.xyz, max(fwXZ.x, fwXZ.y), i.flow.w)',
      'shoreWavesFrag(i.vXZ, sh, i.coast.xyz, i.spacing, i.flow)');
    change('let localSlope = shore.slope + i.flow.xy * dot(shore.slope, shore.dir);',
      'let localSlope = shore.slope;');
    return code;
  }

  // The second train used to have almost exactly the primary's direction.
  // Retain a transverse wave number as the cross-shore component increases
  // in shoaling water. The incident fronts then refract toward parallel at
  // the beach, instead of forming rows of identical synchronized breakers.
  change('fn shoreNoisePhase(xz: vec2f) -> f32 {', `fn shortCrossK() -> vec2f {
  let w = sqrt(9.81 * TWO_PI / u_w.shoreWave.y) * u_w.shoreWave.z;
  return vec2f(-u_w.shoreParams.w, u_w.shoreParams.z) * (.08 * w);
}
fn shortPhase(xz: vec2f, primary: f32) -> f32 {
  return primary * 1.2803688 + 2.8 - dot(xz - vec2f(0.,144.), shortCrossK());
}

fn shoreNoisePhase(xz: vec2f) -> f32 {`);
  change('let ph = w * (tr.x + u_w.camPosTime.w) + noisePhase * select(1.37, 1.0, i == 0) + f32(i) * 2.1;',
    `let wMain = sqrt(9.81 * TWO_PI / u_w.shoreWave.y) * u_w.shoreWave.z;
    let primary = wMain * (tr.x + u_w.camPosTime.w) + noisePhase;
    let ph = select(shortPhase(xz, primary), primary, i == 0);`);
  change('let ph1 = w1 * tTr + noisePhase * 1.37 + 2.1;', 'let ph1 = shortPhase(xz, ph0);', 2);
  change('let secondary = (phase - 2.0 * k * gap - noisePhase) * inverseSqrt(0.61) + noisePhase * 1.37 + 2.1;',
    'let secondary = shortPhase(xz, phase - 2.0 * k * gap);');

  // Two oblique swells, of different group speeds, push opposite ways
  // along the beach. Their phase offsets and local wave vector share
  // coefficients so the surface normals follow the arcing wave crests.
  change('return vec2f(0.154, 0.281) * along + vec2f(-0.197, 0.153) * t;',
    'return vec2f(.117, .315) * along + vec2f(.245, -.321) * t - vec2f(1.77, .35);');
  change('dot(vec2f(0.178, 0.071), sin(crossingPhase(xz)))',
    'dot(vec2f(.69, .21), sin(crossingPhase(xz))) - .41');
  change('vec2f(0.178, 0.071) * vec2f(0.154, 0.281)',
    'vec2f(.69, .21) * vec2f(.117, .315)');
  change('clamp(bend * invK, -0.24, 0.24)', 'clamp(bend * invK, -.42, .42)');
  change('return envelope * (1.0 + dot(vec2f(0.13, 0.058), cos(crossingPhase(xz))));',
    'return envelope * (1.02 + dot(vec2f(.225, .105), cos(crossingPhase(xz))));');

  // Leave the deep-water limit intact. Near shore, a fixed depth cap
  // erased the difference between every swell train, producing a row
  // of identical crests. Conserve the local train envelope into the break.
  change('// Approximate k*a*coth(k*d)', `fn breakHead(depth: f32, shelter: f32, group: f32) -> f32 {
  let d = min(max(depth, 0.), shelter);
  let head = .42 * d + .14 * smoothstep(.5, 2., shelter) + .02;
  return head * clamp(.51 + .71 * group, .65, 1.26);
}

// Approximate k*a*coth(k*d)`);
  const head = 'let amax = 0.42 * min(max(depth, 0.0), S) + 0.14 * smoothstep(0.5, 2.0, S) + 0.02;';
  change(head, 'let amax = breakHead(depth, S, group);', 3);
  // In the fragment path group lives in the interpolated coast sample.
  change('let amax = breakHead(depth, S, group);\n  let gate = smoothstep(1.4, 1.05, depth / max(S, 0.05));\n  let noisePhase = coast.y;',
    'let amax = breakHead(depth, S, coast.z);\n  let gate = smoothstep(1.4, 1.05, depth / max(S, 0.05));\n  let noisePhase = coast.y;');

  // High-relief shoaling tips still lean forward until the bore has
  // collapsed into the swash sheet. Bound the sum of both horizontal
  // derivatives so the hull inverse and grazing triangles stay stable.
  for (const r of ['rel', 'rel0']) {
    change('smoothstep(0.16, 0.28, ' + r + ') * (1.0 - smoothstep(0.4, 0.6, ' + r + '))',
      'smoothstep(.135, .33, ' + r + ') * smoothstep(.22, .56, depth)', r === 'rel' ? 1 : 2);
  }
  change('0.235 / (1.08 * k)', '.27 / k');
  change('0.235 / (1.08 * k0)', '.27 / k0', 2);
  change('0.58 - 1.08 * pitch * k', '.55 - .88 * pitch * k', 3);
  change('select(0.19, .55 -', 'select(.155, .55 -');
  change('orbitCompression(a1, k1, depth, 0.19)', 'orbitCompression(a1, k1, depth, .155)', 2);

  // c = (1 + cos(phase))/2. A distinct narrow lip rides a broader
  // shoulder. Remove the analytic mean so the new profile cannot raise
  // sea level. The secondary train keeps softer, rounded shoulders.
  // Skew the face only as the lip pitches forward. The odd term is zero
  // at the crest and trough, has zero mean and needs no new trig calls.
  change('fn shoreWavesCore(', `fn faceSkew(c: f32, s: f32, pitchK: f32) -> f32 {
  return pitchK * c * s * s * s;
}
fn faceRise(c: f32, s: f32, pitchK: f32) -> f32 {
  // Negative phase derivative of the primary height including its skew.
  return (1.8 * c + 1.02 * c*c*c*c*c) * s
       - pitchK * s*s * (3. * c * (2.*c-1.) - .5 * s*s);
}

fn shoreWavesCore(`);
  change('    let P = 1.6;\n    let cp = pow(max(c, 0.0), P - 1.0);', '    let rootC = sqrt(max(c, 0.));');
  change('o.disp.y += bl * a * (2.0 * cp * c - 0.78);',
    'o.disp.y += bl * a * select(2. * rootC * c - .8488264, 1.80 * c * c + .34 * c5 * c - .7516992 + faceSkew(c,s,pitch*k), i == 0);');
  change('var jacobian = 1.0;', 'var compression = vec2f(0.);');
  change('jacobian += bl * (3.0 * pitch * k * c5 * s - qak * cosPh);',
    `let axis = select(dir + shortCrossK() / k, dir, i == 0);
    compression += axis * bl * (qak * cosPh - 3.0 * pitch * k * c5 * s);`);
  change('o.slope += bl * dir * (a * k * P * cp * s);',
    'o.slope += bl * axis * (a * k * select(1.5 * rootC * s, faceRise(c,s,pitch*k), i == 0));');
  change('o.slope /= max(jacobian, 0.2);',
    'o.slope += compression * (dot(dir, o.slope) / max(1. - dot(dir, compression), .2));');
  change('  let cp0 = pow(max(c0, 0.0), 0.6);\n', '', 2);
  change('let cp1 = pow(max(c1, 0.0), 0.6);', 'let cp1 = sqrt(max(c1, 0.));', 2);
  change('disp.y = bl0 * a0 * (2.0 * cp0 * c0 - 0.78);',
    'disp.y = bl0 * a0 * (1.8 * c0_2 + .34 * c0_6 - .7516992 + faceSkew(c0,s0,pitch*k0));');
  change('disp.y += bl1 * a1 * (2.0 * cp1 * c1 - 0.78);',
    'disp.y += bl1 * a1 * (2. * cp1 * c1 - .8488264);');
  // Both trains move grid points along dir, but the height and orbit now
  // have two independent gradients. Invert the resulting rank-one update
  // to the horizontal mapping before computing the world-space normal.
  change('coast: vec3f, cell: f32, orbitScale: f32)', 'coast: vec3f, cell: f32, flow: vec4f)');
  change('let jacobian = 1.0 - orbitScale * (compression0 + bl1 * qak1 * cos1);',
    `let axis0 = dir + flow.xy;
  let axis1 = axis0 + shortCrossK() / k1;
  let compression = flow.w * (axis0 * compression0 + axis1 * (bl1 * qak1 * cos1));
  let jacobian = max(1. - dot(dir, compression), .2);`);
  change('let rise = 1.6 * (bl0 * a0 * k0 * cp0 * s0 + bl1 * a1 * k1 * cp1 * s1);',
    `let rise = axis0 * (bl0 * a0 * k0 * faceRise(c0,s0,pitch*k0))
           + axis1 * (1.5 * bl1 * a1 * k1 * cp1 * s1);`);
  change('o.slope = dir * ((1.0 - sheet) * rise / max(jacobian, 0.2));',
    'o.slope = (1. - sheet) * (rise + compression * (dot(dir, rise) / jacobian));');

  // The lip remains optically thin just before the turbulent jet turns
  // white. Keep its illumination continuous as successive sections spill.
  change('b.lip = b.strength * c5 * (1.0 - smoothstep(-0.2, 0.6, psi));',
    'b.lip = sqrt(b.strength) * c5 * (1.0 - smoothstep(-.12, .54, psi));');
  return code;
}
