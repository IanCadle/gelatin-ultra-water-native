import { covePiles, pierFrame } from './cove.js';

const deck = 1.65;
// Leave the beach entrance in the sand and the final 4 m landing level.
// Four extra ladder intervals lift the seaward beams clear of the breakers
// without moving the submerged treads, feet or tidal marks.
const rungSpacing = .32, extraRungs = 4;
export const PIER_LIFT = rungSpacing * extraRungs;
const rise = t => PIER_LIFT * Math.min(1, t / .9);
const oak = [0.25, 0.163, 0.099], pine = [0.44, 0.343, 0.246], tar = [0.106, 0.069, 0.046];
// Canvas is warmer than steel but must stay clear of the timber and
// polished-metal masks used by the pier shader, including on the grab line.
const ivory = [0.76, 0.732, 0.691], vermilion = [0.78, 0.096, 0.025];
const rubber = [0.024, 0.031, 0.034], zinc = [0.235, 0.25, 0.257];
const steel = [0.47, 0.531, 0.55], hemp = [0.44, 0.318, 0.175];
const TAU = 2 * Math.PI;
const scale = (v, k) => [v[0] * k, v[1] * k, v[2] * k];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b, t) => [a[0] + b[0] * t, a[1] + b[1] * t, a[2] + b[2] * t];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (v) => scale(v, 1 / Math.hypot(...v));

// Offsets are in metres along the local normal and tangent of the curved pier.
function at(t, offset, y, along = 0) {
  const { x, z, nx, nz } = pierFrame(t);
  return [x + nx * offset - nz * along, y + rise(t), z + nz * offset + nx * along];
}

export function buildPier(heightAt, simplified = false) {
  const positions = [], normals = [], colors = [], indices = [];
  // The two beams and the last board expose long faces at the landing.
  // Tag these with signed red, keeping the untextured mirror proxy plain.
  const crosswise = c => simplified ? c : [-c[0], c[1], c[2]];
  const fascia = crosswise(oak), endBoard = crosswise(pine);
  let seed = 371;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;

  // Keep sharp corners and slightly different tones on neighbouring faces.
  function face(points, c) {
    const n = unit(cross(sub(points[1], points[0]), sub(points[2], points[0])));
    const start = positions.length / 3;
    for (const p of points) {
      positions.push(...p);
      colors.push(...c);
      normals.push(...n);
    }
    for (let i = 2; i < points.length; i++) indices.push(start, start + i - 1, start + i);
  }

  function extrude(a, b, profile, c, caps) {
    const axis = unit(sub(b, a));
    const right = unit(cross(Math.abs(axis[1]) < 0.98 ? [0, 1, 0] : [0, 0, 1], axis));
    const up = cross(axis, right);
    const ring = p => profile.map(([u, v]) => add(add(p, right, u), up, v));
    const low = ring(a), high = ring(b);
    for (let i = 0; i < profile.length; i++) {
      const j = (i + 1) % profile.length;
      face([low[i], low[j], high[j], high[i]], scale(c, 0.9 + rand() * 0.12));
    }
    if (caps) {
      face(low.reverse(), scale(c, 0.7));
      face(high, scale(c, 0.84));
    }
  }
  function timber(a, b, width, depth, c, bevel = 0, grade = 0) {
    const w = width / 2, h = depth / 2;
    const top = bevel ? [[w, h - bevel], [w - bevel, h], [bevel - w, h], [-w, h - bevel]] : [[w, h], [-w, h]];
    const profile = [[-w, -h], [w, -h], ...top];
    // The cross-board extrusion's right vector points back towards shore.
    // Follow the joists at both edges instead of building 180 tiny steps.
    if (grade) for (const p of profile) p[1] -= grade * p[0];
    extrude(a, b, profile, c, true);
  }
  function point(p, n, c) {
    positions.push(...p);
    normals.push(...n);
    colors.push(...c);
  }
  function join(a, b, sides) {
    for (let k = 0; k < sides; k++) {
      const j = (k + 1) % sides;
      indices.push(a + k, a + j, b + j, a + k, b + j, b + k);
    }
  }
  // Sweep an unbroken tube through its centreline. Shared vertices eliminate
  // faceted handrails and the seams at every bend in the rope.
  function pipe(path, r, c, sides = 8, caps = true) {
    let right, previous;
    for (let i = 0; i < path.length; i++) {
      const axis = unit(sub(path[Math.min(i + 1, path.length - 1)], path[Math.max(i - 1, 0)]));
      if (!right) right = unit(cross(Math.abs(axis[1]) < 0.98 ? [0, 1, 0] : [0, 0, 1], axis));
      const up = unit(cross(axis, right));
      right = cross(up, axis);
      const first = positions.length / 3;
      const ring = [];
      for (let k = 0; k < sides; k++) {
        const angle = TAU * k / sides;
        const n = add(scale(right, Math.cos(angle)), up, Math.sin(angle));
        const p = add(path[i], n, r);
        point(p, n, typeof c === 'function' ? c(i, n) : c);
        ring.push(p);
      }
      if (i) join(previous, first, sides);
      previous = first;
      if (caps && (i === 0 || i === path.length - 1)) {
        const cap = typeof c === 'function' ? c(i, i ? axis : scale(axis, -1)) : c;
        face(i ? ring : ring.reverse(), cap);
      }
    }
  }
  function tube(a, b, r, c, sides, caps) {
    pipe([a, b], r, c, sides, caps);
  }

  // Low, irregular clumps of shellfish grow in the tidal belt. The darker
  // central aperture and flared mouths are visible from below the pier.
  function shells(x, z, r, bed, count) {
    for (let i = 0; i < count; i++) {
      const a = TAU * rand(), h = 0.34 - rand() ** 1.5 * Math.min(1.8, 0.31 - bed);
      for (let j = 0; j < 5; j++) {
        const angle = a + rand() * 0.86;
        const n = [Math.cos(angle), 0, Math.sin(angle)];
        const side = [-n[2], 0, n[0]];
        const p = add([x, h + 0.16 * rand(), z], n, r);
        const s = 0.012 + 0.026 * rand();
        const c = scale([0.54, 0.43, 0.31], 0.25 + 0.75 * rand());
        const first = positions.length / 3;
        for (let k = 0; k < 5; k++) {
          const t = TAU * k / 5;
          const out = [side[0] * Math.sin(t), Math.cos(t), side[2] * Math.sin(t)];
          point(add(add(p, n, -0.01), out, s), unit(add(out, n, 0.9)), scale(c, 0.33));
          point(add(add(p, n, s * 0.72), out, s * 0.48), unit(add(n, out, 0.44)), c);
        }
        point(add(p, n, 0.36 * s), n, tar);
        for (let k = 0; k < 5; k++) {
          const u = first + k * 2, v = first + (k + 1) % 5 * 2;
          indices.push(u, v, u + 1, v, v + 1, u + 1, u + 1, v + 1, first + 10);
        }
      }
    }
  }

  // The feet share their exact centres and radii with the water contact field.
  for (const [index, { x, z, r }] of covePiles.entries()) {
    const foot = Math.min(1.18, heightAt(x, z) - 0.38);
    const t = Math.floor(index / 2) / 10, lift = rise(t);
    const joist = 1.4 + lift, shoulder = 1.77 + lift;
    const cap = 2.452 + lift + 0.04 * Math.sin(31.8 * x + z * 7.1);
    const nearLanding = index >= covePiles.length - 6;
    const frame = pierFrame(t);
    const sides = simplified ? 8 : nearLanding ? 16 : 12;
    const band = (from, to, radius, color, caps = false) =>
      tube([x, from, z], [x, to, z], radius, color, sides, caps);
    const grain = Array.from({ length: sides }, () => rand() * 0.34 + 0.79);
    // Keep the contact radius fixed through the tidal belt, with a
    // gradually sun-bleached crown and a mottled splash line below.
    const rows = simplified ? [[foot, tar], [1.6 + lift, oak], [cap, oak]] : [
      [foot, scale(tar, 0.57)], [-1.2, [0.115, 0.107, 0.064]], [-0.28, [0.085, 0.085, 0.049]],
      [0, [0.107, 0.093, 0.051]], [0.29, tar], [0.64, oak], [joist, scale(oak, 0.64)],
      [shoulder, oak], [cap, [0.348, 0.265, 0.185]],
    ];
    let prev;
    for (const [y, tint] of rows) {
      if (prev !== undefined && y < foot + 0.12) continue;
      const first = positions.length / 3;
      for (let k = 0; k < sides; k++) {
        const t = TAU * k / sides;
        const n = [-Math.cos(t), 0, Math.sin(t)];
        const dy = !simplified && y !== foot && (y === 0.29 || y === 0.64) ? (rand() - 0.5) * 0.19 : 0;
        const radius = y === shoulder ? r + (grain[k] - 1) * 0.034 : r;
        // Light reaches the outer face of a post more freely than the
        // surface tucked against the joists. Follow the bend of the deck.
        let exposure = 1;
        if (y === joist || y === shoulder) {
          const inside = (index % 2 ? -1 : 1) * (n[0] * frame.nx + n[2] * frame.nz);
          exposure -= (y === joist ? .48 : .21) * Math.max(0, inside);
        }
        point(add([x, y + dy, z], n, radius), n, scale(tint, exposure * grain[k] * (0.85 + 0.3 * rand())));
      }
      if (prev !== undefined) join(prev, first, sides);
      prev = first;
    }
    band(cap - 0.043, cap + 0.012, r + 0.009, zinc, true);
    if (!simplified) {
      band(1.82 + lift, 1.876 + lift, r + 0.007, rubber);
      if (foot < -0.28) shells(x, z, r, foot + 0.38, nearLanding ? 7 : 1);
      if (index % 2 === 0 || index === covePiles.length - 1) {
        const turns = index >= covePiles.length - 2 ? 4 : 2;
        const steps = nearLanding ? 14 : 10;
        const winding = [];
        for (let j = 0; j <= turns * steps; j++) {
          const a = j * TAU / steps;
          winding.push([x + (r + 0.018) * Math.cos(a), 2.343 + lift - 0.044 * j / steps, z + (r + 0.018) * Math.sin(a)]);
        }
        // The sheltered side of a coil sits against the pile. The turns
        // also occlude one another above and below the exposed crown.
        pipe(winding, 0.023, (j, n) => {
          const a = j * TAU / steps;
          const outer = Math.max(0, n[0] * Math.cos(a) + n[2] * Math.sin(a));
          return scale(hemp, .55 + .45 * outer);
        }, 5);
      }
    }
  }

  for (let i = 0; i <= 10; i++) {
    const t = i / 10, next = (i + 1) / 10;
    timber(at(t, -1.55, 1.23), at(t, 1.55, 1.23), 0.22, 0.22, i === 10 ? fascia : oak);
    if (i === 10) break;
    for (const offset of [-0.97, 0, 0.97]) {
      timber(at(t, offset, 1.45), at(next, offset, 1.45), 0.15, 0.22, oak);
    }
    // Short knee braces tie each pile directly to the outer joist. The
    // lower part of each bay stays open for the incoming and draining surf.
    for (const side of [-1, 1]) {
      timber(at(t, 1.29 * side, .95), at(t + .02, .97 * side, 1.43), .09, .15, tar);
      timber(at(next, 1.29 * side, .95), at(next - .02, .97 * side, 1.43), .09, .15, tar);
    }
    // A loose hawser on the port side leaves the other edge free for boarding.
    const steps = simplified ? 4 : 12;
    const rope = [], sag = 0.84 + 0.22 * Math.sin(i * 2.3);
    for (let j = 0; j <= steps; j++) {
      const u = j / steps;
      rope.push(at(t + u / 10, -1.29, 2.313 - sag * u * (1 - u)));
    }
    pipe(rope, 0.025, hemp, 5, false);
    if (simplified) {
      timber(at(t, 0, deck - 0.045), at(next, 0, deck - 0.045), 2.22, 0.09, pine);
      continue;
    }
    // Pitch follows the arc so the seams stay narrow throughout the bend.
    const [dx, dy, dz] = sub(at(next, 0, 0), at(t, 0, 0));
    const span = Math.hypot(dx, dz), pitch = span / 20;
    for (let j = 0; j < 20; j++) {
      const u = t + (j + 0.5) / 200;
      const y = deck - rand() * 0.006, width = 1.11 + rand() * 0.018;
      const color = scale(i === 9 && j === 19 ? endBoard : pine, 0.68 + rand() * 0.46);
      timber(at(u, -width, y - 0.045), at(u, width, y - 0.045), pitch - 0.009, 0.09, color, 0.008, dy / span);
      for (const x of [-0.97, 0.97]) {
        // Only the flush hexagonal head of each countersunk fixing is visible.
        const p = at(u, x, y + 0.001);
        const head = [];
        for (let k = 0; k < 6; k++) {
          const a = k * Math.PI / 3;
          head.push([p[0] + 0.014 * Math.sin(a), p[1], p[2] + 0.014 * Math.cos(a)]);
        }
        face(head, tar);
      }
    }
  }

  // The rim joist closes off the deck at the landing. Two knee braces carry
  // it back to the uprights, leaving space for the lower ladder rungs.
  const end = (x, y, z) => at(1, x, y, z);
  timber(end(-1.51, 1.44, 0.018), end(1.51, 1.44, 0.018), 0.225, 0.217, fascia, 0.012);
  for (const side of [-1, 1]) {
    const x = 1.29 * side;
    timber(end(x, .95, 0), end(.76 * side, 1.225, 0), 0.133, 0.151, tar, 0.009);
    if (simplified) continue;
    // Steel backing strap and projecting hex nuts at the loaded joints.
    timber(end(x - 0.07, 1.345, 0.199), end(x + 0.07, 1.345, 0.199), 0.012, 0.401, zinc);
    for (const y of [1.224, 1.453]) {
      tube(end(x, y, 0.203), end(x, y, 0.214), 0.047, rubber, 12);
      tube(end(x, y, 0.212), end(x, y, 0.242), 0.029, steel, 6);
    }
  }

  // A faded rescue ring hung on the outside of the port post. Four pale
  // straps secure the grab line against the foam torus.
  const buoy = (angle, radius, depth) =>
    end(-1.29 + Math.cos(angle) * radius, 1.91 + Math.sin(angle) * radius, depth);
  const spans = simplified ? 16 : 48, profile = simplified ? 5 : 10;
  const origin = positions.length / 3;
  const centre = end(-1.29, 1.91, 0.305);
  for (let i = 0; i < spans; i++) {
    const a = i * TAU / spans;
    const tint = i % (spans / 4) < spans / 16 ? ivory :
      [vermilion[0], vermilion[1] + .046 * Math.max(0, Math.sin(a)), vermilion[2]];
    for (let k = 0; k < profile; k++) {
      const b = k * TAU / profile;
      const n = sub(buoy(a, Math.cos(b), 0.305 + Math.sin(b)), centre);
      const p = add(buoy(a, 0.298, 0.305), n, 0.074);
      // Shade the inside of the handhold and the side facing the post.
      // The exposed upper arc is slightly sun-faded.
      const contact = Math.max(0, -Math.sin(b)) * Math.abs(Math.sin(a));
      point(p, n, scale(tint, (0.76 + 0.24 * Math.cos(b)) * (1 - .38 * contact)));
    }
    join(origin + (i + 1) % spans * profile, origin + i * profile, profile);
  }
  tube(end(-1.29, 2.119, 0.19), end(-1.29, 2.119, 0.367), 0.023, zinc);
  if (!simplified) {
    const cord = [];
    for (let j = 0; j <= 48; j++) {
      const t = j * TAU / 48;
      cord.push(buoy(t, 0.39 - 0.024 * Math.cos(4 * (t - 0.125)), 0.324));
    }
    pipe(cord, 0.009, ivory, 5, false);
  }

  // Stainless swim ladder returning over the seaward edge.
  for (const offset of [0.05, 0.64]) {
    const rail = (y, along) => at(1, offset, y, along);
    const steps = simplified ? 5 : 18;
    const path = [rail(1.53, -0.44)];
    for (let i = 0; i <= steps; i++) {
      const a = i * Math.PI / steps;
      path.push(rail(2.08 + 0.37 * Math.sin(a), -0.07 - 0.37 * Math.cos(a)));
    }
    path.push(rail(-1.04 - PIER_LIFT, 0.3));
    // Keep a polished crown on the handles. The deck ends sit in sockets
    // while the submerged legs carry a darker film down to their boots.
    pipe(path, 0.033, (i, n) => {
      const seat = i === 0 ? .54 : i === path.length - 1 ? .61 : 1;
      return scale(steel, seat * (.91 + .09 * n[1]));
    }, simplified ? 6 : 12);
    if (simplified) continue;
    tube(rail(1.638, -0.44), rail(1.682, -0.44), 0.086, zinc, 14);
    tube(rail(1.195, 0.07), rail(1.195, 0.3), 0.027, steel);
    tube(rail(1.195, 0.103), rail(1.195, 0.132), 0.071, zinc, 14);
    tube(rail(-1.054 - PIER_LIFT, 0.3), rail(-1.014 - PIER_LIFT, 0.3), 0.036, rubber);
  }
  for (let i = 0; i < 8 + extraRungs; i++) {
    const y = 1.37 - i * rungSpacing;
    timber(end(0.05, y, 0.3), end(0.64, y, 0.3), 0.107, 0.04, zinc, 0.005);
    if (simplified) continue;
    timber(end(0.093, y + 0.021, 0.301), end(0.597, y + 0.021, 0.301), 0.101, 0.014, rubber, 0.004);
    for (const x of [0.05, 0.64]) {
      tube(end(x, y - 0.037, 0.3), end(x, y + 0.03, 0.3), 0.042, steel, 8);
      tube(end(x, y, 0.332), end(x, y, 0.35), 0.012, rubber, 6);
    }
  }
  return {
    positions: new Float32Array(positions), normals: new Float32Array(normals),
    colors: new Float32Array(colors), indices: new Uint32Array(indices),
  };
}
