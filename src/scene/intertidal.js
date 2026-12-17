import { computeVertexNormals } from './terrainGeometry.js';

// Horizontal rays through the splash zone. A deeply cut seam can have
// several intersections. Use the outermost actual triangle and its plane,
// including the nonuniform scale and tilt of this particular boulder.
function rockFace({ positions, indices }, models, slot) {
  const m = slot * 16;
  const p = new Float32Array(positions.length);
  for (let i = 0; i < p.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    for (let d = 0; d < 3; ++d) {
      const j = m + d;
      p[i + d] = models[j] * x + models[j + 4] * y + models[j + 8] * z;
    }
    p[i + 1] += models[m + 13];
  }
  // Restrict the search to triangles spanning one 10 cm height interval.
  const rows = Array.from({ length: 13 }, () => []);
  for (let i = 0; i < indices.length; i += 3) {
    const a = p[3 * indices[i] + 1], b = p[3 * indices[i + 1] + 1], c = p[3 * indices[i + 2] + 1];
    const hi = Math.min(rows.length - 1, Math.floor(10 * Math.max(a, b, c)));
    for (let k = Math.max(0, Math.floor(10 * Math.min(a, b, c))); k <= hi; k++) rows[k].push(i);
  }
  // Neighbours share a ray direction. Cull the rest of the circumference
  // once per row of a colony, retaining both lips of every crossing seam.
  const strips = rows.map(() => []);
  let previousX, previousZ;
  return (dx, dz, offset, height) => {
    if (dx !== previousX || dz !== previousZ) {
      for (const strip of strips) strip.length = 0;
      previousX = dx;
      previousZ = dz;
    }
    const row = Math.floor(height * 10);
    const strip = strips[row];
    if (!strip.length) for (const i of rows[row]) {
      const a = 3 * indices[i], b = 3 * indices[i + 1], c = 3 * indices[i + 2];
      const ax = dx * p[a + 2] - dz * p[a];
      const bx = dx * p[b + 2] - dz * p[b];
      const cx = dx * p[c + 2] - dz * p[c];
      if (Math.min(ax, bx, cx) > .38 || Math.max(ax, bx, cx) < -.38) continue;
      if (Math.max(dx*p[a]+dz*p[a+2], dx*p[b]+dz*p[b+2], dx*p[c]+dz*p[c+2]) > 0) strip.push(i);
    }
    let best = 0, face = -1;
    for (const i of strip) {
      const a = 3 * indices[i], b = 3 * indices[i + 1], c = 3 * indices[i + 2];
      const ay = p[a + 1], by = p[b + 1], cy = p[c + 1];
      if (height < Math.min(ay, by, cy) || height > Math.max(ay, by, cy)) continue;
      const ax = dx * p[a + 2] - dz * p[a];
      const bx = dx * p[b + 2] - dz * p[b];
      const cx = dx * p[c + 2] - dz * p[c];
      if (offset < Math.min(ax, bx, cx) || offset > Math.max(ax, bx, cx)) continue;
      const det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(det) < 1e-10) continue;
      const u = ((offset - ax) * (cy - ay) - (cx - ax) * (height - ay)) / det;
      const v = ((bx - ax) * (height - ay) - (offset - ax) * (by - ay)) / det;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const r = (1 - u - v) * (dx * p[a] + dz * p[a + 2]) +
        u * (dx * p[b] + dz * p[b + 2]) + v * (dx * p[c] + dz * p[c + 2]);
      if (r > best) { best = r; face = i; }
    }
    if (face < 0) return null;
    const a = 3 * indices[face], b = 3 * indices[face + 1], c = 3 * indices[face + 2];
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    if (nx * dx + nz * dz < .32 * length || ny < -.37 * length) return null;
    return {
      x: models[m + 12] + best * dx - offset * dz, y: height, z: models[m + 14] + best * dz + offset * dx,
      nx: nx / length, ny: ny / length, nz: nz / length,
    };
  };
}

// Each colony follows a short joint. Keep both species above the mean
// waterline so the existing wave/contact sections remain authoritative.
export function buildIntertidal(high, models, slots) {
  const positions = [], colors = [], indices = [], tiles = [];
  for (const slot of slots) {
    const surface = rockFace(high, models, slot);
    const large = Math.hypot(models[16 * slot], models[16 * slot + 1], models[16 * slot + 2]) > 4;
    const goal = large ? 435 : 925;
    let seed = large ? 409 : 8199;
    const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const spread = () => random() + random() - 1;
    const firstIndex = indices.length, start = positions.length;
    // Buckets overlap by the largest possible clearance between two shells.
    const occupied = new Map();
    let count = 0;
    for (let k = 0; k < 140 && count < goal; k++) {
      const a = k * 2.39996323 + spread() * .38, dx = Math.cos(a), dz = Math.sin(a);
      const bed = random() < .29;
      const h = bed ? .29 + .13 * spread() : .61 + .43 * spread();
      const slope = spread() * .67, span = .10 + .27 * random(), breadth = .048 + .11 * random();
      const heading = 1.36 + spread() * 1.25;
      const size = .8 + .36 * random();
      const attempts = 24 + Math.floor(random() * 78);
      for (let j = 0; j < attempts && count < goal; j++) {
        const d = spread() * span, y = h + slope * d + spread() * breadth;
        if (y < .115 || y > 1.22) continue;
        const p = surface(dx, dz, d, y);
        if (!p) continue;
        const mussel = y < .61 && random() < (bed ? .81 : .09);
        const r = size * (mussel ? .023 + .022 * random() : .009 + .015 * random());
        const radius = r * (mussel ? .63 : .92);
        const cell = occupied.get(Math.floor(p.x * 5) + Math.floor(p.z * 5) * 1024);
        if (cell?.some(q => (q.x-p.x)**2 + (q.y-y)**2 + (q.z-p.z)**2 < (radius + q.radius)**2)) continue;
        p.radius = radius;
        for (let u = Math.floor((p.x - .07) * 5); u <= (p.x + .07) * 5; u++) {
          for (let v = Math.floor((p.z - .07) * 5); v <= (p.z + .07) * 5; v++) {
            const key = u + v * 1024;
            if (!occupied.has(key)) occupied.set(key, []);
            occupied.get(key).push(p);
          }
        }
        count++;
        const turn = mussel ? heading + spread() * .78 : random() * 6.2831853;
        shell(p, mussel, r, turn, random);
      }
    }
    if (indices.length === firstIndex) continue;
    const bounds = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = start; i < positions.length; ++i) {
      const k = i % 3;
      bounds[k] = Math.min(bounds[k], positions[i]);
      bounds[k + 3] = Math.max(bounds[k + 3], positions[i]);
    }
    tiles.push({ firstIndex, indexCount: indices.length - firstIndex, bounds });
  }
  const points = Float32Array.from(positions), faces = Uint32Array.from(indices);
  return { positions: points, normals: computeVertexNormals(points, faces), colors: Float32Array.from(colors), indices: faces, tiles };

  function shell({ x, y, z, nx, ny, nz }, mussel, r, turn, random) {
    const q = Math.hypot(nx, nz), ux = nz / q, uz = -nx / q;
    const ct = Math.cos(turn), st = Math.sin(turn);
    const warmth = random();
    const red = mussel ? .027 + .032 * warmth : .43 + .23 * warmth;
    const green = mussel ? .035 + .011 * warmth : .40 + .16 * warmth;
    const blue = mussel ? .061 - .024 * warmth : .35 + .064 * warmth;
    function vertex(u, v, h, light) {
      const along = r * (ct * u - st * v), up = r * (st * u + ct * v), out = r * h;
      positions.push(Math.fround(x + ux * along + uz * ny * up + nx * out),
        Math.fround(y + q * up + ny * out), Math.fround(z + uz * along - ux * ny * up + nz * out));
      colors.push(red * light, green * light, blue * light);
    }
    const base = positions.length / 3, n = mussel ? 8 : 6;
    // The anchor sits on the supporting triangle. The skirt penetrates
    // the basalt and the valve or broken lip rises above it.
    vertex(0, 0, 0, .15);
    const height = .67 + .53 * random(), width = .73 + .26 * random();
    for (let i = 0; i < n; i++) {
      const angle = i * (2 * Math.PI / n);
      const c = Math.cos(angle), s = Math.sin(angle);
      if (mussel) {
        // The taper at the hinge opens to a rounded, blue-black valve.
        const side = .44 * s * (1 + .38 * c);
        vertex(.95 * c, side, -.21, .15);
        vertex(c, side, .12, .55);
        vertex(.72 * c + .11, side * .58, (.27 + .12 * c) * height, 1.23 + .41 * random());
      } else {
        // Six fluted plates surround a recessed, dark operculum.
        const f = .89 + .19 * random(), lip = height * (.74 + .25 * random());
        vertex(c * f, width * s * f, -.41, .29);
        vertex(c * .64 * f, width * s * .64 * f, lip, .74 + .5 * random());
        vertex(c * .36, width * s * .36, lip * .89, .39);
      }
    }
    vertex(mussel ? .16 : 0, 0, height * (mussel ? .43 : .31), mussel ? .75 : .055);
    const top = base + n * 3 + 1;
    for (let i = 0; i < n; ++i) {
      const a = base + 1 + i * 3, b = base + 1 + ((i + 1) % n) * 3;
      indices.push(base, b, a, a, b, b+1, a, b+1, a+1, a+1, b+1, b+2, a+1, b+2, a+2, a+2, b+2, top);
    }
  }
}
