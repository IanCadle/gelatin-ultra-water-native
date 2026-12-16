// Pure procedural ocean floater meshes (crate, barrel, buoy, boat):
// Zero Three.js dependencies; produces non-indexed Float32Array positions/normals/colors
// + exact volume, COM, size, and buoyancy sub-cell sample points.

export const FLOATER_KINDS = ['crate', 'barrel', 'buoy', 'boat'];

function srgbToLin(c) {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function col(hex, k = 1) {
  return [
    srgbToLin(((hex >> 16) & 255) / 255) * k,
    srgbToLin(((hex >> 8) & 255) / 255) * k,
    srgbToLin((hex & 255) / 255) * k,
  ];
}

function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Merge an array of `{ positions, normals, colors }` non-indexed triangle parts into one flat mesh. */
function mergeParts(parts) {
  let totalVerts = 0;
  for (const p of parts) totalVerts += p.positions.length / 3;
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  let off = 0;
  for (const p of parts) {
    positions.set(p.positions, off);
    normals.set(p.normals, off);
    colors.set(p.colors, off);
    off += p.positions.length;
  }
  return { positions, normals, colors };
}

function translatePart(part, tx, ty, tz) {
  const p = part.positions;
  for (let i = 0; i < p.length; i += 3) { p[i] += tx; p[i + 1] += ty; p[i + 2] += tz; }
  return part;
}

function rotateZ90Part(part) {
  const p = part.positions, n = part.normals;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1]; p[i] = -y; p[i + 1] = x;
    const nx = n[i], ny = n[i + 1]; n[i] = -ny; n[i + 1] = nx;
  }
  return part;
}

/** Non-indexed solid axis-aligned box centered at (cx, cy, cz) with flat face normals & uniform linear RGB color. */
function makeBoxPart(w, h, d, cx, cy, cz, c) {
  const hx = w * 0.5, hy = h * 0.5, hz = d * 0.5;
  const faces = [
    { n: [1, 0, 0], q: [[hx, -hy, hz], [hx, -hy, -hz], [hx, hy, -hz], [hx, hy, hz]] },
    { n: [-1, 0, 0], q: [[-hx, -hy, -hz], [-hx, -hy, hz], [-hx, hy, hz], [-hx, hy, -hz]] },
    { n: [0, 1, 0], q: [[-hx, hy, hz], [hx, hy, hz], [hx, hy, -hz], [-hx, hy, -hz]] },
    { n: [0, -1, 0], q: [[-hx, -hy, -hz], [hx, -hy, -hz], [hx, -hy, hz], [-hx, -hy, hz]] },
    { n: [0, 0, 1], q: [[-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz]] },
    { n: [0, 0, -1], q: [[hx, -hy, -hz], [-hx, -hy, -hz], [-hx, hy, -hz], [hx, hy, -hz]] },
  ];
  const positions = new Float32Array(36 * 3);
  const normals = new Float32Array(36 * 3);
  const colors = new Float32Array(36 * 3);
  const order = [0, 1, 2, 0, 2, 3];
  let o = 0;
  for (const f of faces) {
    for (const k of order) {
      const v = f.q[k];
      positions[o] = v[0] + cx; positions[o + 1] = v[1] + cy; positions[o + 2] = v[2] + cz;
      normals[o] = f.n[0]; normals[o + 1] = f.n[1]; normals[o + 2] = f.n[2];
      colors[o] = c[0]; colors[o + 1] = c[1]; colors[o + 2] = c[2];
      o += 3;
    }
  }
  return { positions, normals, colors };
}

/** Non-indexed lathe surface of revolution around +Y for profile `pts = [[r, y], ...]`, with per-(seg, i) color. */
function makeLathePart(pts, segs, colorFn) {
  const m = pts.length;
  const gridP = new Float32Array((segs + 1) * m * 3);
  const gridN = new Float32Array((segs + 1) * m * 3);

  // Tangent-derived smooth profile normals
  const profN = pts.map((_, i) => {
    const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(m - 1, i + 1)];
    const dr = next[0] - prev[0], dy = next[1] - prev[1];
    const len = Math.hypot(dr, dy) || 1;
    return [dy / len, -dr / len]; // outward radial, vertical
  });

  for (let s = 0; s <= segs; s++) {
    const phi = (s / segs) * Math.PI * 2;
    const sp = Math.sin(phi), cp = Math.cos(phi);
    for (let i = 0; i < m; i++) {
      const [r, y] = pts[i];
      const [nr, ny] = profN[i];
      const o = (s * m + i) * 3;
      gridP[o] = r * sp; gridP[o + 1] = y; gridP[o + 2] = r * cp;
      gridN[o] = nr * sp; gridN[o + 1] = ny; gridN[o + 2] = nr * cp;
    }
  }

  const tris = segs * (m - 1) * 2;
  const positions = new Float32Array(tris * 9);
  const normals = new Float32Array(tris * 9);
  const colors = new Float32Array(tris * 9);
  let o = 0;
  const pushV = (s, i) => {
    const g = (s * m + i) * 3;
    positions[o] = gridP[g]; positions[o + 1] = gridP[g + 1]; positions[o + 2] = gridP[g + 2];
    normals[o] = gridN[g]; normals[o + 1] = gridN[g + 1]; normals[o + 2] = gridN[g + 2];
    const c = colorFn(s % segs, i, pts[i][1]);
    colors[o] = c[0]; colors[o + 1] = c[1]; colors[o + 2] = c[2];
    o += 3;
  };
  for (let s = 0; s < segs; s++) {
    for (let i = 0; i < m - 1; i++) {
      pushV(s, i); pushV(s + 1, i); pushV(s + 1, i + 1);
      pushV(s, i); pushV(s + 1, i + 1); pushV(s, i + 1);
    }
  }
  return { positions, normals, colors };
}

/** Non-indexed disc cap normal along +X (`sign = +1`) or -X (`sign = -1`) at `x = cx`. */
function makeEndCapX(radius, segs, cx, sign, centerCol, rimCol) {
  const positions = new Float32Array(segs * 9);
  const normals = new Float32Array(segs * 9);
  const colors = new Float32Array(segs * 9);
  let o = 0;
  const push = (y, z, c) => {
    positions[o] = cx; positions[o + 1] = y; positions[o + 2] = z;
    normals[o] = sign; normals[o + 1] = 0; normals[o + 2] = 0;
    colors[o] = c[0]; colors[o + 1] = c[1]; colors[o + 2] = c[2];
    o += 3;
  };
  for (let s = 0; s < segs; s++) {
    const a0 = (s / segs) * Math.PI * 2, a1 = ((s + 1) / segs) * Math.PI * 2;
    const y0 = Math.cos(a0) * radius, z0 = Math.sin(a0) * radius;
    const y1 = Math.cos(a1) * radius, z1 = Math.sin(a1) * radius;
    push(0, 0, centerCol);
    if (sign > 0) { push(y1, z1, rimCol); push(y0, z0, rimCol); }
    else { push(y0, z0, rimCol); push(y1, z1, rimCol); }
  }
  return { positions, normals, colors };
}

/** Non-indexed vertical cylinder/cone along Y centered at (cx, cy, cz). */
function makeCylinderPart(rTop, rBot, h, segs, cx, cy, cz, c) {
  const pts = [
    [0, -h * 0.5],
    [rBot, -h * 0.5],
    [rTop, h * 0.5],
    [0, h * 0.5],
  ];
  return translatePart(makeLathePart(pts, segs, () => c), cx, cy, cz);
}

function latheVolume(pts) {
  let v = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    v += Math.PI * Math.abs(b[1] - a[1]) * (a[0] * a[0] + a[0] * b[0] + b[0] * b[0]) / 3;
  }
  return v;
}

function solidVolCentroidX(positions) {
  let vol = 0, cx = 0;
  for (let i = 0; i < positions.length; i += 9) {
    const ax = positions[i], ay = positions[i + 1], az = positions[i + 2];
    const bx = positions[i + 3], by = positions[i + 4], bz = positions[i + 5];
    const ex = positions[i + 6], ey = positions[i + 7], ez = positions[i + 8];
    const crx = by * ez - bz * ey;
    const cry = bz * ex - bx * ez;
    const crz = bx * ey - by * ex;
    const dv = (ax * crx + ay * cry + az * crz) / 6;
    vol += dv;
    cx += dv * (ax + bx + ex) / 4;
  }
  return { vol: Math.abs(vol), cx: vol !== 0 ? cx / vol : 0 };
}

function buildCrate() {
  const rnd = rng(11), S = 0.9, h = S / 2, T = 0.09, o = h - T / 2;
  const inner = S - 2 * T, N = 5, pw = inner / N;
  const parts = [makeBoxPart(0.84, 0.84, 0.84, 0, 0, 0, col(0x2e2117))];
  for (let a = 0; a < 3; a++) for (const p of [-1, 1]) for (const q of [-1, 1]) {
    const d = [T, T, T], c = [0, 0, 0];
    d[a] = S; c[(a + 1) % 3] = p * o; c[(a + 2) % 3] = q * o;
    parts.push(makeBoxPart(d[0], d[1], d[2], c[0], c[1], c[2], col(0x6e4d2f, 0.9 + 0.2 * rnd())));
  }
  for (let n = 0; n < 3; n++) for (const s of [-1, 1]) {
    const run = (n + 1) % 3, stack = (n + 2) % 3;
    for (let i = 0; i < N; i++) {
      const d = [0, 0, 0], c = [0, 0, 0];
      d[n] = 0.04; d[run] = inner + 0.06; d[stack] = pw - 0.008;
      c[n] = s * (h - 0.04); c[stack] = (i + 0.5 - N / 2) * pw;
      parts.push(makeBoxPart(d[0], d[1], d[2], c[0], c[1], c[2], col(0xa87b4b, 0.85 + 0.3 * rnd())));
    }
  }
  const q = S / 4, samples = [];
  for (const x of [-q, q]) for (const y of [-q, q]) for (const z of [-q, q]) samples.push([x, y, z]);
  return { mesh: mergeParts(parts), rough: 0.85, metal: 0, volume: S ** 3, density: 550, samples, cellHeight: S / 2 };
}

function buildBarrel() {
  const L = 0.95, Rm = 0.32, Re = 0.27, hoop = 0.012, SEG = 24;
  const bands = [[-0.44, -0.375], [-0.22, -0.17], [-0.035, 0.035], [0.17, 0.22], [0.375, 0.44]];
  const inHoop = (y) => bands.some(([a, b]) => y > a && y < b);
  const ys = [];
  for (let i = 0; i <= 40; i++) ys.push(-L / 2 + (L * i) / 40);
  for (const [a, b] of bands) ys.push(a - 0.0015, a + 0.0015, b - 0.0015, b + 0.0015);
  ys.sort((a, b) => a - b);
  const pts = ys.map((y) => [Re + (Rm - Re) * (1 - ((2 * y) / L) ** 2) + (inHoop(y) ? hoop : 0), y]);

  const rnd = rng(5), stave = Array.from({ length: SEG }, () => 0.85 + 0.3 * rnd());
  const paintRed = col(0x8d3b2d), steel = col(0x2a2d32);
  const body = rotateZ90Part(makeLathePart(pts, SEG, (s, _i, y) => {
    if (inHoop(y)) return steel;
    const k = stave[s];
    return [paintRed[0] * k, paintRed[1] * k, paintRed[2] * k];
  }));
  const head0 = col(0x9c7248), head1 = col(0x6f4e2f);
  const caps = [-1, 1].map((s) => makeEndCapX(Re, SEG, (s * L) / 2, s, head0, head1));
  const samples = [];
  for (const x of [-3 * L / 8, -L / 8, L / 8, 3 * L / 8]) for (const y of [-0.14, 0.14]) samples.push([x, y, 0]);
  return { mesh: mergeParts([body, ...caps]), rough: 0.7, metal: 0.1, volume: latheVolume(pts), density: 420, samples, cellHeight: Rm };
}

function buildBuoy() {
  const R = 0.5, rb = 0.1, off = 0.06, band = 0.11;
  const y0 = Math.sqrt(R * R - rb * rb), th0 = Math.asin(y0 / R);
  const ys = [];
  for (let i = 0; i <= 40; i++) ys.push(R * Math.sin(-th0 + (2 * th0 * i) / 40));
  for (const e of [-band, band]) ys.push(e - 0.003, e + 0.003);
  ys.sort((a, b) => a - b);
  const pts = [
    [0, -0.8], [rb, -0.8],
    ...ys.map((y) => [Math.sqrt(Math.max(0, R * R - y * y)), y]),
    [rb, 0.56], [0, 0.56],
  ];
  const red = col(0xc42a1e), white = col(0xe8e4d8), dark = col(0x2a2d32);
  const floatBody = makeLathePart(pts, 28, (_s, _i, y) => (y < -y0 + 1e-4 || y > y0 - 1e-4 ? dark : Math.abs(y) <= band ? white : red));
  const parts = [
    floatBody,
    makeCylinderPart(0.022, 0.028, 0.45, 8, 0, 0.775, 0, col(0x7b8087)),
    makeCylinderPart(0.1, 0.1, 0.016, 12, 0, 1.0, 0, dark),
    makeCylinderPart(0.001, 0.1, 0.15, 12, 0, 1.225, 0, red),
  ];
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    parts.push(makeCylinderPart(0.008, 0.008, 0.15, 4, 0.085 * Math.cos(a), 1.083, 0.085 * Math.sin(a), dark));
  }
  for (const p of parts) translatePart(p, 0, off, 0);
  const k = 0.19, samples = [];
  for (const x of [-k, k]) for (const y of [-k, k]) for (const z of [-k, k]) samples.push([x, off + y, z]);
  return { mesh: mergeParts(parts), rough: 0.45, metal: 0.05, volume: latheVolume(pts), density: 300, samples, cellHeight: R };
}

function buildBoat() {
  const L = 3.6, HW = 0.65, SX = 24, SY = 5, SZ = 8;
  const hull = (u, v, w) => {
    const t = u + 0.5, zn = Math.abs(2 * w), vv = v + 0.5;
    const f = t < 0.4 ? 0.62 + 0.38 * Math.sin((t / 0.4) * Math.PI / 2) : Math.max(0.02, 1 - ((t - 0.4) / 0.6) ** 1.8);
    const sb = Math.max(0, (t - 0.3) / 0.7), ss = Math.max(0, (0.3 - t) / 0.3);
    const top = 0.4 + 0.22 * sb * sb + 0.05 * ss * ss;
    const keel = -0.2 + 0.2 * Math.max(0, (t - 0.5) / 0.5) ** 1.6 + 0.05 * (1 - t) ** 2;
    const bot = keel + 0.2 * (zn ** 1.5);
    return [u * L, bot + (top - bot) * vv, 2 * w * HW * f * (0.8 + 0.2 * vv)];
  };

  const rnd = rng(3);
  const under = col(0x1c3e44), stripe = col(0x2a8f8c), white = col(0xe9e6dc), trim = col(0x4a3020);
  const rows = [under, under, stripe, white, trim];
  const planks = Array.from({ length: SZ }, (_, k) => (k === 0 || k === SZ - 1 ? trim : col(0xb08655, 0.9 + 0.2 * rnd())));

  const posList = [], nrmList = [], colList = [];

  // Build 6 subdivided faces of unit cube [-0.5, 0.5]^3 mapped through hull(u,v,w) with smooth per-face welded
  // vertex normals matching Three.js BoxGeometry.computeVertexNormals() before toNonIndexed() (crisp face seams).
  const addPlane = (faceIdx, nU, nV, mapFn) => {
    const stride = nU + 1;
    const vCount = (nU + 1) * (nV + 1);
    const origPts = new Array(vCount);
    const hullPts = new Array(vCount);
    const accNrm = new Float32Array(vCount * 3);
    for (let j = 0; j <= nV; j++) {
      const vf = j / nV - 0.5;
      for (let i = 0; i <= nU; i++) {
        const k = j * stride + i;
        const p = mapFn(i / nU - 0.5, vf);
        origPts[k] = p;
        hullPts[k] = hull(p[0], p[1], p[2]);
      }
    }
    const accumTri = (ia, ib, ic) => {
      const a = hullPts[ia], b = hullPts[ib], c = hullPts[ic];
      const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
      const acx = c[0] - a[0], acy = c[1] - a[1], acz = c[2] - a[2];
      const nx = aby * acz - abz * acy;
      const ny = abz * acx - abx * acz;
      const nz = abx * acy - aby * acx;
      for (const idx of [ia, ib, ic]) {
        accNrm[idx * 3] += nx;
        accNrm[idx * 3 + 1] += ny;
        accNrm[idx * 3 + 2] += nz;
      }
    };
    for (let j = 0; j < nV; j++) {
      for (let i = 0; i < nU; i++) {
        const k00 = j * stride + i, k10 = k00 + 1, k01 = k00 + stride, k11 = k01 + 1;
        accumTri(k00, k10, k11);
        accumTri(k00, k11, k01);
      }
    }
    for (let k = 0; k < vCount; k++) {
      const o = k * 3;
      const len = Math.hypot(accNrm[o], accNrm[o + 1], accNrm[o + 2]) || 1;
      accNrm[o] /= len; accNrm[o + 1] /= len; accNrm[o + 2] /= len;
    }
    const pickColor = (a, b, c) => {
      const avgV = (a[1] + b[1] + c[1]) / 3 + 0.5;
      const avgW = (a[2] + b[2] + c[2]) / 3 + 0.5;
      if (faceIdx === 3) return under;
      if (faceIdx === 2) return planks[Math.min(SZ - 1, Math.max(0, Math.floor(avgW * SZ)))];
      return rows[Math.min(SY - 1, Math.max(0, Math.floor(avgV * SY)))];
    };
    const emitTri = (ia, ib, ic) => {
      const color = pickColor(origPts[ia], origPts[ib], origPts[ic]);
      for (const idx of [ia, ib, ic]) {
        const hp = hullPts[idx];
        posList.push(hp[0], hp[1], hp[2]);
        nrmList.push(accNrm[idx * 3], accNrm[idx * 3 + 1], accNrm[idx * 3 + 2]);
        colList.push(color[0], color[1], color[2]);
      }
    };
    for (let j = 0; j < nV; j++) {
      for (let i = 0; i < nU; i++) {
        const k00 = j * stride + i, k10 = k00 + 1, k01 = k00 + stride, k11 = k01 + 1;
        emitTri(k00, k10, k11);
        emitTri(k00, k11, k01);
      }
    }
  };
  // +X (bow), -X (transom), +Y (deck), -Y (bottom), +Z (starboard), -Z (port)
  addPlane(0, SZ, SY, (s, t) => [0.5, t, -s]);
  addPlane(1, SZ, SY, (s, t) => [-0.5, t, s]);
  addPlane(2, SX, SZ, (s, t) => [s, 0.5, -t]);
  addPlane(3, SX, SZ, (s, t) => [s, -0.5, t]);
  addPlane(4, SX, SY, (s, t) => [s, t, 0.5]);
  addPlane(5, SX, SY, (s, t) => [-s, t, -0.5]);

  const hullPos = new Float32Array(posList);
  const hullPart = { positions: hullPos, normals: new Float32Array(nrmList), colors: new Float32Array(colList) };
  const { vol, cx } = solidVolCentroidX(hullPos);

  const parts = [hullPart];
  for (const u of [-0.1, 0.12]) {
    const p = hull(u, 0.5, 0.5);
    parts.push(makeBoxPart(0.26, 0.045, p[2] * 2 * 0.76, p[0], p[1] + 0.0125, 0, col(0xb58a58)));
  }
  const merged = translatePart(mergeParts(parts), -cx, 0, 0);
  const samples = [];
  for (let i = 0; i < 4; i++) for (const v of [-0.25, 0.25]) for (const w of [-0.25, 0.25]) {
    const pt = hull((i + 0.5) / 4 - 0.5, v, w);
    samples.push([pt[0] - cx, pt[1], pt[2]]);
  }
  return { mesh: merged, rough: 0.55, metal: 0, volume: vol, density: 280, samples, cellHeight: 0.3 };
}

const BUILDERS = { crate: buildCrate, barrel: buildBarrel, buoy: buildBuoy, boat: buildBoat };
const CACHE = new Map();

/** Build (cached) procedural floater geometry + buoyancy metadata. */
export function getFloaterTemplate(kind) {
  let tpl = CACHE.get(kind);
  if (tpl) return tpl;
  const fn = BUILDERS[kind];
  if (!fn) throw new Error(`unknown floater kind: ${kind}`);
  const built = fn();
  const p = built.mesh.positions;
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    if (p[i] < minX) minX = p[i]; if (p[i] > maxX) maxX = p[i];
    if (p[i + 1] < minY) minY = p[i + 1]; if (p[i + 1] > maxY) maxY = p[i + 1];
    if (p[i + 2] < minZ) minZ = p[i + 2]; if (p[i + 2] > maxZ) maxZ = p[i + 2];
  }
  const size = [maxX - minX, maxY - minY, maxZ - minZ];
  tpl = { kind, ...built, size };
  CACHE.set(kind, tpl);
  return tpl;
}
