// Offline / A-B trial only. Subdivide the baked, unindexed jet ski before
// tagging fabric. Positions use cubic point-normal triangles, normals use
// quadratic interpolation and colour (including contact AO) stays affine.
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const zero = [0, 0, 0];

function patchGrid(n) {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError('Expected a positive segment count');
  const weights = [], triangles = [];
  for (let row = 0; row <= n; row++) {
    const stride = n + 1 - row;
    for (let col = 0; col < stride; col++) {
      const i = weights.length;
      weights.push([(n - row - col) / n, col / n, row / n]);
      if (col + 1 < stride) triangles.push(i, i + 1, i + stride);
      if (col + 2 < stride) triangles.push(i + 1, i + stride + 1, i + stride);
    }
  }
  return { weights, triangles };
}

// Tie positions across UV/colour seams by sharing both directional tangent
// corrections. If either end is creased the common edge remains straight.
// The normal and colour are always evaluated on the original face's side.
function patchEdges(mesh) {
  const { positions: p, normals: n } = mesh;
  const points = new Map(), edges = new Map(), patches = [];
  const count = p.length / 3;
  const ids = new Uint32Array(count);
  for (let v = 0, k = 0; v < count; v++, k += 3) {
    const key = p[k] + ',' + p[k + 1] + ',' + p[k + 2];
    if (!points.has(key)) points.set(key, points.size);
    ids[v] = points.get(key);
  }
  function edge(f, from, to) {
    const reversed = ids[from] > ids[to];
    const a = reversed ? to : from, b = reversed ? from : to;
    const key = ids[a] * count + ids[b];
    const na = n.subarray(a * 3, a * 3 + 3), nb = n.subarray(b * 3, b * 3 + 3);
    let record = edges.get(key);
    if (!record) {
      const diff = sub(p.subarray(b * 3, b * 3 + 3), p.subarray(a * 3, a * 3 + 3));
      const u = -dot(diff, na), v = dot(diff, nb);
      const sum = [na[0] + nb[0], na[1] + nb[1], na[2] + nb[2]];
      const slope = 2 * dot(diff, sum) / dot(diff, diff);
      const half = sum.map((t, i) => t - slope * diff[i]);
      const scale = 2 / Math.hypot(...half);
      record = {
        na, nb, faces: [], linear: false,
        ab: [u * na[0], u * na[1], u * na[2]],
        ba: [v * nb[0], v * nb[1], v * nb[2]],
        normal: half.map((t, i) => scale * t - sum[i]),
      };
      edges.set(key, record);
    } else if (dot(record.na, na) < .999999 || dot(record.nb, nb) < .999999) {
      record.linear = true;
    }
    record.faces.push(f);
    return { record, ab: reversed ? record.ba : record.ab, ba: reversed ? record.ab : record.ba };
  }
  for (let f = 0, v = 0; v < count; f++, v += 3) {
    patches.push([edge(f, v, v + 1), edge(f, v + 1, v + 2), edge(f, v + 2, v)]);
  }
  return patches;
}

function evaluate(grid, patch, input, output, src, start) {
  const { positions: p, normals: n, colors: c } = input;
  const { positions: q, normals: m, colors: d } = output;
  const [A, B, C] = patch;
  const ab = A.record.linear ? zero : A.ab, ba = A.record.linear ? zero : A.ba;
  const bc = B.record.linear ? zero : B.ab, cb = B.record.linear ? zero : B.ba;
  const ca = C.record.linear ? zero : C.ab, ac = C.record.linear ? zero : C.ba;
  const nab = A.record.linear ? zero : A.record.normal;
  const nbc = B.record.linear ? zero : B.record.normal;
  const nca = C.record.linear ? zero : C.record.normal;
  let k = 3 * start;
  for (const [u, v, w] of grid.weights) {
    // Relative to the linear triangle, each cubic edge correction enters
    // its directional Bernstein term plus half the uvw centre term.
    const uv = u * v, vw = v * w, wu = w * u, h = .5 * uv * w;
    const a = uv * u + h, b = uv * v + h, e = vw * v + h, f = vw * w + h;
    const g = wu * w + h, l = wu * u + h;
    for (let j = 0; j < 3; j++) {
      const s = src + j;
      q[k+j] = u * p[s] + v * p[s+3] + w * p[s+6] +
        (a * ab[j] + b * ba[j]) + (e * bc[j] + f * cb[j]) + (g * ca[j] + l * ac[j]);
      m[k+j] = u * n[s] + v * n[s+3] + w * n[s+6] + uv * nab[j] + vw * nbc[j] + wu * nca[j];
      d[k+j] = u * c[s] + v * c[s+3] + w * c[s+6];
    }
    const inv = 1 / Math.sqrt(m[k] ** 2 + m[k+1] ** 2 + m[k+2] ** 2);
    m[k] *= inv; m[k+1] *= inv; m[k+2] *= inv;
    k += 3;
  }
}

function validPatch({ positions: p, normals: n }, { triangles }, start) {
  for (let i = 0; i < triangles.length; i += 3) {
    const a = 3 * (start + triangles[i]), b = 3 * (start + triangles[i+1]), c = 3 * (start + triangles[i+2]);
    const bx = p[b] - p[a], by = p[b+1] - p[a+1], bz = p[b+2] - p[a+2];
    const cx = p[c] - p[a], cy = p[c+1] - p[a+1], cz = p[c+2] - p[a+2];
    const x = by * cz - bz * cy, y = bz * cx - bx * cz, z = bx * cy - by * cx;
    for (let j = i; j < i + 3; j++) {
      const v = 3 * (start + triangles[j]);
      if (!(x * n[v] + y * n[v+1] + z * n[v+2] > 0)) return false;
    }
  }
  return true;
}

export function refineJetSki(mesh, segments, riderSegments = segments, indexed = true) {
  const { riderVertex, helmetVertex, positions } = mesh;
  if (!Number.isInteger(riderVertex / 3) || !Number.isInteger(helmetVertex / 3) ||
      mesh.indices || positions.length % 9 !== 0) throw new Error('Expected the baked, unindexed jet ski');
  if (segments === 1 && riderSegments === 1) {
    return indexed ? { ...mesh, indices: Uint32Array.from({length: positions.length / 3}, (_, i) => i) } : mesh;
  }
  const body = patchGrid(segments), rider = segments === riderSegments ? body : patchGrid(riderSegments);
  const split = riderVertex / 3, total = positions.length / 9;
  const grid = f => f < split ? body : rider;
  const base = f => Math.min(f, split) * body.weights.length + Math.max(0, f - split) * rider.weights.length;
  const first = f => Math.min(f, split) * body.triangles.length + Math.max(0, f - split) * rider.triangles.length;
  const indices = new Uint32Array(first(total));
  const out = { ...mesh, indices, riderVertex: base(split), helmetVertex: base(helmetVertex / 3) };
  for (const field of ['positions', 'colors', 'normals']) out[field] = new Float32Array(3 * base(total));
  for (let f = 0; f < total; f++) {
    const start = base(f), offset = first(f), { triangles } = grid(f);
    for (let k = 0; k < triangles.length; k++) indices[offset + k] = start + triangles[k];
  }
  // A thin panel next to a strong crease can fold. Suppress the offending
  // handles on both sides and re-evaluate only the affected neighbours.
  const patches = patchEdges(mesh);
  const pending = new Set(patches.keys());
  for (const f of pending) {
    pending.delete(f);
    evaluate(grid(f), patches[f], mesh, out, f * 9, base(f));
    if (validPatch(out, grid(f), base(f))) continue;
    for (const { record } of patches[f]) {
      if (record.linear) continue;
      record.linear = true;
      for (const peer of record.faces) pending.add(peer);
    }
    if (!pending.has(f)) throw new Error('Invalid linear jet ski patch ' + f);
  }
  if (indexed) return out;
  const expanded = { ...mesh, riderVertex: first(split), helmetVertex: first(helmetVertex / 3) };
  for (const field of ['positions', 'colors', 'normals']) {
    const data = expanded[field] = new Float32Array(3 * indices.length);
    for (let i = 0, k = 0; i < indices.length; i++, k += 3) {
      const v = 3 * indices[i];
      data[k] = out[field][v]; data[k+1] = out[field][v+1]; data[k+2] = out[field][v+2];
    }
  }
  return expanded;
}
