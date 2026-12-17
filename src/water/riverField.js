// Static free-surface flow on a 25 cm grid. Channels are metres/second in
// world XZ, signed clearance in metres, and normalized mixing intensity.
const W = 256, H = 512, STEP = 0.25, LIMIT = 8;
const X0 = -32 + STEP / 2, Z0 = -8 + STEP / 2;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
function smooth(a, b, x) {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

// Seed the zero-height contour of the actual bed, including the plunge
// face. Interpolation preserves fractional shorelines on narrow shelves.
// Four directional eikonal sweeps propagate distance into water and land.
function banks(heightAt) {
  const bed = new Float32Array(W * H);
  const dist = new Float32Array(W * H).fill(LIMIT);
  function crossing(a, b) {
    if ((bed[a] < 0) === (bed[b] < 0)) return;
    const t = bed[a] / (bed[a] - bed[b]);
    dist[a] = Math.min(dist[a], STEP * t);
    dist[b] = Math.min(dist[b], STEP * (1 - t));
  }
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i;
    bed[k] = heightAt(X0 + i * STEP, Z0 + j * STEP);
    if (i) crossing(k, k - 1);
    if (j) crossing(k, k - W);
  }
  for (let sweep = 0; sweep < 4; sweep++) {
    const di = sweep & 1 ? -1 : 1, dj = sweep & 2 ? -1 : 1;
    for (let j = dj > 0 ? 0 : H - 1; j >= 0 && j < H; j += dj) {
      for (let i = di > 0 ? 0 : W - 1; i >= 0 && i < W; i += di) {
        const k = j * W + i;
        const x = Math.min(i > 0 ? dist[k - 1] : LIMIT, i + 1 < W ? dist[k + 1] : LIMIT);
        const z = Math.min(j > 0 ? dist[k - W] : LIMIT, j + 1 < H ? dist[k + W] : LIMIT);
        const d = Math.abs(x - z);
        const next = d >= STEP ? Math.min(x, z) + STEP : (x + z + Math.sqrt(2 * STEP * STEP - d * d)) / 2;
        dist[k] = Math.min(dist[k], next);
      }
    }
  }
  for (let k = 0; k < dist.length; k++) if (bed[k] >= 0) dist[k] = -dist[k];
  return dist;
}

// The potential flow around a cylinder cancels normal velocity at the
// surface and accelerates the shoulders. Add a sheltered, converging wake
// behind it. Restrict the work to the cylinder's distance band and wake.
function obstacle(field, x, z, r, slope, speed) {
  const fz = 1 / Math.sqrt(1 + slope * slope), fx = slope * fz;
  const reach = Math.min(12, 6 * r + 1);
  const range = r + Math.max(LIMIT, reach, 3 * r);
  const x0 = Math.max(0, Math.ceil((x - range - X0) / STEP));
  const x1 = Math.min(W - 1, Math.floor((x + range - X0) / STEP));
  const z0 = Math.max(0, Math.ceil((z - range - Z0) / STEP));
  const z1 = Math.min(H - 1, Math.floor((z + range - Z0) / STEP));
  for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) {
    const k = 4 * (j * W + i);
    const dx = X0 + i * STEP - x, dz = Z0 + j * STEP - z;
    const length = Math.sqrt(dx * dx + dz * dz), gap = length - r;
    field[k + 2] = Math.max(-LIMIT, Math.min(field[k + 2], gap));
    if (field[k + 2] <= 0) continue;
    const along = dx * fx + dz * fz, across = dx * fz - dz * fx;
    const behind = Math.max(0, along - r), spread = r * 1.15 + 0.13 * behind;
    const wake = smooth(0.4 * r, r, along) * (1 - smooth(0, spread, Math.abs(across)))
      * (1 - smooth(0.15 * reach, reach, behind));
    const dipole = (r / length) ** 2 * (1 - smooth(r, 3 * r, gap));
    const radial = 2 * along * dipole / (length * length);
    let forward = dipole - 0.86 * wake * (1 - dipole);
    let inward = -0.52 * (across / spread) * wake;
    // Two gentle counter-rotating eddies in the lee. Differentiate a
    // compact stream function proportional to -y(1-x²)²(1-y²)², where
    // x is along the reach and y is transverse, both in rock radii.
    if (r >= STEP && behind < 2 * r && Math.abs(across) < r) {
      const u = behind / r - 1, v = across / r;
      const a = 1 - u * u, b = 1 - v * v;
      forward -= 0.21 * a * a * b * (1 - 5 * v * v);
      inward -= 0.84 * u * v * a * b * b;
    }
    field[k] += speed * (fx * forward - dx * radial + fz * inward);
    field[k + 1] += speed * (fz * forward - dz * radial - fx * inward);
    const contact = 1 - smooth(0, 0.25 + 0.9 * r, gap);
    const shear = 4 * wake * (1 - wake);
    field[k + 3] = Math.max(field[k + 3], 0.82 * contact, 0.55 * wake + 0.25 * shear);
  }
}

export function bakeRiverField(heightAt, riverCenter, riverHalfWidth, rocks = []) {
  const field = new Float32Array(W * H * 4);
  const bank = banks(heightAt);
  // Follow a line of constant fractional width as the channel narrows or
  // opens, with a sublinear speed change to allow for varying bed depth.
  const slopeAt = (fn, z) => (fn(z + 1) - fn(z - 1)) * 0.5;
  const speedAt = width => 1.5 * Math.sqrt(8 / clamp(width, 6, 16));
  for (let j = 0; j < H; j++) {
    const z = Z0 + j * STEP, width = riverHalfWidth(z), center = riverCenter(z);
    const turn = slopeAt(riverCenter, z), spread = slopeAt(riverHalfWidth, z);
    const speed = speedAt(width);
    for (let i = 0; i < W; i++) {
      const k = j * W + i, p = 4 * k;
      const clearance = bank[k];
      field[p + 2] = clearance;
      if (clearance <= 0) continue;
      const dx = X0 + i * STEP - center;
      const slope = turn + spread * clamp(dx / width, -1, 1);
      const forward = speed / Math.sqrt(1 + slope * slope);
      const chute = 1 - smooth(0, 1, (dx / 8) ** 2 + ((z - 3.6) / 9) ** 2);
      field[p] = forward * slope + 0.17 * dx * chute;
      field[p + 1] = forward + 0.62 * chute;
      field[p + 3] = Math.max(0.06 + 0.29 * (1 - smooth(0, 1.8, clearance)), 0.97 * chute);
    }
  }
  for (const { x, z, r } of rocks) {
    if (r > 0) obstacle(field, x, z, r, slopeAt(riverCenter, z), speedAt(riverHalfWidth(z)));
  }

  // Project against the closest actual contour after superposing flows.
  // A weak gradient in a narrow gap reduces the correction smoothly.
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const k = j * W + i, p = 4 * k;
    const gap = field[p + 2];
    if (gap <= 0) {
      field[p] = field[p + 1] = field[p + 3] = 0;
      continue;
    }
    let vx = field[p], vz = field[p + 1];
    if (gap < 0.8) {
      const d = p + 2;
      const nx = (field[d + (i + 1 < W ? 4 : 0)] - field[d - (i ? 4 : 0)]) / (2 * STEP);
      const nz = (field[d + (j + 1 < H ? W * 4 : 0)] - field[d - (j ? W * 4 : 0)]) / (2 * STEP);
      const vn = (vx * nx + vz * nz) * (1 - smooth(0, 0.8, gap)) / Math.max(1, nx * nx + nz * nz);
      vx -= nx * vn;
      vz -= nz * vn;
    }
    const friction = (0.17 + 0.83 * smooth(0, 2.7, bank[k])) * smooth(0, 0.15, gap);
    const limit = 2.35 / Math.max(2.35, Math.sqrt(vx * vx + vz * vz));
    field[p] = vx * friction * limit;
    field[p + 1] = vz * friction * limit;
  }
  return field;
}
