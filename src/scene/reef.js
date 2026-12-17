import { computeVertexNormals } from './terrainGeometry.js';

const TAU = 2 * Math.PI;
const tint = (c, k) => [c[0] * k, c[1] * k, c[2] * k];

// One indexed mesh, in metres. Anchor each colony to the rendered triangles so
// even small pieces of rubble follow the slope of the sand.
export function buildReef(heightAt, { fine = true } = {}) {
  let seed = 0xdace;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const vary = (n) => n * (rand() * 2 - 1);
  const positions = [], colors = [], indices = [];
  const limestone = [];
  const outcrops = [], meadow = [];
  function vertex(x, y, z, c, mineral = false) {
    // The sign of green selects living tissue in the shared reef draw.
    // Each face belongs to just one material, including the grass roots.
    colors.push(c[0], mineral ? c[1] : -c[1], c[2]);
    positions.push(x, y, z);
    return positions.length / 3 - 1;
  }

  // Rings start at +Z, moving toward +X, with a single vertex at the pole.
  function join(a, b, n, cap = false) {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (cap) indices.push(a + i, a + j, b);
      else indices.push(a + i, a + j, b + j, a + i, b + j, b + i);
    }
  }

  // Each profile row gives radius, height and brightness. Recessed interiors
  // and pale outer lips read as distinct bands in the moving caustic light.
  const table = [[0.15, -0.54, 0.16], [0.27, -0.16, 0.39], [0.74, 0.008, 0.67], [0.96, 0.119, 1.03],
    [1, 0.18, 1.39], [0.975, 0.215, 1.68], [0.91, 0.17, 1.24], [0.68, 0.065, 1.04],
    [0, 0, 0.6]];
  const sponge = [[0.8, -0.33, 0.26], [0.86, 0.42, 0.63], [1, 0.91, 0.95], [0.94, 1, 1.37], [0.73, 1, 1.1], [0.68, 0.86, 0.25], [0, 0.51, 0.015]];
  function colony(x, y, z, radius, height, color, profile, sides, azimuth = 0) {
    const phase = TAU * rand(), squash = 0.85 + vary(0.15);
    const relief = 0.01;
    const tilt = profile === sponge ? 0.027 : 0.14;
    const lean = profile === sponge ? 0.26 + vary(0.1) : 0;
    // Subdivide the fluted rim of the near foliose plates. Interpolate
    // between the existing samples so the seeded colony layout, pigment
    // variation and the surrounding sponge and grass roots stay fixed.
    const pleats = fine && profile === table && sides === 30;
    let prev, prevSize;
    for (const [r, h, light] of profile) {
      const start = positions.length / 3;
      const cx = x + h * height * lean * Math.sin(azimuth);
      const cz = z + h * height * lean * Math.cos(azimuth);
      if (r === 0) {
        vertex(cx, y + height * h, cz, tint(color, light));
        join(prev, start, prevSize, true);
        return;
      }
      // Keep the narrow foot at its original density. The saved samples
      // round the staghorn bends without reducing the exposed plate rim.
      const split = pleats && r > .27;
      const ringSize = split ? 2 * sides : sides;
      for (let i = 0; i < sides; i++) {
        const a = TAU * i / sides;
        const lobe = 1 + 0.1 * Math.sin(a * 3 + phase) + (profile === sponge ? 0.025 : 0.09) * Math.cos(a * 7 - phase);
        const d = radius * r * (lobe + vary(relief));
        const wave = tilt * Math.sin(a + phase) + (profile === sponge ? .018 : .045) * Math.sin(5 * a + phase);
        const flute = profile === table ? Math.sin(9 * a - phase) : 0;
        const dy = r * wave + r * r * r * 0.037 * flute;
        // Radial ridges continue across the plate from the older interior
        // to the pale growing lip. Use the same phase on every ring.
        const septum = pleats ? .14 * Math.cos(13 * a + phase) * r : 0;
        const tissue = tint(color, light * (1 + 0.18 * flute + septum + vary(0.14)));
        if (r > .94 && light > 1.3) {
          const edge = .29 + .14 * Math.sin(5 * a + phase);
          tissue[0] += (.96 - tissue[0]) * edge;
          tissue[1] += (.78 - tissue[1]) * edge;
          tissue[2] += (.58 - tissue[2]) * edge;
        }
        vertex(cx + d * Math.sin(a), y + height * (h + dy + r * vary(relief * 0.32)),
          cz + d * squash * Math.cos(a), tissue);
        if (split) vertex(0, 0, 0, tissue);
      }
      if (split) {
        for (let i = 0; i < sides; i++) {
          const p = (start + 2 * i) * 3, q = (start + 2 * ((i + 1) % sides)) * 3;
          const u = (start + 2 * ((i + sides - 1) % sides)) * 3;
          const v = (start + 2 * ((i + 2) % sides)) * 3;
          const angle = TAU * (i + .5) / sides;
          const crease = r * r * Math.sin(17 * angle + phase + Math.sin(6 * angle));
          for (let k = 0; k < 3; k++) {
            positions[p+3+k] = (9 * (positions[p+k] + positions[q+k]) - positions[u+k] - positions[v+k]) / 16;
            colors[p+3+k] = (.5 + .064 * crease) * (colors[p+k] + colors[q+k]);
          }
          positions[p+4] += .024 * height * crease;
        }
      }
      if (prev !== undefined && ringSize !== prevSize) {
        // Stitch each coarse edge to the two matching edges above it.
        for (let i = 0; i < prevSize; i++) {
          const j = (i + 1) % prevSize, mid = start + 2 * i + 1;
          indices.push(prev+i, prev+j, mid, prev+j, start+2*j, mid, prev+i, mid, start+2*i);
        }
      } else if (prev !== undefined) join(prev, start, ringSize);
      prev = start;
      prevSize = ringSize;
      // Split the recessed opening of the tube sponge at the lip.
      if (profile === sponge && h === 1) {
        prev = positions.length / 3;
        positions.push(...positions.slice(start * 3));
        colors.push(...colors.slice(start * 3));
      }
    }
  }

  // Bioerosion leaves hanging lips over softer material. Displace the
  // limestone continuously around and up the spur so ridges only emerge
  // locally, tapering into flutes and patches of coralline algae.
  function outcrop(x, y, z, radius, h, stone, sides, rows) {
    const firstIndex = indices.length;
    const firstVertex = positions.length;
    const phase = TAU * rand(), phase2 = TAU * rand(), squash = 0.82 + vary(0.16);
    const lean = vary(0.24), cut = 0.34 + vary(0.13);
    let last;
    for (let j = 0; j <= rows; j++) {
      // More samples across the changing curvature near the crown.
      const t = j / rows, level = 1 - 1.27 * (1 - t) ** 1.4;
      const cap = Math.sqrt(Math.max(0, 1 - Math.max(0, level) ** 3));
      const ring = positions.length / 3;
      if (j === rows) {
        join(last, vertex(x + h * lean, y + h, z, stone, true), sides, true);
        break;
      }
      for (let i = 0; i < sides; i++) {
        const a = TAU * i / sides;
        const b = a + phase + 0.23 * level;
        const lobe = 0.16 * Math.sin(3 * b + phase2) + 0.097 * Math.cos(5 * b)
          + 0.061 * Math.sin(11 * b + 0.5 * Math.cos(level * 6 + a));
        const groove = Math.max(0, Math.cos(7 * b + 1.2 * Math.sin(4 * a + level * 4))) ** 4;
        const flute = 0.059 * Math.sin(17 * b + 2.8 * Math.sin(5 * a + level * 6));
        const lip = cut - level + 0.12 * Math.sin(4 * a + phase) + 0.057 * Math.sin(9 * a + phase2);
        const cavity = Math.exp(-72 * lip * lip) * (0.11 + 0.1 * Math.cos(3 * a + phase2));
        const speck = vary(0.039);
        const d = radius * cap * (1 + lobe + flute - 0.115 * groove - cavity + speck
          + 0.063 * Math.sin(15 * level + 4 * a + phase2) + 0.049 * Math.cos(27 * level + 6 * a));
        const lift = 0.13 * Math.cos(a + phase) + 0.061 * Math.sin(5 * a + phase2)
          + 0.03 * Math.cos(11 * a + phase);
        const rise = h * (level + cap * (lift + vary(0.012)));
        const growth = 0.5 + 0.5 * Math.sin(4 * a + phase + 3 * level);
        const shade = (0.65 + 0.5 * level + vary(0.18)) * (1 - cavity * 2.5 - 0.28 * groove + 2 * speck);
        // Patches of crustose coralline algae favour the exposed stone
        // above the undercut. Leave dark green growth inside the recesses.
        const crust = Math.max(0, Math.sin(6 * b - 3 * level) + .48 * Math.cos(9 * a + phase2 + 7 * level) - .42)
          * Math.max(0, level - .1);
        vertex(x + d * Math.sin(a) + h * lean * level, y + rise, z + squash * d * Math.cos(a),
          tint([stone[0] * (1 - .44 * growth + .69 * crust), stone[1] * (1 - .51 * crust),
            stone[2] * (1 - .27 * growth + .42 * crust)], shade), true);
      }
      if (last !== undefined) join(last, ring, sides);
      last = ring;
    }
    // The top moves with the bedding tilt and irregular silhouette. Place
    // attached growth on the highest triangle under each root at bake time.
    const endIndex = indices.length;
    const endVertex = positions.length;
    limestone.push([firstIndex, endIndex]);
    function surface(px, pz, contact = 0) {
      let top = -Infinity;
      for (let i = firstIndex; i < endIndex; i += 3) {
        const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
        const ax = positions[a], az = positions[a + 2];
        const bx = positions[b] - ax, bz = positions[b + 2] - az;
        const cx = positions[c] - ax, cz = positions[c + 2] - az;
        const det = bx * cz - bz * cx;
        if (det >= -1e-10) continue;
        const u = ((px - ax) * cz - (pz - az) * cx) / det;
        const v = (bx * (pz - az) - bz * (px - ax)) / det;
        if (u >= 0 && v >= 0 && u + v <= 1) {
          top = Math.max(top, positions[a + 1] * (1 - u - v) + positions[b + 1] * u + positions[c + 1] * v);
        }
      }
      if (top === -Infinity) return null;
      // Bake the sheltered crevice around the foot of attached colonies.
      // Weight by actual 3D distance, so a ledge beneath a lip stays intact.
      if (contact > 0) for (let i = firstVertex; i < endVertex; i += 3) {
        const dx = positions[i] - px, dy = positions[i+1] - top, dz = positions[i+2] - pz;
        const d = (dx * dx + dy * dy + dz * dz) / (contact * contact);
        if (d >= 1) continue;
        const obscurance = 1 - .51 * (1 - d) ** 2;
        colors[i] *= obscurance; colors[i+1] *= obscurance; colors[i+2] *= obscurance;
      }
      return top;
    }
    outcrops.push({ x, z, radius, surface });
    return surface;
  }

  // Grow a tapered branch in its own radial frame. Extend each end slightly
  // into the fork so changing direction never leaves a gap at a joint.
  function branch(p, q, r, endRadius, color, tip, sides, cap = 'tip', shoulder = null, turn = null) {
    const x = q[0] - p[0], y = q[1] - p[1], z = q[2] - p[2];
    const length = Math.hypot(x, y, z), horizontal = Math.hypot(x, z);
    const ux = horizontal ? z / horizontal : 1, uz = horizontal ? -x / horizontal : 0;
    const vx = y * uz / length, vy = (z * ux - x * uz) / length, vz = -y * ux / length;
    let last;
    let tx = x / length, ty = y / length, tz = z / length;
    let ax = ux, ay = 0, az = uz, bx = vx, by = vy, bz = vz;
    function ring(center, radius, c, offset = 0) {
      const start = positions.length / 3;
      for (let i = 0; i < sides; i++) {
        const a = TAU * i / sides, u = radius * Math.cos(a), v = radius * Math.sin(a);
        vertex(center[0] + tx * offset + ax * u + bx * v,
          center[1] + ty * offset + ay * u + by * v,
          center[2] + tz * offset + az * u + bz * v, c);
      }
      if (last !== undefined) join(last, start, sides);
      last = start;
    }
    ring(p, r, color, -r * .55);
    if (shoulder) ring(...shoulder);
    if (turn) {
      ring(...turn);
      // Transport the original radial frame onto the final tangent. A
      // cap aligned to the whole shoot looks sliced across a curved tip.
      const [lastBend] = turn;
      const dx = q[0] - lastBend[0], dy = q[1] - lastBend[1], dz = q[2] - lastBend[2];
      const len = Math.hypot(dx, dy, dz);
      const sx = tx + dx / len, sy = ty + dy / len, sz = tz + dz / len;
      const k = 2 / (sx * sx + sy * sy + sz * sz);
      const u = k * (sx * ux + sz * uz), v = k * (sx * vx + sy * vy + sz * vz);
      ax -= u * sx; ay -= u * sy; az -= u * sz;
      bx -= v * sx; by -= v * sy; bz -= v * sz;
      tx = dx / len; ty = dy / len; tz = dz / len;
    }
    ring(q, endRadius, tip);
    if (cap === 'open') return; // transverse vein terminates inside a thicker one
    // A raised growing lip ends the longer shoots in a round dome.
    // The lateral buds taper more abruptly below the main canopy.
    const dome = cap === 'dome', cup = cap === 'cup';
    if (dome) ring(q, .71 * endRadius, tip, .66 * endRadius);
    const k = (cup ? -.15 : dome ? .96 : .8) * endRadius;
    join(last, vertex(q[0] + tx * k, q[1] + ty * k, q[2] + tz * k, cup ? tint(color, .34) : tip), sides, true);
  }

  // Six winding ribs carry the gorgonian. Finer branches subdivide as
  // the fan opens, with patches of anastomosis and a frayed growing edge.
  function seaFan(root, scale, detailed) {
    const a = vary(0.48), phase = TAU * rand();
    const col = rand() < 0.55 ? [0.78, 0.125, 0.24] : [0.52, 0.15, 0.41];
    const rings = detailed ? 16 : 5;
    const dx = Math.cos(a), dz = Math.sin(a);
    let inner = [root];
    for (let j = 1; j <= rings; j++) {
      const t = j / rings, count = 2 + j * (detailed ? 4 : 2);
      const outer = [];
      const r = scale * (detailed ? 0.0058 + 0.016 * (1 - t) ** 1.28 : 0.016 + 0.015 * (1 - t) ** 2);
      const color = tint(col, 0.29 + 1.16 * t);
      for (let i = 0; i < count; i++) {
        const rib = Math.round(5 * i / (count - 1));
        const leader = detailed && i === Math.round(rib * (count - 1) / 5);
        const rim = i < count * .15 || i > count * .85;
        const f = (i + vary(leader || rim ? 0.13 : 0.32)) / (count - 1) - 0.5;
        const angle = (detailed ? 2.44 : 1.85) * f + 0.12 * Math.sin(t * 6 + 3 * f) + 0.07 * Math.sin(t * 9 - 5 * f);
        const scallop = detailed ? .062 * t ** 3 * Math.cos(f * 82 - phase) : 0;
        const flare = 0.94 + 0.13 * Math.sin(f * 17 + phase) + 0.088 * Math.cos(f * 31) + scallop;
        const d = scale * (detailed ? 1 : 0.58) * t * (flare + vary(leader || rim ? 0.012 : 0.027));
        const span = d * 1.08 * Math.sin(angle);
        const bend = d * (0.086 * Math.cos(4 * angle + t) + 0.04 * Math.sin(9 * angle - 5 * t) + vary(0.016));
        const q = [root[0] + span * dx - bend * dz, root[1] + d * (0.28 + 0.9 * Math.cos(angle)),
          root[2] + span * dz + bend * dx];
        const parent = (i + vary(0.23)) / (count - 1);
        const p = inner[Math.round((leader ? rib / 5 : parent) * (inner.length - 1))];
        const tip = tint(color, 1 + vary(0.22));
        const radius = r * (leader ? 1.76 - t * .42 : 1 + .22 * Math.cos(1.7 * i + j * Math.sin(.84 * i)));
        branch(p, q, radius * 1.19, radius, color, tip, 3);
        function sprout(turn, reach, curl) {
          const axis = angle * .74 + turn, run = reach * Math.sin(axis);
          const end = [q[0] + run * dx - curl * dz, q[1] + reach * Math.cos(axis), q[2] + run * dz + curl * dx];
          branch(q, end, r * .85, r * .36, tip, tint(tip, 1.35 + 0.23 * Math.cos(axis)), 3);
        }
        if (i && j > 1 && rand() < 0.64 && detailed) {
          const patch = Math.sin(f * 24 + phase + t * 5) + .72 * Math.cos(f * 47 - t * 11);
          const prev = outer[i - 1];
          // Avoid spanning large voids between lobes. Join the side of
          // the stem below the node so cells are staggered across each rib.
          if (j > 3 && j < rings - 1 && patch > .22 &&
              Math.hypot(prev[0] - q[0], prev[1] - q[1], prev[2] - q[2]) < scale * .083) {
            const v = .31 + .18 * Math.sin(i * 2.4 + phase);
            branch(prev, q.map((x, k) => x + v * (p[k] - x)), r * .59, r * .48, color, tip, 3, 'open');
          } else if (j > 5 && Math.sin(i * 2.61 - j * 3.87 + phase) > -.26) {
            const side = Math.cos(i * 4.1 + j + phase);
            sprout(side > 0 ? -.83 : .67, scale * (.048 + .022 * side), r * patch);
          }
        }
        if (!detailed && j >= 3) {
          branch(q, [q[0] + 2.5 * r * Math.sin(i * 5), q[1] + 3.2 * r, q[2] + r * Math.cos(j * i)],
            r * 0.77, r * 0.52, tip, tint(tip, 1.47), 3);
        }
        if (detailed && j > 4 && (j === rings || rand() < 0.17)) {
          const turn = vary(.55), reach = scale * (.054 + vary(.029));
          sprout(turn, reach, r * vary(1.8));
          if (j === rings && reach > .066 * scale) {
            sprout(turn < 0 ? turn + .84 : turn - .93, reach * .62, r * Math.sin(i * 3.7));
          }
        }
        outer.push(q);
      }
      inner = outer;
    }
  }

  // Arborescent Acropora. Upright, light-tipped shoots grow from the woody
  // base of each arm, progressively bending towards the sun as they extend.
  function staghorn(root, scale, detailed) {
    const col = rand() < 0.5 ? [0.87, 0.41, 0.13] : [0.54, 0.28, 0.65];
    const ivory = col[2] < .5 ? [.98, .84, .65] : [.92, .73, .85];
    const arms = detailed ? 14 : 4;
    const close = fine && detailed && root[2] > 243;
    // Continue the parent's pigment through the base of the new growth.
    // The shoot develops its own colour as it leaves the fork.
    const wood = t => tint([col[0], col[1] * .81, col[2] * 1.15], .52 + .13 * t);
    function shoot(start, dir, run, rise, radius, age, twist, parent) {
      const end = [start[0] + run * Math.sin(dir), start[1] + rise, start[2] + run * Math.cos(dir)];
      const pigment = tint(col, 1.05 - .32 * age);
      // Copper and rose patches follow the age of each branch. Preserve
      // the untouched random sequence that locates the rest of the reef.
      pigment[1] *= .78 + .19 * Math.cos(2.7 * dir + age * 3);
      pigment[2] *= 1.15 + .42 * Math.sin(4.4 * dir + age * 7);
      const pale = .93 - .65 * age;
      const tip = pigment.map((c, i) => c + (ivory[i] - c) * pale);
      if (!detailed) return branch(start, end, radius, .61 * radius, pigment, tip, 4);
      const t = .50 + .32 * age;
      const arc = run * (t + .31 * (1 - t)), angle = dir + twist * (1.59 - t);
      const bend = [start[0] + arc * Math.sin(angle), start[1] + t * rise, start[2] + arc * Math.cos(angle)];
      const width = radius * (.76 + .12 * age);
      const shoulder = [bend, width, tint(pigment, 1.09)];
      const sides = rise > .31 * scale ? 6 : (close || rise > .216 * scale) ? 5 : 4;
      const dome = sides === 6 || (close && Math.hypot(run, rise) > .31);
      const neck = radius * (.37 + .24 * age);
      // Round the corner by cutting back both sides of the bend. Keep the
      // same rooted fork and growing tip, and grow the buds on the new arc.
      let turn;
      if (close) {
        shoulder[0] = bend.map((x, i) => x + .27 * (start[i] - x));
        shoulder[1] += .27 * (radius - width);
        turn = [bend.map((x, i) => x + .38 * (end[i] - x)), width + .38 * (neck - width),
          pigment.map((x, i) => x + .31 * (tip[i] - x))];
      }
      branch(start, end, radius, neck, close ? wood(parent) : pigment, tip,
        sides, dome ? 'dome' : 'tip', shoulder, turn);
      // Small radial corallites tilt toward the growing end. Each foot is
      // inside the parent, including on the narrow side of a bent shoot.
      // Give them an independent spiral so no random stream is advanced.
      if (close && rise > .18 * scale) {
        const count = 3 + Math.floor(rise * 6);
        for (let j = 0; j < count; j++) {
          const f = (j + .37) / count;
          const phi = dir + 2.39996 * j + .79 * twist;
          const u = f < .46 ? start : f < .77 ? shoulder[0] : turn[0];
          const v = f < .46 ? shoulder[0] : f < .77 ? turn[0] : end;
          const a = f < .46 ? .14 + .86 * f / .46 : f < .77 ? (f - .46) / .31 : (f - .77) / .23;
          const p = u.map((x, k) => x + a * (v[k] - x));
          // Measure the actual shoot radius, including the shoulder taper.
          // A spiral in world XZ buries the cups on leaning stems. Build
          // an orthogonal pair around the local direction of each segment.
          const r0 = u === start ? radius : u === shoulder[0] ? shoulder[1] : turn[1];
          const r1 = v === end ? neck : v === turn[0] ? turn[1] : shoulder[1];
          const r = r0 + a * (r1 - r0);
          const x = v[0] - u[0], y = v[1] - u[1], z = v[2] - u[2];
          const len = Math.hypot(x, y, z), span = Math.hypot(x, z);
          const ux = span ? z / span : 1, uz = span ? -x / span : 0;
          const ca = Math.cos(phi), sa = Math.sin(phi);
          const radial = [ca * ux + sa * (y / len) * uz, sa * span / len, ca * uz - sa * (y / len) * ux];
          const reach = r * (1.29 + .12 * Math.sin(1.47 * phi));
          const q = [p[0] + reach * radial[0] + .58 * r * x / len,
            p[1] + reach * radial[1] + .58 * r * y / len, p[2] + reach * radial[2] + .58 * r * z / len];
          const rim = pigment.map((c, k) => c + (tip[k] - c) * (.34 + .6 * f));
          // Spend one fewer side per radial cup on rounding the main stem.
          branch(p, q, .42 * r, .27 * r, tint(pigment, .68), tint(rim, 1.12), 4, 'cup');
        }
      }
      // Short lateral buds emerge in clusters below the active terminal.
      if (rise > scale * .2 && Math.cos(dir * 2 + twist * 5) > .59) {
        const side = angle + (twist < 0 ? -1.16 : 1.16);
        const reach = radius * (1.8 + age);
        const base = close ? shoulder[0].map((x, i) => .5 * (x + turn[0][i])) : bend;
        const bud = [base[0] + reach * Math.sin(side), base[1] + rise * .22, base[2] + reach * Math.cos(side)];
        branch(base, bud, radius * .65, radius * .38, pigment, tip, 4);
      }
    }
    for (let arm = 0; arm < arms; arm++) {
      let p = root;
      const a = arm * 2.4 + vary(0.28);
      const length = scale * (1 + vary(0.24));
      for (let j = 0; j < 4; j++) {
        const angle = a + 0.47 * Math.sin(j * 1.64 + arm * 2.1) + vary(0.17);
        const span = length * (0.33 - j * 0.093) * (1 - 0.87 * arm / arms);
        const q = [p[0] + span * Math.sin(angle), p[1] + length * (0.115 + 0.029 * j + vary(0.045)), p[2] + span * Math.cos(angle)];
        const r = scale * (0.054 - j * 0.012);
        if (j === 3) {
          const turn = Math.cos(arm * 3.49 + a);
          shoot(p, angle + turn, scale * (.082 + .055 * turn), (q[1] - p[1]) * (1 + .29 * turn),
            r * 1.22, .31 + .23 * Math.sin(arm * 2.17), -.39 * turn, j);
        } else {
          branch(p, q, r, 0.78 * r, close ? wood(j) : tint(col, 0.45 + j * 0.2), close ? wood(j + 1) : col, 5);
        }
        if (j < 3) {
          const shoots = detailed ? 3 : 1;
          for (let k = 0; k < shoots; k++) {
            const u = 0.3 + (0.63 * k + rand() * 0.25) / shoots;
            const b = p.map((x, i) => x + u * (q[i] - x));
            const dir = angle + k * 2.4 + vary(0.58);
            const l = scale * (.134 + vary(.071));
            const age = .5 + .48 * Math.cos(1.71 * dir + j * 4.5 + arm * 1.7);
            const twist = Math.sin(5 * dir - j * 2.6 + arm);
            const rise = l * ((detailed ? 1.58 : .91) + vary(.48));
            shoot(b, dir, l * (1.16 + .48 * twist), rise, scale * (.023 + .008 * age), age, .43 * twist, j + u);
          }
        }
        p = q;
      }
    }
  }

  // Search beside rubble for a sandy gap. Use the mesh under each blade
  // rather than a circular footprint, so grass can grow inside a cleft.
  function inRock(x, z) {
    return outcrops.some(o => {
      if ((x - o.x) ** 2 + (z - o.z) ** 2 > 4 * o.radius ** 2) return false;
      const top = o.surface(x, z);
      return top !== null && top > heightAt(x, z);
    });
  }

  // Separate strips on both sides keep normals independent under back-face
  // culling. The sign of red tags only the moving blade above a stationary root.
  function grass(x, z, height) {
    const cx = x, cz = z;
    for (let j = 0; inRock(x, z); j++) {
      if (j === 8) return;
      const a = 2.4 * j + x, r = .22 + .13 * j;
      x = cx + r * Math.sin(a);
      z = cz + r * Math.cos(a);
    }
    for (let i = 0; i < 6; i++) {
      const a = TAU * rand(), h = height * (0.8 + vary(0.28));
      const dx = Math.sin(a), dz = Math.cos(a);
      const bx = x + 0.08 * dx, bz = z + 0.08 * dz, by = heightAt(bx, bz) - 0.025;
      if (inRock(bx, bz)) continue;
      const lean = 0.33 + vary(0.15), twist = vary(1.25), old = rand() ** 3;
      const color = [0.17 + vary(0.07), 0.32 + vary(0.11), 0.067];
      const width = h * .032;
      if (inRock(bx - dz * width, bz + dx * width) || inRock(bx + dz * width, bz - dx * width)) continue;
      for (const face of [-1, 1]) {
        const start = positions.length / 3;
        for (let j = 0; j <= 5; j++) {
          const t = j / 5, bend = lean * t * t * h;
          const w = face * width * (1 - 0.76 * t ** 3);
          const wx = w * Math.cos(a + t * twist), wz = w * Math.sin(a + t * twist);
          const c = tint(color, 0.18 + 0.9 * t);
          c[0] += .24 * old * t ** 3;
          c[1] *= 1 - .32 * old * t ** 3;
          if (j > 0) c[0] = -c[0];
          const px = bx + dx * bend + 0.24 * t * h + 0.08 * h * Math.sin(5 * t), pz = bz + dz * bend;
          // Pinch the final blade segment to one point on its centreline.
          // The two faces retain independent normals all the way to the tip.
          if (j === 5) {
            const tip = vertex(px, by + h, pz, c);
            indices.push(tip - 2, tip - 1, tip);
            break;
          }
          vertex(px - wx, by + t * h, pz + wz, tint(c, 1 + face * .12));
          vertex(px + wx, by + t * h, pz - wz, tint(c, 1 - face * .12));
          if (j > 0) {
            const k = start + 2 * (j - 1);
            indices.push(k, k + 1, k + 3, k, k + 3, k + 2);
          }
        }
      }
    }
  }

  // Fringing reef with a winding sand channel between the two spurs.
  // Rows specify centre X/Z, base radius and primary colony.
  const patches = [
    [-2.5, 245.4, 1.22, seaFan], [2.9, 244.1, 1.44, staghorn],
    [-4.1, 239.8, 1.9, staghorn], [4.4, 237, 1.78, seaFan],
    [-1.2, 232.4, 1.5, staghorn], [8, 241.8, 2.1, seaFan],
    [-8.5, 234.8, 2.25, seaFan], [6.8, 229.2, 2.25, staghorn],
    [-12.2, 244.2, 1.9, staghorn], [15.5, 236, 1.9, seaFan],
    [-4.5, 224, 1.85, seaFan], [2.4, 257.4, 1.5, seaFan],
  ];
  for (const [x, z, scale, grow] of patches) {
    const y = heightAt(x, z);
    if (y > -2 * scale - 0.5) continue;
    const detailed = Math.hypot(x, z - 250) < 12 && z < 250;
    // The channel's low limestone shelves sit below the shoal. Taller
    // outcrops can grow beyond it where the full reef drops away.
    const h = Math.min(detailed ? 1.13 : Infinity, scale * (0.87 + vary(0.24)));
    const stone = [0.35 + vary(0.07), 0.29 + vary(0.075), 0.21 + vary(0.05)];
    const surface = outcrop(x, y, z, scale, h, stone, detailed ? 54 : 16, detailed ? 23 : 10);
    grow([x, surface(x, z, scale * .43) - h * 0.045, z], scale * 0.93, detailed);

    const side = x < 0 ? 1 : -1;
    const lip = rand() < 0.5 ? [0.63, 0.27, 0.10] : [0.23, 0.46, 0.29];
    // Overlapping foliose plates grow out from the open side of the
    // ledge. Anchor each one separately, stepping down the irregular slope.
    const plates = detailed ? 3 : rand() < 0.28 ? 1 : 0;
    for (let j = 0; j < plates; j++) {
      const angle = side * (.54 + .38 * j + vary(.13)), offset = scale * (.68 + .065 * j);
      const px = x + Math.sin(angle) * offset, pz = z + .8 * Math.cos(angle) * offset;
      const r = scale * (.39 + vary(.05) - j * .067), py = surface(px, pz, r);
      if (py !== null) colony(px, py + r * .12, pz, r, r, tint(lip, 1 + vary(.25)), table, detailed ? 30 : 16);
    }
    // Encrusting coral knuckles interrupt the transition from rock to branches.
    if (detailed) {
      for (let j = 0; j < 12; j++) {
        const a = TAU * rand(), d = 0.15 + rand() * 0.74;
        const size = (0.09 + vary(0.062)) * scale;
        const px = x + d * scale * Math.sin(a), pz = z + 0.76 * d * scale * Math.cos(a);
        const py = surface(px, pz, size * 1.9);
        if (py === null) continue;
        const tissue = tint(j % 3 ? lip : [0.58, 0.16, 0.085], 1.07 + vary(0.39));
        const start = [px, py - size * 0.12, pz];
        const fingers = 5 + (j % 4);
        for (let i = 0; i < fingers; i++) {
          const b = 2.4 * i, r = size * (0.7 + vary(0.27));
          const end = [px + Math.cos(b) * r, py + size * 1.15 - r * 0.4, pz + Math.sin(b) * r];
          branch(start, end, size * 0.29, size * 0.16, tint(tissue, .43), tint(tissue, 1.17), 4);
          const bud = [end[0] + vary(0.25 * size), end[1] + size * (0.36 + vary(0.2)), end[2] + vary(0.25 * size)];
          branch(end, bud, size * 0.155, size * 0.13, tissue, tint(tissue, 1.83), 3);
        }
      }
    }
    for (let j = 0; j < (detailed ? 9 : 4); j++) {
      const a = j * 2.4 + vary(0.6), d = (1.08 + vary(0.25) + 0.085 * j) * scale;
      const px = x + d * Math.sin(a), pz = z + d * Math.cos(a), py = heightAt(px, pz);
      const r = scale * (0.53 + vary(0.13) - j * 0.042);
      const height = r * (0.71 + vary(0.31));
      const close = detailed && j < 5;
      const top = outcrop(px, py, pz, r, height, tint(stone, 1 + vary(0.34)), close ? 22 : 9, close ? 11 : 6);
      if (j === 1) {
        const count = detailed ? 5 : 3, offset = TAU * rand();
        const tube = rand() < .64 ? [.85, .31, .045] : [.56, .092, .078];
        for (let i = 0; i < count; i++) {
          const a = offset + TAU * i / count + vary(.16), d = r * (.31 + vary(.065));
          const sx = px + d * Math.sin(a), sz = pz + d * Math.cos(a);
          const sy = top(sx, sz, r * .29);
          if (sy !== null) colony(sx, sy, sz, r * (.135 + vary(.031)), r * (.75 + vary(.27)),
            tint(tube, 1 + vary(.17)), sponge, detailed ? 15 : 9, a);
        }
      }
      if (j >= 4) meadow.push([px + 0.2, pz + 0.24, 0.68 + vary(0.24)]);
    }
  }
  for (const tuft of meadow) grass(...tuft);
  for (let i = 0; i < 16; i++) {
    const side = i % 2 ? 1 : -1;
    grass(side * (1.24 + vary(0.85)), 245.7 + vary(0.8), 0.84 + vary(0.21));
  }

  // Keep shared normals along rounded surfaces. At deep creases an adjacent
  // broad face can dominate a small pocket. Split just those corners whose
  // normal diverges more than 80 degrees from the local face normal.
  const normals = Array.from(computeVertexNormals(positions, indices));
  const crease = Math.cos(80 * Math.PI / 180);
  for (const [start, end] of limestone) for (let i = start; i < end; i += 3) {
    const a = 3 * indices[i], b = 3 * indices[i + 1], c = 3 * indices[i + 2];
    const abx = positions[b] - positions[a], aby = positions[b + 1] - positions[a + 1], abz = positions[b + 2] - positions[a + 2];
    const acx = positions[c] - positions[a], acy = positions[c + 1] - positions[a + 1], acz = positions[c + 2] - positions[a + 2];
    const nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
    const length = Math.sqrt(nx * nx + ny * ny + nz * nz);
    for (let k = i; k < i + 3; k++) {
      const v = indices[k] * 3;
      if (normals[v] * nx + normals[v + 1] * ny + normals[v + 2] * nz >= crease * length) continue;
      indices[k] = positions.length / 3;
      positions.push(positions[v], positions[v + 1], positions[v + 2]);
      colors.push(colors[v], colors[v + 1], colors[v + 2]);
      normals.push(nx / length, ny / length, nz / length);
    }
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices),
    colors: new Float32Array(colors), normals: new Float32Array(normals) };
}
