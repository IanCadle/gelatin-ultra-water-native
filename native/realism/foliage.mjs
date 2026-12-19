// Transform the native bundle only. Fail at build time if the shared plant
// templates or lighting pass have changed under these edits.
function replace(code, before, after) {
  const start = code.indexOf(before);
  if (start < 0 || start !== code.lastIndexOf(before)) {
    throw new Error('Update native foliage adapter for ' + before.slice(0, 62));
  }
  return code.slice(0, start) + after + code.slice(start + before.length);
}

// The two ends of every rachis follow the same trajectory in the main,
// reflection and shadow draws. Keep the original mature crown radius and
// independent blade stream so the layout of the other fronds cannot drift.
function palmBlade(geo, blade, detailed, origin, age, dx, dz, size, lift, curl, twist, sweep, folded, width, green) {
  const taper = .61 + .37 * folded;
  const steps = detailed ? 11 : 8;
  const rib = [green[0] * 1.35, green[1] * 1.04, green[2] * .79];
  const dry = Math.max(0, age - .58);

  function point(t, side, sag, k, edge) {
    const fold = folded * (1 - .52 * t);
    const r = size * t, cross = side + sweep * t * t;
    const y = 11.14 - age * .43 + lift * t - curl * t * t + side * twist * t
      - Math.abs(side) * (.38 - .85 * fold) - sag * (1 - fold);
    // The inner vane stands up in a new spear. Its outer fingers twist
    // independently and hang more steeply as the leaf unfolds.
    const roll = Math.sign(side) * (.21 + .61 * edge - 1.17 * fold + .63 * sag) - twist * t;
    const slope = (2 * curl * t - lift - side * twist - 2 * sweep * t * roll) / size;
    const tan = dry * edge ** 3 * (.14 + .86 * t);
    const tint = !edge ? rib : [green[0] + .097 * tan, green[1] * (1 - .33 * tan), green[2] * (1 - .4 * tan)];
    const occlusion = (.18 + .97 * Math.sqrt(t)) * (1 - .19 * age * (1 - t));
    return geo.point(origin + r * dx - cross * dz, y, r * dz + cross * dx,
      slope * dx - roll * dz, 1, slope * dz + roll * dx, tint, k * occlusion);
  }

  let left, right;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    if (!detailed) {
      if (!i) continue;
      // Stagger the comb teeth against the opposite side. Modest overlap
      // at their bases holds shadow density through gaps in the canopy.
      const a = point(Math.max(0, (i - 1.51) / steps), 0, 0, .87, 0);
      const b = point(t, 0, 0, 1.08, 0);
      for (const side of [-1, 1]) {
        const span = width * Math.sin((i - .5) * Math.PI / steps) ** taper * (.73 + .37 * blade());
        const along = t - (.37 + .13 * side) / steps + span * (.083 + .107 * t);
        const tip = point(along, side * span, span * (.21 + .29 * blade()), .76 + .33 * blade(), 1);
        if (side < 0) geo.cap(a, tip, b);
        else geo.cap(a, b, tip);
      }
      continue;
    }

    const half = .012 + (.051 + .04 * Math.sin(t * Math.PI)) * (1 - t);
    const l = point(t, -half, 0, 1.04, 0), r = point(t, half, 0, .91, 0);
    if (i) {
      geo.quad(left, l, r, right);
      for (const sign of [-1, 1]) {
        const a = sign < 0 ? left : right, b = sign < 0 ? l : r;
        const mid = (i - .5) / steps;
        const span = width * Math.sin(Math.PI * mid) ** taper * (.89 + .21 * blade());
        const reach = span * (.072 + mid * .124 + .048 * blade());
        const sag = span * (.13 + .28 * blade() + .12 * age);
        const k = .76 + .32 * blade();
        // A fork spends three triangles per side. The veins curve away
        // from a shared shoulder, leaving a slit open to the sky. The
        // last pair is undivided. 10 * 8 + 4 triangles per frond.
        if (i === steps) {
          geo.cap(a, b, point(t + reach * .64, sign * span, sag, k, 1));
          continue;
        }
        const split = .23 + .31 * blade();
        const fold = point(mid + reach * split, sign * span * split, sag * split ** 2,
          k * .92, split);
        const first = point(mid + reach - (.2 + .19 * blade()) / steps, sign * span * (.76 + .31 * blade()),
          sag * (.84 + .38 * blade()), k * .85, 1);
        const last = point(mid + reach + (.16 + .22 * blade()) / steps, sign * span * (.81 + .33 * blade()),
          sag * (.92 + .47 * blade()), k * 1.11, 1);
        geo.cap(a, b, fold);
        geo.cap(a, fold, first);
        geo.cap(fold, b, last);
      }
    }
    left = l;
    right = r;
  }
}

function groves(code) {
  code = replace(code, 'function palm(detailed) {', palmBlade.toString() + '\n\nfunction palm(detailed) {');
  code = replace(code, 'const bark = [0.221, 0.164, 0.117];', 'const bark = [.243, .189, .147];');
  code = replace(code, 'const fronds = 18, steps = detailed ? 14 : 8;', 'const fronds = 18;');
  const at = code.indexOf('    const taper = (detailed ? .62 : .58) + .42 * folded;');
  const end = code.indexOf('\n  }\n  return geo.mesh();', at);
  if (at < 0 || end < at || !code.slice(at, end).endsWith('      right = r;\n    }')) {
    throw new Error('Update native palm crown');
  }
  code = replace(code, code.slice(at, end), `    const green = age > .95 ? [.163, .097, .032] :
      [.029 + .042 * (1 - age) ** 2, .074 + .064 * (1 - age) + .052 * random(), .022 + .015 * age];
    palmBlade(geo, blade, detailed, bend(1), age, dx, dz, size, lift, curl, twist, sweep, folded, width, green);`);
  // Curl the broad beach leaves into shallow flutes with a narrow pale
  // centre. Both levels retain all their common stem and tip positions.
  code = replace(code, 'const rib = (1 - edge) ** 3 * (1 - t * t);',
    'const rib = (1 - edge) ** 4 * (1 - t * t);');
  code = replace(code, 'color[0] * (1 + .51 * rib) + .046 * wear',
    'color[0] * (1 + .68 * rib) + .061 * wear');
  code = replace(code, 'const sag = Math.abs(w) * (.28 + .21 * t) - twist * w * 1.32 * t;',
    'const sag = Math.abs(w) * (.22 + .21 * t + .27 * Math.abs(side)) - twist * w * 1.32 * t;');
  code = replace(code, 'const roll = side * (.46 + .32 * t) - twist * 1.32 * t;',
    'const roll = side * (.72 + .32 * t) - twist * 1.32 * t;');
  return code;
}

// The centroid colour stays separate from model coordinates. Use the
// existing local-position varying on grove draws to anchor fibres to wind-
// driven geometry. The bark palette has a high blue/green ratio compared
// with straw or dying tips, so they retain their thin-leaf response.
const tissue = `
struct PlantTissue { pigment: vec3f, bark: bool }
fn plantTissue(p: vec3f, c: vec3f) -> PlantTissue {
  let bark = c.r > c.g && c.b > 0.60 * c.g;
  let t = (p.y + 0.5) / 11.5;
  let across = p.x + 0.73 * p.z - t * (4.69 - 2.58 * t);
  let blade = p.xz + p.y * vec2f(0.67, -0.82);
  let coarse = select(blade * 0.27, vec2f(p.y, across) * vec2f(0.31, 0.56), bark);
  let fine = select(blade * 0.97, vec2f(across, p.y) * vec2f(0.76, 0.26), bark);
  let a = textureSample(strataTex, linRepSmp, coarse);
  let b = textureSample(strataTex, linRepSmp, fine + 0.025 * a.r);
  let grain = clamp(0.36 + 0.91 * a.a + 0.47 * b.a - 0.26 * a.g, 0.36, 1.58);
  let mottling = 0.68 + 0.42 * a.r + 0.28 * b.b;
  let fade = smoothstep(0.43, 0.75, a.r + 0.15 * b.a);
  let wood = c * grain * mix(vec3f(0.88, 0.79, 0.73), vec3f(1.18, 1.24, 1.28), fade);
  return PlantTissue(select(c * mottling, wood, bark), bark);
}
`;

function terrain(code) {
  code = replace(code, 'col *= 0.78 + 0.43 * fract(phase);', `let warmth = fract(phase * 5.37) - 0.5;
      let tint = select(vec3f(0.0), vec3f(0.48, 0.12, -0.29), col.g > col.r);
      col *= (0.78 + 0.43 * fract(phase)) * (vec3f(1.0) + warmth * tint);`);
  code = replace(code, 'select(vec3f(0.0), v.pos, surfaceMode() == 6u), col);\n}',
    'select(vec3f(0.0), v.pos, surfaceMode() == 6u || surfaceMode() == 3u), col);\n}\n' + tissue);
  code = replace(code, `    let uv = (p.xz + p.y * vec2f(0.67, -0.82)) * 0.9;
    let mottling = textureSample(strataTex, linRepSmp, uv);
    color *= vec3f(0.81,0.75,0.64) * (0.49 + mottling.b * 1.08);`,
  `    let plant = plantTissue(i.jetLocal, color);
    color = plant.pigment * vec3f(0.83, 0.78, 0.69);
    if (!plant.bark && dot(N, V) < 0.0) { N = -N; }`);
  code = replace(code, `    let p = i.wPos.xz + i.wPos.y * vec2f(0.67, -0.82);
    let mottling = tn(p * 2.8);
    let fleck = tn(p * 13.2);
    let textureWeight = 1.0 - smoothstep(0.03, 0.14, max(fwXZ.x, fwXZ.y));
    albedo *= 0.78 + 0.43 * mottling + (fleck - 0.5) * 0.48 * textureWeight;`,
  `    let plant = plantTissue(i.jetLocal, albedo);
    albedo = plant.pigment;
    rough = select(0.72, 0.83, plant.bark);
    jetDielectric = select(0.024, 0.033, plant.bark);
    if (!plant.bark) {
      if (dot(N, camPos - i.wPos) < 0.0) { N = -N; }
      let through = smoothstep(0.02, 0.87, -dot(N, sunDir));
      albedo *= vec3f(1.0) + through * vec3f(0.26, 0.10, -0.18);
    }`);
  code = replace(code, '0.18 - 0.24 * nl, surfaceMode() == 3u && albedo.g > albedo.r',
    '0.16 - 0.47 * nl, surfaceMode() == 3u && albedo.g > albedo.r');
  code = replace(code, 'directSpec = F * (D * vis) * directSun * NoL;',
    `directSpec = F * (D * vis) * directSun * NoL;
      if (surfaceMode() == 3u) {
        // Resolve the silver fringe into scattered highlights from the
        // small folds. The sun only reflects from the illuminated face.
        directSpec *= smoothstep(0.0, 0.19, nl) * (0.24 + 0.57 * smoothstep(0.0, 0.54, NoV));
      }`);
  code = replace(code, '  let fab = brdfEnvAB(rough, NoV);',
    `  if (surfaceMode() == 3u) { envSpec *= 0.46 + 0.54 * smoothstep(0.0, 0.58, NoV); }
  let fab = brdfEnvAB(rough, NoV);`);
  return code;
}

// Inserted inside buildWrack to share its sand coordinates, vertex colours,
// contact atlas and tile bounds. Spend more subdivisions in the foreground.
function strandSweep(x, z, bearing, length, radius, rings, turn, kink, color, blade) {
  const timber = color === wood, trunk = timber && rings === 11;
  const close = x > -33 && x < -31 && z > 130 && z < 132;
  const sides = trunk ? (close ? 18 : 12) : timber ? 8 : 6;
  const rows = trunk ? (close ? 18 : 14) : blade ? (close ? 10 : length > .17 ? 8 : rings) : rings;
  const phase = TAU * rand(), tint = .94 + vary(.22);
  const arch = blade ? length * (.037 + vary(.024)) : 0;
  const twist = vary(.55);
  const step = length / (rings + .5);
  const joints = [], path = [{ x, z, a: bearing }];
  // Sample the original spine and consume its two random values per joint.
  // Finer cross sections do not move a sprig or any later item on the beach.
  for (let i = 0; i < rings; i++) {
    const t = (i + .5) / rings;
    const a = bearing + turn * t + kink * Math.sin(TAU * t + phase);
    const distance = step * (i ? 1 : .5);
    x += Math.cos(a) * distance;
    z += Math.sin(a) * distance;
    const joint = { x, z, a, width: 1 + vary(.12), light: 1 + vary(.07) };
    joints.push(joint);
    path.push(joint);
  }
  const end = joints[rings - 1];
  path.push({ x: x + Math.cos(end.a) * step, z: z + Math.sin(end.a) * step, a: end.a });
  const salt = [.56, .446, .303], bark = [.194, .115, .062];
  const bladeTint = color === olive ? [.083, .131, .033] : [.205, .102, .026];
  const mix = (a, b, f) => a + (b - a) * f;
  const start = vertex(path[0].x, path[0].z, timber ? .49 * radius : -.001,
    timber ? bark : bladeTint, .63);
  for (let i = 0; i < rows; i++) {
    const t = timber ? (.23 + i) / (rows - .54) : (i + .5) / rows;
    const u = t * (rings + 1), j = Math.floor(u), f = u - j;
    const p = path[j], q = path[j + 1];
    const cx = mix(p.x, q.x, f), cz = mix(p.z, q.z, f);
    const a = mix(p.a, q.a, .5 + .5 * f);
    const dx = Math.cos(a), dz = Math.sin(a);
    const grain = mix(p.width ?? 1, q.width ?? 1, f);
    const light = tint * mix(p.light ?? 1, q.light ?? 1, f);
    const envelope = Math.sin(Math.PI * t);
    const ripple = Math.sin(15.7 * t + phase);
    const width = radius * grain * (timber ? (1 - (trunk ? .44 : .61) * t) :
      blade ? (.65 + .095 * ripple) * envelope ** .68 : .73 * (1 - .57 * t));
    const height = width * (blade ? .24 : .83);
    const roll = blade ? .38 * Math.sin(7 * t + phase) + .18 * twist * ripple : 0;
    const rise = blade ? height + .95 * width * Math.abs(Math.sin(roll)) +
      arch * envelope * (.49 + .44 * Math.sin(8 * t + phase)) :
      height * (.69 + .21 * Math.sin(10 * t + phase));
    if (shore) {
      const lip = .007 + .82 * width;
      shoreContact(shore, { x: cx, z: cz, r: Math.max(lip, step * .53 + .45 * lip), width: lip, cos: dx, sin: dz });
    }
    const ring = points.length / 3;
    for (let k = 0; k < sides; k++) {
      const angle = TAU * k / sides + (blade ? Math.PI / 6 : .12 * Math.sin(7 * t + phase));
      const c = Math.cos(angle), s = Math.sin(angle);
      let across, high, along = 0, pigment, value;
      if (timber) {
        // Torn end grain, an open dark check and longitudinal flutes.
        // The worn high points bleach first, leaving old bark underneath.
        const vein = .5 + .5 * Math.cos(5 * angle + phase + .38 * ripple);
        const cleft = trunk && (k === 4 || k === 7) ? Math.max(0, 1 - (k === 4 ? t : 1 - t) * 2.65) : 0;
        const profile = .92 + .13 * vein - .29 * cleft + .06 * Math.sin(3 * angle + phase);
        across = width * c * profile;
        high = height * s * profile;
        if (i === 0 || i === rows - 1) along = (i ? -1 : 1) * radius * (.07 + .24 * vein + .46 * cleft);
        const sun = Math.min(1, Math.max(0, .14 + .36 * s + .45 * vein + .24 * t - cleft));
        pigment = bark.map((v, h) => mix(v, salt[h], sun));
        value = (.74 + .3 * s + .19 * vein) * (1 - .58 * cleft);
      } else {
        // A wet blade folds around its pale midrib. Rotate the entire oval
        // around the stem so the visible width falls as its edge curls up.
        const lateral = width * c * (blade ? 1.14 + .13 * Math.sin(21 * t + c + phase) : 1);
        across = lateral * Math.cos(roll) - height * s * Math.sin(roll);
        high = height * s * Math.cos(roll) + lateral * Math.sin(roll);
        const rib = blade && k === 1;
        pigment = [bladeTint[0] * (1 + .54 * t + (rib ? .37 : 0)), bladeTint[1], bladeTint[2]];
        value = (.73 + .38 * t) * (rib ? 1.35 : .77 + .18 * s + .12 * ripple);
      }
      vertex(cx - dz * across + dx * along, cz + dx * across + dz * along,
        rise + high, pigment, value * light);
      const m = ring + k, n = ring + (k + 1) % sides;
      if (!i) faces.push(start, m, n);
      else faces.push(m - sides, m, n - sides, n - sides, m, n);
    }
  }
  const tip = path[rings + 1];
  const cap = vertex(tip.x, tip.z, timber ? radius * .28 : -.0006, timber ? salt : bladeTint, .88);
  for (let k = 0; k < sides; k++) faces.push(cap, cap - sides + (k + 1) % sides, cap - sides + k);
  return joints;
}

function wrack(code) {
  const marker = '  function sweep(x, z, bearing, length, radius, rings, turn, kink, color, blade = false) {';
  return replace(code, marker, strandSweep.toString() + '\n\n' + marker + `
    if (color !== straw) {
      return strandSweep(x, z, bearing, length, radius, rings, turn, kink, color, blade);
    }`);
}

export function transform(code, id) {
  if (id === 'scene/groves.js') return groves(code.replaceAll('\r\n', '\n'));
  if (id === 'scene/terrain.js') return terrain(code.replaceAll('\r\n', '\n'));
  if (id === 'scene/wrack.js') return wrack(code);
  return code;
}
