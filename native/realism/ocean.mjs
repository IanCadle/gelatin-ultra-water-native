// Native ocean shading only. Keep the same wave displacement, particle counts,
// uniform layouts, atlas and number of texture samples as the shared scene.
export function transform(code, id) {
  if (id !== 'water/OceanSurface.js' && id !== 'water/Spray.js') return code;
  const eol = code.includes('\r\n') ? '\r\n' : '\n';
  function edit(before, after) {
    const find = before.replaceAll('\n', eol);
    const start = code.indexOf(find);
    if (start < 0 || start !== code.lastIndexOf(find)) {
      throw new Error(`Update native ${id} shader edit near ${before.trim().split('\n')[0]}`);
    }
    code = code.slice(0, start) + after.replaceAll('\n', eol) + code.slice(start + find.length);
  }
  if (id === 'water/OceanSurface.js') surface(edit);
  else spray(edit);
  return code;
}

function surface(edit) {
  // Sample the small wind ripples partway along the horizontal orbit. This
  // shears the tiling near folding crests and keeps still shallows still.
  edit(`    let windUV = i.vXZ * vec2f(0.76, 0.45) + vec2f(-0.142, 0.068) * tTime;
    let wind = textureSampleGrad(foamTex, linRepSmp, windUV, dxXZ * vec2f(0.76, 0.45), dyXZ * vec2f(0.76, 0.45));`,
       `    let windScale = vec2f(0.76, 0.45);
    let windUV = mix(i.vXZ, i.worldPos.xz, 0.19) * windScale + vec2f(-0.142, 0.068) * tTime;
    let wind = textureSampleGrad(foamTex, linRepSmp, windUV,
      mix(dxXZ, dxW, 0.19) * windScale, mix(dyXZ, dyW, 0.19) * windScale);`);

  // A patch of compressed water frays into streaks, then discrete tips.
  // Use the same filtered sample as the capillary normal at close range.
  edit(`      let flecks = smoothstep(0.60, 0.86, 0.78 * wind.r + 0.22 * wind.g + 0.33 * rim);
      crestLace = fetch * resolve * rim * flecks;`,
       `      let tuft = 0.62 * wind.r + 0.38 * wind.g;
      let flecks = smoothstep(0.50, 0.84, tuft + 0.28 * rim);
      let spill = smoothstep(0.13, 0.56, rim) * smoothstep(0.31, 0.75, wind.g);
      crestLace = fetch * resolve * min(0.86, 1.18 * rim * flecks + 0.17 * spill);`);

  // A lower optical path at the thin, steep crest lets more of the warm
  // direct beam through. Entrained air desaturates the bursting tip.
  edit(`  sss += shore.lip * sun * exp(-absorption * 2.0) * 0.06 * (0.3 + 2.5 * pow(clamp(dot(sunDir, -V), 0.0, 1.0), 3.0));
  // Sunlight through the thin back of a curling lip is anisotropic.
  // Compression limits the lobe to the narrow translucent crest.
  let compression = max(shore.lip, (1.0 - smoothstep(0.08, 0.72, jac)) * smoothstep(0.01, 0.32, h));
  if (compression > 0.0) {
    let wrap = pow(clamp(0.42 + 0.58 * dot(sunDir, -V), 0.0, 1.0), 3.0);
    sss += sun * scatterCol * compression * (0.42 + 2.25 * wrap) * vec3f(0.65, 1.3, 1.12);
  }`,
       `  let compression = max(shore.lip, (1.0 - smoothstep(0.08, 0.72, jac)) * smoothstep(0.01, 0.32, h));
  if (compression > 0.0) {
    let back = clamp(0.42 - 0.58 * dot(sunDir, V), 0.0, 1.0);
    let forwardLight = back * back * back;
    let steep = 1.0 - Nrm.y * Nrm.y;
    let chord = mix(1.64, 0.26, min(1.0, 0.68 * compression + 0.46 * steep));
    let beam = sun * exp(-absorption * chord);
    let volume = scatterCol * vec3f(0.94, 1.16, 1.04) * (0.50 + 2.16 * forwardLight);
    let entrained = max(shore.lip, crestLace) * (0.46 + 0.54 * steep);
    let tip = foamTint * entrained * (0.024 + 0.139 * forwardLight);
    sss += beam * (volume * compression + tip);
  }`);

  // Keep a pale subsurface plume under the draining skin. Reuse the
  // turbidity branch and the shadowed lighting already used by the shelf.
  edit(`    body = refracted * Tt + mix(inscatter + sss, inscatter * vec3f(1.2, 1.1, 0.75), wm) * (1.0 - Tt);`,
       `    body = refracted * Tt + mix(inscatter + sss, inscatter * vec3f(1.2, 1.1, 0.75), wm) * (1.0 - Tt);
    let suspension = smoothstep(0.04, 0.65, turb) * max(shoreFoam, residual);
    let milky = vec3f(0.21, 0.43, 0.41) * (ambient + sun * max(sunDir.y, 0.0));
    body = mix(body, milky, 0.24 * suspension);`);

  // At each wrap the resetting trace has zero weight and zero weight
  // derivative. Assign it a new portion of the tile while it is hidden.
  // Rotate the other sample's coordinates, footprint and normal together.
  edit(`    let f0 = fract(tTime / FLOW_T);
    let f1 = fract(f0 + 0.5);
    let wb = smoothstep(0.0, 1.0, abs(2.0 * f0 - 1.0));
    let trace = i.vXZ - runTravel;
    let b0 = textureSampleGrad(foamTex, linRepSmp, (trace - drift * (f0 - 0.5)) * 0.15, dxXZ * 0.15, dyXZ * 0.15);
    let b1 = textureSampleGrad(foamTex, linRepSmp, (trace - drift * (f1 - 0.5)) * 0.15 + 0.43, dxXZ * 0.15, dyXZ * 0.15);
    let bMacro = textureSampleGrad(foamTex, linRepSmp, trace * 0.037 + 0.5, dxXZ * 0.037, dyXZ * 0.037).r;
    let sh_ = mix(b0.g, b1.g, wb);
    let sPattern = mix(b0.r, b1.r, wb) * 0.64 + sh_ * 0.36 + (bMacro - 0.5) * 0.64;`,
       `    let cycle = tTime / FLOW_T;
    let f0 = fract(cycle);
    let f1 = fract(cycle + 0.5);
    let wb = smoothstep(0.0, 1.0, abs(2.0 * f0 - 1.0));
    let uv0 = fract(vec2f(0.754878, 0.569840) * floor(cycle));
    let uv1 = fract(vec2f(0.414214, 0.732051) * floor(cycle + 0.5) + 0.43);
    let turn = mat2x2f(vec2f(0.8, 0.6), vec2f(-0.6, 0.8));
    let trace = i.vXZ - runTravel;
    let b0 = textureSampleGrad(foamTex, linRepSmp, (trace - drift * (f0 - 0.5)) * 0.15 + uv0, dxXZ * 0.15, dyXZ * 0.15);
    let b1 = textureSampleGrad(foamTex, linRepSmp, turn * (trace - drift * (f1 - 0.5)) * 0.17 + uv1,
                               turn * dxXZ * 0.17, turn * dyXZ * 0.17);
    let bMacro = textureSampleGrad(foamTex, linRepSmp, trace * 0.037 + 0.5, dxXZ * 0.037, dyXZ * 0.037).r;
    // Compensate for the loss of contrast halfway between two samples.
    let contrast = 1.0 + 1.22 * wb * (1.0 - wb);
    let film = 0.5 + (mix(b0.r, b1.r, wb) - 0.5) * contrast;
    let sh_ = clamp(0.5 + (mix(b0.g, b1.g, wb) - 0.5) * contrast, 0.0, 1.0);
    let sPattern = film * 0.65 + sh_ * 0.35 + (bMacro - 0.5) * 0.56;`);
  edit('    let laceEdge = mix(b0.r, b1.r, wb) + 0.22 * (sh_ - 0.5);',
       '    let laceEdge = film + 0.22 * (sh_ - 0.5);');
  edit('      fg = mix(b0.ba, b1.ba, wb) * (64.0 * 0.15) - 32.0 * 0.15;',
       `      let n0 = (b0.ba - 0.5) * (64.0 * 0.15);
      let n1 = transpose(turn) * (b1.ba - 0.5) * (64.0 * 0.17);
      fg = mix(n0, n1, wb) * contrast;`);

  // The fastest film collects at the leading edge. Thin, broken fingers
  // trail it as the sheet drains. Keep the depth fade at the final composite.
  edit('    sCover = max(sCover, rim);',
       `    let strandBand = leadingEdge * (1.0 - leadingEdge) * 4.0;
    let fingers = strandBand * smoothstep(0.49, 0.76, film + 0.34 * (bMacro - 0.5));
    sCover = max(sCover, max(rim, 0.65 * fingers * laceScale));`);
  edit('      let lace = 0.73 * sPattern + 0.27 * sh_;',
       `      // A fresh strike fills holes beside the face, then drains
      // down the deflected current after the pressure pulse has passed.
      let strike = max(history.w, 0.0) * rockWash;
      let lace = 0.66 * sPattern + 0.34 * sh_ + 0.14 * strike;`);
  edit('      sCover = mix(sCover, max(sCover * (0.49 + 0.51 * pores), washCover), local);',
       `      let ribbons = smoothstep(0.32, 0.66, lace) * rockWash * (0.64 + 0.22 * strike);
      sCover = mix(sCover, max(sCover * (0.49 + 0.51 * pores), max(ribbons, washCover)), local);`);

  // Older patches follow the same reset convention at a slower speed.
  edit('    let fpRes = fract(tTime / 8.0);',
       `    let spent = tTime / 8.0;
    let fpRes = fract(spent);
    let shiftA = fract(vec2f(0.618034, 0.414214) * floor(spent));
    let shiftB = fract(vec2f(0.569840, 0.754878) * floor(spent + 0.5) + 0.5);`);
  edit('drift * (fpRes - 0.5)) * 0.06, dxW', 'drift * (fpRes - 0.5)) * 0.06 + shiftA, dxW');
  edit('drift * (fract(fpRes + 0.5) - 0.5)) * 0.06 + 0.5, dxW',
       'drift * (fract(spent + 0.5) - 0.5)) * 0.06 + shiftB, dxW');
  edit('    let strand = smoothstep(1.2 - residual, 1.35 - residual, rp) * residual;',
       '    let strand = smoothstep(1.10 - residual, 1.36 - residual, rp) * residual;');

  // Drain clear pockets even inside a breaking band. The resolved tile
  // contains ~24 mm cells at this scale. Preserve the original mip fade.
  edit('    let fineUV = rot * ((i.vXZ - runTravel) * 0.83 + 0.10 * slope + vec2f(0.029, -0.055) * tTime);',
       `    let fineUV = rot * ((i.vXZ - runTravel) * 0.83 + 0.054 * localSlope
                         - 0.047 * u_w.shoreParams.zw * tTime);`);
  edit('    let drainage = max(max(leadingEdge, i.flow.z), 0.69 * bubbles);',
       `    let spillDrain = 0.53 * shoreFoam * (1.0 - 0.6 * shore.lip);
    let drainage = max(max(leadingEdge, i.flow.z), max(spillDrain, 0.69 * bubbles));`);
  edit('    fg += (micro.ba - 0.5) * (4.2 * resolveCells * cover);',
       '    fg += transpose(rot) * (micro.ba - 0.5) * (4.2 * resolveCells * cover);');
}

function spray(edit) {
  // Seed droplet type and ejection velocity independently from emission
  // time. The shore solver changes its cycle index in the opposite trough,
  // well after these short-lived particles have expired.
  edit(`  let r3 = fract(r1 * 7.9);
  let kind = select(select(MIST, FILAMENT, r1 > 0.30), DROP, r1 > 0.76);
  let c = min(6.0, s.wave0.z / max(s.wave0.y, 1e-4));
  let side = vec2f(-s.dir.y, s.dir.x) * (fract(r1 * 31.7) - 0.5);
  let origin = e + side * 0.65;
  let vel = s.dir * c * (0.45 + 0.34 * fract(r2 * 17.3)) + side;
  let up = (1.4 + 2.4 * r3) * sqrt(min(a, 1.7));`,
       `  let cycle = floor((s.wave0.w + PI) / TWO_PI);
  let packet = fract(vec2f(23.37 * r2, 49.13 * r1) + cycle * vec2f(0.618034, 0.414214));
  let r3 = fract(packet.x * 7.9 + r1);
  let kind = select(select(MIST, FILAMENT, packet.y > 0.27), DROP, packet.y > 0.73);
  let c = min(6.0, s.wave0.z / max(s.wave0.y, 1e-4));
  let side = vec2f(-s.dir.y, s.dir.x) * (packet.x - 0.5);
  let origin = e + side * min(0.65, 1.1 * a);
  let vel = s.dir * c * (0.45 + 0.34 * fract(r2 * 17.3 + packet.y)) + side;
  let up = (1.4 + 2.4 * r3) * sqrt(min(a, 1.7));`);

  // The circular cores are individual droplets. Curve and shear only the
  // low-density mist in its own velocity frame. Keep the outer edge soft.
  edit('      mask = edge * edge * edge;',
       `      let jitter = fract(i.seed) - 0.5;
      let trail = i.uv.y + jitter * (0.43 - 0.71 * i.uv.x * i.uv.x);
      let core = max(0.0, edge - (0.62 + jitter) * trail * trail);
      let veil = max(0.0, edge - 3.2 * (trail - jitter) * (trail - jitter));
      mask = edge * edge * (0.79 * core + 0.32 * veil);`);
  edit('  let radius = select(0.0025 + 0.0045 * r4, 0.054 + 0.092 * age, kind >= MIST);',
       `  let cloud = (0.051 + 0.102 * age) * (0.74 + 0.49 * r3);
  let radius = select(0.0025 + 0.0045 * r4, cloud, kind >= MIST);`);
}
