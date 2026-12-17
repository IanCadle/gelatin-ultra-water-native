// The upper river runs towards +Z. Distance upstream is positive so the
// cross section at zero is the same sill used by the free-falling sheets.
export const LIP_LEVEL = 16.25;
export const LIP_BED = 15.5;
export const LIP_HALF_WIDTH = 4;
export const UPPER_REACH = 224;
const steps = [
  // Distances to the foot and rim of each bedrock step, then its rise.
  [4.8, 8.3, 3.7], [12.3, 15.6, 6.6], [23, 29, 2.5], [34, 40, 8.1],
  [61, 70, 7.2], [92, 107, 10.9], [133, 147, 8.6], [172, 186, 7.3],
];

function smooth(a, b, x) {
  const u = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
}

export function channel(s) {
  const bend = smooth(0, 9, s);
  const center = bend * (1.32 * Math.sin(s * .39 - 1.85)
    + 6.3 * Math.sin(s * .096 - 1.14) * smooth(9, 32, s)
    + 9.8 * Math.sin(s * .048 + .67) * smooth(27, 77, s));
  let level = LIP_LEVEL + 0.034 * s;
  let grade = .034, foam = .09;
  for (const [foot, top, h] of steps) {
    if (s >= top) { level += h; continue; }
    const t = Math.max(0, (s - foot) / (top - foot));
    const drop = t * t * (3 - 2 * t);
    const slope = 6 * t * (1 - t) * h / (top - foot);
    grade += slope;
    level += h * drop;
    // Whitewater spills a few metres into the receiving pool.
    const toe = smooth(foot - 3.8, foot + .2, s) * (1 - smooth(.08, .58, t));
    const white = smooth(0, .28, t) * (1 - smooth(.44, 1, t));
    foam += .86 * toe + .54 * white * (1 - toe);
    break;
  }
  const width = LIP_HALF_WIDTH + smooth(0, 4, s) * (.52 * Math.sin(s * .61)
    + .59 * Math.sin(s * .32) - .76 * smooth(.3, 1.4, grade));
  return { center, level, width, grade, foam, speed: 2 + 4.6 * smooth(.06, 1.55, grade) };
}

// Each cascade cuts through the tilted strata at a different angle. Sample
// this offset for BOTH the water and the riverbed. Its longitudinal gradient
// stays below one, so a step cannot fold back on itself or run uphill.
export function streamSection(s, x, c) {
  if (s < .7 || s > 66 || Math.abs(x - c.center) > 13) return c;
  const warp = .51 * Math.sin(.69 * x + .35 * s) + .19 * Math.sin(1.4 * x - .13 * s)
    + .064 * Math.sin(2.71 * x + .48 * s);
  const bank = 1 - smooth(1.55, 4.2, Math.abs(x - c.center));
  const offset = bank * warp * smooth(.7, 4.2, s) * (1 - smooth(45,66,s));
  return channel(s + offset);
}

// A stationary rock pushes the current to its flanks. Bake the dividing
// streamline, a short pocket of slower water and the aerated downstream
// tongues into the existing flow attributes, once at scene creation.
export function splitHeadwaters({ vertices: v, columns, rows }, rocks) {
  const stride = 8 * (columns + 1);
  for (const { x, y, z, r, sy } of rocks) {
    if (z >= 0) continue;
    const c = channel(-z), at = streamSection(-z, x, c);
    if (y + sy < at.level - .12 || Math.abs(c.center - x) > c.width + r + .5) continue;
    const radius = Math.max(.24, r * Math.sqrt(Math.max(.16, 1 - ((y - at.level) / sy) ** 2)));
    for (let k = 0; k < rows * stride; k += stride) {
      const along = (v[k + 2] - z) / radius;
      if (along < -1.9 || along > 5) continue;
      const wake = smooth(-1.9, -.26, along) * (1 - smooth(.4, 5, along));
      for (let i = k; i < k + stride; i += 8) {
        const across = (v[i] - x) / radius;
        if (Math.abs(across) > 2.7) continue;
        const split = wake * Math.exp(-.84 * across * across);
        const flank = wake * Math.exp(-4 * (Math.abs(across) - 1.09) ** 2);
        v[i + 3] -= .19 * across * split;
        v[i + 7] = Math.min(1, v[i + 7] * (1 - .79 * split) + .48 * flank);
      }
    }
  }
}

// Use the exact terrain rows. On a steep cascade, interpolating two
// different samplings of the same curve can bury sections of the water.
export function buildHeadwaters(north) {
  const rows = north.indexOf(0);
  if (rows < 1 || north[0] !== -UPPER_REACH) throw new Error('Missing upstream river section');
  const columns = 88, stride = 8;
  const vertices = new Float32Array((rows + 1) * (columns + 1) * stride);
  const indices = new Uint16Array(rows * columns * 6);
  let n = 0, k = 0, previousMargin = 0, previousSkirt = 0;
  for (let j = 0; j <= rows; j++) {
    const z = north[j], c = channel(-z);
    // Align the streamlines before the lip. Pulling all the bank padding
    // in over the last row stretched the visible triangles across the flow.
    const margin = 1.65 * smooth(.2, 2.6, -z);
    // Keep the two outer cells buried until they enter the sill boulders.
    const skirt = j === rows ? 0 : Math.max(0, .72 - margin);
    const extent = c.width + margin + .92 * smooth(74, 100, -z);
    // The buried margin contracts at the lip. Exclude that motion from
    // the travel clock while retaining the actual channel's bend and taper.
    const marginDelta = previousMargin - margin;
    const skirtDelta = previousSkirt - skirt;
    previousMargin = margin;
    previousSkirt = skirt;
    for (let i = 0; i <= columns; i++) {
      const across = 2 * i / columns - 1;
      const edge = Math.sign(across) * Math.max(0, 1 - .5 * Math.min(i, columns - i));
      const x = extent * across + skirt * edge;
      const local = streamSection(-z, c.center + x, c);
      const prev = n - (columns + 1) * stride;
      const paddingDelta = marginDelta * across + skirtDelta * edge;
      const travel = j ? vertices[prev + 4] + Math.hypot(z - vertices[prev + 2],
        vertices[prev + 1] - local.level, vertices[prev] - c.center - x - paddingDelta) / local.speed : 0;
      vertices[n++] = c.center + x;
      vertices[n++] = local.level;
      vertices[n++] = z;
      vertices[n++] = x / c.width;
      vertices[n++] = travel;
      vertices[n++] = local.grade;
      vertices[n++] = 0; // Cross slope, computed on the completed grid.
      vertices[n++] = local.foam;
      if (i === columns || j === rows) continue;
      const v = j * (columns + 1) + i, below = v + columns + 1;
      indices[k++] = v; indices[k++] = below; indices[k++] = v + 1;
      indices[k++] = below; indices[k++] = below + 1; indices[k++] = v + 1;
    }
  }
  // Anchor all paths to the lip. This avoids carrying the distant river's
  // timing differences into texture derivatives on the final pool.
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= columns; i++) {
      const p = (j * (columns + 1) + i) * stride;
      vertices[p + 4] -= vertices[(rows * (columns + 1) + i) * stride + 4];
      // Resolve the surface gradient in world XZ. Adjacent rows are
      // offset by the bend and have different widths, so subtract the
      // change in height due to lateral travel along a streamline.
      const l = i > 0 ? p - stride : p, r = i < columns ? p + stride : p;
      const near = j < rows ? p + (columns + 1) * stride : p;
      const far = j > 0 ? p - (columns + 1) * stride : p;
      const dx = (vertices[r+1] - vertices[l+1]) / (vertices[r] - vertices[l]);
      const heightChange = vertices[near+1] - vertices[far+1] - dx * (vertices[near] - vertices[far]);
      vertices[p + 5] = -heightChange / (vertices[near+2] - vertices[far+2]);
      vertices[p + 6] = dx;
    }
  }
  return { vertices, indices, columns, rows };
}
