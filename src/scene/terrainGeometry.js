// Pure Float32Array/Uint32Array island terrain mesh builder (zero Three.js):
// 384x384 grid over ISLAND_SIZE (2400 m), seabed below -34 m culled, smooth vertex normals.
import { islandHeight, ISLAND_SIZE } from './islandHeight.js';

export function computeVertexNormals(positions, indices) {
  const n = positions.length / 3;
  const normals = new Float32Array(n * 3);
  for (let t = 0; t < indices.length; t += 3) {
    const ia = indices[t] * 3, ib = indices[t + 1] * 3, ic = indices[t + 2] * 3;
    const ax = positions[ia], ay = positions[ia + 1], az = positions[ia + 2];
    const abx = positions[ib] - ax, aby = positions[ib + 1] - ay, abz = positions[ib + 2] - az;
    const acx = positions[ic] - ax, acy = positions[ic + 1] - ay, acz = positions[ic + 2] - az;
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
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

export function buildTerrain(segments = 384) {
  const cols = segments + 1;
  const count = cols * cols;
  const positions = new Float32Array(count * 3);
  const half = ISLAND_SIZE * 0.5;
  const step = ISLAND_SIZE / segments;

  for (let j = 0; j < cols; j++) {
    const z = -half + j * step;
    for (let i = 0; i < cols; i++) {
      const x = -half + i * step;
      const o = (j * cols + i) * 3;
      positions[o] = x;
      positions[o + 1] = islandHeight(x, z);
      positions[o + 2] = z;
    }
  }

  // Pack kept triangles into a 4x4 grid of spatial tiles (same vertices & exact normals, enables CPU frustum culling!).
  // Winding is CCW when viewed from +Y: (a, c, b), (b, c, d) where c is +Z and b is +X.
  const TILE_N = 4;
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
      const expand = (vi) => {
        const o = vi * 3;
        const x = positions[o], y = positions[o + 1], z = positions[o + 2];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      };
      for (let j = j0; j < j1; j++) {
        for (let i = i0; i < i1; i++) {
          const a = j * cols + i;
          const b = a + 1;
          const c = a + cols;
          const d = c + 1;
          const ya = positions[a * 3 + 1], yb = positions[b * 3 + 1], yc = positions[c * 3 + 1], yd = positions[d * 3 + 1];
          if (Math.max(ya, yc, yb) > -34) {
            keep.push(a, c, b);
            expand(a); expand(c); expand(b);
          }
          if (Math.max(yb, yc, yd) > -34) {
            keep.push(b, c, d);
            expand(b); expand(c); expand(d);
          }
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
  const indices = new Uint32Array(keep);
  const normals = computeVertexNormals(positions, indices);
  return { positions, normals, indices, tiles, aabb: worldAabb, aboveAabb };
}
