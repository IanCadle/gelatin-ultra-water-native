// Pure Float32Array/Uint32Array island terrain mesh builder (zero Three.js):
// Concentrate the grid on the caldera, with smooth vertex normals and a
// coarser outer shelf. The deep seabed below -34 m is culled.
import { islandHeight, ISLAND_SIZE } from './islandHeight.js';
import { valueNoise } from './noise.js';

// Keep the shoal, the breaking wave and the original mean-sea contour.
// Long wash ridges scallop alongshore. Outgoing water cuts narrow paths
// back down the face of the beach, roughly orthogonal to the ridges.
function beachRelief(x, z, h) {
  const weight = Math.min(1, (h - .09) * 4, (1.75 - h) * 2, (x + 43) * .4,
    (8 - x) * .4, (z - 124) * .5, (139 - z) * .5);
  if (weight <= 0) return 0;
  const bar = valueNoise(.36 * x, .58 * z, 821);
  const wash = z + .74 * valueNoise(.21 * x, .15 * z, 822) + .21 * bar;
  const ridge = valueNoise(.4 * x, 1.7 * wash, 823);
  const cut = valueNoise(1.21 * x + .38 * bar, .21 * z, 824);
  const notch = Math.max(0, 1 - 3.1 * Math.abs(cut + .11 * ridge));
  const fan = Math.max(0, .8 - .72 * bar);
  const dry = valueNoise(2.3 * x - .49 * z, .73 * x + 1.9 * z, 825);
  return weight * weight * (3 - 2 * weight) * (.031 * bar + .023 * ridge
    - .034 * notch * fan + .011 * dry);
}

export function computeVertexNormals(positions, indices, terrain = false) {
  const n = positions.length / 3;
  const normals = new Float32Array(n * 3);
  for (let t = 0; t < indices.length; t += 3) {
    const ia = indices[t] * 3, ib = indices[t + 1] * 3, ic = indices[t + 2] * 3;
    const ax = positions[ia], ay = positions[ia + 1], az = positions[ia + 2];
    const abx = positions[ib] - ax, aby = positions[ib + 1] - ay, abz = positions[ib + 2] - az;
    const acx = positions[ic] - ax, acy = positions[ic + 1] - ay, acz = positions[ic + 2] - az;
    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    // Weight highland faces by their footprint. A tall escarpment would
    // otherwise dominate the normals on both lips of a narrow terrace.
    if (terrain && Math.abs(ax) > 160 && az > 55 && Math.min(ay, positions[ib + 1], positions[ic + 1]) > 17) {
      const slope = ny / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= slope; ny *= slope; nz *= slope;
    }
    normals[ia] += nx; normals[ia + 1] += ny; normals[ia + 2] += nz;
    normals[ib] += nx; normals[ib + 1] += ny; normals[ib + 2] += nz;
    normals[ic] += nx; normals[ic + 1] += ny; normals[ic + 2] += nz;
  }
  for (let i = 0; i < n; i++) {
    const o = i * 3;
    const len = Math.hypot(normals[o], normals[o + 1], normals[o + 2]);
    if (len > 1e-8) {
      const inv = 1 / len;
      normals[o] *= inv; normals[o + 1] *= inv; normals[o + 2] *= inv;
    } else {
      normals[o] = 0; normals[o + 1] = 1; normals[o + 2] = 0;
    }
  }
  return normals;
}

export function buildTerrain(segments = 320) {
  const cols = segments + 1;
  const count = cols * cols;
  let positions = new Float32Array(count * 3);
  const half = ISLAND_SIZE * 0.5;
  // Halve the grid step across the 64 m contact field and redistribute the
  // difference toward the caldera. Avoid stitching or duplicate boundaries.
  function shoreAxis(p, focus) {
    if (Math.abs(p) >= 450) return p;
    if (p < focus - 64) return p + 32 * (p + 450) / (450 + focus - 64);
    if (p > focus + 64) return p - 32 * (450 - p) / (450 - focus - 64);
    return (p + focus) / 2;
  }
  const east = new Float32Array(cols), north = new Float32Array(cols);
  for (let i = 0; i < cols; i++) {
    const t = 2 * i / segments - 1;
    const shelf = Math.max(0, Math.abs(t) * 4 - 3);
    const p = half * 0.5 * (t + Math.sign(t) * shelf * shelf);
    east[i] = shoreAxis(p, 0);
    north[i] = shoreAxis(p, 144);
  }

  const ridge = new Uint8Array(count);
  const strand = new Map();
  const ceiling = new Float32Array(count);
  let ridgeCount = 0;
  for (let j = 0; j < cols; j++) {
    const z = north[j];
    for (let i = 0; i < cols; i++) {
      const x = east[i];
      const o = (j * cols + i) * 3;
      positions[o] = x;
      positions[o + 1] = islandHeight(x, z);
      if (x > -45 && x < 10 && z > 122 && z < 141 && segments === 320) {
        strand.set(j * cols + i, positions[o + 1]);
        positions[o + 1] += beachRelief(x, z, positions[o + 1]);
      }
      positions[o + 2] = z;
      const y = ceiling[j * cols + i] = positions[o + 1];
      // The two exposed horns and the seaward face of the caldera rim.
      // Keep the original grid around the water, sand bars and forest floor.
      const horn = z > -20 && Math.abs(x) > 150 && Math.abs(x) < 235 && y > 11;
      const rim = z > -95 && z < 60 && Math.abs(x) <= 150 && y > 35;
      if (horn || rim) {
        ridge[j * cols + i] = 1;
        ridgeCount++;
      }
    }
  }

  // Split an edge only when both ends are in the ridge. The same edge
  // therefore always gets the same split on both sides, even across tiles.
  // Allow three levels for the close beach and two for the western wall.
  const stride = 64 * count;
  const packed = new Float32Array(3 * (count + ridgeCount * 4 + strand.size * 64));
  packed.set(positions);
  positions = packed;
  let next = count;
  const midpoints = new Map();
  const refined = new Map();
  function midpoint(a, b, beach) {
    const key = Math.min(a, b) * stride + Math.max(a, b);
    const known = midpoints.get(key);
    if (known !== undefined) return known;
    const id = next++;
    if (3 * id === positions.length) {
      const grown = new Float32Array(positions.length + 3 * ridgeCount);
      grown.set(positions);
      positions = grown;
    }
    const x = Math.fround((positions[a * 3] + positions[b * 3]) * 0.5);
    const z = Math.fround((positions[a * 3 + 2] + positions[b * 3 + 2]) * 0.5);
    let y;
    if (beach) {
      // Remove the parent offsets before splitting the original plane.
      // The immutable coarse grid controls the waterline at every depth.
      y = .5 * (strand.get(a) + strand.get(b));
      strand.set(id, y);
      y += beachRelief(x, z, y);
    } else y = islandHeight(x, z);
    positions[3 * id] = x;
    positions[3 * id + 1] = y;
    positions[3 * id + 2] = z;
    midpoints.set(key, id);
    return id;
  }


  // Smaller inshore tiles help cull both the main view and its reflection.
  // Winding is CCW when viewed from +Y: (a, c, b), (b, c, d) where c is +Z and b is +X.
  const TILE_N = 8;
  const tileSize = Math.ceil(segments / TILE_N);
  const keep = [];
  const tiles = [];
  const worldAabb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  const aboveAabb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];

  for (let tj = 0; tj < TILE_N; tj++) {
    const j0 = tj * tileSize, j1 = Math.min(segments, j0 + tileSize);
    for (let ti = 0; ti < TILE_N; ti++) {
      const i0 = ti * tileSize, i1 = Math.min(segments, i0 + tileSize);
      const firstIndex = keep.length;
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      // Both triangles of this grid cell contribute all their leaf
      // vertices to its height bound, including previously shared edges.
      let cell;
      const expand = (vi) => {
        const o = vi * 3;
        const x = positions[o], y = positions[o + 1], z = positions[o + 2];
        if (vi >= count) ceiling[cell] = Math.max(ceiling[cell], y);
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      };
      // The western escarpment faces the inner beach. Its steepest
      // benches would otherwise fit between adjacent 2 m samples.
      function cliff(id) {
        const p = id * 3;
        return +(positions[p] > -195 && positions[p] < -172 && positions[p + 1] > 21 &&
          positions[p + 2] > 101 && positions[p + 2] < 174);
      }
      function detail(id, depth, beach) {
        if (beach) return +(depth < 3 && strand.has(id));
        return depth === 0 ? ridge[id] : depth === 1 ? cliff(id) : 0;
      }
      function emit(a, b, c, depth = 0, beach = false) {
        if (!depth) beach = strand.has(a) || strand.has(b) || strand.has(c);
        const ra = detail(a, depth, beach), rb = detail(b, depth, beach), rc = detail(c, depth, beach);
        const selected = ra + rb + rc;
        if (selected < 2) {
          expand(a); expand(b); expand(c);
          keep.push(a, b, c);
          return;
        }
        if (selected === 2) {
          // Rotate the triangle until the selected edge comes first.
          if (!ra) [a, b, c] = [b, c, a];
          else if (!rb) [a, b, c] = [c, a, b];
          const m = midpoint(a, b, beach);
          emit(a, m, c, depth + 1, beach);
          emit(m, b, c, depth + 1, beach);
          return;
        }
        const ab = midpoint(a, b, beach), bc = midpoint(b, c, beach), ca = midpoint(c, a, beach);
        emit(a, ab, ca, depth + 1, beach);
        emit(ab, b, bc, depth + 1, beach);
        emit(ca, bc, c, depth + 1, beach);
        emit(ab, bc, ca, depth + 1, beach);
      }
      for (let j = j0; j < j1; j++) {
        for (let i = i0; i < i1; i++) {
          const a = j * cols + i;
          cell = a;
          const b = a + 1;
          const c = a + cols;
          const d = c + 1;
          const ya = positions[a * 3 + 1], yb = positions[b * 3 + 1], yc = positions[c * 3 + 1], yd = positions[d * 3 + 1];
          const start = keep.length;
          if (Math.max(ya, yc, yb) > -34) emit(a, c, b);
          if (Math.max(yb, yc, yd) > -34) emit(b, c, d);
          if (keep.length - start > 6) refined.set(a, [start, keep.length]);
        }
      }
      const indexCount = keep.length - firstIndex;
      if (indexCount > 0) {
        tiles.push({ firstIndex, indexCount, aabb: [minX, minY, minZ, maxX, maxY, maxZ] });
        if (minX < worldAabb[0]) worldAabb[0] = minX;
        if (minY < worldAabb[1]) worldAabb[1] = minY;
        if (minZ < worldAabb[2]) worldAabb[2] = minZ;
        if (maxX > worldAabb[3]) worldAabb[3] = maxX;
        if (maxY > worldAabb[4]) worldAabb[4] = maxY;
        if (maxZ > worldAabb[5]) worldAabb[5] = maxZ;
        if (maxY > -0.5) {
          if (minX < aboveAabb[0]) aboveAabb[0] = minX;
          if (0 < aboveAabb[1]) aboveAabb[1] = -0.5;
          if (minZ < aboveAabb[2]) aboveAabb[2] = minZ;
          if (maxX > aboveAabb[3]) aboveAabb[3] = maxX;
          if (maxY > aboveAabb[4]) aboveAabb[4] = maxY;
          if (maxZ > aboveAabb[5]) aboveAabb[5] = maxZ;
        }
      }
    }
  }
  positions = positions.subarray(0, next * 3);
  const indices = new Uint32Array(keep);
  const normals = computeVertexNormals(positions, indices, true);

  // Grow roots on the actual rasterized triangles. Sampling the continuous
  // height field instead can leave objects hovering on steep slopes.
  function lower(axis, v) {
    let lo = 0, hi = segments;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (axis[mid] <= v) lo = mid;
      else hi = mid;
    }
    return lo;
  }
  function heightAt(x, z) {
    if (Math.max(Math.abs(x), Math.abs(z)) > half) return islandHeight(x, z);
    const i = lower(east, x), j = lower(north, z);
    const range = refined.get(j * cols + i);
    if (range) {
      // Query the exact refined triangles used by the renderer.
      for (let t = range[0]; t < range[1]; t += 3) {
        const a = indices[t] * 3, b = indices[t + 1] * 3, c = indices[t + 2] * 3;
        const bx = positions[b] - positions[a], bz = positions[b + 2] - positions[a + 2];
        const cx = positions[c] - positions[a], cz = positions[c + 2] - positions[a + 2];
        const px = x - positions[a], pz = z - positions[a + 2];
        const area = cx * bz - bx * cz;
        const u = cx * pz - px * cz, v = px * bz - bx * pz;
        if (u >= -1e-9 && v >= -1e-9 && u + v <= area + 1e-9) {
          return positions[a + 1] + (u * (positions[b + 1] - positions[a + 1]) + v * (positions[c + 1] - positions[a + 1])) / area;
        }
      }
    }
    const u = (x - east[i]) / (east[i + 1] - east[i]);
    const v = (z - north[j]) / (north[j + 1] - north[j]);
    const k = (j * cols + i) * 3 + 1;
    const a = positions[k], b = positions[k + 3];
    const c = positions[k + 3 * cols], d = positions[k + 3 * cols + 3];
    return u + v <= 1
      ? a * (1 - u - v) + b * u + c * v
      : d * (u + v - 1) + b * (1 - v) + c * (1 - u);
  }
  // A triangle cannot rise above its highest vertex. Include every vertex
  // of every cell touching the square, even on the nonuniform outer shelf.
  heightAt.upperBound = (x, z, radius) => {
    if (Math.max(Math.abs(x), Math.abs(z)) + radius > half) return Infinity;
    const x0 = lower(east, x - radius), x1 = lower(east, x + radius) + 1;
    const z0 = lower(north, z - radius), z1 = lower(north, z + radius) + 1;
    let top = -Infinity;
    for (let j = z0; j <= z1; j++) {
      for (let i = x0; i <= x1; i++) top = Math.max(top, ceiling[j * cols + i]);
    }
    return top;
  };
  return { positions, normals, indices, tiles, aabb: worldAabb, aboveAabb, heightAt };
}
