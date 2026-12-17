import { fbm, ridged, valueNoise } from './noise.js';
import { computeVertexNormals } from './terrainGeometry.js';
import { buildHeadwaters, channel, streamSection, LIP_BED, LIP_LEVEL, LIP_HALF_WIDTH, UPPER_REACH } from './headwaters.js';

const mix = (a, b, t) => a + (b - a) * t;
function smooth(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// The current shader uses the same centreline in world metres, flowing +Z.
export function riverCenter(z) {
  const t = Math.max(0, z - 20);
  return 6 * Math.sin(t * 0.105) + 4 * Math.sin(t * 0.053);
}

export function riverHalfWidth(z) {
  const pool = 15.8 + 1.3 * valueNoise(z * 0.12, 2, 802);
  const run = 7.95 + 1.21 * Math.sin(z * 0.173) + 0.82 * fbm(z * 0.23, 0.5, 3, 54);
  return mix(pool, run, smooth(17, 30, z));
}

// Smooth union of adjacent ridges without a seam in the saddle.
function ridge(a, b, span) {
  const overlap = Math.max(0, span - Math.abs(a - b));
  return Math.max(a, b) + overlap * overlap / (4 * span);
}

// Harder flows project from the headwall. Erode their lower margins to
// different depths so the intervening, soil-bearing benches pinch out.
// The central cleft keeps an 8 m lip with a wet bed below its free surface.
function headwall(x, z, raw, fold, tooth, floor) {
  const shoulder = smooth(4, 10.6 + 1.5 * fold, raw);
  const wrap = smooth(10, 26, raw);
  const inlet = smooth(0, 16, -z);
  const buttress = ridged(x * 0.22, z * 0.08, 3, 286);
  const crest = 16 + shoulder * (12.4 + 12 * buttress + 2.2 * fold + 0.85 * tooth)
    + 6.5 * wrap + inlet * (1.1 + 1.35 * fold);
  // Scour follows the vertical joints. Vary the run of the rock face
  // below the sill, keeping the lip and both supporting shoulders fixed.
  let run = .52;
  if (z > 0 && z < 1 && raw < LIP_HALF_WIDTH) {
    const rib = valueNoise(x * 1.11, 0, 208);
    const cut = valueNoise(x * 2.13, 0, 998);
    run += (1 - smooth(LIP_HALF_WIDTH - .6, LIP_HALF_WIDTH, raw))
      * (.12 + .19 * rib + .16 * cut);
  }
  let chute = mix(crest - (16 - LIP_BED) * (1 - shoulder), floor, smooth(0, run, z));
  if (z > 0 && z < 1 && raw > 1.6 && raw < 4.34) {
    // Small shelves remain under either side of the lip, where the
    // current is weaker. Cut each back at a different height and depth.
    const joint = valueNoise(x * 1.47, 0, 103);
    const seam = valueNoise(x * 2.04, 1, 37);
    const edge = smooth(1.6, 2.64, raw) * (1 - smooth(4, 4.34, raw));
    const high = 10.7 + 2.1 * joint + .83 * seam;
    const low = 4.8 + 1.9 * seam;
    const face = .36 + .13 * joint - .09 * seam;
    const foot = .78 + .10 * seam + .07 * joint;
    let rock = mix(LIP_BED, high, smooth(0, .17 + .05 * seam, z));
    rock = mix(rock, low, smooth(face - .08, face + .11, z));
    rock = mix(rock, floor, smooth(foot - .14, foot + .05, z));
    chute = mix(chute, rock, edge);
  }
  if (raw <= 4 || z < -5) return chute;

  const fracture = x + 0.13 * z + 0.37 * fold + 0.09 * tooth;
  const pillar = fbm(fracture * 0.31, z * 0.084, 3, 302);
  const joint = 1 - smooth(0.01, 0.29, Math.abs(valueNoise(fracture * 0.74, z * 0.17, 719)));
  const rib = 1.34 * pillar + 0.53 * fold + 0.19 * tooth - 0.74 * joint;
  const face = z - wrap * (8.2 + 1.6 * fold) - rib;
  const seam = valueNoise(x * 0.18, z * 0.09, 358);
  const cant = 0.092 * x + 1.45 * fold;
  const chipped = 0.19 * tooth - 0.23 * joint;
  const upper = Math.min(crest - 1, 16.8 + cant + 2.9 * seam + chipped);
  const lower = Math.min(upper - 1, 6.35 + cant - 2.1 * seam + chipped);

  // Vary both the depth and the width of each scarp across the same
  // fracture. On long uninterrupted pillars one steep face replaces both.
  const upperCut = smooth(-2.25 + 0.5 * seam, -1.05 - 0.21 * seam, face);
  const middleCut = smooth(-0.38 - 0.52 * seam, 0.85 - 0.26 * seam, face + 0.33 * tooth);
  const foot = smooth(1.35 + 0.44 * seam, 2.57 + 0.37 * seam, face - 0.29 * fold);
  let cliff = mix(crest, upper, upperCut);
  cliff = mix(cliff, lower, middleCut);
  cliff = mix(cliff, floor, foot);
  const column = mix(crest, floor, smooth(-1.4, 2.5, face));
  cliff = mix(cliff, column, 0.85 * smooth(0.05, 0.59, seam - 0.38 * pillar));
  return mix(chute, Math.max(floor, cliff), smooth(4, 6.25, raw));
}

function valleySection(x, z, center, width, upper) {
  const raw = Math.abs(x);
  const u = x - center;
  const side = u < 0 ? -1 : 1;
  const tooth = fbm(x * 0.83, z * 0.87, 2, 442);
  const fold = fbm(x * 0.16, z * 0.17, 3, 153);
  const pool = 1 - smooth(17, 31, z);
  const edge = Math.abs(u) - width + 0.87 * valueNoise(z * 0.39, side, 10) + 0.52 * tooth;
  const outward = Math.max(0, edge);

  // A deep scour hole under the cataract, then shallower gravel point bars
  // on the inside of each bend. Keep the outer line of the pool steep.
  const plunge = 2.2 + 2.16 * Math.exp(-0.019 * (x * x + (z - 3) ** 2));
  const bar = smooth(0.12, 0.78, -u / width * Math.sin(0.105 * (z - 20)));
  const riffle = 1.59 + 0.38 * Math.sin(z * 0.39 + u * 0.26) + 0.48 * fold - 0.77 * bar;
  const depth = mix(Math.max(0.48, riffle), plunge, pool) + 0.16 * tooth;
  let floor = -depth * (1 - smooth(-width * 0.51, 0.0, edge));

  if (edge > 0) {
    // The first bench is close to the river. Outside it alternate basalt
    // buttresses, more level soil pockets, and another broken ridge beyond.
    const across = z + side * x * 0.34 + fold * 1.3;
    const rib = ridged(across * 0.095, x * 0.034, 3, 733);
    // Loose sediment forms low convex bars inside bends. Keep the cut
    // banks steeper, with local gravel ridges and short, irregular scarps.
    const bank = smooth(0.0, 1.0, outward);
    const grade = 0.24 + 0.085 * pool + 0.16 * rib - 0.12 * bar;
    const apron = Math.min(outward, 5.3) * grade;
    const cut = smooth(0.92, 3.4, outward + 1.18 * fold);
    const slope = smooth(4.8, 11, outward + 2.4 * fold);
    const wall = smooth(9.5, 29 - 5 * pool, outward + 5 * rib + 2 * fold);
    const gravel = 0.21 * tooth + 0.22 * fold + 0.11 * valueNoise(x * 1.12, z * 1.43, 881);
    floor = Math.max(0.085 * outward, apron + bank * (gravel + cut * (0.56 - 0.32 * bar)));
    floor += slope * (2.1 + 4.9 * rib + 0.14 * outward);
    floor += wall * (10 + pool * 13 + 19 * rib + 3.1 * fold + 1.25 * tooth);
  } else if (z > 10) return floor;

  if (z < 16) floor = headwall(x, z, raw, fold, tooth, floor);

  // Separate distant sawtooth ridges by a saddle behind the upper stream.
  const range = Math.max(raw - 26, -z, z - 132);
  if (range > 18) {
    const peaks = ridged(x * 0.014, z * 0.012, 4, 968);
    const basin = fbm(x * 0.006, z * 0.009, 3, 75);
    const far = smooth(57, 132, range);
    const height = 11 + 12 * basin + peaks * 36 + far * (34 + 23 * peaks);
    floor = mix(floor, ridge(floor, height, 7), smooth(18, 54, range));
  }
  if (upper) {
    // Incise a wet channel through the original ridge. Keep the shoulders
    // above the water even where the old distant saddle was lower.
    const side = Math.abs(x - upper.center);
    const distance = side - upper.width;
    const wear = smooth(0, 2.4, -z);
    const bank = distance + wear * (.34 * fold + .12 * tooth);
    const {level} = streamSection(-z, x, upper);
    const depth = .75 + wear * (.14 * fold + .12 * tooth + .23 * Math.sin(-z * .78)) + .53 * smooth(64,110,-z);
    // These two resistant shelves grow from the banks into the rapids.
    // Vary their toe on the face so that the current splits at an angle.
    const shelf = smooth(1.12, 3.22, (x - upper.center) * (z < -10 ? -1 : 1) + .22 * fold)
      * (1 - smooth(.65, 2.05, Math.min(Math.abs(z + 14.3 + .22 * x), Math.abs(z + 6.5 - .31 * x))));
    const rib = smooth(-1.08, .46, bank) * smooth(0, .44, x - upper.center)
      * (1 - smooth(.52, 2.18, Math.abs(z + 7.56)));
    const apron = level - depth + smooth(-.45, 1.18, bank) * (depth + .68 + .22 * fold)
      + rib * (1.64 + .35 * tooth)
      + shelf * (1.96 + .73 * tooth + .55 * fold);
    const wall = level + 1.3 + smooth(1.2, 13, bank) * (11 + 4.5 * fold + 1.4 * tooth);
    const valley = mix(apron, Math.max(floor, wall), smooth(1.15, 6.9, bank));
    return mix(floor, valley, smooth(0, .16, -z) * (1 - smooth(13, 31, bank)));
  }
  return floor;
}

export function valleyHeight(x, z) {
  return valleySection(x, z, riverCenter(z), riverHalfWidth(z), z < 0 ? channel(-z) : null);
}

// Each pair is an inclusive coordinate and the number of intervals to it.
// Fixed grid lines on the sill and the plunge face avoid T-junctions.
function axis(start, sections) {
  const points = [start];
  for (const [end, steps] of sections) {
    for (let i = 1; i <= steps; i++) points.push(start + (end - start) * i / steps);
    start = end;
  }
  return Float32Array.from(points);
}

function lower(points, value) {
  let i = 0, j = points.length - 1;
  while (j - i > 1) {
    const mid = (i + j) >> 1;
    if (value < points[mid]) j = mid;
    else i = mid;
  }
  return i;
}

// Preserve the same cell diagonal both for normal accumulation and tile draws.
function writeRow(indices, k, start, end, cols) {
  for (let a = start; a < end; a++) {
    const c = a + cols;
    indices[k++] = a; indices[k++] = c; indices[k++] = a + 1;
    indices[k++] = a + 1; indices[k++] = c; indices[k++] = c + 1;
  }
  return k;
}

// Adjacent tiles in each band can share one draw. Include both boundary
// rows and columns in the height bounds, since the tiles share vertices.
function tileValley(east, north, positions, indices) {
  const cols = east.length, rows = north.length;
  const tileWidth = 17, tileHeight = 16;
  const tiles = [];
  let k = 0;
  for (let z = 0; z < rows - 1; z += tileHeight) {
    const z1 = Math.min(z + tileHeight, rows - 1);
    for (let x = 0; x < cols - 1; x += tileWidth) {
      const x1 = Math.min(x + tileWidth, cols - 1), firstIndex = k;
      let minY = Infinity, maxY = -Infinity;
      for (let j = z; j <= z1; j++) {
        const start = j * cols + x, end = j * cols + x1;
        if (j < z1) k = writeRow(indices, k, start, end, cols);
        for (let a = start; a <= end; a++) {
          const y = positions[a * 3 + 1];
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);
        }
      }
      const bounds = [east[x], minY, north[z], east[x1], maxY, north[z1]];
      tiles.push({ bounds, firstIndex, indexCount: k - firstIndex });
    }
  }
  return tiles;
}

export function buildValley() {
  const east = axis(-256, [[-100, 8], [-38, 16], [-20, 18], [-4, 46], [4, 20],
    [20, 46], [38, 18], [100, 16], [256, 8]]);
  const north = axis(-UPPER_REACH, [[-100, 26], [-56, 14], [-29, 18], [-12, 29], [-3, 24], [0, 18], [1, 10], [8, 40],
    [24, 32], [105, 135], [130, 16], [224, 18]]);
  const cols = east.length, rows = north.length;
  const positions = new Float32Array(cols * rows * 3);
  const colors = new Float32Array(positions.length);
  const indices = new Uint32Array((cols - 1) * (rows - 1) * 6);

  let k = 0;
  for (let j = 0; j < rows; j++) {
    const z = north[j], center = riverCenter(z), width = riverHalfWidth(z);
    const upper = z < 0 ? channel(-z) : null;
    for (let i = 0; i < cols; i++) {
      const x = east[i], a = j * cols + i, p = 3 * a;
      const h = valleySection(x, z, center, width, upper);
      positions[p] = x;
      positions[p + 1] = h;
      positions[p + 2] = z;
      // Reserve the otherwise unused blue attribute on the inland ground
      // for the elevated channel. Interpolate it over the actual banks.
      if (z <= 0 && Math.abs(x - (upper?.center ?? 0)) <= 8) {
        const water = upper ? streamSection(-z, x, upper).level : LIP_LEVEL;
        colors[p + 2] = 1 - smooth(-.12, .94, h - water);
      } else if (z > 0 && z < 1 && h > -.6 && Math.abs(x) < LIP_HALF_WIDTH + 1) {
        // Carry the wet channel down the scoured wall behind the falls.
        // Break up the spray line near the banks, leaving the projecting
        // crags and the dry shoulders free to support moss.
        const edge = Math.abs(x) + .22 * valueNoise(x * .75, h * .33, 302);
        colors[p + 2] = (1 - smooth(LIP_HALF_WIDTH - .4, LIP_HALF_WIDTH + .68, edge))
          * smooth(-.6, .5, h) * (1 - smooth(LIP_BED, LIP_LEVEL, h));
      }
    }
    if (j < rows - 1) k = writeRow(indices, k, j * cols, (j + 1) * cols - 1, cols);
  }
  // Preserve the original floating-point summation order, then reuse the
  // index buffer for the final tiled draw order.
  const normals = computeVertexNormals(positions, indices);
  const tiles = tileValley(east, north, positions, indices);
  for (let i = 0; i < positions.length; i += 3) {
    const h = positions[i + 1];
    const foliage = smooth(0.43, 0.81, normals[i + 1]) * smooth(0.54, 2.23, h);
    const bed = smooth(-1.43, -0.14, -h);
    colors[i] = mix(0.14 + 0.21 * bed, 0.052, foliage);
    colors[i + 1] = mix(0.127 + 0.19 * bed, 0.132, foliage);
  }

  // Use the same diagonal as the index buffer. Roots and bank objects sit
  // on the rendered triangles, including on the coarse mountain terraces.
  function heightAt(x, z) {
    if (x < east[0] || x > east[cols - 1] || z < north[0] || z > north[rows - 1]) return valleyHeight(x, z);
    const i = lower(east, x), j = lower(north, z);
    const u = (x - east[i]) / (east[i + 1] - east[i]);
    const v = (z - north[j]) / (north[j + 1] - north[j]);
    const p = (j * cols + i) * 3 + 1;
    const a = positions[p], b = positions[p + 3], c = positions[p + cols * 3], d = positions[p + cols * 3 + 3];
    return u + v <= 1 ? a * (1 - u - v) + b * u + c * v : d * (u + v - 1) + b * (1 - v) + c * (1 - u);
  }
  return { positions, normals, colors, indices, heightAt, tiles, headwaters: buildHeadwaters(north) };
}
