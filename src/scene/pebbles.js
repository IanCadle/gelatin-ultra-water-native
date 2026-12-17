import { covePiles, coveRocks } from './cove.js';
import { computeVertexNormals } from './terrainGeometry.js';
import { riverCenter, riverHalfWidth } from './valley.js';

const TAU = 2 * Math.PI;
const minerals = [
  [0.10, 0.11, 0.12], [0.25, 0.26, 0.24], [0.36, 0.30, 0.22],
  [0.53, 0.42, 0.29], [0.24, 0.165, 0.12], [0.73, 0.67, 0.55],
];
const shellTints = [
  [0.71, 0.565, 0.405], [0.54, 0.315, 0.21], [0.77, 0.716, 0.62], [0.48, 0.41, 0.345],
];

// Contact occlusion on the two beds seen at diving distance. Layers 2 and 3
// store detour length and its gradient in RGB. Alpha is independent and the
// terrain already binds all sixteen sampled textures available on baseline GPUs.
const PIER = [18, 165], REEF = [0, 243], SPAN = 12;
// Layer 4 packs adjacent west/east strips in RG for the tide marks and BA
// for the wider lagoon bars. Each entry is x, z, strip width, strip depth.
const BEACH = [-37, 126.25, 26, 12], LAGOON = [-35, 138.25, 18.5, 26];
const CONTACT_SIZE = 256;
export const PEBBLE_AO_WGSL = /* wgsl */`
fn pebbleAO(p: vec2f, px: f32) -> f32 {
  let lagoon = p.y >= ${LAGOON[1]};
  let strip = select(vec4f(${BEACH.join(', ')}), vec4f(${LAGOON.join(', ')}), lagoon);
  // At walking distance the sand contact extends a little beyond the
  // shaded shoulder. Follow the sun without moving the submerged bars.
  let offset = select(0.016, 0.0, lagoon) * u_w.sunDirBias.xz;
  let q = (p + offset - strip.xy) / strip.zw;
  if (all(q >= vec2f(0.0)) && q.x < 2.0 && q.y < 1.0) {
    let footprint = px / select(0.08, 0.17, lagoon);
    if (footprint >= 2.6) { return 1.0; }
    // One shared texel on both sides of the seam keeps linear filtering
    // continuous while reading a single channel in a single texture tap.
    let uv = vec2f((1.0 + fract(q.x) * ${CONTACT_SIZE - 2}.0) / ${CONTACT_SIZE}.0, q.y);
    let mask = textureSampleLevel(rockField, linClampSmp, uv, 4, 0.0);
    let shade = select(mask.rg, mask.ba, lagoon);
    let fade = 1.0 - smoothstep(0.6, 2.6, footprint);
    let occlusion = select(shade.x, shade.y, q.x >= 1.0);
    // Keep the shadow dense against the foot of the stone. Let the outer
    // part of the filtered kernel disappear into the surrounding sand.
    let contact = occlusion * (0.73 + 0.48 * smoothstep(0.035, 0.43, occlusion));
    return 1.0 - select(contact, occlusion, lagoon) * fade;
  }
  let reef = p.y > 200.0;
  let centre = select(vec2f(${PIER.join(', ')}), vec2f(${REEF.join(', ')}), reef);
  // Underwater illumination enters obliquely. Shift the centre of the soft
  // contact slightly away from the sun, by less than half a texel.
  let uv = (p + 0.022 * u_w.sunDirBias.xz - centre) / ${SPAN}.0 + 0.5;
  if (any(uv <= vec2f(0.0)) || any(uv >= vec2f(1.0))) { return 1.0; }
  return 1.0 - textureSampleLevel(rockField, linClampSmp, uv, select(2, 3, reef), 0.0).a;
}
`;

// The walk looks along X, so concentrate texels across the beach. Integrate
// coverage within each rectangular texel: a shell chip narrower than a texel
// contributes a faint contact instead of a single dark square or a missing dot.
export function shoreContact(layer, { x, z, r, width, cos, sin }) {
  const lagoon = z >= LAGOON[1];
  const [left, top, spanX, spanZ] = lagoon ? LAGOON : BEACH;
  const n = CONTACT_SIZE, stride = n - 2;
  const dx = spanX / stride, dz = spanZ / n;
  const cx = (x - left) / dx + 0.5, cz = (z - top) / dz - 0.5;
  // Over the beach a single texel can span several centimetres of shingle.
  // Integrate a firmer core and a smooth outer lip to keep a dark contact
  // after bilinear filtering. The lagoon's larger stones already resolve.
  const spread = lagoon ? 2.32 : 2.56 - 0.68 * Math.min(1, Math.max(0, (r - 0.04) / 0.055));
  const radius = spread * r;
  const rx = radius / dx + 0.5, rz = radius / dz + 0.5;
  const margin = Math.min(cx - rx, 2 * stride + 1 - cx - rx, cz - rz, n - 1 - cz - rz);
  if (margin <= 0) return;
  const strength = 0.78 * Math.min(1, margin / 3);
  const channel = lagoon ? 2 : 0;
  for (let j = Math.ceil(cz - rz); j <= cz + rz; j++) {
    for (let i = Math.ceil(cx - rx); i <= cx + rx; i++) {
      let sum = 0;
      for (let b = -0.375; b < 0.5; b += 0.25) for (let a = -0.375; a < 0.5; a += 0.25) {
        const u = (i - cx + a) * dx, v = (j - cz + b) * dz;
        const east = (u * cos + v * sin) / radius;
        const north = (v * cos - u * sin) / (spread * width);
        const shade = Math.max(0, 1 - east * east - north * north);
        sum += shade * shade * (lagoon ? 1 : 3 - 2 * shade);
      }
      const value = strength * sum / 16;
      const k = 4 * (j * n + i) + channel;
      if (i < n) layer[k] = Math.max(layer[k], value);
      if (i >= stride) {
        const m = k - 4 * stride + 1;
        layer[m] = Math.max(layer[m], value);
      }
    }
  }
}

function contact(field, size, { x, z, r, width, cos, sin }) {
  const reef = z > 200, centre = reef ? REEF : PIER;
  const scale = size / SPAN;
  const cx = (x - centre[0]) * scale + (size - 1) / 2;
  const cz = (z - centre[1]) * scale + (size - 1) / 2;
  const rx = r * scale, rz = width * scale;
  const reach = 2.08 * rx;
  const margin = Math.min(cx, cz, size - 1 - cx, size - 1 - cz) - reach;
  if (margin < 0) return;
  // Fade the boundaries and reduce the contribution of sub-texel fragments.
  const strength = 0.82 * Math.min(1, margin / 9, rz);
  const offset = (reef ? 3 : 2) * size * size;
  for (let j = Math.ceil(cz - reach); j <= cz + reach; j++) {
    for (let i = Math.ceil(cx - reach); i <= cx + reach; i++) {
      const u = ((i - cx) * cos + (j - cz) * sin) / rx;
      const v = ((j - cz) * cos - (i - cx) * sin) / rz;
      // Keep contact dense under the exposed shoulder, with the outer
      // penumbra falling off smoothly into the bed.
      const shade = Math.max(0, 1 - (u * u + v * v) / (2.08 ** 2));
      const k = (offset + j * size + i) * 4 + 3;
      field[k] = Math.max(field[k], shade * shade * (3 - 2 * shade) * strength);
    }
  }
}

// Successive waves sort heavy grains into short dark ridges, with larger
// pieces of shell stranded a little farther up the beach. Fit each arc to
// the terrain at both ends. The centres wander, so the three tide marks
// break apart and overlap instead of tracing parallel lines.
function tideMarks(heightAt, place) {
  let seed = 0xc671a4;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const vary = n => n * (2 * rand() - 1);
  function contour(x, height) {
    let lo = 127, hi = 138;
    for (let i = 0; i < 10; i++) {
      const z = (lo + hi) * 0.5;
      if (heightAt(x, z) > height) lo = z;
      else hi = z;
    }
    return (lo + hi) * 0.5;
  }
  for (const level of [0.41, 0.27, 0.105]) {
    for (let x = -35.6 + rand(); x < 12; x += 1.04 + rand() * 1.27) {
      const y = level + vary(0.044);
      const length = 0.54 + rand() * 0.88;
      const left = contour(x - length, y), right = contour(x + length, y);
      const slope = (right - left) / (2 * length);
      const bend = vary(0.29), phase = rand() * TAU;
      const spread = 0.07 + rand() * 0.19;
      const dark = rand() < 0.66;
      const count = 38 + Math.floor(44 * rand());
      for (let i = 0; i < count; i++) {
        const valve = i < 2, coarse = i < 18;
        const t = vary(1), taper = 1 - 0.42 * Math.abs(t);
        const u = x + length * t;
        const strand = (left + right) * 0.5 + slope * length * t
          + bend * (1 - t * t) + 0.04 * Math.sin(7 * t + phase);
        const scatter = coarse ? spread * (vary(1) + vary(1) - 0.45)
          : vary(0.058) + vary(0.043) + (rand() < 0.23 ? vary(spread) : 0);
        const z = strand + scatter * taper;
        if (z < 127 || z > 137.8) continue;
        const r = valve ? 0.024 + 0.022 * rand()
          : coarse ? 0.015 + 0.015 * rand() * taper : 0.009 + 0.008 * rand() * taper;
        const angle = Math.atan(slope) + vary(valve ? Math.PI : 1.17);
        place(u, z, r, angle, {
          shape: valve ? fluted : coarse ? splinter : grain,
          width: 0.75 + vary(valve ? 0.13 : 0.18), dark: dark && !coarse, seed,
        });
      }
    }
  }
}

function deposits(heightAt, inland, rand) {
  const stones = [], cells = new Map();
  const obstacles = inland ? [] : [...covePiles, ...coveRocks];
  const vary = n => (2 * rand() - 1) * n;
  // No two cobbles span a full metre. Check the eight adjacent metre cells
  // too, including those across render tile boundaries.
  function place(x, z, r, angle, extra = null) {
    const y = heightAt(x, z);
    if (y > (inland ? 0.72 : 1.12)) return;
    const beach = !inland && z >= BEACH[1] && z < LAGOON[1];
    if (extra && beach && y <= 0.02) return;
    for (const o of obstacles) {
      if ((o.x - x) ** 2 + (o.z - z) ** 2 < (o.r + r) ** 2) return;
    }
    const cx = Math.floor(x), cz = Math.floor(z);
    for (let j = cz - 1; j <= cz + 1; j++) for (let i = cx - 1; i <= cx + 1; i++) {
      const nearby = cells.get(j * 1024 + i);
      if (!nearby) continue;
      for (const p of nearby) {
        if ((p.x - x) ** 2 + (p.z - z) ** 2 < (1.07 * (p.r + r)) ** 2) return;
      }
    }
    const dx = (heightAt(x + r, z) - heightAt(x - r, z)) / (2 * r);
    const dz = (heightAt(x, z + r) - heightAt(x, z - r)) / (2 * r);
    if (dx * dx + dz * dz > 0.57 ** 2) return;
    // Only the independently seeded tide marks can be reordered. Split
    // their 10 m cells into eight strips along the walk. Adjacent strips
    // still share a draw and all original stones keep their RNG order.
    const column = Math.floor(x / 10);
    const strip = beach && extra?.seed !== undefined ? 1 + Math.floor((x / 10 - column) * 8) : 0;
    const tile = 9 * (128 * Math.floor(z / 10) + column) + strip;
    const base = profile(r, x, z, inland);
    // Spend the smallest shingle's spare edge on concave shell fragments
    // sorted into the line of gravel at the upper edge of the wash.
    const shell = extra ? beach && (extra.shape === chip || extra.shape === fluted) : (beach && x > -36 && x < -6 && y > 0.15 && y < 0.4
      && r > 0.016 && r < 0.032 && Math.sin(19 * x - 63 * z) > 0.62);
    let shape = base;
    if (beach && r < 0.014) shape = gritChip;
    if (beach && x > -19 && x < -9 && r > 0.012) shape = r > 0.026 ? shingle : pebble;
    if (extra) shape = extra.shape;
    const width = r * (extra ? extra.width : 0.75 + vary(0.21));
    const stone = { x, y, z, r, width, cos: Math.cos(angle), sin: Math.sin(angle),
      dx, dz, tile, shape, base, beach, shell, extra };
    stones.push(stone);
    const key = cz * 1024 + cx;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(stone);
  }

  // Currents leave elongated pockets. The largest cobbles settle at the
  // head of each pocket and smaller fragments spread down-current.
  function bar(x, z, extent, spread, angle, count, radius) {
    const cos = Math.cos(angle), sin = Math.sin(angle);
    for (let i = 0; i < count; i++) {
      const t = vary(1), u = t * extent;
      const v = spread * (vary(0.62) + vary(0.53) + 0.23 * Math.sin(4 * t));
      const r = radius * (0.21 + 0.79 * rand() ** 2) * (1 - 0.26 * t);
      place(x + u * cos - v * sin, z + u * sin + v * cos, r, angle + vary(1.25));
    }
  }

  if (inland) {
    for (let i = 0; i < 60; i++) {
      const z = 9 + rand() * 71, side = i % 2 ? -1 : 1;
      const x = riverCenter(z) + side * (riverHalfWidth(z) - 1.13 + vary(1.81));
      bar(x, z, 2.48, 0.92, Math.PI / 2 + vary(0.56), 24, 0.153);
    }
    // Bars on the inside of the last bend and the gravel fan below the pool.
    bar(-9.1, 71.4, 4.9, 1.8, 1.22, 340, 0.168);
    bar(-5.6, 72.9, 4.7, 1.74, 1.12, 229, 0.20);
    bar(8.3, 18.6, 5.8, 2.7, 1.3, 182, 0.23);
  } else {
    // Gravel in the scour around the outer piles and the sand between them.
    for (const pile of covePiles) if (pile.z > 152) {
      bar(pile.x, pile.z + 0.46, 1.36, 0.67, 1.12, 43, 0.125);
    }
    bar(18.1, 164.8, 8.6, 6.3, 0.23, 540, 0.20);
    bar(17.1, 167.4, 4.8, 0.89, 0.51, 316, 0.137);
    bar(16.8, 163.4, 4.4, 1.45, -0.54, 231, 0.12);
    bar(20.6, 165.5, 3.5, 0.85, 1.17, 184, 0.15);

    // Broken coral rubble down the two sides of the reef channel.
    bar(0, 242, 6.9, 5.3, 1.26, 325, 0.211);
    bar(-0.46, 245.5, 2.56, 0.92, 0.35, 156, 0.146);
    bar(1.23, 243.5, 3.65, 0.75, 1.31, 143, 0.17);

    // Wider, coarser shoals in the lagoon. Gravel thins out near the wash.
    for (let i = 0; i < 22; i++) {
      bar(-15 + vary(17), 152 + vary(9), 3.7, 1.35, vary(0.76), 32, 0.222);
    }
    for (const o of coveRocks) {
      bar(o.x, o.z - o.r, 1.26 * o.r + 0.64, 0.61, vary(0.44), 20, 0.114);
    }
    // Follow the previous run-up contours on the actual beach triangles.
    for (let i = 0; i < 50; i++) {
      const x = -9 + vary(31), y = (i % 3 ? 0.24 : 0.58) + vary(0.088);
      let left = 124, right = 142;
      for (let k = 0; k < 9; k++) {
        const m = (left + right) / 2;
        if (heightAt(x, m) > y) left = m;
        else right = m;
      }
      bar(x, left, 1.18, 0.39, vary(0.34), 10, 0.046);
    }
    // Three short, curved pockets. A few larger valves anchor each one,
    // tapering into slivers along the local run-up contour. Keep this
    // sequence independent of the palettes and grit of the original bed.
    let tide = 0x318f;
    const drift = () => (tide = (Math.imul(tide, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (const [x, z, slope] of [[-32.7, 132.38, 0.04], [-14.72, 132.9, -0.12], [-10.84, 132.2, -0.53]]) {
      for (let i = 0; i < 9; i++) {
        const t = drift(), u = t * t * 1.53, v = (drift() - 0.5) * (0.22 + t * 0.34);
        const r = (0.019 + 0.012 * drift()) * (1 - 0.58 * t);
        place(x + u, z + slope * u + v + 0.13 * Math.sin(3 * u), r, TAU * drift(), { shape: chip, width: 0.78 });
      }
    }
    tideMarks(heightAt, place);
  }
  // Smaller chips collect just downstream of larger obstacles, tapering
  // away from their shelter. Use the existing tile and contact mask. Keep
  // the placement stream independent of the older deposits and their tints.
  let drift = 0x59c3;
  const sample = () => (drift = (Math.imul(drift, 1664525) + 1013904223) >>> 0) / 4294967296;
  const pockets = inland ? [[56.4, -1.6], [58.6, -0.47], [60.8, -1.03], [62.1, 0.16]]
    : [[162.8, 16.97], [163.83, 17.8], [164.53, 17.2], [164.89, 18.48]];
  for (const [head, offset] of pockets) {
    for (let j = 0; j < (inland ? 52 : 21); j++) {
      const t = sample() ** 1.4;
      const z = head + t * (inland ? 1.64 : 0.46);
      const bank = inland ? riverCenter(z) + riverHalfWidth(z) : 0;
      const x = bank + offset + (sample() - 0.5) * (inland ? 1.27 : 0.47) * (0.58 + t);
      const r = (0.015 + 0.025 * sample()) * (1 - 0.33 * t) * (inland ? 2.63 : 1);
      place(x, z, r, 0.72 + 1.67 * sample(), { shape: chip, width: 0.57 + 0.35 * sample(), seed: drift });
    }
  }
  return stones.sort((a, b) => a.tile - b.tile);
}

// Rows are radius and height relative to the exposed crown. The first
// ring sits below the sand. Rounded shoulders shade the contact in grazing
// light, with fewer loops for the centimetre-scale fragments.
function makeProfile(sides, rings) {
  const outline = Array.from({ length: sides }, (_, i) => {
    const a = TAU * i / sides;
    return { u: Math.sin(a), v: Math.cos(a), a };
  });
  const indices = [];
  const crown = 1 + sides * rings.length;
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    indices.push(0, 1 + j, 1 + i);
    let base = 1;
    for (let row = 1; row < rings.length; row++) {
      const next = base + sides;
      indices.push(base + i, base + j, next + j, base + i, next + j, next + i);
      base = next;
    }
    indices.push(base + i, base + j, crown);
  }
  return { outline, rings, vertices: crown + 1, indices };
}

const gritChip = makeProfile(5, [[0.92, -0.25], [0.74, 0.68]]);
const grain = makeProfile(5, [[1, -0.19]]);
const splinter = makeProfile(7, [[0.96, -0.21], [0.82, 0.75]]);
const fluted = makeProfile(18, [[0.91, -0.25], [1, 0.28], [0.94, 0.86], [0.53, 0.53]]);
const chip = makeProfile(6, [[0.92, -0.25], [0.74, 0.68]]);
const pebble = makeProfile(8, [[0.90, -0.25], [1, 0.24], [0.71, 0.78]]);
const shingle = makeProfile(12, [[0.91, -0.25], [1, 0.21], [0.87, 0.59], [0.63, 0.88]]);
const cobble = makeProfile(11, [[0.91, -0.25], [1, 0.19], [0.86, 0.58], [0.54, 0.89]]);
const closeCobble = makeProfile(16, [[0.91, -0.25], [1, 0.16], [0.93, 0.49], [0.72, 0.75], [0.42, 0.93]]);
const pierCobble = makeProfile(28, [[0.92, -0.25], [1, 0.09], [0.98, 0.34], [0.88, 0.60], [0.71, 0.81], [0.42, 0.95]]);

function profile(r, x, z, inland) {
  // The gravel around the pier is visible from half a metre above the bed.
  // Spend silhouette vertices here and along the narrow coral channel only.
  if (!inland && (x - 18) ** 2 + (z - 165) ** 2 < 2.4 ** 2) {
    return r > 0.075 ? pierCobble : r > 0.038 ? closeCobble : cobble;
  }
  if (!inland && Math.abs(x) < 3.75 && Math.abs(z - 243) < 3.7 && r > 0.075) return closeCobble;
  const diving = !inland && z > 157 && (x > 8 || z > 200);
  if (diving && r > 0.125) return closeCobble;
  if (r > (diving ? 0.075 : 0.13)) return cobble;
  if (r > (diving ? 0.038 : 0.05)) return pebble;
  return chip;
}

export function buildPebbles(heightAt, inland = false, rockField = null) {
  let seed = inland ? 0x61a7 : 0xdeb1;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const vary = n => n * (rand() * 2 - 1);
  const stones = deposits(heightAt, inland, rand);
  const layerSize = CONTACT_SIZE * CONTACT_SIZE * 4;
  const shore = rockField?.length === 5 * layerSize ? rockField.subarray(4 * layerSize) : null;
  const size = shore ? CONTACT_SIZE : rockField && Math.sqrt(rockField.length / 16);
  const vertexCount = stones.reduce((n, s) => n + s.shape.vertices, 0);
  const positions = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(positions.length);
  const indices = new Uint32Array(stones.reduce((n, s) => n + s.shape.indices.length, 0));
  const tiles = [], edge = new Float32Array(pierCobble.outline.length);
  let nextVertex = 0, nextIndex = 0;
  let cell, tile;
  for (const stone of stones) {
    const { x, y, z, r, width, cos, sin, dx, dz, shape, base, beach, shell, extra } = stone;
    const stoneSeed = seed;
    if (extra?.seed !== undefined) seed = extra.seed;
    if (stone.tile !== cell) {
      cell = stone.tile;
      tile = { firstIndex: nextIndex, indexCount: 0, bounds: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity] };
      tiles.push(tile);
    }
    if (rockField && !inland) {
      contact(rockField, size, stone);
      if (shore) shoreContact(shore, stone);
    }
    const depth = width * (0.82 + vary(0.32));
    // Swash sorts the flattest pieces onto the sand. Keep the embedded
    // half of every stone and the same deposit centres and orientation.
    const height = shell ? r : beach ? 0.24 * r + 0.37 * depth : 0.18 * r + 0.86 * depth;
    const phase = rand() * TAU, tilt = vary(0.18), shift = vary(0.14);
    const tones = shell ? shellTints : minerals;
    const color = tones[Math.floor(rand() * (extra?.dark ? 3 : tones.length))];
    const light = 0.97 + vary(0.2);
    const detailSeed = seed;
    const split = Math.sin(phase), axis = Math.cos(phase);
    const wear = 0.5 + 0.5 * Math.sin(2.7 * phase + shift * 5);
    function vertex(u, v, h, rib = 0) {
      const a = u * r, b = v * width * (shell ? 0.8 + 0.19 * u : 1);
      const px = a * cos - b * sin, pz = a * sin + b * cos;
      // Keep the body rigid over triangle edges. Its lower pole is always
      // buried directly under the sampled centre, including on sloping bars.
      // An oblique fracture takes a slice from one flank. A broad,
      // abraded crown survives on the other side. The cut meets the
      // rounded shoulder along a ridge, breaking the spherical highlight.
      const along = u * axis + v * split;
      const across = v * axis - u * split;
      let exposure = h + tilt * u;
      if (shell) {
        // The narrow hinge sits low in the sand. The wider lip curves up
        // around a hollow centre, catching light on its broken edge.
        const lip = 0.135 + 0.24 * (u * u + v * v) + 0.075 * u + tilt * v * 0.33;
        exposure = h < 0 ? h : h < 0.4 ? 0.075 : lip + 0.038 * rib;
      } else if (beach) {
        const plane = 0.86 + 0.16 * wear + 0.26 * tilt - (0.19 + 0.23 * wear) * along;
        exposure = Math.min(plane, exposure + 0.11 * wear * h * (1 - h)) - 0.174;
      } else {
        // Beds contain both water-rounded pieces and flatter spalls.
        // Cut two oblique faces through the crown. Their intersection
        // moves off centre as the older, more abraded stones settle.
        const crown = 0.76 + 0.31 * wear - (0.46 - 0.23 * wear) * along;
        const shoulder = 0.97 + 0.19 * shift + 0.39 * across + 0.18 * along;
        exposure = Math.min(crown, shoulder, exposure) - 0.055 - 0.078 * wear;
      }
      const py = y + dx * px + dz * pz + exposure * height;
      const k = nextVertex++ * 3;
      positions[k] = x + px;
      positions[k + 2] = z + pz;
      // Only the buried ring follows a change in slope at a triangle edge.
      // Sample after conversion to the coordinates the GPU will receive.
      positions[k + 1] = h < 0 && h > -0.5
        ? Math.min(py, heightAt(positions[k], positions[k + 2]) - 0.06 * height)
        : py;
      let shade = light * (1 + 0.13 * rib) * (beach
        ? 0.09 + 0.91 * Math.min(1, Math.max(0, exposure + 0.022) * (shell ? 3.2 : 2.21)) + vary(0.065)
        : 0.15 + 0.84 * Math.min(1, Math.max(0, exposure + 0.066) * 1.93) + vary(0.065));
      // A streak of pale inclusions crosses the same cut around each
      // pebble. Keep the texture seed and palette of every neighbour.
      const seam = beach ? Math.max(0, 1 - 4.1 * Math.abs(along - 0.29 * h + shift)) : 0;
      let quartz = shell ? 0.45 * Math.max(0, u) : seam * seam * wear * 0.21;
      if (!beach && h > 0) {
        // A mineral vein runs through the exposed facets. Its darker
        // margin and the mottled stone share the same bedding direction.
        const band = along + 0.37 * h + 0.12 * across * across + 3.1 * shift;
        const vein = Math.max(0, 1 - 4.8 * Math.abs(band));
        const stain = Math.max(0, 1 - 4.1 * Math.abs(band + 0.18));
        quartz = vein * vein * (0.09 + 0.49 * wear);
        shade *= 0.91 + 0.14 * Math.sin(band * 6.7 + phase) - 0.24 * stain;
      }
      for (let d = 0; d < 3; d++) {
        const p = positions[k + d];
        tile.bounds[d] = Math.min(tile.bounds[d], p);
        tile.bounds[d + 3] = Math.max(tile.bounds[d + 3], p);
        colors[k + d] = Math.min(1, (color[d] + (minerals[5][d] - color[d]) * quartz) * shade);
      }
    }
    for (const local of shape.indices) indices[nextIndex++] = nextVertex + local;
    tile.indexCount += shape.indices.length;
    for (let i = 0; i < shape.outline.length; i++) {
      const { a } = shape.outline[i];
      edge[i] = 1 + 0.069 * Math.sin(3 * a + phase) + 0.041 * Math.sin(2 * a - phase);
      if (beach) {
        // A chipped end and broader opposite flank, continuous between rings.
        const end = Math.max(0, Math.sin(a + phase) - 0.57);
        edge[i] = Math.min(1.05, edge[i] - 0.49 * end + 0.047 * Math.sin(4 * a + shift * 9));
        if (shape === fluted) edge[i] = 0.42 + 0.58 * edge[i];
      } else {
        // Keep one rounded end. Blunt the other along the same fracture
        // through every ring, including the part under the river bed.
        const end = Math.max(0, Math.sin(a + phase) - 0.54);
        const side = Math.max(0, -Math.cos(a + phase) - 0.66);
        edge[i] -= (0.56 - 0.30 * wear) * end + 0.38 * side;
      }
    }
    // On the most finely divided crowns, uncorrelated per-vertex offsets
    // produce little saw teeth. Preserve the broader lobes of the outline.
    const grit = shape === pierCobble ? 0.23 : shape === closeCobble || shape === shingle ? 0.53 : 1;
    vertex(0, 0, -0.69);
    for (const [radius, level] of shape.rings) {
      for (let i = 0; i < shape.outline.length; i++) {
        const { u, v } = shape.outline[i];
        const lip = shell && shape === chip && level > 0 ? 0.95 : radius;
        const d = lip * (edge[i] + grit * vary(0.018));
        // Channels fan out from the hinge. Carry the same raised ribs
        // through both exposed rings to the scalloped, sun-bleached lip.
        const rib = shape === fluted && level > 0.4 ? (i % 2 ? 1 : -1) * (0.73 + 0.27 * u) : 0;
        const hinge = shape === fluted && level === 0.53 ? -0.065 : 0;
        vertex(d * u + shift * level + hinge, d * v, level + grit * vary(0.034), rib);
      }
    }
    vertex(shift, 0, 1);
    if (extra) seed = stoneSeed;
    else if (shape !== base) {
      // Keep the exact palette, tilt and outline of every subsequent stone.
      // One colour per pole, three samples per original ring vertex.
      seed = detailSeed;
      for (let i = 0; i < 2 + 3 * (base.vertices - 2); i++) rand();
    }
  }
  return { positions, colors, normals: computeVertexNormals(positions, indices), indices, tiles };
}
