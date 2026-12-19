// Shared by the Vite and native scene builds. Keep camera probes, contact
// tests and rasterized geometry on the same displaced free surface.
export function transform(source, id) {
  if (!['water/waterWgsl.js', 'water/CoastalMemory.js', 'water/OceanSurface.js', 'water/Spray.js'].includes(id)) return source;
  let code = source.replaceAll('\r\n', '\n');
  function edit(anchor, value) {
    if (code.split(anchor).length !== 2) throw Error('Shore hook changed in ' + id + ' near ' + anchor.slice(0, 56));
    code = code.replace(anchor, () => value);
  }

  if (id === 'water/waterWgsl.js') {
    // Carry more water on the back of the plunging lip, opening a steeper
    // front. The skew is odd in phase, with no net change to mean level.
    // Differentiate that same profile in faceRise for the shading normal.
    edit('return pitchK * c * s * s * s;',
         'return pitchK * c * s * s * s * (.62 + 4.3 * c*c*c*c*c);');
    edit('- pitchK * s*s * (3. * c * (2.*c-1.) - .5 * s*s);',
         `- pitchK * s*s * ((3. * c * (2.*c-1.) - .5 * s*s) * (.62 + 4.3 * c*c*c*c*c)
                           - 10.75 * c*c*c*c*c * s*s);`);

    // Narrow the active spill behind the crest. The history texture carries
    // spent foam forward instead of repainting it white on every frame.
    edit('let width = psi * (1.25 - 0.56 * b.strength);',
         'let width = psi * (1.38 - 0.41 * b.strength);');
    edit('mix(0.45, 1.0, big)', 'mix(0.58, 1.42, big)');
    edit('0.65 * smoothstep(0.3, 0.55, rel)', '0.47 * smoothstep(0.3, 0.55, rel)');

    const fn = 'fn waterDisplacementWithShore(';
    edit(fn, `// Analytic cut through the paired 20 cm piles in scene/cove.js.
// Project onto the pier tangent before rounding to the nearest bay.
// Each influence radius is shorter than half the nearest spacing.
fn pierRadial(p: vec2f) -> vec2f {
  let u = (p.y - 124.) / 39.;
  let g = (2. + 12. * u) / 39.;
  let dx = p.x - (12. + (2. + 6. * u) * u);
  let t = clamp(round(10. * (u + dx * g / (39. * (1. + g*g)))), 0., 10.) * .1;
  let side = normalize(vec2f(39., -2. - 12. * t));
  let v = p - vec2f(12. + (2. + 6. * t) * t, 124. + 39. * t);
  return v - side * select(-1.29, 1.29, dot(v, side) > 0.);
}

fn inPier(p: vec2f) -> bool {
  return all(abs(p - vec2f(16., 143.5)) < vec2f(7., 21.5));
}

${fn}`);

    // All cascades encode the same cell size on the polar mesh. Point
    // probes instead send zero mip for every band, so recover their
    // footprint from the finest displacement band (12 m, not 600 m).
    edit('  d += shoreDispOnly(xz, sh, S, phase, group, exp2(lod.x - 1.0) * u_w.cascadeLengths.x / N_TEX);',
         `  let cell = exp2(lod.z - 1.) * u_w.cascadeLengths.z / N_TEX;
  d += shoreDispOnly(xz, sh, S, phase, group, cell);`);
    edit('2.0 * N_TEX / (exp2(lod.z - 1.0) * u_w.cascadeLengths.z)', '1. / cell');
    edit('  return response;', `  // Resolve a tumbling crest as crossed short gravity waves. Suppress
  // wavelengths below the mesh resolution before evaluating their phases.
  let p = xz + response.disp.xz;
  let activeHead = smoothstep(.15, .86, response.disp.y)
                 * smoothstep(.15, .72, -sh.x) * (1. - smoothstep(3.6, 6.8, -sh.x))
                 * (1. - smoothstep(.09, .29, cell)) * (1. - response.contact.w)
                 * smoothstep(.08, .32, u_w.shoreWave.x);
  if (activeHead > 0.) {
    let dMain = u_w.shoreParams.zw;
    let tangent = vec2f(-dMain.y, dMain.x);
    let kA = dMain * 3.81 + tangent * 2.72;
    let kB = dMain * 6.24 - tangent * 6.13;
    let ph = vec2f(dot(kA, p), dot(kB, p))
           - vec2f(6.78, 9.26) * u_w.camPosTime.w * u_w.shoreWave.z
           + vec2f(.78, -1.1) * phase;
    let w = sin(ph);
    let amp = vec2f(.078, .032) + .043 * w.yx;
    let dh = cos(ph) * amp * activeHead;
    let tilt = dh.x * kA + dh.y * kB;
    response.disp.y += activeHead * (w.x * amp.x + .032 * w.y);
    response.contact.x += tilt.x;
    response.contact.y += tilt.y;
    response.contact.z = max(response.contact.z, activeHead * smoothstep(.34, 1.0, .63 * w.x + .37 * w.y));
  }

  // Pressure is evaluated in displaced world coordinates. This keeps the
  // run-up attached to the timber as the horizontal wave orbit moves past.
  if (inPier(p) && u_w.shoreWave.x > 0.) {
    let radial = pierRadial(p);
    let radius = length(radial);
    if (radius < 1.20) {
      let gap = max(0., radius - .20);
      let n = radial / max(.10, radius);
      let incident = shoreDir(sh, travelSample(xz));
      let face = -dot(n, incident);
      let strike = smoothstep(-.28, .91, face);
      let pulse = smoothstep(-.21, .73, response.disp.y);
      let wet = smoothstep(.0, .23, response.disp.y - sh.x) * smoothstep(.03, .36, u_w.shoreWave.x);
      let strength = wet * (.21 + .79 * pulse);
      let envelope = 1. - smoothstep(0., 1., gap);
      let skirt = clamp(gap / .43, 0., 1.);
      let toe = 1. - skirt * skirt * (3. - 2. * skirt);
      let rise = strength * (.053 + .143 * strike);
      // Outgoing capillary-gravity ripple and the differentiated contact head.
      let ring = 13.7 * gap - 11.59 * u_w.camPosTime.w * u_w.shoreWave.z;
      let ripple = .021 * strength * (.35 + .65 * strike) * (1. - smoothstep(.05, .22, cell));
      let slope = -rise * (6. / .43) * skirt * (1. - skirt)
                + ripple * (13.7 * cos(ring) * envelope - sin(ring) * 6. * gap * (1. - gap));
      let wrap = wet * (.37 + .63 * pulse) * (.47 + .53 * strike)
               * max(toe, envelope * (.66 + .24 * sin(ring)));
      response.disp.y += rise * toe + ripple * sin(ring) * envelope;
      response.contact.x += slope * n.x;
      response.contact.y += slope * n.y;
      response.contact.z = max(response.contact.z, wrap);
      response.contact.w = max(response.contact.w, .33 * wet * toe * max(0., -face));
      response.rockWash = max(response.rockWash, wrap);
    }
  }
  return response;`);
  }

  if (id === 'water/CoastalMemory.js') {
    // Potential flow at a circular post: zero normal velocity and double
    // tangential speed on the boundary. Keep the exact segment test.
    const step = '  var stepBack = (flow - normal * dot(flow, normal) * wall) / ${HZ}.0;';
    edit(step, `${step}
  if (pileGap < min(1., rock.z)) {
    let f = radius * radius / max(dot(radial, radial), radius * radius)
          * (1. - smoothstep(.48, 1., pileGap));
    let bend = flow - 2. * normal * dot(normal, flow);
    let bypass = flow + f * bend;
    stepBack = mix(stepBack, bypass / \${HZ}.0, 1. - smoothstep(.6, 1., pileGap));
  }`);
    edit('At 60 Hz the longest step is under 3 cm.', 'At 60 Hz the longest deflected step is under 6 cm.');
  }

  if (id === 'water/OceanSurface.js') {
    edit('  let stream = (shore.dir + i.flow.xy) * (1.0 - 0.8 * i.contact.w);',
         `  var stream = (shore.dir + i.flow.xy) * (1.0 - 0.8 * i.contact.w);
  var turnRate = 0.;
  if (i.flow.z > 0. && inPier(i.worldPos.xz)) {
    let radial = pierRadial(i.worldPos.xz);
    let r2 = max(dot(radial, radial), .04);
    let gap = sqrt(r2) - .20;
    let bend = stream - radial * (2. * dot(radial, stream) / r2);
    stream += bend * (.04 / r2) * (1. - smoothstep(.48, 1., gap));
    turnRate = 1. - smoothstep(.0, 1., gap);
  }`);
    edit('let drift = stream * (FLOW_T * mix(transport, 0.06, shallow));',
         `// Shorten the backtrace as the flow turns around a narrow pile.
    let drift = stream * (FLOW_T * mix(transport, 0.06, shallow)) * (1. - .82 * turnRate);`);
    edit('let trace = i.vXZ - runTravel + localSlope * 0.075;',
         `// Keep most of the texture in parcel space. Compress the upper face
    // along the orbit as it pitches, and stretch the film at the advancing lip.
    let shear = .24 + .42 * turnRate;
    let trace = mix(i.vXZ, i.worldPos.xz, shear) - runTravel
              + .032 * localSlope - .21 * shore.dir * max(0., i.worldPos.y);
    let traceDx = mix(dxXZ, dxW, shear);
    let traceDy = mix(dyXZ, dyW, shear);`);
    edit('dxXZ * 0.22, dyXZ * 0.22);', 'traceDx * 0.22, traceDy * 0.22);');
    edit('turn * dxXZ * 0.27, turn * dyXZ * 0.27);', 'turn * traceDx * 0.27, turn * traceDy * 0.27);');
    edit('let billows = textureSampleGrad(foamTex, linRepSmp, trace * 0.059 + 0.5, dxXZ * 0.059, dyXZ * 0.059);',
         `let roller = trace - .58 * u_w.shoreParams.zw * tTime * u_w.shoreWave.z;
    let billows = textureSampleGrad(foamTex, linRepSmp, roller * .088 + .5, traceDx * .088, traceDy * .088);`);
    edit('let sPattern = film * 0.69 + sh_ * 0.31 + (billows.r - 0.5) * 0.42;',
         'let sPattern = film * .64 + sh_ * .36 + (billows.r - .5) * .64;');
    edit('let spill = min(1.0, shoreFoam * (0.83 + 0.42 * breaking) + 0.19 * shore.lip * exposure * smoothstep(0.0, 0.15, shoreFoam));',
         `// Flood newly breaking ridges. Drain larger holes on the face and
    // trailing side so clear transmitted water survives under the top film.
    let lip = shore.lip * exposure * smoothstep(.0, .15, shoreFoam);
    let tuft = smoothstep(.19, .77, billows.r + .27 * (film - .5));
    let spill = min(1., shoreFoam * (.69 + .31 * breaking) * (.64 + .42 * tuft)
                        + .25 * lip + .19 * i.flow.z);`);
    edit('let filled = smoothstep(0.68, 1.0, spill);', 'let filled = smoothstep(.73, 1.0, spill);');
    edit('fh = clamp(sh_ + 0.39 * (billows.g - 0.5), 0.0, 1.0);',
         'fh = clamp(sh_ + .56 * (billows.g - .5) + .09 * lip, 0., 1.);');
  }

  if (id === 'water/Spray.js') {
    // Retain the fixed count and sector culling. Stratify the exposed
    // cove shelf, where the short and long breakers intersect.
    edit('const i = Math.floor(rand() * size), j = Math.floor(rand() * size), k = (j * size + i) * 4;',
         `const local = n < count * .16 && tries < count && extent > 380;
    const i = Math.floor((local ? .5 + (rand() * 62 - 24) / extent : rand()) * size);
    const j = Math.floor((local ? .5 + (rand() * 40 + 141) / extent : rand()) * size);
    const k = (j * size + i) * 4;`);
    edit('if (depth < 0.3 || depth > 3.2 || sdf > 150) continue;',
         'if (depth < 0.3 || depth > (local ? 4.5 : 3.2) || sdf > 150) continue;');
    edit('let s = shoreWavesWithSurf(e, shoreSample(e), surfSample(e), noisePhase, shoreGroup(e), 0.0);',
         `// Rewind both trains to the launch phase. A parcel leaves the
  // displaced lip, carries its orbital velocity, then moves ballistically.
  let omega = sqrt(GRAVITY * TWO_PI / u_w.shoreWave.y) * u_w.shoreWave.z;
  let bed = shoreSample(e);
  let s = shoreWavesWithSurf(e, bed, surfSample(e), noisePhase - age * omega, shoreGroup(e), 0.0);`);
    edit('var strength = s.breaking0 * smoothstep(0.12, 0.46, a);',
         `// Where the short train overtakes the primary, the combined head
  // sheds spindrift even before the whole front starts to plunge.
  let overtaking = smoothstep(1.01, 1.53, s.disp.y / max(.1, a))
                 * smoothstep(.12, .28, a / max(.25, -bed.x));
  var strength = max(s.breaking0, overtaking) * smoothstep(.16, .49, a);`);
    edit('let origin = e + side * min(0.65, 1.1 * a);',
         `let origin = e + s.disp.xz + side * min(.45, .8 * a);
  let yLaunch = s.disp.y + a * (.16 * r3 + .028);
  if (inPier(origin) && length(pierRadial(origin)) < .31) { return deadSpray(); }`);
    edit('a * select(1.18, 1.02, kind == MIST)', 'yLaunch');
    edit('let vel = s.dir * c * (0.45 + 0.34 * fract(r2 * 17.3 + packet.y)) + side;',
         'let vel = s.dir * c * (.41 + .63 * fract(r2 * 17.3 + packet.y)) + side * 1.68;');
    edit('const SPINDRIFT = 3u;', 'const SPINDRIFT = 3u;\nconst LIP_SPRAY = 4u;');
    edit('    if (i.seed >= 3.0) {', `    if (i.seed >= 4.) {
      // A tuft tears into fine droplets. Its coordinates stay in the moving
      // spray triangle, with glints fading out before they alias at distance.
      let p = i.uv * vec2f(4.1, 6.8) + fract(i.seed) * 63.7;
      let clumps = vnoise(p);
      let swirls = vnoise(p * 2.31 + vec2f(1.7, 3.1) * clumps);
      let tuft = smoothstep(.29, .82, .62 * clumps + .38 * swirls);
      let scale = u_w.sprayParams.w / max(.55, i.viewZ);
      let cells = p * 1.96 + vec2f(swirls, clumps) * .68;
      let tile = floor(cells);
      let offset = vec2f(hash12(tile), hash12(tile + 17.31)) - .5;
      let q = fract(cells) - .5 + offset * .62;
      let bead = fract(dot(offset, vec2f(31.7, 49.1)));
      let drops = (1. - smoothstep(.002, .011 + .023 * bead, dot(q, q)))
                * smoothstep(.18, .64, bead) * smoothstep(87., 260., scale);
      // Aerated sheets stretch along the projected ballistic trajectory.
      // Fray both sides into streaks where turbulence breaks the sheet.
      let rib = i.uv.y + .31 * (swirls - .5) + .38 * (fract(i.seed) - .5) * i.uv.x;
      let streamers = max(.0, edge - 83. * rib * rib) * (.28 + .72 * tuft);
      // A thin veil separates into resolved droplets in free flight. Keep
      // their brightness without an opaque, round core in the mist.
      mask = edge * (edge * (.017 + .135 * tuft) + drops * (.57 + .46 * tuft) + .18 * streamers);
    } else if (i.seed >= 3.0) {`);
    edit('let kind = select(select(MIST, FILAMENT, packet.y > 0.42), DROP, packet.y > 0.76);',
         'let kind = select(select(LIP_SPRAY, FILAMENT, packet.y > .53), DROP, packet.y > .84);');
    edit('let up = (1.4 + 2.4 * r3) * sqrt(min(a, 1.7)) * select(1.0, 0.66, kind == MIST);',
         'let up = (1.87 + 2.97 * r3 * r3) * sqrt(min(a, 1.7)) * select(1., .85, kind == LIP_SPRAY);');
    edit('0.006, 0.039 + 0.057 * age, kind == FILAMENT', '.005, .014 + .029 * age, kind == FILAMENT');
    edit('0.103 + 0.157 * age, kind == MIST', '.152 + .34 * age, kind == LIP_SPRAY');
    edit('select(select(0.62, 0.46, kind == FILAMENT), 0.23, kind == MIST) * strength',
         'select(select(.8, .48, kind == FILAMENT), .42, kind == LIP_SPRAY) * strength');
    edit('0.33 m of launch jitter, <4.3 m of motion over 0.8 s and room',
         'Include lip orbit, launch jitter, <5 m of motion over 0.8 s and room');
    edit('[minX - 6.5, -2, minZ - 6.5, maxX + 6.5, 7, maxZ + 6.5]',
         '[minX - 9.5, -2, minZ - 9.5, maxX + 9.5, 7, maxZ + 9.5]');

    edit('  // Narrow posts split the flow.', `  if (!mapped && rr < .25 && inPier(c)) {
    // Contact is fixed in world space. Resolve the inverse horizontal
    // orbit only for live sprays at the piles, as for a waterline probe.
    let jetHead = waterAt(e, vec3f(0.)).y;
    if (jetHead <= sh.x) { return deadSpray(); }
    y0 = jetHead + .012;
    energy = min(energy, max(.0, jetHead - sh.x));
  }
  // Narrow posts split the flow.`);
    edit('let scale = 0.39 + 0.61 * broad;', 'let scale = .59 + .41 * broad;');
    edit('let along = select(dir * 0.32, (dir + n * face) * (0.30 * impulse), mapped);',
         'let along = (dir + n * face) * (select(.48, .30, mapped) * impulse);');
  }
  return code;
}
