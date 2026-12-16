// WebGPU Reversed-Z [1, 0] 6-plane frustum extraction & AABB culling (zero steady-state allocs).

/** Extract 6 frustum planes (ax + by + cz + d >= 0 inside) from column-major Reversed-Z viewProj into Float32Array(24). */
export function extractFrustumPlanesRZ(vp, out = new Float32Array(24)) {
  // Left: row3 + row0
  out[0] = vp[3] + vp[0]; out[1] = vp[7] + vp[4]; out[2] = vp[11] + vp[8]; out[3] = vp[15] + vp[12];
  // Right: row3 - row0
  out[4] = vp[3] - vp[0]; out[5] = vp[7] - vp[4]; out[6] = vp[11] - vp[8]; out[7] = vp[15] - vp[12];
  // Bottom: row3 + row1
  out[8] = vp[3] + vp[1]; out[9] = vp[7] + vp[5]; out[10] = vp[11] + vp[9]; out[11] = vp[15] + vp[13];
  // Top: row3 - row1
  out[12] = vp[3] - vp[1]; out[13] = vp[7] - vp[5]; out[14] = vp[11] - vp[9]; out[15] = vp[15] - vp[13];
  // Far (z >= 0): row2
  out[16] = vp[2]; out[17] = vp[6]; out[18] = vp[10]; out[19] = vp[14];
  // Near (z <= w): row3 - row2
  out[20] = vp[3] - vp[2]; out[21] = vp[7] - vp[6]; out[22] = vp[11] - vp[10]; out[23] = vp[15] - vp[14];
  return out;
}

/** True iff AABB [minX, minY, minZ, maxX, maxY, maxZ] intersects or lies inside the 6 frustum planes. */
export function aabbInFrustum(planes, minX, minY, minZ, maxX, maxY, maxZ) {
  for (let i = 0; i < 24; i += 4) {
    const a = planes[i], b = planes[i + 1], c = planes[i + 2], d = planes[i + 3];
    const px = a >= 0 ? maxX : minX;
    const py = b >= 0 ? maxY : minY;
    const pz = c >= 0 ? maxZ : minZ;
    if (a * px + b * py + c * pz + d < 0) return false;
  }
  return true;
}

/** Squared horizontal (XZ) distance from point (x, z) to AABB [minX, minZ, maxX, maxZ]. */
export function distSqPointToAabbXZ(x, z, minX, minZ, maxX, maxZ) {
  const dx = x < minX ? minX - x : x > maxX ? x - maxX : 0;
  const dz = z < minZ ? minZ - z : z > maxZ ? z - maxZ : 0;
  return dx * dx + dz * dz;
}
