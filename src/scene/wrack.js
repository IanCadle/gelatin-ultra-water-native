import { computeVertexNormals } from './terrainGeometry.js';
import { shoreContact } from './pebbles.js';

// Fragments in the lee of the shingle banks, in metres along the upper swash.
// The wind catches dry palm higher up the beach. The heavier weed follows the
// receding water around the outcrop. Leave long stretches of clean sand.
// [kind, x, z, bearing, length]
const strand = [
  ['weed', -36.50, 131.90,  0.34, 0.32],
  ['wood', -32.42, 130.16,  0.85, 0.65],
  ['weed', -31.88, 131.19, -0.27, 0.44],
  ['weed', -30.77, 131.39,  2.77, 0.23],
  ['palm', -27.06, 130.46, -0.48, 0.62],
  ['weed', -25.93, 131.53,  0.42, 0.31],
  ['wood', -24.27, 130.62,  2.61, 0.53],
  ['weed', -23.94, 131.62, -0.34, 0.45],
  ['weed', -20.13, 132.58,  3.06, 0.33],
  ['palm', -18.09, 131.42,  0.71, 0.46],
  ['weed', -16.17, 133.71, -0.81, 0.45],
  ['wood', -14.11, 133.77,  2.85, 0.39],
  ['palm', -12.98, 132.23,  2.92, 0.57],
  ['weed', -11.56, 133.07, -0.96, 0.38],
  ['wood', -10.28, 131.68,  0.63, 0.62],
  ['weed',  -9.19, 131.86, -1.14, 0.26],
  ['weed',  -5.88, 130.06,  2.87, 0.41],
  ['wood',  -2.37, 129.39, -0.25, 0.38],
  ['weed',   3.46, 129.09,  0.36, 0.29],
];

const wood = [0.30, 0.197, 0.105], straw = [0.32, 0.163, 0.042];
const olive = [0.09, 0.098, 0.024], amber = [0.145, 0.078, 0.019];
const TAU = 2 * Math.PI;

export function buildWrack(heightAt, rockField = null) {
  const layerSize = 256 * 256 * 4;
  const shore = rockField?.length === 5 * layerSize ? rockField.subarray(4 * layerSize) : null;
  let seed = 0x21937;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const vary = n => n * (rand() * 2 - 1);
  const points = [], rgb = [], faces = [], tiles = [];
  let tile, cell;

  // Work in the rendered terrain's coordinates, including its triangle
  // boundaries. A root enters the bed by 1 mm, the rest can curl above it.
  function vertex(x, z, rise, color, light) {
    x = Math.fround(x);
    z = Math.fround(z);
    const y = Math.fround(heightAt(x, z) + rise);
    const index = points.length / 3;
    points.push(x, y, z);
    // The sand cuts off skylight along the lower edge of each folded blade.
    light *= 0.48 + 0.52 * Math.min(1, Math.max(0, rise) / 0.009);
    for (let d = 0; d < 3; d++) {
      const v = points[index * 3 + d];
      tile.bounds[d] = Math.min(tile.bounds[d], v);
      tile.bounds[d + 3] = Math.max(tile.bounds[d + 3], v);
      rgb.push(color[d] * light);
    }
    return index;
  }

  // Sweep closed cross sections along a bent spine. Blades are folded at a
  // pale midrib and twist down at their margins. The rounder pieces retain a
  // few darker grooves running lengthwise through every bend in the grain.
  function sweep(x, z, bearing, length, radius, rings, turn, kink, color, blade = false) {
    const sides = blade ? 6 : 8;
    const phase = TAU * rand(), tint = 0.94 + vary(0.22);
    const joints = [], start = vertex(x, z, -0.001, color, 0.29);
    const arch = blade ? length * (0.037 + vary(0.024)) : 0;
    const twist = vary(0.55);
    const step = length / (rings + 0.5);
    for (let i = 0; i < rings; i++) {
      const t = (i + 0.5) / rings;
      const a = bearing + turn * t + kink * Math.sin(TAU * t + phase);
      const distance = i ? step : step * 0.5;
      const dx = Math.cos(a), dz = Math.sin(a);
      x += dx * distance;
      z += dz * distance;
      joints.push({ x, z, a });
      const arc = Math.sin(Math.PI * t);
      const width = radius * (blade ? Math.pow(arc, color === straw ? 0.65 : 0.85)
        : (1 - 0.53 * t)) * (1 + vary(0.12));
      const height = blade ? 0.26 * width : width * 0.83;
      const roll = blade ? twist * Math.sin(TAU * t + phase) : 0;
      const rise = blade ? height * 0.82 + arch * arc * (0.5 + 0.5 * Math.sin(8 * t + phase))
        : height * (0.65 + 0.24 * Math.sin(10 * t + phase));
      // Overlap narrow footprints along the actual curve. The shared atlas
      // integrates subtexel width and keeps the darkest contact at crossings.
      if (shore) {
        const lip = 0.007 + 0.82 * width;
        const r = Math.max(lip, 0.53 * step + 0.45 * lip);
        shoreContact(shore, { x, z, r, width: lip, cos: dx, sin: dz });
      }
      const light = tint * (0.72 + 0.37 * t + vary(0.07));
      const ring = points.length / 3;
      for (let j = 0; j < sides; j++) {
        const angle = TAU * j / sides + (blade ? Math.PI / 6 : 0);
        const u = Math.cos(angle), v = Math.sin(angle);
        const lateral = width * u * (blade ? 1.15 : 1 + 0.09 * Math.sin(3 * angle + phase));
        const shade = blade ? (j === 1 ? 1.32 : 0.63 + v * 0.25)
          : (0.84 + 0.26 * v + 0.16 * Math.sin(3 * angle + phase));
        vertex(x - dz * lateral, z + dx * lateral,
          rise + v * height + lateral * roll, color, shade * light);
        const p = ring + j, q = ring + (j + 1) % sides;
        if (i === 0) faces.push(start, p, q);
        else faces.push(p - sides, p, q - sides, q - sides, p, q);
      }
    }
    const a = joints[rings - 1].a;
    const end = vertex(x + Math.cos(a) * step, z + Math.sin(a) * step,
      blade ? -0.0006 : radius * 0.35, color, tint * 1.16);
    for (let i = 0; i < sides; i++) faces.push(end, end - sides + (i + 1) % sides, end - sides + i);
    return joints;
  }

  function palm(x, z, a, length) {
    const spine = sweep(x, z, a, length, 0.015, 14, vary(0.54), 0.06, straw);
    for (let i = 1; i < spine.length; i++) {
      const joint = spine[i];
      // Split leaflets tend to stay attached in uneven groups on one side.
      for (const side of [-1, 1]) {
        if (rand() < (side > 0 ? 0.22 : 0.51)) continue;
        const span = length * (0.65 - 0.023 * i) * (0.93 + vary(0.29));
        sweep(joint.x, joint.z, joint.a + side * (1.15 + vary(0.2)), span,
          0.017 + vary(0.005), 7, -side * (0.63 + vary(0.31)), 0.14, straw, true);
      }
    }
  }

  function weed(x, z, a, length) {
    for (let i = 0; i < 3; i++) {
      const color = rand() < 0.52 ? amber : olive;
      const stem = sweep(x + vary(0.044), z + vary(0.046), a + vary(0.93),
        length * (0.88 + vary(0.26)), 0.008, 9, vary(1.25), 0.55, color);
      for (let j = 1; j < stem.length; j++) {
        if (rand() < 0.38) continue;
        const joint = stem[j], side = j % 2 ? -1 : 1;
        const span = length * (0.34 + vary(0.12));
        sweep(joint.x, joint.z, joint.a + side * (0.93 + vary(0.42)), span,
          span * 0.136, 6, -side * (0.5 + vary(0.38)), 0.39, color, true);
      }
    }
  }

  function driftwood(x, z, a, length) {
    const stick = sweep(x, z, a, length, 0.048 * length, 11, vary(0.7), 0.23, wood);
    for (const i of [2, 5, 7]) {
      const joint = stick[i], side = i === 5 ? -1 : 1;
      const span = length * (0.29 + vary(0.16));
      sweep(joint.x, joint.z, joint.a + side * (0.86 + vary(0.31)), span,
        0.019 * length, 5, -side * 0.27, 0.25, wood);
    }
  }

  for (const [kind, x, z, a, length] of strand) {
    if (cell !== Math.floor(x / 8)) {
      cell = Math.floor(x / 8);
      tile = { firstIndex: faces.length, indexCount: 0, bounds: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity] };
      tiles.push(tile);
    }
    if (kind === 'wood') driftwood(x, z, a, length);
    else if (kind === 'palm') palm(x, z, a, length);
    else weed(x, z, a, length);
    tile.indexCount = faces.length - tile.firstIndex;
  }
  const positions = new Float32Array(points), indices = new Uint32Array(faces);
  return { positions, colors: new Float32Array(rgb), normals: computeVertexNormals(positions, indices), indices, tiles };
}
