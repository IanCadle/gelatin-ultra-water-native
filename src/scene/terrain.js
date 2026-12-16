// Native WebGPU Island Terrain + 91 Instanced Rocks + Dynamic Floaters Renderer:
// Exact Ultra-Water biome colouring, wet sand pore darkening, rock-sheltered swash foam,
// 2-band sand ripples, 3D rock strata & crag bump, refracted underwater sun & wave caustics,
// sun + floater PCF shadows, Hillaire sky cubemap IBL, and aerial fog.
// Uses cached GPURenderBundle for static terrain + instanced rocks!
import { buildTerrain, computeVertexNormals } from './terrainGeometry.js';
import { islandHeight } from './islandHeight.js';
import { fbm } from './noise.js';
import { FLOATER_KINDS, getFloaterTemplate } from './floaterMeshes.js';
import { extractFrustumPlanesRZ, aabbInFrustum } from '../engine/frustum.js';
import {
  WATER_UNIFORMS_WGSL,
  SHORE_FUNCS_WGSL,
  SWASH_FUNCS_WGSL,
  CAUSTICS_SAMPLE_WGSL,
  SHADOW_SAMPLING_WGSL,
} from '../water/waterWgsl.js';

// One big rock out in the surf on the swell-exposed coast (-15 deg) in ~2.5 m water
export const heroRock = (() => {
  const a = (-15 * Math.PI) / 180;
  let r = 100;
  while (r < 900 && islandHeight(Math.cos(a) * r, Math.sin(a) * r) > -2.5) r += 1;
  return { x: Math.cos(a) * r, z: Math.sin(a) * r };
})();

/** Barycentric-subdivided unit icosahedron matching PolyhedronGeometry(detail=4 -> 5 edge segments/face, 252 welded verts) deformed into ridged rock + cavity AO. */
function buildRockGeometry(detail = 4) {
  const t = (1 + Math.sqrt(5)) / 2;
  const baseVerts = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ];
  const baseFaces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  const cols = detail + 1;
  const verts = [];
  const weldMap = new Map();
  const addVert = (x, y, z) => {
    const l = Math.hypot(x, y, z) || 1;
    const ux = x / l, uy = y / l, uz = z / l;
    const key = `${Math.round(ux * 1e4)}_${Math.round(uy * 1e4)}_${Math.round(uz * 1e4)}`;
    let idx = weldMap.get(key);
    if (idx === undefined) {
      idx = verts.length;
      verts.push([ux, uy, uz]);
      weldMap.set(key, idx);
    }
    return idx;
  };
  const tris = [];
  for (const [ia, ib, ic] of baseFaces) {
    const a = baseVerts[ia], b = baseVerts[ib], c = baseVerts[ic];
    const grid = [];
    for (let i = 0; i <= cols; i++) {
      const row = [];
      const u = i / cols;
      const aj = [a[0] + (c[0] - a[0]) * u, a[1] + (c[1] - a[1]) * u, a[2] + (c[2] - a[2]) * u];
      const bj = [b[0] + (c[0] - b[0]) * u, b[1] + (c[1] - b[1]) * u, b[2] + (c[2] - b[2]) * u];
      const rowCols = cols - i;
      for (let j = 0; j <= rowCols; j++) {
        if (j === 0 && i === cols) row.push(addVert(aj[0], aj[1], aj[2]));
        else {
          const w = j / rowCols;
          row.push(addVert(aj[0] + (bj[0] - aj[0]) * w, aj[1] + (bj[1] - aj[1]) * w, aj[2] + (bj[2] - aj[2]) * w));
        }
      }
      grid.push(row);
    }
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < 2 * (cols - i) - 1; j++) {
        const k = j >> 1;
        if (j % 2 === 0) tris.push([grid[i][k + 1], grid[i + 1][k], grid[i][k]]);
        else tris.push([grid[i][k + 1], grid[i + 1][k + 1], grid[i + 1][k]]);
      }
    }
  }

  const count = verts.length;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    let [vx, vy, vz] = verts[i];
    const n = fbm(vx * 1.4 + 3, vz * 1.4 + vy * 0.7, 5, 21);
    const facet = Math.abs(fbm(vx * 3.1, vy * 3.1 + vz, 3, 5));
    const crack = Math.abs(fbm(vx * 5.7 + vz * 1.9, vy * 5.7 - vz * 1.3, 2, 9));
    const d = 1 + 0.38 * n - 0.12 * facet - (0.06 * Math.max(0.12 - crack, 0)) / 0.12;
    vx *= d; vy *= d; vz *= d;
    vy -= (0.7 * Math.sin(vy * 8 * Math.PI)) / (8 * Math.PI);
    if (vy < -0.2) vy = -0.2 + (vy + 0.2) * 0.4;
    positions[i * 3] = vx; positions[i * 3 + 1] = vy; positions[i * 3 + 2] = vz;
    const c = Math.min(Math.max(0.78 + 0.9 * (d - 1), 0.42), 1) * (0.65 + 0.35 * Math.min(crack / 0.12, 1));
    colors[i * 3] = c; colors[i * 3 + 1] = c; colors[i * 3 + 2] = c;
  }
  const indices = new Uint32Array(tris.length * 3);
  for (let i = 0; i < tris.length; i++) {
    indices[i * 3] = tris[i][0]; indices[i * 3 + 1] = tris[i][1]; indices[i * 3 + 2] = tris[i][2];
  }
  const normals = computeVertexNormals(positions, indices);
  return { positions, normals, colors, indices };
}

function placeRocks(count, rand) {
  const out = [];
  for (let i = 0; i < count * 6 && out.length < count; i++) {
    const a = rand() * Math.PI * 2;
    let r = 150;
    while (r < 700 && islandHeight(Math.cos(a) * r, Math.sin(a) * r) > 0) r += 4;
    r += (rand() - 0.6) * 40;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const h = islandHeight(x, z);
    if (h < -5 || h > 6) continue;
    const s = 1.5 + Math.pow(rand(), 2.2) * 9;
    out.push({ x, z, y: h - s * 0.15, s });
    for (let k = 0; k < 3 && out.length < count; k++) {
      const ox = x + (rand() - 0.5) * s * 4, oz = z + (rand() - 0.5) * s * 4;
      const ss = s * (0.25 + rand() * 0.35);
      out.push({ x: ox, z: oz, y: islandHeight(ox, oz) - ss * 0.2, s: ss });
    }
  }
  return out;
}

function composeTRS(pos, eulerXYZ, scale, out, off) {
  const cx = Math.cos(eulerXYZ[0]), sx = Math.sin(eulerXYZ[0]);
  const cy = Math.cos(eulerXYZ[1]), sy = Math.sin(eulerXYZ[1]);
  const cz = Math.cos(eulerXYZ[2]), sz = Math.sin(eulerXYZ[2]);
  // Intrinsic XYZ Euler rotation matrix
  const r00 = cy * cz,                 r01 = -cy * sz,                r02 = sy;
  const r10 = cx * sz + sx * sy * cz,  r11 = cx * cz - sx * sy * sz,  r12 = -sx * cy;
  const r20 = sx * sz - cx * sy * cz,  r21 = sx * cz + cx * sy * sz,  r22 = cx * cy;
  // Column-major 4x4 * scale + translation
  out[off + 0] = r00 * scale[0]; out[off + 1] = r10 * scale[0]; out[off + 2] = r20 * scale[0]; out[off + 3] = 0;
  out[off + 4] = r01 * scale[1]; out[off + 5] = r11 * scale[1]; out[off + 6] = r21 * scale[1]; out[off + 7] = 0;
  out[off + 8] = r02 * scale[2]; out[off + 9] = r12 * scale[2]; out[off + 10] = r22 * scale[2]; out[off + 11] = 0;
  out[off + 12] = pos[0];        out[off + 13] = pos[1];        out[off + 14] = pos[2];         out[off + 15] = 1;
}

function buildRockMaps(rocks, extent, size = 512) {
  const data = new Float32Array(Math.max(rocks.length, 1) * 4);
  rocks.forEach((r, i) => data.set([r.x, r.z, r.r, 0], i * 4));
  const idx = new Int16Array(size * size * 2).fill(-1);
  const texel = extent / size;
  rocks.forEach((r, i) => {
    const reach = 4.5 * r.r + 2 + texel;
    const i0 = Math.max(0, Math.floor((r.x - reach) / texel + size / 2));
    const i1 = Math.min(size - 1, Math.ceil((r.x + reach) / texel + size / 2));
    const j0 = Math.max(0, Math.floor((r.z - reach) / texel + size / 2));
    const j1 = Math.min(size - 1, Math.ceil((r.z + reach) / texel + size / 2));
    for (let j = j0; j <= j1; j++) for (let ii = i0; ii <= i1; ii++) {
      const x = (ii + 0.5 - size / 2) * texel, z = (j + 0.5 - size / 2) * texel;
      const d = Math.hypot(x - r.x, z - r.z);
      if (d > reach) continue;
      const k = (j * size + ii) * 2, q = d / r.r;
      const rank = (m) => (idx[k + m] < 0 ? Infinity : Math.hypot(x - rocks[idx[k + m]].x, z - rocks[idx[k + m]].z) / rocks[idx[k + m]].r);
      if (q < rank(0)) { idx[k + 1] = idx[k]; idx[k] = i; } else if (q < rank(1)) idx[k + 1] = i;
    }
  });
  return { idx, data, size };
}

function interleavePNCA(positions, normals, colors = null) {
  const n = positions.length / 3;
  const out = new Float32Array(n * 9);
  for (let i = 0; i < n; i++) {
    const s = i * 3, d = i * 9;
    out[d + 0] = positions[s]; out[d + 1] = positions[s + 1]; out[d + 2] = positions[s + 2];
    out[d + 3] = normals[s];   out[d + 4] = normals[s + 1];   out[d + 5] = normals[s + 2];
    if (colors) { out[d + 6] = colors[s]; out[d + 7] = colors[s + 1]; out[d + 8] = colors[s + 2]; }
    else { out[d + 6] = 1; out[d + 7] = 1; out[d + 8] = 1; }
  }
  return out;
}

export const TERRAIN_WGSL = /* wgsl */`
${WATER_UNIFORMS_WGSL}

struct CamOverride {
  viewProj: mat4x4f,
  viewMat: mat4x4f,
  eyeFlags: vec4f, // xyz = eye, w = useOverride (>0.5 for planar reflection)
};

struct DrawConfig {
  mode: u32,       // 0 = terrain, 1 = rock, 2 = prop
  baseInst: u32,
  roughness: f32,
  metallic: f32,
};

// Group 0: Shared world uniforms, textures & rock shelter data (11 sampled textures <= 16 limit)
@group(0) @binding(0) var<uniform> u_w: WaterShared;
@group(0) @binding(1) var<uniform> u_cam: CamOverride;
@group(0) @binding(2) var linRepSmp: sampler;
@group(0) @binding(3) var linClampSmp: sampler;
@group(0) @binding(4) var cmpSmp: sampler_comparison;
@group(0) @binding(5) var shoreTex: texture_2d<f32>;
@group(0) @binding(6) var travelTex: texture_2d<f32>;
@group(0) @binding(7) var surfTex: texture_2d<f32>;
@group(0) @binding(8) var causticsNearTex: texture_2d<f32>;
@group(0) @binding(9) var causticsDeepTex: texture_2d<f32>;
@group(0) @binding(10) var skyCube: texture_cube<f32>;
@group(0) @binding(11) var sunShadowTex: texture_depth_2d;
@group(0) @binding(12) var floatShadowTex: texture_depth_2d;
@group(0) @binding(13) var rockIdxTex: texture_2d<i32>;
@group(0) @binding(14) var<storage, read> rockData: array<vec4f>;
@group(0) @binding(15) var skyIrrCube: texture_cube<f32>;
@group(0) @binding(16) var skyPrefCube: texture_cube<f32>;

// Group 1: Per-draw config + instance model matrices
@group(1) @binding(0) var<uniform> u_draw: DrawConfig;
@group(1) @binding(1) var<storage, read> models: array<mat4x4f>;

${SHORE_FUNCS_WGSL}
${SWASH_FUNCS_WGSL}
${CAUSTICS_SAMPLE_WGSL}
${SHADOW_SAMPLING_WGSL}

struct TerIn {
  @location(0) pos: vec3f,
  @location(1) norm: vec3f,
  @location(2) col: vec3f,
};

struct TerOut {
  @builtin(position) clip: vec4f,
  @location(0) wPos: vec3f,
  @location(1) wNrm: vec3f,
  @location(2) vCol: vec3f,
};

@vertex
fn vs_terrain(v: TerIn, @builtin(instance_index) ii: u32) -> TerOut {
  var wp = v.pos;
  var wn = v.norm;
  if (u_draw.mode != 0u) {
    let m = models[u_draw.baseInst + ii];
    wp = (m * vec4f(v.pos, 1.0)).xyz;
    // Match upstream terrain.js:222-226 (mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal)
    // so non-uniformly scaled rocks (e.g. heroRock [9, 6, 7.5]) share exact flat_ salt-bleach & crag bump basis.
    wn = normalize((m * vec4f(v.norm, 0.0)).xyz);
  }
  var vp = u_w.viewProj;
  if (u_cam.eyeFlags.w > 0.5) { vp = u_cam.viewProj; }
  return TerOut(vp * vec4f(wp, 1.0), wp, wn, v.col);
}

fn tn(p: vec2f) -> f32 { return vnoise(p); }

fn th3(pIn: vec3f) -> f32 {
  var p = fract(pIn * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

fn tn3(p: vec3f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(th3(i), th3(i + vec3f(1.0, 0.0, 0.0)), u.x),
      mix(th3(i + vec3f(0.0, 1.0, 0.0)), th3(i + vec3f(1.0, 1.0, 0.0)), u.x),
      u.y
    ),
    mix(
      mix(th3(i + vec3f(0.0, 0.0, 1.0)), th3(i + vec3f(1.0, 0.0, 1.0)), u.x),
      mix(th3(i + vec3f(0.0, 1.0, 1.0)), th3(i + vec3f(1.0, 1.0, 1.0)), u.x),
      u.y
    ),
    u.z
  );
}

// Exact analytical 2D value-noise value + gradient (3x fewer hashes than finite-difference rippleSlope!)
fn tnGrad(p: vec2f) -> vec3f {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let du = 6.0 * f * (1.0 - f);
  let a = hash12(i);
  let b = hash12(i + vec2f(1.0, 0.0));
  let c = hash12(i + vec2f(0.0, 1.0));
  let d = hash12(i + vec2f(1.0, 1.0));
  let k1 = b - a;
  let k2 = c - a;
  let k3 = a - b - c + d;
  return vec3f(a + k1 * u.x + k2 * u.y + k3 * u.x * u.y, du.x * (k1 + k3 * u.y), du.y * (k2 + k3 * u.x));
}

fn rippleSlope(p: vec2f, d: vec2f, w: f32, s: f32, a: f32, amp: f32) -> vec2f {
  let g1 = tnGrad(p * s);
  let g2 = tnGrad(p * (s * 0.27) + 4.0);
  let ph = w * (dot(p, d) + (g1.x - 0.5) * a + (g2.x - 0.5) * (a * 3.0));
  let grad = w * (d + g1.yz * (s * a) + g2.yz * (s * 0.27 * a * 3.0));
  return grad * amp * (cos(ph) + 0.5 * sin(2.0 * ph));
}

fn rockSwash(xz: vec2f, dir: vec2f, k: i32) -> vec2f {
  if (k < 0) { return vec2f(0.0); }
  let rk = rockData[u32(k)];
  let d = xz - rk.xy;
  let r = rk.z;
  let l = length(d);
  let along = dot(d, dir);
  let across = abs(dir.x * d.y - dir.y * d.x);
  let lee = smoothstep(r, 0.45 * r, across + 0.28 * along) * smoothstep(-0.3 * r, 0.4 * r, along);
  let face = smoothstep(-0.25, 0.55, -along / max(l, 1e-3)) * smoothstep(0.6 + 0.2 * r, 0.0, l - r);
  return vec2f(lee, face);
}

fn evalSwash(xz: vec2f, hgt: f32, camXZ: vec2f) -> vec3f {
  if (hgt < -0.3 || hgt >= 1.74 * u_w.shoreWave.x) { return vec3f(0.0); }
  let S = swashAt(xz);
  let dim = vec2i(textureDimensions(rockIdxTex, 0));
  let uv = xz / u_w.shoreParams.x + 0.5;
  var rk = vec2f(0.0);
  if (all(uv >= vec2f(0.0)) && all(uv <= vec2f(1.0))) {
    let px = clamp(vec2i(uv * vec2f(dim)), vec2i(0), dim - vec2i(1));
    let ids = textureLoad(rockIdxTex, px, 0).xy;
    rk = max(rockSwash(xz, S.dir, ids.x), rockSwash(xz, S.dir, ids.y));
  }
  let R = S.R * (1.0 - 0.9 * rk.x);
  let up = 1.0 + 1.1 * rk.y;
  if (R < 0.02) { return vec3f(0.0); }
  if (hgt > R * up) { return vec3f(0.0, 0.0, 0.5 * smoothstep(1.5 * R * up, R * up, hgt)); }
  let s = S.s;
  var eta = R * select(cos((s - 0.3) / 0.7 * 1.5708), sin(s / 0.3 * 1.5708), s < 0.3);
  eta *= mix(up, 1.0, smoothstep(0.25, 0.45, s));
  let th = eta - hgt;
  let aa = 0.005 + 5e-5 * distance(xz, camXZ);
  var edge = select(
    0.3 * smoothstep(0.0, 0.03, th) * (1.0 - smoothstep(0.35, 0.6, s)),
    smoothstep(-aa, aa, th) * (1.0 - smoothstep(0.0, 0.06 + aa, th)),
    s < 0.35
  );
  edge = max(edge, rk.y * smoothstep(0.0, 0.02, th) * (1.0 - smoothstep(0.15, 0.55, s)));
  let sPass = 0.3 + 0.7 * acos(clamp(hgt / R, 0.0, 1.0)) / 1.5708;
  let dry = select(s + 1.0 - sPass, s - sPass, s > sPass) * TWO_PI / max(S.w, 1e-4);
  return vec3f(max(th, 0.0), edge, select(exp(-dry / 5.0), 1.0, th > 0.0));
}

fn brdfEnvAB(rg: f32, nv: f32) -> vec2f {
  let r = rg * vec4f(-1.0, -0.0275, -0.572, 0.022) + vec4f(1.0, 0.0425, 1.04, -0.04);
  let a = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
  return vec2f(-1.04, 1.04) * a + r.zw;
}

@fragment
fn fs_terrain(i: TerOut) -> @location(0) vec4f {
  let isRefl = u_cam.eyeFlags.w > 0.5;
  let camPos = select(u_w.camPosTime.xyz, u_cam.eyeFlags.xyz, isRefl);
  let tTime = u_w.camPosTime.w;
  let sunDir = u_w.sunDirBias.xyz;
  let sunColor = u_w.sunColorFloatBias.xyz;
  let absorption = u_w.absorptionSkyLod.xyz;

  // Uniform control flow derivatives (move rock-only dpdx/dpdy/fwPosLen inside uniform mode == 1u!)
  let fwXZ = fwidth(i.wPos.xz);

  let Ng = normalize(i.wNrm);
  let dxyN = max(abs(dpdx(Ng)), abs(dpdy(Ng)));
  let geoRough = max(max(dxyN.x, dxyN.y), dxyN.z);
  let hgt = i.wPos.y;
  let flat_ = clamp(Ng.y, 0.0, 1.0);

  var albedo = i.vCol;
  var rough = u_draw.roughness;
  let metal = u_draw.metallic;
  var N = Ng;

  if (u_draw.mode != 2u) {
    let n1 = tn(i.wPos.xz * 0.08);
    var sandLine = 2.4;

    if (u_draw.mode == 1u) {
      let r1 = tn3(i.wPos * 0.9);
      let r2 = tn3(i.wPos * 3.7 + 7.0);
      let strata = sin(hgt * 2.2 + r1 * 3.0) * 0.5 + 0.5;
      var rockCol = mix(vec3f(0.27, 0.25, 0.23), vec3f(0.52, 0.47, 0.41), r1 * 0.6 + strata * 0.25 + r2 * 0.15);
      let tide = (1.0 - smoothstep(0.4, 1.3 + 0.6 * r1, hgt)) * smoothstep(-3.0, -0.8, hgt);
      rockCol = mix(rockCol, vec3f(0.10, 0.11, 0.07) * (0.7 + 0.6 * r2), tide * 0.8);
      rockCol = mix(rockCol, vec3f(0.80, 0.78, 0.72), smoothstep(0.7, 0.92, flat_) * smoothstep(1.0, 2.0, hgt) * smoothstep(0.55, 0.8, r2) * 0.55);
      albedo = rockCol; // vertex cavity AO applied after wet-pore darkening (matches upstream vertex-color multiply order)

      // 3D rock crag bump strictly inside uniform mode == 1u & main pass (skipped in blurred half-res reflection)
      if (!isRefl) {
        let dpx = dpdx(i.wPos);
        let dpy = dpdy(i.wPos);
        let fwPosLen = length(abs(dpx) + abs(dpy));
        let bh = tn3(i.wPos * 1.6) * 0.6 + r2 * 0.25 + tn3(i.wPos * 9.0) * 0.15 * (1.0 - smoothstep(0.03, 0.12, fwPosLen));
        let dbx = dpdx(bh);
        let dby = dpdy(bh);
        let R1 = cross(dpy, Ng);
        let R2 = cross(Ng, dpx);
        let det = dot(dpx, R1);
        let grad = sign(det) * (dbx * R1 + dby * R2);
        N = normalize(abs(det) * Ng - grad * 0.3);
      }
    } else {
      let n2 = tn(i.wPos.xz * 0.6);
      let n3 = tn(i.wPos.xz * 0.013);
      sandLine = 2.4 + 1.6 * n3 + 0.8 * n1;
      let sand = mix(vec3f(0.80, 0.71, 0.53), vec3f(0.72, 0.62, 0.45), n1) * (0.92 + 0.16 * n2);
      let seabed = mix(vec3f(0.78, 0.72, 0.56), vec3f(0.62, 0.58, 0.44), n1 * n3);
      let grass = mix(vec3f(0.20, 0.30, 0.10), vec3f(0.33, 0.37, 0.15), n1) * (0.85 + 0.3 * n2);
      let rock = mix(vec3f(0.33, 0.31, 0.29), vec3f(0.45, 0.41, 0.36), n2) * (0.8 + 0.4 * n3);
      var tc = mix(seabed, sand, smoothstep(-0.05, 0.05, hgt));
      tc = mix(tc, grass, smoothstep(sandLine, sandLine + 1.5, hgt) * smoothstep(0.62, 0.8, flat_));
      tc = mix(tc, rock, smoothstep(0.78, 0.62, flat_) * smoothstep(-6.0, 1.0, hgt));
      tc = mix(tc, rock * 1.1, smoothstep(38.0, 52.0, hgt + n1 * 8.0));
      albedo = tc;

      let px = max(fwXZ.x, fwXZ.y);
      if (!isRefl && px < 0.5) {
        var sandMask = (1.0 - smoothstep(sandLine - 0.5, sandLine + 0.5, hgt)) * smoothstep(0.85, 0.95, flat_);
        sandMask *= mix(1.0, 0.25, smoothstep(-0.3, 0.6, hgt));
        if (sandMask > 0.001) {
          let p = i.wPos.xz;
          let d1 = normalize(vec2f(0.8, 0.6) + (vec2f(tn(p * 0.02), tn(p * 0.02 + 5.0)) - 0.5));
          let a1 = 0.02 * (0.3 + 0.7 * smoothstep(0.25, 0.75, tn(p * 0.06 + 11.0)));
          var g = rippleSlope(p, d1, 3.9, 0.35, 0.8, a1) * (1.0 - smoothstep(0.15, 0.5, px));
          if (px < 0.09) {
            let a2 = 0.002 * (0.3 + 0.7 * smoothstep(0.25, 0.75, tn(p * 0.15 + 3.0)));
            g += rippleSlope(p, normalize(d1 + vec2f(-d1.y, d1.x) * 0.3), 21.0, 2.2, 0.1, a2) * (1.0 - smoothstep(0.03, 0.09, px));
          }
          N = normalize(Ng - vec3f(g.x, 0.0, g.y) * sandMask);
        }
      }
    }

    let sw = evalSwash(i.wPos.xz, hgt, camPos.xz);
    let wet = max(1.0 - smoothstep(0.35, 1.3 + 0.5 * n1, hgt), sw.z);
    albedo *= mix(vec3f(1.0), mix(0.8 * albedo + vec3f(0.06), vec3f(0.6), smoothstep(0.0, -0.8, hgt)), wet);
    let film = smoothstep(0.0, 0.004, sw.x) * smoothstep(-0.05, 0.05, hgt);
    albedo *= mix(vec3f(1.0), vec3f(0.9, 0.97, 0.97), smoothstep(0.0, 0.06, sw.x) * film);
    let fwP = max(fwXZ.x, fwXZ.y);
    if (sw.y > 0.0) {
      var lace = smoothstep(0.75 - 0.4 * sw.y, 0.92 - 0.3 * sw.y, tn(i.wPos.xz * 3.1 + tTime * 0.15) * 0.6 + tn(i.wPos.xz * 7.3) * 0.4);
      lace = mix(lace, 0.3, smoothstep(0.05, 0.3, fwP));
      albedo = mix(albedo, albedo * 0.4 + vec3f(0.42, 0.41, 0.38), min(sw.y * 1.4, 1.0) * lace * 0.7);
    }
    rough = mix(mix(rough, 0.32, wet * smoothstep(-0.05, 0.05, hgt)), 0.2, film);
  }

  // Underwater absorption & direct sun (oblique reflection plane clips y < 0, so skip underwater branch when isRefl!)
  let wdepth = select(max(-hgt, 0.0), 0.0, isRefl);
  let rsun = refract(-sunDir, vec3f(0.0, 1.0, 0.0), 1.0 / 1.33);
  if (wdepth > 0.0) {
    let sunPath = wdepth / max(-rsun.y, 0.1);
    albedo *= exp(-absorption * (sunPath * 0.6 + wdepth * 0.4));
  }
  if (u_draw.mode == 1u) {
    albedo *= i.vCol;
  }
  rough = min(max(rough, 0.045) + geoRough, 1.0);

  let under = select(smoothstep(0.05, -0.25, hgt), 0.0, isRefl);
  var shadowAt = i.wPos + Ng * 0.04;
  var L = sunDir;
  var directSun = sunColor * PI; // matches DirectionalLight intensity = PI * sunColor
  if (under > 0.0) {
    let viaSurface = rsun.y < -0.05 && under > 0.5;
    if (viaSurface) {
      shadowAt = vec3f(i.wPos.x - rsun.x / rsun.y * hgt, 0.05, i.wPos.z - rsun.z / rsun.y * hgt);
    }
    L = normalize(mix(sunDir, -rsun, under));
    let Ft = 0.02 + 0.98 * pow(1.0 - max(sunDir.y, 0.0), 5.0);
    directSun *= 1.0 - Ft * under;
  }

  // Standard PBR GGX + Hillaire sky cubemap IBL (envMapIntensity = 0.9)
  // Gate shadow + caustics strictly inside NoL > 0 (saves 4K shadow + caustic taps on all back-facing pixels!)
  let entry = i.wPos.xz + rsun.xz / min(rsun.y, -0.05) * wdepth;
  let fwc = fwidth(entry);
  let V = normalize(camPos - i.wPos);
  let NoV = max(dot(N, V), 1e-4);
  let NoL = max(dot(N, L), 0.0);
  let F0 = mix(vec3f(0.04), albedo, metal);
  var directDiff = vec3f(0.0);
  var directSpec = vec3f(0.0);
  if (NoL > 0.0) {
    let shadow = sampleCombinedShadow(shadowAt);
    if (shadow > 0.001) {
      directSun *= shadow;
      var causticMul = 1.0;
      if (wdepth > 0.0 && rsun.y < -0.05) {
        let c = waveCaustic(entry, wdepth, log2(max(max(fwc.x, fwc.y) * CAUSTIC_TEXELS_PER_M, 1.0)));
        let cs = u_w.foamTintCaustic.w * mix(1.35, 1.0, smoothstep(1.5, 3.0, wdepth)) * smoothstep(0.0, 0.3, wdepth);
        causticMul = max(mix(1.0, c, cs), 0.0);
      }
      let a = max(rough * rough, 0.0025);
      let a2 = a * a;
      let H = normalize(V + L);
      let NoH = max(dot(N, H), 0.0);
      let VoH = max(dot(V, H), 0.0);
      let denom = NoH * NoH * (a2 - 1.0) + 1.0;
      let D = a2 / max(PI * denom * denom, 1e-7);
      let vis = 0.5 / max(NoL * sqrt(NoV * NoV * (1.0 - a2) + a2) + NoV * sqrt(NoL * NoL * (1.0 - a2) + a2), 1e-5);
      let F = F0 + (vec3f(1.0) - F0) * pow(1.0 - VoH, 5.0);
      directDiff = (1.0 - metal) * albedo * (1.0 / PI) * directSun * NoL * causticMul;
      directSpec = F * (D * vis) * directSun * NoL;
    }
  }

  // Exact Three.js MeshStandardMaterial PMREM IBL (RE_IndirectSpecular_Physical + Fdez-Aguera multiscattering)
  let r2 = rough * rough;
  let r4 = r2 * r2;
  let R = normalize(mix(reflect(-V, N), N, r4));
  let envScale = select(0.9, 1.0, u_draw.mode == 2u);
  let envDiff = textureSampleLevel(skyIrrCube, linClampSmp, N, 0.0).rgb * envScale;
  let envSpec = textureSampleLevel(skyPrefCube, linClampSmp, R, rough * 4.0).rgb * envScale;
  let fab = brdfEnvAB(rough, NoV);
  let ess = fab.x + fab.y;
  let ems = 1.0 - ess;
  // Dielectric multiscattering (F0 = 0.04)
  let fssD = vec3f(0.04 * fab.x + fab.y);
  let favgD = vec3f(0.04 + 0.96 * 0.047619);
  let fmsD = fssD * favgD / max(vec3f(1.0) - ems * favgD, vec3f(1e-4));
  let msD = fmsD * ems;
  // Metallic multiscattering (F0 = albedo)
  let fssM = albedo * fab.x + vec3f(fab.y);
  let favgM = albedo + (vec3f(1.0) - albedo) * 0.047619;
  let fmsM = fssM * favgM / max(vec3f(1.0) - ems * favgM, vec3f(1e-4));
  let msM = fmsM * ems;
  let singleScatter = mix(fssD, fssM, metal);
  let multiScatter = mix(msD, msM, metal);
  let totalScatterD = fssD + msD;
  let indirectSpec = envSpec * singleScatter + envDiff * multiScatter;
  let indirectDiff = albedo * (1.0 - metal) * (vec3f(1.0) - totalScatterD) * envDiff;
  let indirect = indirectSpec + indirectDiff;

  var outgoing = directDiff + directSpec + indirect;

  // Aerial perspective into horizon sky
  let toW = i.wPos - camPos;
  let dist = length(toW);
  let fdir = toW / max(dist, 1e-4);
  let fogAmt = 1.0 - exp(-dist * u_w.opticsParams.w);
  let fogCol = textureSampleLevel(skyCube, linClampSmp, vec3f(fdir.x, max(fdir.y, 0.0), fdir.z), 3.0).rgb;
  outgoing = mix(outgoing, fogCol, fogAmt);

  return vec4f(max(outgoing, vec3f(0.0)), 1.0);
}
`;

export const SHADOW_DEPTH_WGSL = /* wgsl */`
struct ShadowDraw {
  mode: u32,
  baseInst: u32,
  rough: f32,
  metal: f32,
};

@group(0) @binding(0) var<uniform> u_lightVP: mat4x4f;
@group(1) @binding(0) var<uniform> u_sdraw: ShadowDraw;
@group(1) @binding(1) var<storage, read> models: array<mat4x4f>;

@vertex
fn vs_shadow(@location(0) pos: vec3f, @builtin(instance_index) ii: u32) -> @builtin(position) vec4f {
  let wp = models[u_sdraw.baseInst + ii] * vec4f(pos, 1.0);
  return u_lightVP * wp;
}
`;

const MAX_FLOATER_INSTANCES = 32;

export class TerrainSystem {
  constructor(device, sharedBuf, shore, sky, caustics, shadows, samplers, msaa = 4) {
    this.device = device;
    this.causticStrength = 1.0;

    // 1. Build island terrain (4x4 spatial tiles) + 91 rocks + rock shelter maps
    const ter = buildTerrain(384);
    const terInterleaved = interleavePNCA(ter.positions, ter.normals, null);
    this.terVb = device.createBuffer({ size: terInterleaved.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.terVb, 0, terInterleaved);
    this.terIb = device.createBuffer({ size: ter.indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.terIb, 0, ter.indices);
    this.terIndexCount = ter.indices.length;
    this.terTiles = ter.tiles;
    this.worldAabb = ter.aabb;
    this.aboveAabb = ter.aboveAabb;
    this._planes = new Float32Array(24);

    let seed = 7;
    const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const spots = placeRocks(90, rand);
    spots.push({ ...heroRock, y: islandHeight(heroRock.x, heroRock.z) - 1.6, s: 0, hero: true });

    const rockMesh = buildRockGeometry(4);
    const rockInterleaved = interleavePNCA(rockMesh.positions, rockMesh.normals, rockMesh.colors);
    this.rockVb = device.createBuffer({ size: rockInterleaved.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.rockVb, 0, rockInterleaved);
    this.rockIb = device.createBuffer({ size: rockMesh.indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.rockIb, 0, rockMesh.indices);
    this.rockIndexCount = rockMesh.indices.length;
    this.rockCount = spots.length;

    // Pack model matrices: [0] = identity (terrain), [1..rockCount] = 91 rocks, [1+rockCount..] = dynamic floaters
    this.floaterBaseSlot = 1 + this.rockCount;
    const totalSlots = this.floaterBaseSlot + MAX_FLOATER_INSTANCES;
    this._modelData = new Float32Array(totalSlots * 16);
    // Slot 0 = identity
    this._modelData[0] = 1; this._modelData[5] = 1; this._modelData[10] = 1; this._modelData[15] = 1;
    this.rocksAabb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    spots.forEach((s, i) => {
      const euler = [rand() * 0.6, rand() * Math.PI * 2, rand() * 0.6];
      const sc = s.hero ? [9, 6, 7.5] : [s.s * (0.8 + rand() * 0.6), s.s * (0.5 + rand() * 0.5), s.s * (0.8 + rand() * 0.6)];
      composeTRS([s.x, s.y, s.z], euler, sc, this._modelData, (1 + i) * 16);
      s.r = (0.95 * (sc[0] + sc[2])) / 2;
      const rad = Math.max(sc[0], sc[1], sc[2]) * 1.6;
      const ra = this.rocksAabb;
      if (s.x - rad < ra[0]) ra[0] = s.x - rad;
      if (s.y - rad < ra[1]) ra[1] = s.y - rad;
      if (s.z - rad < ra[2]) ra[2] = s.z - rad;
      if (s.x + rad > ra[3]) ra[3] = s.x + rad;
      if (s.y + rad > ra[4]) ra[4] = s.y + rad;
      if (s.z + rad > ra[5]) ra[5] = s.z + rad;
    });
    // Expand world & above-water AABBs by rocks so reflection/caustics frustum tests are conservative
    for (let k = 0; k < 3; k++) {
      this.worldAabb[k] = Math.min(this.worldAabb[k], this.rocksAabb[k]);
      this.worldAabb[k + 3] = Math.max(this.worldAabb[k + 3], this.rocksAabb[k + 3]);
      this.aboveAabb[k] = Math.min(this.aboveAabb[k], this.rocksAabb[k]);
      this.aboveAabb[k + 3] = Math.max(this.aboveAabb[k + 3], this.rocksAabb[k + 3]);
    }
    this.aboveAabb[1] = -0.5;
    this.shoreRocks = spots.filter((s) => !s.hero && islandHeight(s.x, s.z) > -3 && islandHeight(s.x, s.z) < 2.5);

    this.modelBuf = device.createBuffer({ size: this._modelData.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.modelBuf, 0, this._modelData);

    // Rock swash shelter maps
    const rm = buildRockMaps(this.shoreRocks, shore.extent, 512);
    this.rockIdxTex = device.createTexture({
      size: [rm.size, rm.size, 1], format: 'rg16sint',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      label: 'uw-rock-idx',
    });
    device.queue.writeTexture({ texture: this.rockIdxTex }, rm.idx, { bytesPerRow: rm.size * 4, rowsPerImage: rm.size }, [rm.size, rm.size, 1]);
    this.rockIdxView = this.rockIdxTex.createView();
    this.rockDataBuf = device.createBuffer({ size: rm.data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.rockDataBuf, 0, rm.data);

    // 2. Upload procedural floater template meshes (4 kinds)
    this.floaterMeshes = new Map();
    for (const kind of FLOATER_KINDS) {
      const tpl = getFloaterTemplate(kind);
      const vdata = interleavePNCA(tpl.mesh.positions, tpl.mesh.normals, tpl.mesh.colors);
      const vb = device.createBuffer({ size: vdata.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(vb, 0, vdata);
      this.floaterMeshes.set(kind, { vb, vertexCount: tpl.mesh.positions.length / 3, rough: tpl.rough, metal: tpl.metal });
    }

    // 3. Pipelines & Bind Groups
    const bgl0 = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'comparison' } },
        { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 6, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 7, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 8, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 9, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 10, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: 'cube' } },
        { binding: 11, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth', viewDimension: '2d' } },
        { binding: 12, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth', viewDimension: '2d' } },
        { binding: 13, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'sint', viewDimension: '2d' } },
        { binding: 14, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
        { binding: 15, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: 'cube' } },
        { binding: 16, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: 'cube' } },
      ],
    });
    const bgl1 = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      ],
    });

    this.bgl0 = bgl0;
    this.bgl1 = bgl1;
    this.layout = device.createPipelineLayout({ bindGroupLayouts: [bgl0, bgl1] });
    this.mod = device.createShaderModule({ code: TERRAIN_WGSL });
    this.vbLayout = [{
      arrayStride: 36,
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'float32x3' },
        { shaderLocation: 2, offset: 24, format: 'float32x3' },
      ],
    }];

    this.mainCamBuf = device.createBuffer({ size: 144, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    // Main camera override has eyeFlags.w = 0 (use u_w.viewProj)
    device.queue.writeBuffer(this.mainCamBuf, 0, new Float32Array(36));

    const mkBg0 = (camBuf) => device.createBindGroup({
      layout: bgl0,
      entries: [
        { binding: 0, resource: { buffer: sharedBuf } },
        { binding: 1, resource: { buffer: camBuf } },
        { binding: 2, resource: samplers.linRep },
        { binding: 3, resource: samplers.linClamp },
        { binding: 4, resource: samplers.cmp },
        { binding: 5, resource: shore.texture },
        { binding: 6, resource: shore.travel },
        { binding: 7, resource: shore.surf },
        { binding: 8, resource: caustics.nearView },
        { binding: 9, resource: caustics.deepView },
        { binding: 10, resource: sky.cube },
        { binding: 11, resource: shadows.sunDepthView },
        { binding: 12, resource: shadows.floatDepthView },
        { binding: 13, resource: this.rockIdxView },
        { binding: 14, resource: { buffer: this.rockDataBuf } },
        { binding: 15, resource: sky.irrCube },
        { binding: 16, resource: sky.prefCube },
      ],
    });
    this.mainBg0 = mkBg0(this.mainCamBuf);
    this._reflBg0Cache = new WeakMap();
    this._mkBg0 = mkBg0;

    // Per-draw uniform buffers + bind groups
    const mkDraw = (mode, baseInst, rough, metal) => {
      const buf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const ab = new ArrayBuffer(16);
      new Uint32Array(ab, 0, 2).set([mode, baseInst]);
      new Float32Array(ab, 8, 2).set([rough, metal]);
      device.queue.writeBuffer(buf, 0, ab);
      const bg = device.createBindGroup({
        layout: bgl1,
        entries: [{ binding: 0, resource: { buffer: buf } }, { binding: 1, resource: { buffer: this.modelBuf } }],
      });
      return { buf, bg };
    };
    this.terDraw = mkDraw(0, 0, 0.92, 0.0);
    this.rockDraw = mkDraw(1, 1, 0.85, 0.0);
    this.propDraws = new Map();
    for (const kind of FLOATER_KINDS) {
      const fm = this.floaterMeshes.get(kind);
      // One uniform buffer per kind; updated with each group's baseInst before draw
      this.propDraws.set(kind, Array.from({ length: MAX_FLOATER_INSTANCES }, (_, slot) => mkDraw(2, this.floaterBaseSlot + slot, fm.rough, fm.metal)));
    }

    this._pipes = new Map();
    this._staticBundles = new Map();
    this.getPipeline(msaa);

    // Shadow depth-only pipeline
    const shBgl0 = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } }],
    });
    const shBgl1 = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      ],
    });
    this.shBgl0 = shBgl0;
    const shMod = device.createShaderModule({ code: SHADOW_DEPTH_WGSL });
    this.shadowPipe = device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [shBgl0, shBgl1] }),
      vertex: {
        module: shMod,
        entryPoint: 'vs_shadow',
        buffers: [{ arrayStride: 36, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }] }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less-equal', depthBias: 2, depthBiasSlopeScale: 1.5 },
    });
    this.shSunBg0 = device.createBindGroup({ layout: shBgl0, entries: [{ binding: 0, resource: { buffer: shadows.sunCamBuf } }] });
    this.shFloatBg0 = device.createBindGroup({ layout: shBgl0, entries: [{ binding: 0, resource: { buffer: shadows.floatCamBuf } }] });
    this.shTerBg1 = device.createBindGroup({ layout: shBgl1, entries: [{ binding: 0, resource: { buffer: this.terDraw.buf } }, { binding: 1, resource: { buffer: this.modelBuf } }] });
    this.shRockBg1 = device.createBindGroup({ layout: shBgl1, entries: [{ binding: 0, resource: { buffer: this.rockDraw.buf } }, { binding: 1, resource: { buffer: this.modelBuf } }] });
    this.shFloatBg1s = Array.from({ length: MAX_FLOATER_INSTANCES }, (_, slot) => {
      const buf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(buf, 0, new Uint32Array([2, this.floaterBaseSlot + slot, 0, 0]));
      return { buf, bg: device.createBindGroup({ layout: shBgl1, entries: [{ binding: 0, resource: { buffer: buf } }, { binding: 1, resource: { buffer: this.modelBuf } }] }) };
    });

    this._floaterGroups = [];
  }

  getPipeline(msaa) {
    let p = this._pipes.get(msaa);
    if (!p) {
      p = this.device.createRenderPipeline({
        layout: this.layout,
        vertex: { module: this.mod, entryPoint: 'vs_terrain', buffers: this.vbLayout },
        fragment: { module: this.mod, entryPoint: 'fs_terrain', targets: [{ format: 'rgba16float' }] },
        primitive: { topology: 'triangle-list', cullMode: 'back', frontFace: 'ccw' },
        depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'greater-equal' },
        multisample: { count: msaa },
      });
      this._pipes.set(msaa, p);
    }
    return p;
  }

  _getStaticBundle(msaa, bg0, key) {
    if (typeof this.device.createRenderBundleEncoder !== 'function') return null;
    let b = this._staticBundles.get(key);
    if (!b) {
      const enc = this.device.createRenderBundleEncoder({
        colorFormats: ['rgba16float'],
        depthStencilFormat: 'depth32float',
        sampleCount: msaa,
      });
      enc.setPipeline(this.getPipeline(msaa));
      enc.setBindGroup(0, bg0);
      enc.setBindGroup(1, this.terDraw.bg);
      enc.setVertexBuffer(0, this.terVb);
      enc.setIndexBuffer(this.terIb, 'uint32');
      enc.drawIndexed(this.terIndexCount);
      enc.setBindGroup(1, this.rockDraw.bg);
      enc.setVertexBuffer(0, this.rockVb);
      enc.setIndexBuffer(this.rockIb, 'uint32');
      enc.drawIndexed(this.rockIndexCount, this.rockCount);
      b = enc.finish();
      this._staticBundles.set(key, b);
    }
    return b;
  }

  /** Sync active floater transforms grouped by kind into GPU modelBuf (single writeBuffer!). */
  syncFloaters(bodies) {
    this._floaterGroups.length = 0;
    if (!bodies.length) return;
    let slot = 0;
    for (const kind of FLOATER_KINDS) {
      const start = slot;
      for (const b of bodies) {
        if (b.kind !== kind || slot >= MAX_FLOATER_INSTANCES) continue;
        this._modelData.set(b.matrix, (this.floaterBaseSlot + slot) * 16);
        slot++;
      }
      if (slot > start) this._floaterGroups.push({ kind, start, count: slot - start });
    }
    if (slot > 0) {
      this.device.queue.writeBuffer(
        this.modelBuf,
        this.floaterBaseSlot * 64,
        this._modelData.buffer,
        this.floaterBaseSlot * 64,
        slot * 64,
      );
    }
  }

  _drawCulledStatic(renderPass, msaa, bg0, bundleKey, viewProj, aboveOnly) {
    if (!viewProj) {
      const bundle = this._getStaticBundle(msaa, bg0, bundleKey);
      if (bundle) { renderPass.executeBundles([bundle]); return; }
    }
    const planes = viewProj ? extractFrustumPlanesRZ(viewProj, this._planes) : null;
    const ra = this.rocksAabb;
    const rocksVis = !planes || aabbInFrustum(planes, ra[0], ra[1], ra[2], ra[3], ra[4], ra[5]);
    const tiles = this.terTiles;
    let visCount = 0;
    for (let i = 0; i < tiles.length; i++) {
      const a = tiles[i].aabb;
      if (aboveOnly && a[4] <= -0.5) continue;
      if (!planes || aabbInFrustum(planes, a[0], a[1], a[2], a[3], a[4], a[5])) visCount++;
    }
    if (visCount === 0 && !rocksVis) return;
    if (visCount === tiles.length && rocksVis && !aboveOnly) {
      const bundle = this._getStaticBundle(msaa, bg0, bundleKey);
      if (bundle) { renderPass.executeBundles([bundle]); return; }
    }
    renderPass.setPipeline(this.getPipeline(msaa));
    renderPass.setBindGroup(0, bg0);
    if (visCount > 0) {
      renderPass.setBindGroup(1, this.terDraw.bg);
      renderPass.setVertexBuffer(0, this.terVb);
      renderPass.setIndexBuffer(this.terIb, 'uint32');
      for (let i = 0; i < tiles.length; i++) {
        const t = tiles[i], a = t.aabb;
        if (aboveOnly && a[4] <= -0.5) continue;
        if (!planes || aabbInFrustum(planes, a[0], a[1], a[2], a[3], a[4], a[5])) {
          renderPass.drawIndexed(t.indexCount, 1, t.firstIndex);
        }
      }
    }
    if (rocksVis) {
      renderPass.setBindGroup(1, this.rockDraw.bg);
      renderPass.setVertexBuffer(0, this.rockVb);
      renderPass.setIndexBuffer(this.rockIb, 'uint32');
      renderPass.drawIndexed(this.rockIndexCount, this.rockCount);
    }
  }

  drawMain(renderPass, msaa = 4, viewProj = null) {
    this._drawCulledStatic(renderPass, msaa, this.mainBg0, `main:${msaa}`, viewProj, false);
    if (this._floaterGroups.length) {
      renderPass.setPipeline(this.getPipeline(msaa));
      renderPass.setBindGroup(0, this.mainBg0);
      for (const g of this._floaterGroups) {
        const fm = this.floaterMeshes.get(g.kind);
        renderPass.setBindGroup(1, this.propDraws.get(g.kind)[g.start].bg);
        renderPass.setVertexBuffer(0, fm.vb);
        renderPass.draw(fm.vertexCount, g.count);
      }
    }
  }

  drawReflection(renderPass, reflCamBuf, reflViewProj = null) {
    let bg0 = this._reflBg0Cache.get(reflCamBuf);
    if (!bg0) {
      bg0 = this._mkBg0(reflCamBuf);
      this._reflBg0Cache.set(reflCamBuf, bg0);
    }
    this._drawCulledStatic(renderPass, 1, bg0, 'refl:1', reflViewProj, true);
    if (this._floaterGroups.length) {
      renderPass.setPipeline(this.getPipeline(1));
      renderPass.setBindGroup(0, bg0);
      for (const g of this._floaterGroups) {
        const fm = this.floaterMeshes.get(g.kind);
        renderPass.setBindGroup(1, this.propDraws.get(g.kind)[g.start].bg);
        renderPass.setVertexBuffer(0, fm.vb);
        renderPass.draw(fm.vertexCount, g.count);
      }
    }
  }

  drawStaticShadow(renderPass) {
    renderPass.setPipeline(this.shadowPipe);
    renderPass.setBindGroup(0, this.shSunBg0);
    renderPass.setBindGroup(1, this.shTerBg1);
    renderPass.setVertexBuffer(0, this.terVb);
    renderPass.setIndexBuffer(this.terIb, 'uint32');
    renderPass.drawIndexed(this.terIndexCount);
    renderPass.setBindGroup(1, this.shRockBg1);
    renderPass.setVertexBuffer(0, this.rockVb);
    renderPass.setIndexBuffer(this.rockIb, 'uint32');
    renderPass.drawIndexed(this.rockIndexCount, this.rockCount);
  }

  drawFloatersShadow(renderPass) {
    if (!this._floaterGroups.length) return;
    renderPass.setPipeline(this.shadowPipe);
    renderPass.setBindGroup(0, this.shFloatBg0);
    for (const g of this._floaterGroups) {
      const fm = this.floaterMeshes.get(g.kind);
      renderPass.setBindGroup(1, this.shFloatBg1s[g.start].bg);
      renderPass.setVertexBuffer(0, fm.vb);
      renderPass.draw(fm.vertexCount, g.count);
    }
  }

  dispose() {
    this.terVb.destroy(); this.terIb.destroy();
    this.rockVb.destroy(); this.rockIb.destroy();
    this.modelBuf.destroy(); this.rockIdxTex.destroy(); this.rockDataBuf.destroy();
    this.mainCamBuf.destroy(); this.terDraw.buf.destroy(); this.rockDraw.buf.destroy();
    for (const fm of this.floaterMeshes.values()) fm.vb.destroy();
    for (const arr of this.propDraws.values()) for (const d of arr) d.buf.destroy();
    for (const d of this.shFloatBg1s) d.buf.destroy();
  }
}
