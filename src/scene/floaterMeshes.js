// Pure procedural ocean floater meshes (crate, barrel, buoy, jetski):
// Produces Float32Array positions/normals/colors, optional render indices
// + displacement, dimensions and buoyancy sample points.
import { buildJetSki } from './jetSkiMesh.js';
import { refineJetSki } from '../../scripts/jet-ski-detail.mjs';

export const FLOATER_KINDS = ['crate', 'barrel', 'buoy', 'jetski'];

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
    // The edge of a flat end cap is a crease. Its radius must not
    // tilt the shading normal of the adjoining cylinder towards the axis.
    const prev = pts[i - 1]?.[0] ? pts[i - 1] : pts[i];
    const next = pts[i + 1]?.[0] ? pts[i + 1] : pts[i];
    const dr = next[0] - prev[0], dy = next[1] - prev[1];
    const len = Math.hypot(dr, dy) || 1;
    return [dy / len, -dr / len]; // outward radial, vertical
  });

  for (let s = 0; s <= segs; s++) {
    const phi = ((s % segs) / segs) * Math.PI * 2;
    const sp = Math.sin(phi), cp = Math.cos(phi);
    for (let i = 0; i < m; i++) {
      const [r, y] = pts[i];
      const [nr, ny] = profN[i];
      const o = (s * m + i) * 3;
      gridP[o] = r * sp; gridP[o + 1] = y; gridP[o + 2] = r * cp;
      gridN[o] = nr * sp; gridN[o + 1] = ny; gridN[o + 2] = nr * cp;
    }
  }

  // A ring meeting the axis needs only one triangle per segment.
  const tris = segs * (2 * (m - 1) - Number(pts[0][0] === 0) - Number(pts[m - 1][0] === 0));
  const positions = new Float32Array(tris * 9);
  const normals = new Float32Array(tris * 9);
  const colors = new Float32Array(tris * 9);
  let o = 0;
  const pushV = (s, i, cap = 0) => {
    const g = (s * m + i) * 3;
    positions[o] = gridP[g]; positions[o + 1] = gridP[g + 1]; positions[o + 2] = gridP[g + 2];
    normals[o] = cap ? 0 : gridN[g];
    normals[o + 1] = cap || gridN[g + 1];
    normals[o + 2] = cap ? 0 : gridN[g + 2];
    const c = colorFn(s % segs, i, pts[i][1]);
    colors[o] = c[0]; colors[o + 1] = c[1]; colors[o + 2] = c[2];
    o += 3;
  };
  for (let s = 0; s < segs; s++) {
    for (let i = 0; i < m - 1; i++) {
      const cap = pts[i][0] === 0 ? -1 : pts[i + 1][0] === 0 ? 1 : 0;
      if (cap !== -1) { pushV(s, i, cap); pushV(s + 1, i, cap); pushV(s + 1, i + 1, cap); }
      if (cap !== 1) { pushV(s, i, cap); pushV(s + 1, i + 1, cap); pushV(s, i + 1, cap); }
    }
  }
  return { positions, normals, colors };
}

// An end-grain rim around planks spanning the head. Connect opposite points
// on the same polygon as the body so both heads meet the curved staves.
function makeEndCapX(radius, segs, cx, sign) {
  const positions = [], normals = [], colors = [];
  const ring = Array.from({ length: segs }, (_, j) => {
    const a = j * 2 * Math.PI / segs;
    return [radius * Math.cos(a), radius * Math.sin(a)];
  });
  const inner = ring.map(([y, z]) => [.89 * y, .89 * z]);
  function triangle(a, b, c, direction = 1) {
    for (const [y, z, color] of sign === direction ? [a, b, c] : [a, c, b]) {
      positions.push(cx, y, z);
      normals.push(sign, 0, 0);
      colors.push(...color);
    }
  }
  const recess = col(0x432815);
  for (let i = 0; i < segs; i++) {
    const j = (i + 1) % segs, edge = col(0xba7a46, i % 3 ? 1 : .49);
    triangle([...ring[i], edge], [...ring[j], edge], [...inner[j], recess]);
    triangle([...ring[i], edge], [...inner[j], recess], [...inner[i], recess]);
  }
  // Split each board down the middle to darken its ends under the rim.
  const half = segs / 2;
  for (const side of [-1, 1]) for (let i = 0; i < half; i++) {
    const board = Math.floor((i + 2) / 4);
    const tone = 1.01 + .18 * Math.sin(2.4 * board + sign);
    const row = j => {
      const [y, z] = inner[side > 0 ? j : (segs - j) % segs];
      const grain = tone * (j % 4 === 2 ? .32 : 1.08 + .1 * Math.sin(j * 4.7));
      return [[y, z, col(0x946139, grain * .74)], [y, 0, col(0xad8052, grain)]];
    };
    const [a, d] = row(i), [b, c] = row(i + 1);
    if (i + 1 < half) triangle(a, b, c, side);
    if (i > 0) triangle(a, c, d, side);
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

// The horizontal rails butt against the posts. Trade their hidden end
// faces for a worn outer chamfer on all twelve pieces of the frame.
function crateRail(axis, p, q, half, thickness, tone) {
  const positions = [], normals = [], colors = [];
  const u = (axis + 1) % 3, v = (axis + 2) % 3;
  const inside = half - thickness, bevel = half - .012;
  const post = axis === 1, span = post ? half : inside;
  const ring = [[inside, inside], [half, inside], [half, bevel], [bevel, half], [inside, half]];
  function xyz(x, y, z) {
    const a = [];
    a[axis] = p * q * x; a[u] = p * y; a[v] = q * z;
    return a;
  }
  function vertex(side, point, normal, gain) {
    positions.push(...xyz(side * span, ...point));
    normals.push(...normal);
    colors.push(...col(0x785534, tone * gain * (1 + .11 * side)));
  }
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
    const n = xyz(0, dy / len, -dx / len);
    const brightness = [.58, 1, 1.48, .94, .58][i];
    vertex(-1, a, n, brightness); vertex(-1, b, n, brightness); vertex(1, b, n, brightness);
    vertex(-1, a, n, brightness); vertex(1, b, n, brightness); vertex(1, a, n, brightness);
  }
  if (post) for (const side of [-1, 1]) {
    const n = xyz(side, 0, 0);
    for (let i = 1; i + 1 < ring.length; i++) {
      vertex(side, ring[0], n, .53);
      vertex(side, ring[side > 0 ? i : i + 1], n, .85);
      vertex(side, ring[side > 0 ? i + 1 : i], n, .85);
    }
  }
  return { positions, normals, colors };
}

// The back and ends of each board lie inside the frame. Spend those hidden
// triangles on worn bevels, a diagonal batten and its two iron fasteners.
function crateFace(n, sign, width, rnd) {
  const positions = [], normals = [], colors = [];
  const run = (n + 1) % 3, stack = (n + 2) % 3;
  function strip(lo, hi, rake, wood, profile) {
    for (let i = 1; i < profile.length; i++) {
      const a = profile[i - 1], b = profile[i];
      const slope = (b[1] - a[1]) / (b[0] - a[0]);
      const normal = [], length = Math.hypot(1, slope, slope * rake);
      normal[n] = sign / length;
      normal[run] = slope * rake / length;
      normal[stack] = -slope / length;
      function point(u, [v, depth, gain]) {
        const p = [];
        p[n] = sign * depth;
        p[run] = u;
        p[stack] = v + rake * u;
        positions.push(...p);
        normals.push(...normal);
        colors.push(...col(wood, gain * (1 + .21 * u)));
      }
      const l = sign > 0 ? lo : hi, r = sign > 0 ? hi : lo;
      point(l, a); point(r, a); point(r, b);
      point(l, a); point(r, b); point(l, b);
    }
  }
  const span = width / 2, pitch = width / 5;
  for (let i = 0; i < 5; i++) {
    const v = pitch * (i - 2), k = .77 + .45 * rnd();
    strip(-span, span, 0, 0xa87b4b, [
      [v - .5 * pitch, .417, .22], [v - .43 * pitch, .429, 1.08 * k],
      [v + .021 * Math.sin(i * 7 + n), .429, .82 * k],
      [v + .43 * pitch, .429, k], [v + .5 * pitch, .417, .22],
    ]);
  }
  strip(-span, span, 1, 0x90643f, [
    [-.054, .427, .24], [-.048, .443, .65], [-.039, .447, 1.22],
    [.009, .447, .8], [.04, .447, 1.09], [.048, .443, .94], [.054, .427, .38],
  ]);
  for (const u of [-.28, .28]) {
    strip(u - .013, u + .013, 0, 0x392d25, [[u - .013, .448, 1.35], [u + .013, .448, .62]]);
  }
  return { positions, normals, colors };
}

function buildCrate() {
  const rnd = rng(11), S = 0.9, h = S / 2, T = 0.09;
  const inner = S - 2 * T;
  const parts = [makeBoxPart(0.84, 0.84, 0.84, 0, 0, 0, col(0x2e2117))];
  for (let a = 0; a < 3; a++) for (const p of [-1, 1]) for (const q of [-1, 1]) {
    parts.push(crateRail(a, p, q, h, T, 0.9 + 0.2 * rnd()));
  }
  for (let n = 0; n < 3; n++) for (const s of [-1, 1]) {
    parts.push(crateFace(n, s, inner, rnd));
  }
  const q = S / 4, samples = [];
  for (const x of [-q, q]) for (const y of [-q, q]) for (const z of [-q, q]) samples.push([x, y, z]);
  return { mesh: mergeParts(parts), rough: 0.85, metal: 0, volume: S ** 3, density: 550, samples, cellHeight: S / 2 };
}

function buildBarrel() {
  const L = 0.95, Rm = 0.32, Re = 0.27, hoop = 0.012, SEG = 48;
  const bands = [[-0.44, -0.375], [-0.22, -0.17], [-0.035, 0.035], [0.17, 0.22], [0.375, 0.44]];
  const inHoop = (y) => bands.some(([a, b]) => y > a && y < b);
  // Preserve the original 40-interval displacement integral. For the visible
  // shell concentrate rows at the hoops and use three columns per stave.
  const ys = [], shell = [-L / 2, L / 2];
  for (let i = 0; i <= 40; i++) ys.push(-L / 2 + (L * i) / 40);
  for (const [a, b] of bands) {
    const edges = [a - .0015, a + .0015, b - .0015, b + .0015];
    ys.push(...edges);
    shell.push(...edges, (a + b) / 2);
  }
  const profile = rows => rows.sort((a, b) => a - b).map(y =>
    [Re + (Rm - Re) * (1 - ((2 * y) / L) ** 2) + (inHoop(y) ? hoop : 0), y]);
  const rnd = rng(5), stave = Array.from({ length: SEG / 3 }, () => .79 + .42 * rnd());
  const body = rotateZ90Part(makeLathePart(profile(shell), SEG, (s, i, y) => {
    const wear = .95 + .13 * Math.sin(1.77 * s + y * 12);
    if (inHoop(y)) return col(i % 5 === 3 ? 0x222227 : 0x4d4641, wear);
    const tone = stave[Math.floor(s / 3)] * wear;
    return col(s % 3 === 0 ? 0x52301c : s % 3 === 1 ? 0x996039 : 0x80462a, tone);
  }));
  const caps = [-1, 1].map((s) => makeEndCapX(Re, SEG, (s * L) / 2, s));
  const samples = [];
  for (const x of [-3 * L / 8, -L / 8, L / 8, 3 * L / 8]) for (const y of [-0.14, 0.14]) samples.push([x, y, 0]);
  return { mesh: mergeParts([body, ...caps]), rough: 0.7, metal: 0.1, volume: latheVolume(profile(ys)), density: 420, samples, cellHeight: Rm };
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
  const floatBody = makeLathePart(pts, 28, (s, _i, y) => {
    if (Math.abs(y) >= y0 - 1e-4) return dark;
    const paint = Math.abs(y) <= band ? white : red;
    const wear = 0.94 + 0.05 * Math.sin(s * 2.1 + 9 * y);
    const stain = Math.max(0, Math.min(1, (-y - .09) * 4));
    return paint.map((channel, k) => channel * wear * (1 - (.44 - .09 * k) * stain));
  });
  // A ribbed amber lens bridges the lantern base and cap even when the
  // four individual cage rods project to less than a pixel in Flotsam.
  const lens = makeLathePart([
    [.058, 1.004], [.066, 1.024], [.061, 1.068],
    [.067, 1.082], [.061, 1.134], [.060, 1.155],
  ], 12, (_s, i) => col([0x794326, 0xe79745, 0xb96525, 0xffdc9d, 0xe99740, 0x713f21][i]));
  const parts = [
    floatBody,
    lens,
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

const BUILDERS = { crate: buildCrate, barrel: buildBarrel, buoy: buildBuoy, jetski: buildJetSki };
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
  const center = [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2];
  // Measure curvature with the exact same mass, inertia and probes. Only the
  // standalone geometry experiment substitutes an indexed render mesh.
  const trial = import.meta.env?.VITE_SKI_TRIAL;
  if (kind === 'jetski' && (trial === 'dense' || trial === 'medium')) {
    // Keep the original hull in the intermediate test. Rounding the thin
    // fairing and trim together can expose the recessed panel underneath.
    built.mesh = trial === 'dense' ? refineJetSki(built.mesh, 8, 9) : refineJetSki(built.mesh, 1, 3);
  }
  tpl = { kind, ...built, size, center };
  CACHE.set(kind, tpl);
  return tpl;
}
