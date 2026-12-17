// Two 64 m waterline tiles, sampled at texel centres in world X,Z order.
// Intersect the rendered mesh at sea level so tilted rocks, low shelves and
// fissures all have the same footprint in the waves as in the depth buffer.
const EXTENT = 64;
const bearings = [[-.966, .259], [-.122, -.993]];

function section(vertices, indices) {
  const edges = [];
  for (let k = 0; k < indices.length; k += 3) {
    let a = indices[k] * 3, b = indices[k + 1] * 3, c = indices[k + 2] * 3;
    const aboveA = vertices[a + 1] > 0, aboveB = vertices[b + 1] > 0, aboveC = vertices[c + 1] > 0;
    if (aboveA === aboveB && aboveB === aboveC) continue;
    // Put the lone vertex on one side of the plane first. Treat vertices
    // exactly on the plane consistently on both sides of a shared edge.
    if (aboveA === aboveB) [a, b, c] = [c, a, b];
    else if (aboveA === aboveC) [a, b, c] = [b, c, a];
    const x = vertices[a], y = vertices[a + 1], z = vertices[a + 2];
    if (y <= 0) [b, c] = [c, b];
    // Symmetric interpolation keeps shared endpoints bit-identical.
    const yb = vertices[b + 1], yc = vertices[c + 1];
    const x0 = (y * vertices[b] - yb * x) / (y - yb);
    const z0 = (y * vertices[b + 2] - yb * z) / (y - yb);
    const dx = (y * vertices[c] - yc * x) / (y - yc) - x0;
    const dz = (y * vertices[c + 2] - yc * z) / (y - yc) - z0;
    const length2 = dx * dx + dz * dz;
    if (length2 > 1e-12) edges.push({ x: x0, z: z0, dx, dz, inv: 1 / length2, distance: 0 });
  }
  return edges;
}

// A submerged seam between two intersecting rocks is not a reflecting face.
// Scan other outlines along each segment's supporting line, then clip away
// covered intervals. The positive cross-product side faces open water.
function exposedEdges(rocks) {
  const result = [], cuts = [], covered = [];
  for (const rock of rocks) for (const edge of rock.edges) {
    const { x, z, dx, dz } = edge;
    covered.length = 0;
    for (const other of rocks) {
      if (other === rock || Math.max(x, x + dx) < other.xmin || Math.min(x, x + dx) > other.xmax
        || Math.max(z, z + dz) < other.zmin || Math.min(z, z + dz) > other.zmax) continue;
      cuts.length = 0;
      for (const e of other.edges) {
        const u = e.x - x, v = e.z - z;
        const side = dx * v - dz * u, delta = dx * e.dz - dz * e.dx;
        if ((side > 1e-9) !== (side + delta > 1e-9)) cuts.push((u * e.dz - v * e.dx) / delta);
      }
      cuts.sort((a, b) => a - b);
      for (let k = 1; k < cuts.length; k += 2) {
        const start = Math.max(0, cuts[k - 1]), end = Math.min(1, cuts[k]);
        if (end > start) covered.push([start, end]);
      }
    }
    if (!covered.length) { result.push(edge); continue; }
    covered.sort((a, b) => a[0] - b[0]);
    let t = 0;
    covered.push([1, 1]);
    for (const [start, end] of covered) {
      const length = start - t;
      if (length > 1e-8) result.push({
        x: x + t * dx, z: z + t * dz, dx: length * dx, dz: length * dz,
        inv: edge.inv / (length * length), distance: 0,
      });
      t = Math.max(t, end);
    }
  }
  return result;
}

function smooth(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

function rasterize(edges, size, inside, field, fx, fz) {
  // Even/odd scan conversion per rock keeps intersecting boulders solid.
  const rows = new Map();
  let left = Infinity, right = -Infinity, front = Infinity, back = -Infinity;
  for (const { x, z, dx, dz } of edges) {
    const start = Math.max(0, Math.ceil(Math.min(z, z + dz)));
    const end = Math.min(size, Math.ceil(Math.max(z, z + dz)));
    for (let j = start; j < end; j++) {
      if (!rows.has(j)) rows.set(j, []);
      rows.get(j).push(x + dx * ((j - z) / dz));
    }
    const cross = fx * z - fz * x, along = fx * x + fz * z;
    const crossEnd = cross + fx * dz - fz * dx, alongEnd = along + fx * dx + fz * dz;
    left = Math.min(left, cross, crossEnd); right = Math.max(right, cross, crossEnd);
    front = Math.min(front, along, alongEnd); back = Math.max(back, along, alongEnd);
  }
  for (const [j, cuts] of rows) {
    cuts.sort((a, b) => a - b);
    for (let k = 1; k < cuts.length; k += 2) {
      const l = Math.max(0, Math.ceil(cuts[k - 1])), r = Math.min(size, Math.ceil(cuts[k]));
      if (r > l) inside.fill(1, j * size + l, j * size + r);
    }
  }

  // Project the waterline onto the incoming wave tangent. The shadow fans
  // out and recovers over three obstacle widths downstream of the lee face.
  const radius = (right - left) / 2, centre = (left + right) / 2;
  if (radius < 1e-5 || back - front < 1e-5) return;
  const reach = radius * 6, width = radius + .14 * reach;
  const mid = .5 * (front + back), halfLength = .5 * (back + reach - mid);
  const cx = fx * (mid + halfLength) - fz * centre, cz = fz * (mid + halfLength) + fx * centre;
  const rx = Math.abs(fx) * halfLength + Math.abs(fz) * width;
  const rz = Math.abs(fz) * halfLength + Math.abs(fx) * width;
  for (let j = Math.max(0, Math.ceil(cz - rz)); j <= Math.min(size - 1, cz + rz); j++) {
    for (let i = Math.max(0, Math.ceil(cx - rx)); i <= Math.min(size - 1, cx + rx); i++) {
      const along = fx * i + fz * j, behind = along - back;
      if (along <= mid || behind > reach) continue;
      const side = Math.abs(fx * j - fz * i - centre);
      const halfWidth = radius + .14 * Math.max(0, behind);
      const lee = smooth(mid, back, along) * (1 - smooth(radius * .5, reach, behind))
        * (1 - smooth(.43 * halfWidth, halfWidth, side));
      const k = 4 * (j * size + i) + 3;
      field[k] = Math.max(field[k], lee);
    }
  }
}

function distance2(edge, x, z) {
  const u = x - edge.x, v = z - edge.z;
  const t = Math.max(0, Math.min(1, (u * edge.dx + v * edge.dz) * edge.inv));
  const dx = u - edge.dx * t, dz = v - edge.dz * t;
  return dx * dx + dz * dz;
}

function writeDistances(edges, size, inside, field) {
  const cell = EXTENT / size;
  const dist = new Float32Array(size * size).fill(Infinity);
  const tile = 12;
  for (let j = 0; j < size; j += tile) for (let i = 0; i < size; i += tile) {
    const endX = Math.min(size, i + tile), endZ = Math.min(size, j + tile);
    const x = (i + endX - 1) / 2, z = (j + endZ - 1) / 2;
    let nearest = Infinity, ref;
    for (const edge of edges) {
      edge.distance = distance2(edge, x, z);
      if (edge.distance < nearest) { nearest = edge.distance; ref = edge; }
    }
    // Use the point closest to the block centre as a reference. The
    // difference of squared distances to two points is affine. Over this
    // block it can drop by at most (tile - 1) times their L1 separation,
    // which is largest at an endpoint of the candidate segment.
    const t = Math.max(0, Math.min(1, ((x - ref.x) * ref.dx + (z - ref.z) * ref.dz) * ref.inv));
    const px = ref.x + ref.dx * t, pz = ref.z + ref.dz * t;
    for (const edge of edges) {
      const ax = edge.x - px, az = edge.z - pz;
      const bound = Math.max(Math.abs(ax) + Math.abs(az), Math.abs(ax + edge.dx) + Math.abs(az + edge.dz));
      if (edge.distance - nearest > (tile - 1) * bound) continue;
      for (let row = j; row < endZ; row++) for (let col = i; col < endX; col++) {
        const k = row * size + col;
        dist[k] = Math.min(dist[k], distance2(edge, col, row));
      }
    }
  }
  for (let k = 0; k < dist.length; k++) dist[k] = Math.sqrt(dist[k]) * (inside[k] ? -cell : cell);
  // Sobel smooths facet-to-facet changes without moving the zero contour.
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const k = j * size + i, l = i ? k - 1 : k, r = i + 1 < size ? k + 1 : k;
    const u = j ? -size : 0, d = j + 1 < size ? size : 0;
    const dx = dist[r + u] + 2 * dist[r] + dist[r + d] - dist[l + u] - 2 * dist[l] - dist[l + d];
    const dz = dist[l + d] + 2 * dist[k + d] + dist[r + d] - dist[l + u] - 2 * dist[k + u] - dist[r + u];
    const len = Math.sqrt(dx * dx + dz * dz);
    field[4 * k] = len ? dx / len : 1;
    field[4 * k + 1] = len ? dz / len : 0;
    field[4 * k + 2] = dist[k];
  }
}

export function bakeRockField({ positions: base, indices: faces, meshes, models, spots, heroRock, size = 256 }) {
  const stride = size * size * 4, out = new Float32Array(stride * 2);
  const vertices = new Float64Array(meshes ? meshes.reduce((n, m) => Math.max(n, m.positions.length), 0) : base.length);
  const scale = size / EXTENT, offset = (size - 1) * .5;
  const tiles = [[heroRock.x, heroRock.z, ...bearings[0]], [0, 144, ...bearings[1]]];
  for (const [layer, [cx, cz, fx, fz]] of tiles.entries()) {
    const field = out.subarray(layer * stride, (layer + 1) * stride);
    const inside = new Uint8Array(size * size), rocks = [];
    const length = Math.hypot(fx, fz);
    for (let s = 0; s < spots.length; s++) {
      const positions = meshes ? meshes[s].positions : base;
      const indices = meshes ? meshes[s].indices : faces;
      const m = (s + 1) * 16;
      let xmin = Infinity, zmin = Infinity, xmax = -Infinity, zmax = -Infinity;
      // World Y remains in metres. The two other axes are in texel centres.
      for (let k = 0; k < positions.length; k += 3) {
        const x = positions[k], y = positions[k + 1], z = positions[k + 2];
        const tx = models[m] * x + models[m + 4] * y + models[m + 8] * z + models[m + 12];
        const tz = models[m + 2] * x + models[m + 6] * y + models[m + 10] * z + models[m + 14];
        vertices[k] = (tx - cx) * scale + offset;
        vertices[k + 1] = models[m + 1] * x + models[m + 5] * y + models[m + 9] * z + models[m + 13];
        vertices[k + 2] = (tz - cz) * scale + offset;
        xmin = Math.min(xmin, vertices[k]); xmax = Math.max(xmax, vertices[k]);
        zmin = Math.min(zmin, vertices[k + 2]); zmax = Math.max(zmax, vertices[k + 2]);
      }
      if (xmin > size - .5 || zmin > size - .5 || xmax < -.5 || zmax < -.5) continue;
      const contour = section(vertices, indices);
      if (!contour.length) continue;
      rocks.push({ edges: contour, xmin, xmax, zmin, zmax });
      rasterize(contour, size, inside, field, fx / length, fz / length);
    }
    const edges = exposedEdges(rocks);
    if (edges.length) writeDistances(edges, size, inside, field);
    else for (let k = 2; k < stride; k += 4) field[k] = EXTENT;
  }
  return out;
}

// Fast sweeping solution of |grad T| = 1 with a plane wave on the two
// incoming edges. An occupied cell cannot transmit a crest to its neighbour.
// Subtracting the unobstructed arrival leaves just the detour in metres.
function detour(field, size, [vx, vz]) {
  const inv = 1 / Math.hypot(vx, vz), fx = vx * inv, fz = vz * inv;
  const startX = vx < 0 ? size - 1 : 0, startZ = vz < 0 ? size - 1 : 0;
  const cost = new Float32Array(size * size).fill(Infinity);
  for (let z = 0; z < size; z++) for (let x = 0; x < size; x++) {
    const k = z * size + x;
    if ((x === startX || z === startZ) && field[k * 4 + 2] >= 0) cost[k] = fx * x + fz * z;
  }
  // Sweep first with the swell. Reversing the order on both axes allows
  // propagation around the back of concave rocks and into narrow channels.
  for (let pass = 0; pass < 12; pass++) {
    const dx = (pass & 1 ? -1 : 1) * Math.sign(vx);
    const dz = (pass & 2 ? -1 : 1) * Math.sign(vz);
    let changed = false;
    for (let z = dz < 0 ? size - 1 : 0; z >= 0 && z < size; z += dz) {
      for (let x = dx < 0 ? size - 1 : 0; x >= 0 && x < size; x += dx) {
        const k = z * size + x;
        if (field[k * 4 + 2] < 0 || x === startX || z === startZ) continue;
        const a = Math.min(x ? cost[k - 1] : Infinity, x + 1 < size ? cost[k + 1] : Infinity);
        const b = Math.min(z ? cost[k - size] : Infinity, z + 1 < size ? cost[k + size] : Infinity);
        const d = Math.abs(a - b);
        const step = d < 1 ? 0.5 * (a + b + Math.sqrt(2 - d * d)) : Math.min(a, b) + 1;
        if (step + 1e-5 < cost[k]) { cost[k] = step; changed = true; }
      }
    }
    if (pass >= 3 && !changed) break;
  }
  for (let k = 0; k < cost.length; k++) {
    const excess = (cost[k] - fx * (k % size) - fz * Math.floor(k / size)) * EXTENT / size;
    cost[k] = Number.isFinite(excess) ? Math.min(6, Math.max(0, excess - 0.001)) : 0;
  }
  return cost;
}

// The metre-accurate SDF stays sharp. Smooth the normal and shelter over
// the footprint of a breaker. Do not renormalize cancelling vectors where
// two faces compete, as doing so flips the flow between adjacent vertices.
export function bakeWavePaths(raw, size = 256, layers = 4) {
  const stride = 4 * size * size;
  if (layers < 4 || !Number.isInteger(layers)) throw new RangeError('Wave paths require four array layers');
  // The caller can reserve additional layers for static shading fields,
  // avoiding a second multi-megabyte backing store and copy at startup.
  const result = new Float32Array(layers * stride);
  const kernel = [1, 4, 6, 4, 1];
  for (let layer = 0; layer < 2; layer++) {
    const offset = layer * stride;
    const field = raw.subarray(offset, offset + stride);
    const delay = detour(field, size, bearings[layer]);
    for (let z = 0; z < size; z++) for (let x = 0; x < size; x++) {
      const k = 4 * (z * size + x);
      let nx = 0, nz = 0, lee = 0, lag = 0, sea = 0;
      for (let j = -2; j <= 2; j++) {
        const row = Math.max(0, Math.min(size - 1, z + j)) * size;
        for (let i = -2; i <= 2; i++) {
          const p = row + Math.max(0, Math.min(size - 1, x + i));
          const w = kernel[i + 2] * kernel[j + 2] / 256;
          nx += field[p * 4] * w;
          nz += field[p * 4 + 1] * w;
          lee += field[p * 4 + 3] * w;
          if (field[p * 4 + 2] >= 0) { lag += delay[p] * w; sea += w; }
        }
      }
      result[offset + k] = nx;
      result[offset + k + 1] = nz;
      result[offset + k + 2] = field[k + 2];
      result[offset + k + 3] = lee;
      result[offset + 2 * stride + k] = lag / Math.max(sea, 0.06);
    }
    // The spatial derivative of the excess path rotates the local wave
    // front. A wider stencil avoids a cusp where the two paths rejoin.
    // Never take a derivative through a solid facing the opposite shore.
    const path = offset + 2 * stride;
    for (let z = 2; z < size - 2; z++) for (let x = 2; x < size - 2; x++) {
      const k = 4 * (z * size + x);
      if (field[k + 2] < 0) continue;
      for (let axis = 1; axis <= 2; axis++) {
        const step = axis === 1 ? 8 : 8 * size;
        const a = field[k - step + 2] < 0 ? k : k - step;
        const b = field[k + step + 2] < 0 ? k : k + step;
        if (a === b) continue;
        const slope = (result[path + b] - result[path + a]) * (size / EXTENT) * step / (2 * (b - a));
        result[path + k + axis] = Math.max(-1, Math.min(1, slope));
      }
    }
  }
  return result;
}
