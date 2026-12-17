// The caldera, rocks, groves, reef and craft share the Gelatin opaque,
// reflection and shadow passes. All geometry is generated once on load.
import { computeSurfaceDerivatives } from '@gelatin/engine/geom';
import { buildMeshletHierarchy } from '@gelatin/engine/meshlet';
import { buildTerrain, computeVertexNormals } from './terrainGeometry.js';
import { ridgeRunoffVisibility } from './ridgeRunoff.js';
import { buildGroves, buildRiverGroves, settleGroves, groveContact, GROVE_AO_WGSL } from './groves.js';
import { buildPebbles, PEBBLE_AO_WGSL } from './pebbles.js';
import { buildWrack } from './wrack.js';
import { buildIntertidal } from './intertidal.js';
import { buildCrags } from './crags.js';
import { applyValleyVisibility } from './valleyVisibility.js';
import { channel, splitHeadwaters, streamSection } from './headwaters.js';
import { buildValley, riverCenter, riverHalfWidth } from './valley.js';
import { buildReef } from './reef.js';
import { applyReefVisibility } from './reefVisibility.js';
import { covePiles, coveRocks } from './cove.js';
import { surfRockEye, trackBounds, trackPose } from './routes.js';
import { buildPier } from './pier.js';
import { coastalSampleWGSL } from '../water/CoastalMemory.js';
import { bakeRockField, bakeWavePaths } from '../water/rockField.js';
import { f32ToF16Array } from '../engine/mipgen.js';
import { islandHeight } from './islandHeight.js';
import { fbm } from './noise.js';
import { FLOATER_KINDS, getFloaterTemplate } from './floaterMeshes.js';
import { markJetSkiFabric, JET_SKI_FINISH_WGSL } from './jetSkiFinish.js';
import { extractFrustumPlanesRZ, aabbInFrustum } from '../engine/frustum.js';
import {
  WATER_UNIFORMS_WGSL,
  SHORE_FUNCS_WGSL,
  SWASH_FUNCS_WGSL,
  ROCK_PATHS_WGSL,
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

/** Subdivide a unit icosahedron, then erode crevices and bake cavity occlusion. */
// Only split near bed joints on the two rocks that fill the frame. Share
// the new edges across every face, including the original icosahedron seams.
function refineJoints(verts, tris) {
  const split = verts.map(([x,y,z]) => {
    const n = fbm(x * 1.4 + 3, z * 1.4 + y * .7, 5, 21);
    const bed = y + .24 * x - .17 * z + .11 * n;
    const joint = .89 * x + .51 * z + .11 * y + .08 * n;
    return Math.min(Math.abs(bed - .56), Math.abs(bed - .23), Math.abs(bed + .22),
      Math.abs(joint + .29), Math.abs(joint - .41)) < .062;
  });
  const edges = new Map(), faces = [];
  function mid(a, b) {
    const key = Math.min(a, b) * split.length + Math.max(a, b);
    if (edges.has(key)) return edges.get(key);
    const u = verts[a], v = verts[b];
    const x = u[0]+v[0], y = u[1]+v[1], z = u[2]+v[2];
    const s = 1 / Math.hypot(x,y,z);
    const m = verts.length;
    verts.push([x*s, y*s, z*s]);
    edges.set(key, m);
    return m;
  }
  for (const tri of tris) {
    const [i,j,k] = tri;
    const n = Number(split[i]) + Number(split[j]) + Number(split[k]);
    if (n < 2) { faces.push(tri); continue; }
    const a = !split[i] ? j : !split[j] ? k : i;
    const b = !split[i] ? k : !split[j] ? i : j;
    const c = !split[i] ? i : !split[j] ? j : k;
    const ab = mid(a,b);
    if (n === 2) { faces.push([a,ab,c], [ab,b,c]); continue; }
    const bc = mid(b,c), ca = mid(c,a);
    faces.push([a,ab,ca], [ab,b,bc], [ca,bc,c], [ab,bc,ca]);
  }
  return faces;
}

export const buildForegroundRock = () => buildRockGeometry(44, true, true);

export function buildRockGeometry(detail = 19, weathered = false, refine = false) {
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
  let tris = [];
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

  if (refine) tris = refineJoints(verts, tris);
  const count = verts.length;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    let [vx, vy, vz] = verts[i];
    const n = fbm(vx * 1.4 + 3, vz * 1.4 + vy * 0.7, 5, 21);
    const facet = Math.abs(fbm(vx * 3.1, vy * 3.1 + vz, 3, 5));
    const crack = Math.abs(fbm(vx * 5.7 + vz * 1.9, vy * 5.7 - vz * 1.3, 2, 9));
    let d = 1 + 0.38 * n - 0.12 * facet - (0.06 * Math.max(0.12 - crack, 0)) / 0.12;
    let pocket = 0;
    if (weathered) {
      // Bed joints run through the solid, across triangle seams and round
      // the silhouette. Softer seams recess farther than the intact ribs.
      const grit = fbm(11 * vx - 5 * vz, 13 * vy + 4 * vz, 2, 123);
      const bed = vy + .24 * vx - .17 * vz + .11 * n + .018 * grit;
      const joint = .89 * vx + .51 * vz + .11 * vy + .08 * n + .016 * grit;
      const layer = Math.min(Math.abs(bed - .56), Math.abs(bed - .23), Math.abs(bed + .22));
      const split = Math.min(Math.abs(joint + .29), Math.abs(joint - .41));
      const seam = Math.max(0, 1 - layer / .067);
      const cleft = Math.max(0, 1 - split / .053);
      pocket = Math.max(seam * (.58 + .42 * facet), cleft * (.64 + .36 * crack));
      d += .018 * grit - .045 * seam * seam - .056 * cleft * cleft;
      if (refine) {
        // Erode a broken lip on one side of each bed. Angular chips and
        // deeper recesses where joints intersect catch sun and shadow.
        const chip = fbm(37 * vx + 17 * vz, 39 * vy - 13 * vz, 2, 72);
        const notch = Math.min(1, Math.max(0, (Math.max(seam, cleft) - .46 + .32 * chip) * 3.5));
        const wear = Math.max(seam, cleft);
        d -= notch * (.014 + .019 * Math.max(0, grit) + .018 * Math.min(seam, cleft));
        d += wear * (.012 * chip - .008 * Math.abs(grit));
        pocket += notch * .44;
        // Successive beds fracture back to different faces. The hard
        // ledges project over the softer seams, with the largest recess
        // at the wave-cut bench. Keep the surface single-valued along
        // each ray so the water, attached shells and shadow agree.
        const course = Math.floor((bed + .22) * 2.5);
        const rake = .19 * Math.sin(course * 3.7 + .8);
        const cut = Math.max(Math.abs(vx + rake * vz - .21 * vy),
          Math.abs(vz - .16 * vx + rake * vy), .96 * vy - .13 * vx);
        const edge = (.75 + .05 * Math.cos(6 * joint + course) + .021 * grit) / Math.max(.3, cut);
        const excess = Math.max(0, d - edge);
        const bench = Math.max(0, 1 - Math.abs(bed + .095 + .043 * grit) / .14);
        const voids = Math.max(0, .46 - Math.abs(grit + .28 * chip));
        d -= .66 * excess + bench * (.044 + .068 * voids) + .016 * Math.abs(chip);
        pocket += bench * (.18 + .46 * voids);
      }
    }
    vx *= d; vy *= d; vz *= d;
    vy -= (0.7 * Math.sin(vy * 8 * Math.PI)) / (8 * Math.PI);
    if (vy < -0.2) vy = -0.2 + (vy + 0.2) * 0.4;
    positions[i * 3] = vx; positions[i * 3 + 1] = vy; positions[i * 3 + 2] = vz;
    const c = Math.min(Math.max(0.78 + 0.9 * (d - 1), 0.42), 1) * (0.65 + 0.35 * Math.min(crack / 0.12, 1))
      * (1 - .25 * pocket);
    colors[i * 3] = c; colors[i * 3 + 1] = c; colors[i * 3 + 2] = c;
  }
  const indices = new Uint32Array(tris.length * 3);
  for (let i = 0; i < tris.length; i++) {
    indices[i * 3] = tris[i][0]; indices[i * 3 + 1] = tris[i][1]; indices[i * 3 + 2] = tris[i][2];
  }
  const normals = computeVertexNormals(positions, indices);
  // Bake pale exposed ridges and sheltered fissures once per shared mesh.
  // The existing vertex colours carry this through the reflection pass too.
  const attrs = computeSurfaceDerivatives(positions, normals, indices);
  for (let i = 0; i < count; i++) {
    const edge = attrs[4 * i], cavity = attrs[4 * i + 1];
    const base = colors[3 * i] * (.52 + .48 * cavity);
    const salt = edge * edge * cavity * .16;
    colors[3 * i] = base + salt;
    colors[3 * i + 1] = base + salt * .93;
    colors[3 * i + 2] = base + salt * .79;
  }
  return { positions, normals, colors, indices };
}

// Reuse Gelatin's cluster hierarchy across every basalt instance. Whole
// levels keep the silhouette closed and let the ordinary opaque, reflection
// and shadow passes share a single index buffer and the coloured vertices.
export function buildRockLevels({ positions, normals, indices }, options) {
  const asset = buildMeshletHierarchy({ positions, normals, indices }, options);
  const pool = asset.triangleIndices;
  let firstIndex = 0;
  const levels = asset.stats.perLodTriangles.map((triangles, i) => {
    const level = { firstIndex, count: triangles * 3, error: asset.lodRanges[i].minErr };
    firstIndex += level.count;
    return level;
  });
  if (firstIndex !== pool.length || levels[0].count !== indices.length) throw new Error('Invalid rock hierarchy');
  return { pool, levels, backend: asset.backend };
}

export function rockLevel(levels, projectedScale, previous = -1) {
  // Hysteresis between 1.35 and 1.8 pixels prevents small camera bob or
  // changes of heading from thrashing the detail level near a threshold.
  let k = previous < 0 ? 0 : previous;
  while (k > 0 && levels[k].error * projectedScale > 1.8) k--;
  while (k + 1 < levels.length && levels[k + 1].error * projectedScale <= 1.35) k++;
  return k;
}

export function placeRocks(count, rand) {
  const out = [];
  for (let i = 0; i < count * 6 && out.length < count; i++) {
    const a = rand() * Math.PI * 2;
    let r = 150;
    while (r < 700 && islandHeight(Math.cos(a) * r, Math.sin(a) * r) > 0) r += 4;
    r += (rand() - 0.6) * 40;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const h = islandHeight(x, z);
    // Keep the drawn contact footprints the only obstacles on this beach.
    if (Math.abs(x) < 65 && Math.abs(z - 144) < 57) continue;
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

export function composeTRS(pos, eulerXYZ, scale, out, off) {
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

// Measure contact on the actual tilted rock, not on an axis-aligned sphere.
// Each eighth of its underside needs a buried vertex outside the centre.
// A steep wall that would swallow most of the crown cannot support talus.
export function bankRockSink(heightAt, positions, model, r, sy) {
  const drop = new Float64Array(8).fill(Infinity);
  const inner = (.46 * r) ** 2, outer = (.65 * r) ** 2;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (y > -.26) continue;
    const u = model[0] * x + model[4] * y + model[8] * z;
    const v = model[2] * x + model[6] * y + model[10] * z;
    const d = u * u + v * v;
    if (d < inner || d > outer) continue;
    const k = Math.floor(Math.atan2(v, u) * 4 / Math.PI + .5) & 7;
    if (drop[k] <= 0) continue;
    const h = model[1] * x + model[5] * y + model[9] * z + model[13];
    const bed = heightAt(model[12] + u, model[14] + v);
    drop[k] = Math.min(drop[k], h + .055 * sy - bed);
  }
  const sink = Math.max(0, ...drop);
  return sink <= .34 * sy ? sink : null;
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

export function interleavePNCA(positions, normals, colors = null) {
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

// Only coastCaustic uses the interpolated phase and wave group, and only
// in the first 12 m of water. Mark every corner of a crossing triangle,
// including dry and deep neighbours, with a guard band around both ends.
// Green is replaced by the phase in vs_terrain before it reaches the bed.
export function markCausticVertices({ positions, indices }, packed) {
  for (let g = 7; g < packed.length; g += 9) packed[g] = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    const x = positions[3 * a + 1], y = positions[3 * b + 1], z = positions[3 * c + 1];
    if (Math.min(x, y, z) > .5 || Math.max(x, y, z) < -12.5) continue;
    packed[9 * a + 7] = packed[9 * b + 7] = packed[9 * c + 7] = 1;
  }
}

// Bake occlusion into the coast's unused red vertex channel once at load.
// Keep all dry neighbours for Gelatin's two-ring horizon estimate, but
// exclude the deep shelf from its adjacency graph and scratch allocations.
function bakeRidgeVisibility({ positions, indices }, packed) {
  const remap = new Int32Array(positions.length / 3);
  let n = 0;
  for (let i = 0; i < remap.length; ++i) {
    remap[i] = positions[3 * i + 1] > 0 ? n++ : -1;
  }
  const land = new Float32Array(3 * n);
  for (let i = 0; i < remap.length; ++i) {
    if (remap[i] < 0) continue;
    const v = 3 * remap[i], p = 3 * i;
    land[v] = positions[p]; land[v + 1] = positions[p + 1]; land[v + 2] = positions[p + 2];
  }
  const faces = new Uint32Array(indices.length);
  let k = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = remap[indices[i]], b = remap[indices[i + 1]], c = remap[indices[i + 2]];
    if (a < 0 || b < 0 || c < 0) continue;
    faces[k++] = a; faces[k++] = b; faces[k++] = c;
  }
  const attrs = computeSurfaceDerivatives(land, null, faces.subarray(0, k));
  for (let i = 0; i < remap.length; ++i) {
    const y = positions[3 * i + 1];
    if (y <= 5) continue;
    const cavity = 1 - attrs[4 * remap[i] + 1];
    const sky = 1 - 0.64 * cavity * Math.min((y - 5) / 7, 1);
    packed[9 * i + 6] = ridgeRunoffVisibility(positions[3 * i], y, positions[3 * i + 2], sky);
  }
}

function visible(planes, b) {
  return !planes || aabbInFrustum(planes, b[0], b[1], b[2], b[3], b[4], b[5]);
}

// The reflected view has an oblique clip plane at sea level. Prepare
// index ranges once, retaining each crossing triangle, plus a 2 cm guard
// against floating point roundoff. The main and shadow ranges stay intact.
function copyAboveSea(src, first, count, heights, dst, cursor) {
  for (let i = first; i < first + count; i += 3) {
    const a = src[i], b = src[i + 1], c = src[i + 2];
    if (Math.max(heights[a], heights[b], heights[c]) < -.02) continue;
    dst[cursor++] = a;
    dst[cursor++] = b;
    dst[cursor++] = c;
  }
  return cursor;
}

// A single inshore tile spans much more than the near-camera footprint.
// Subdivide its index stream, never its geometry. The original tile boxes
// still provide the cheap first rejection and drive WaterVisibility.
function coastRange(positions, packed, first, end) {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = first; i < end; i++) {
    const k = 3 * packed[i];
    const x = positions[k], y = positions[k + 1], z = positions[k + 2];
    x0 = Math.min(x0, x); x1 = Math.max(x1, x);
    y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    z0 = Math.min(z0, z); z1 = Math.max(z1, z);
  }
  // Retain a guard band for clip-space rounding at a frustum edge.
  return { first, end, bounds: [x0 - .02, y0 - .02, z0 - .02, x1 + .02, y1 + .02, z1 + .02] };
}

export function coastIndices({ positions, indices, tiles }) {
  const heights = new Float32Array(positions.length / 3);
  for (let i = 0; i < heights.length; i++) heights[i] = positions[i * 3 + 1];
  const packed = new Uint32Array(indices.length * 2);
  packed.set(indices);
  let cursor = indices.length;
  const main = [], mirror = [];
  const stride = 3 * 1024;
  for (const t of tiles) {
    const firstIndex = cursor;
    const ranges = [], reflected = [];
    const end = t.firstIndex + t.indexCount;
    for (let first = t.firstIndex; first < end; first += stride) {
      const stop = Math.min(end, first + stride);
      ranges.push(coastRange(positions, packed, first, stop));
      const start = cursor;
      cursor = copyAboveSea(indices, first, stop - first, heights, packed, cursor);
      if (cursor > start) reflected.push(coastRange(positions, packed, start, cursor));
    }
    main.push({ ...t, ranges });
    if (cursor > firstIndex) mirror.push({ firstIndex, indexCount: cursor - firstIndex, aabb: t.aabb, ranges: reflected });
  }
  return { packed: packed.subarray(0, cursor), main, mirror };
}

function drawCoastRanges(pass, tiles, visibleTiles, planes) {
  let first = 0, end = 0;
  for (let i = 0; i < tiles.length; i++) {
    if (!visibleTiles[i]) continue;
    const ranges = tiles[i].ranges;
    for (let j = 0; j < ranges.length; j++) {
      const r = ranges[j];
      if (!visible(planes, r.bounds)) continue;
      if (r.first !== end) {
        if (end > first) pass.drawIndexed(end - first, 1, first);
        first = r.first;
      }
      end = r.end;
    }
  }
  if (end > first) pass.drawIndexed(end - first, 1, first);
}

// Only the two dense, rigid, single-instance rocks merit extra index
// ranges. Partition the walking corridor into short boxes along X. Free
// cameras outside these bounds keep the complete Gelatin meshlet cut.
function rockEyeCells(hero) {
  if (hero) {
    const [x, y, z] = surfRockEye(heroRock);
    return { start: x - 1, width: 2, y, z, cells: 1 };
  }
  const [lo, south, hi, north] = trackBounds('Beach walk');
  const rock = coveRocks[0];
  return { start: lo - .5, width: (hi - lo + 1) / 6, y: trackPose('Beach walk', 0).eye[1],
    z: (south + north) * .5, cells: 6,
    // Also cover the two close flanks of the same outcrop. These are
    // spatial regions shared by every camera, including free movement.
    flanks: [
      { start: rock.x - 1.5, width: 3, y: 2.8, z: rock.z + 6, cells: 1 },
      { start: rock.x - 6, width: 3, y: 1.25, z: rock.z - 4, cells: 1 },
      { start: rock.x + 5, width: 4, y: 1.5, z: rock.z - 5, cells: 1 },
    ] };
}

// The rock pipeline uses back-face culling. For each geometric face normal
// n the maximum of n.(eye - a) is at a box corner picked by its signs.
// Reject only strictly negative maxima, padding every face of the eye box
// by another 25 cm. Preserve triangle order, winding and all silhouettes.
function copyRockViews(world, pool, cursor, source, cells, mirrored) {
  const ranges = [];
  for (let k = 0; k < cells.cells; ++k) {
    const firstIndex = cursor;
    const x = cells.start + k * cells.width, y = mirrored ? -cells.y : cells.y;
    for (let i = source.firstIndex; i < source.firstIndex + source.count; i += 3) {
      const a = pool[i] * 3, b = pool[i + 1] * 3, c = pool[i + 2] * 3;
      const ax = world[a], ay = world[a + 1], az = world[a + 2];
      const bx = world[b] - ax, by = world[b + 1] - ay, bz = world[b + 2] - az;
      const cx = world[c] - ax, cy = world[c + 1] - ay, cz = world[c + 2] - az;
      const nx = by * cz - bz * cy, ny = bz * cx - bx * cz, nz = bx * cy - by * cx;
      const dx = x - ax + (nx > 0 ? cells.width + .25 : -.25);
      const dy = y - ay + (ny > 0 ? .75 : -.75);
      const dz = cells.z - az + (nz > 0 ? .75 : -.75);
      if (nx * dx + ny * dy + nz * dz < 0) continue;
      pool[cursor++] = pool[i];
      pool[cursor++] = pool[i + 1];
      pool[cursor++] = pool[i + 2];
    }
    ranges.push({ firstIndex, count: cursor - firstIndex });
  }
  if (mirrored) cells.mirror = ranges;
  else cells.main = ranges;
  if (cells.flanks) for (const flank of cells.flanks) {
    cursor = copyRockViews(world, pool, cursor, source, flank, mirrored);
  }
  return cursor;
}

function rockEyeRange(cells, eye, seaClip, fallback) {
  if (Math.abs(eye[1] - (seaClip ? -cells.y : cells.y)) > .5 || Math.abs(eye[2] - cells.z) > .5) {
    if (cells.flanks) for (const flank of cells.flanks) {
      const range = rockEyeRange(flank, eye, seaClip, null);
      if (range) return range;
    }
    return fallback;
  }
  const k = Math.floor((eye[0] - cells.start) / cells.width);
  return (seaClip ? cells.mirror : cells.main)[k] ?? fallback;
}

function rockIndices(positions, pool, models, patches) {
  const heights = new Float32Array(positions.length / 3);
  if (heights.length > 65536) throw new Error('Rock vertex range exceeds uint16');
  const fixed = patches.filter(p => p.fixedSurface);
  const world = new Float64Array(positions.length);
  const extra = fixed.reduce((n, p) => {
    const cells = (p.views?.cells ?? 0) + (p.views?.flanks?.reduce((sum, f) => sum + f.cells, 0) ?? 0);
    return n + p.range.count * (1 + 2 * cells);
  }, 0);
  const packed = new Uint16Array(pool.length + extra + 1);
  packed.set(pool);
  let cursor = pool.length;
  for (const patch of fixed) {
    const { firstIndex: source, count, vertexStart, vertexEnd } = patch.range;
    // Keep instancing. A vertex can contribute to the reflection if it
    // reaches sea level on any member of this small, rigid group.
    heights.fill(-Infinity);
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let j = patch.first; j < patch.first + patch.count; j++) {
      const o = (j + 1) * 16; // slot zero is the identity
      for (let k = vertexStart; k < vertexEnd; k++) {
        const x = positions[3 * k], y = positions[3 * k + 1], z = positions[3 * k + 2];
        for (let d = 0; d < 3; d++) {
          const a = o + d;
          const v = models[a] * x + models[a + 4] * y + models[a + 8] * z + models[a + 12];
          if (patch.views) world[k * 3 + d] = v;
          b[d] = Math.min(b[d], v - .02);
          b[d + 3] = Math.max(b[d + 3], v + .02);
          if (d === 1) heights[k] = Math.max(heights[k], v);
        }
      }
    }
    patch.bounds = b;
    const firstIndex = cursor;
    cursor = copyAboveSea(pool, source, count, heights, packed, cursor);
    patch.mirrorRange = { firstIndex, count: cursor - firstIndex };
    if (patch.views && patch.count === 1) {
      cursor = copyRockViews(world, packed, cursor, patch.range, patch.views, false);
      cursor = copyRockViews(world, packed, cursor, patch.mirrorRange, patch.views, true);
    }
  }
  return packed.subarray(0, cursor + (cursor & 1)); // queue writes are word-aligned
}

// Shingle shares the packed scenery buffers. Cull individual deposits and
// coalesce their consecutive index ranges without building a per-frame list.
export function drawPebbleTiles(pass, planes, range, surfaceOnly) {
  let first = 0, count = 0;
  for (const tile of range.tiles) {
    if ((surfaceOnly && tile.bounds[4] < 0) || !visible(planes, tile.bounds)) continue;
    if (first + count !== tile.firstIndex) {
      if (count) pass.drawIndexed(count, 1, range.firstIndex + first, range.baseVertex);
      first = tile.firstIndex;
      count = 0;
    }
    count += tile.indexCount;
  }
  if (count) pass.drawIndexed(count, 1, range.firstIndex + first, range.baseVertex);
}

// Use clip W (positive forward depth in metres) to choose palm detail. We
// only need the depth of the nearest corner, so no inverse matrix is needed.
function nearDepth(vp, b) {
  if (!vp) return 0;
  return vp[15] + vp[3] * b[vp[3] < 0 ? 3 : 0] + vp[7] * b[vp[7] < 0 ? 4 : 1]
    + vp[11] * b[vp[11] < 0 ? 5 : 2];
}

// Bound both the detailed and proxy template. Either can extend beyond the other.
function groveEnvelope(vertices, indices, template, proxy) {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const mesh of [template, proxy]) {
    if (!mesh) continue;
    const end = mesh.firstIndex + mesh.count;
    for (let i = mesh.firstIndex; i < end; i++) {
      const k = (mesh.baseVertex + indices[i]) * 9;
      for (let d = 0; d < 3; d++) {
        b[d] = Math.min(b[d], vertices[k + d]);
        b[d + 3] = Math.max(b[d + 3], vertices[k + d]);
      }
    }
  }
  return b;
}

// Use the exact uploaded f32 matrices. After the transform, vs_terrain adds
// at most (1 + .32) * .2 = .264 m of gust along X. Leave at least 2 cm
// for f32 position and frustum arithmetic on every axis.
function storeGroveBox(boxes, models, slot, b) {
  for (let d = 0; d < 3; d++) {
    const m = slot * 16 + d;
    const margin = d === 0 ? .30 : .025;
    let lo = models[m + 12] - margin, hi = models[m + 12] + margin;
    for (let k = 0; k < 3; k++) {
      const a = models[m + 4 * k];
      lo += a * b[k + (a < 0 ? 3 : 0)];
      hi += a * b[k + (a < 0 ? 0 : 3)];
    }
    boxes[slot * 6 + d] = lo;
    boxes[slot * 6 + d + 3] = hi;
  }
}

function plantVisible(planes, b, slot) {
  const k = slot * 6;
  return aabbInFrustum(planes, b[k], b[k + 1], b[k + 2], b[k + 3], b[k + 4], b[k + 5]);
}

// Preserve the selected LOD and instance order. Work on each coalesced
// range so trimming its ends never costs an extra draw.
function drawGroveRun(pass, planes, b, range, first, count) {
  let end = first + count;
  if (planes) {
    while (first < end && !plantVisible(planes, b, first)) first++;
    while (first < end && !plantVisible(planes, b, end - 1)) end--;
  }
  if (end > first) pass.drawIndexed(range.count, end - first, range.firstIndex, range.baseVertex, first);
}

function uploadScenery(device, heightAt, groves, models, slot, inland = false, rockField, crags, colonies) {
  const { close, distant, thicket, lowThicket, marram } = groves;
  const reef = inland ? null : buildReef(heightAt), pier = inland ? null : buildPier(heightAt);
  if (reef) applyReefVisibility(reef);
  const pierProxy = inland ? null : buildPier(heightAt, true);
  const pebbles = buildPebbles(heightAt, inland, rockField);
  const wrack = inland ? null : buildWrack(heightAt, rockField);
  const meshes = [close, distant, thicket, lowThicket, groves.bracken, groves.lowBracken,
    marram, reef, pier, pierProxy, pebbles, wrack, colonies, crags].filter(Boolean);
  const vertices = new Float32Array(meshes.reduce((sum, m) => sum + 3 * m.positions.length, 0));
  const indices = new Uint32Array(meshes.reduce((sum, m) => sum + m.indices.length, 0));
  let baseVertex = 0, firstIndex = 0;
  function pack(mesh) {
    vertices.set(interleavePNCA(mesh.positions, mesh.normals, mesh.colors), baseVertex * 9);
    indices.set(mesh.indices, firstIndex);
    const range = { count: mesh.indices.length, firstIndex, baseVertex };
    baseVertex += mesh.positions.length / 3;
    firstIndex += mesh.indices.length;
    return range;
  }

  // The strand and shellfish have the same wet material and identity
  // transform as gravel. Append them to the same contiguous tiled draw.
  function packShore() {
    const range = { ...pack(pebbles), tiles: pebbles.tiles.slice() };
    for (const mesh of [wrack, colonies]) {
      if (!mesh) continue;
      const block = pack(mesh);
      for (let i = block.firstIndex; i < block.firstIndex + block.count; i++) {
        indices[i] += block.baseVertex - range.baseVertex;
      }
      for (const tile of mesh.tiles) {
        range.tiles.push({ ...tile, firstIndex: range.count + tile.firstIndex });
      }
      range.count += block.count;
    }
    return range;
  }

  // Each clump is one contiguous run of instances. Main and reflection use
  // the same transforms and only switch the template's index range.
  const groups = [];
  const groveBoxes = inland ? null : new Float32Array(models.length / 16 * 6);
  function place(instances, template, proxy, cell, radius, height, limit) {
    const envelope = groveBoxes && groveEnvelope(vertices, indices, template, proxy);
    const patches = new Map();
    for (const p of instances) {
      const key = Math.floor(p.x / cell) + 128 * Math.floor(p.z / cell);
      if (!patches.has(key)) patches.set(key, []);
      patches.get(key).push(p);
    }
    for (const patch of patches.values()) {
      const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      const first = slot;
      for (const p of patch) {
        const r = p.size * radius + 0.35;
        composeTRS([p.x, p.y, p.z], [0, p.yaw, 0], [p.size, p.height, p.size], models, slot++ * 16);
        if (groveBoxes) storeGroveBox(groveBoxes, models, slot - 1, envelope);
        b[0] = Math.min(b[0], p.x - r); b[3] = Math.max(b[3], p.x + r);
        b[1] = Math.min(b[1], p.y - p.height); b[4] = Math.max(b[4], p.y + p.height * height);
        b[2] = Math.min(b[2], p.z - r); b[5] = Math.max(b[5], p.z + r);
      }
      groups.push({ template, proxy, first, count: patch.length, bounds: b, limit });
    }
  }
  place(groves.palms, pack(close), pack(distant), 32, 8, 16, Infinity);
  const ferns = groves.bracken ? groves.scrub.filter(p => !p.bracken) : groves.scrub;
  place(ferns, pack(thicket), pack(lowThicket), 64, 3, 4, Infinity);
  if (groves.bracken) {
    place(groves.scrub.filter(p => p.bracken), pack(groves.bracken), pack(groves.lowBracken), 64, 3, 4, Infinity);
  }
  place(groves.grass, pack(marram), null, 16, 0.65, 1, 80);

  const scene = {
    groups, groveBoxes, reef: reef && pack(reef), pier: pier && pack(pier), pierProxy: pierProxy && pack(pierProxy),
    pebbles: packShore(),
    crags: crags && { ...pack(crags), tiles: crags.tiles },
    reefBounds: [-25, -10, 214, 25, 0, 265],
    pierBounds: [8, -5, 121, 25, 6, 168],
    vb: device.createBuffer({ label: inland ? 'uw-valley-scenery' : 'uw-coast-scenery',
      size: vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST }),
    ib: device.createBuffer({ label: inland ? 'uw-valley-indices' : 'uw-coast-indices',
      size: indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST }),
  };
  device.queue.writeBuffer(scene.vb, 0, vertices);
  device.queue.writeBuffer(scene.ib, 0, indices);
  return scene;
}

function uploadGroveContact(device, texture, groves, inland) {
  const data = f32ToF16Array(groveContact(groves, inland));
  device.queue.writeTexture({ texture, origin: [0, inland ? 128 : 0, 5] }, data,
    { bytesPerRow: 256 * 8 }, [256, 128, 1]);
}

// Keep the rider's gaze steadier than the deck. The helmet is the last
// part of this non-indexed mesh. Both passes pivot the complete shell,
// chin and visor about the same point inside the neoprene collar.
const RIDER_POSE_WGSL = /* wgsl */`
const HELMET_FIRST = ${getFloaterTemplate('jetski').mesh.helmetVertex}u;
fn riderPose(m: mat4x4f) -> mat4x4f {
  let pivot = vec3f(0.0, 1.249, 0.043);
  // Partial compensation only, up to about seven degrees on either axis.
  let tilt = clamp(vec2f(m[0].y, m[2].y) * vec2f(0.25, 0.36), vec2f(-0.12), vec2f(0.12));
  let right = normalize(vec3f(1.0, -tilt.x, 0.0));
  let up = normalize(vec3f(tilt.x, 1.0, tilt.y));
  let rotation = mat3x3f(right, up, cross(right, up));
  return m * mat4x4f(vec4f(right, 0.0), vec4f(up, 0.0), vec4f(rotation[2], 0.0),
                     vec4f(pivot - rotation * pivot, 1.0));
}
`;

export const TERRAIN_WGSL = /* wgsl */`
${WATER_UNIFORMS_WGSL}
${RIDER_POSE_WGSL}

struct CamOverride {
  viewProj: mat4x4f,
  viewMat: mat4x4f,
  eyeFlags: vec4f, // xyz = eye, w = useOverride (>0.5 for planar reflection)
};

struct DrawConfig {
  mode: u32,       // 0 terrain, 1 rock, 2 prop, 3 plant, 4 reef, 5 pier, 6 jet ski, 7 shingle, 8 cliff
  baseInst: u32,
  roughness: f32,
  metallic: f32,
};

// Group 0: Shared world uniforms, textures & rock shelter data.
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
@group(0) @binding(18) var sandTex: texture_2d<f32>;
@group(0) @binding(19) var rockField: texture_2d_array<f32>;
@group(0) @binding(20) var strataTex: texture_2d<f32>;
// The river uses this binding for its gravel. On the coast it carries
// the completed planar reflection for the thin film on exposed sand.
@group(0) @binding(21) var bedDetail: texture_2d<f32>;

// Group 1: Per-draw config + instance model matrices
@group(1) @binding(0) var<uniform> u_draw: DrawConfig;
@group(1) @binding(1) var<storage, read> models: array<mat4x4f>;

${SHORE_FUNCS_WGSL}
${SWASH_FUNCS_WGSL}
${ROCK_PATHS_WGSL}
${CAUSTICS_SAMPLE_WGSL}
${SHADOW_SAMPLING_WGSL}
${coastalSampleWGSL(17)}
${PEBBLE_AO_WGSL}
${GROVE_AO_WGSL}

struct TerIn {
  @location(0) pos: vec3f,
  @location(1) norm: vec3f,
  @location(2) col: vec3f,
};

// The large ground and reef draws use constant material IDs. The remaining
// small draws share the same pipeline and choose their material by uniform.
override SURFACE: u32 = 255u;
// Only the main coastal rock, sand and vegetation draws use this shortcut.
// Keep the original uniform tests for all inland and mirrored cameras.
override COAST_MAIN: bool = false;
fn surfaceMode() -> u32 {
  if (SURFACE != 255u) { return SURFACE; }
  return u_draw.mode;
}

struct TerOut {
  @builtin(position) clip: vec4f,
  @location(0) wPos: vec3f,
  @location(1) wNrm: vec3f,
  @location(2) vCol: vec3f,
  @location(3) jetLocal: vec3f,
  // A sliver of rope, a pebble or a leaflet may cover just one MSAA sample.
  // At the pixel centre its paint can extrapolate far outside the triangle.
  @location(4) @interpolate(perspective, centroid) paint: vec3f,
};

@vertex
fn vs_terrain(v: TerIn, @builtin(instance_index) ii: u32, @builtin(vertex_index) vi: u32) -> TerOut {
  var wp = v.pos;
  var wn = v.norm;
  var col = v.col;
  if (surfaceMode() == 4u) {
    // Negative red marks flexible seagrass. Keep its base rooted in the sand.
    if (col.r < 0.0) {
      col.r = -col.r;
      let flow = 1.85 * u_w.camPosTime.w + dot(wp.xz, vec2f(1.25, 0.7)) + wp.y;
      wp.x += 0.056 * sin(flow);
      wp.z += 0.022 * cos(0.77 * flow);
    }
  } else if (surfaceMode() != 0u && surfaceMode() != 5u && surfaceMode() < 7u) {
    var m = models[u_draw.baseInst + ii];
    if (surfaceMode() == 6u && vi >= HELMET_FIRST) { m = riderPose(m); }
    wp = (m * vec4f(v.pos, 1.0)).xyz;
    if (surfaceMode() == 1u || surfaceMode() == 3u) {
      // Rotation times nonuniform scale. Apply the inverse transpose so
      // highlights follow tilted rocks and stretched trunks and fronds.
      let scale2 = vec3f(dot(m[0].xyz, m[0].xyz), dot(m[1].xyz, m[1].xyz), dot(m[2].xyz, m[2].xyz));
      wn = normalize((m * vec4f(v.norm / scale2, 0.0)).xyz);
    } else {
      wn = normalize((m * vec4f(v.norm, 0.0)).xyz);
    }
    if (surfaceMode() == 3u) {
      let phase = dot(m[3].xz, vec2f(0.27, 0.41));
      let gust = sin(1.58 * u_w.camPosTime.w + phase) + 0.32 * sin(3.4 * u_w.camPosTime.w + phase + v.pos.x);
      wp.x += gust * clamp(v.pos.y * 0.013, 0.0, 0.2);
      col *= 0.78 + 0.43 * fract(phase);
    }
    if (surfaceMode() == 1u && !COAST_MAIN && u_w.rockParams.w < 0.0) {
      // Keep the baked cavity and the local height on the boulder. The
      // elevated river cannot use sea level as its only tide mark.
      col.g = v.pos.y;
      col.b = fract(dot(m[3].xz, vec2f(.139, .317)));
    } else if (surfaceMode() == 1u) {
      // Interpolate broad mineral bands on the actual rock triangles.
      // Preserve the baked ridge and cavity signal in red. Small cracks,
      // pores and salt crusts still use filtered world-space detail.
      col = vec3f(col.r, tn3(wp * .9), tn3(wp * 3.7 + 7.));
    }
  }
  var vp = u_w.viewProj;
  if (surfaceMode() == 0u && (COAST_MAIN || u_w.rockParams.w >= 0.0) && (COAST_MAIN || u_cam.eyeFlags.w < 0.5) &&
      u_w.shoreWave.x > 0.0 && v.col.g > 0.5) {
    // The offshore phase and amplitude envelopes vary over tens of metres.
    // Interpolate those two slow terms across the sand triangles in the
    // spare colour channels. Keep travel time and crests per fragment.
    let sunRay = refract(-u_w.sunDirBias.xyz, vec3f(0.0, 1.0, 0.0), 1.0 / 1.33);
    let entry = wp.xz + sunRay.xz / min(sunRay.y, -0.05) * max(-wp.y, 0.0);
    col = vec3f(col.r, shoreNoisePhase(entry), shoreGroup(entry));
  }
  if (!COAST_MAIN && u_cam.eyeFlags.w > 0.5) { vp = u_cam.viewProj; }
  return TerOut(vp * vec4f(wp, 1.0), wp, wn, col, select(vec3f(0.0), v.pos, surfaceMode() == 6u), col);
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

// Resolve the existing basalt joints up close. Farther away a single
// pixel can span several times the width of a crack. Filter the repeated
// line in phase space before it can break up into isolated dark dots.
fn basaltJoint(stratum: f32, width: f32, invDepth: f32, strength: f32, base: f32) -> f32 {
  let split = 1.0 - smoothstep(0.012, 0.095 + width, abs(sin(stratum * 6.2)));
  let sharp = max(base, split * strength);
  if (invDepth >= 0.025 || width <= 0.02) { return sharp; }

  // The zero-footprint line covers 3.408% of a half-wave. The symmetric
  // smoothstep kernel integrates to its radius. Fold at the nearest joint
  // and approach the mean once an entire period fits in the footprint.
  let cycles = 6.2 / PI;
  let span = width * cycles;
  let radius = min(0.5, span);
  let offset = abs(fract(stratum * cycles + 0.5) - 0.5);
  let kernel = (1.0 - smoothstep(0.0, radius, offset)) / radius;
  let coverage = 0.03408 * mix(kernel, 1.0, smoothstep(0.5, 1.0, span));
  let filtered = base + coverage * max(strength - base, 0.0);
  let weight = (1.0 - smoothstep(0.0125, 0.025, invDepth)) * smoothstep(0.02, 0.065, width);
  return mix(sharp, filtered, weight);
}

// Triplanar relief follows ledges around corners without UV seams. Filtering
// is driven by the screen footprint on each face of the projection.
fn stoneDetail(p: vec3f, normal: vec3f) -> vec3f {
  let s = normal * normal;
  let w = s * s / max(dot(s, s), 0.0001);
  return textureSample(strataTex, linRepSmp, p.zy).rgb * w.x
       + textureSample(strataTex, linRepSmp, p.xz).rgb * w.y
       + textureSample(strataTex, linRepSmp, p.xy).rgb * w.z;
}

struct StonePlane {
  color: vec3f,
  slope: vec2f,
};

// Fit a plane through three samples centred on this point. Resolve both
// colour and slope in the same footprint, including on grazing faces.
// Differencing the blended height in screen space picked up changes in
// triplanar weights and stamped 2x2 stair steps into the sunlit edges.
fn filteredPlane(uv: vec2f, footprint: f32) -> StonePlane {
  let resolution = f32(textureDimensions(strataTex, 0).x);
  let radius = max(1.15 / resolution, 0.65 * footprint);
  let mip = max(0.25, log2(max(1.0, resolution * footprint)));
  let a = textureSampleLevel(strataTex, linRepSmp, uv + radius * vec2f(0.0, -1.0), mip).rgb;
  let b = textureSampleLevel(strataTex, linRepSmp, uv + radius * vec2f(0.8660254, 0.5), mip).rgb;
  let c = textureSampleLevel(strataTex, linRepSmp, uv + radius * vec2f(-0.8660254, 0.5), mip).rgb;
  let relief = vec2f(0.071, -0.009);
  let dx = dot(b.rg - c.rg, relief) * 0.57735027;
  let dy = dot(b.rg + c.rg - 2.0 * a.rg, relief) / 3.0;
  return StonePlane((a + b + c) / 3.0, vec2f(dx, dy) / radius);
}

fn stonePlane(uv: vec2f) -> StonePlane {
  return filteredPlane(uv, max(length(dpdx(uv)), length(dpdy(uv))));
}

fn materialNormal(p: vec3f, normal: vec3f, height: f32) -> vec3f {
  let dx = dpdx(p);
  let dy = dpdy(p);
  let u = cross(dy, normal);
  let v = cross(normal, dx);
  let det = dot(dx, u);
  let change = (dpdxFine(height) * u + dpdyFine(height) * v) * sign(det);
  // Limit extreme perturbations at silhouettes and tiny subpixel faces.
  return normalize(normal - change / max(max(abs(det), 1e-10), 1.18 * length(change)));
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

// Film thickness, aerated coverage and dampness on the exposed crag.
// Trace to the same mesh cut and reflected wave as the spray. This is a
// material response on solid stone, independent of the displacement grid.
fn rockRunoff(p: vec3f, crag: vec3f, grain: vec3f, cove: bool) -> vec3f {
  if (p.y < -0.85 || p.y > 2.6 || u_w.shoreWave.x <= 0.0) { return vec3f(0.0); }
  let incident = u_w.shoreParams.zw;
  let wall = sampleRockField(p.xz);
  let facing = smoothstep(-0.23, 0.58, -dot(wall.xy, incident));
  var face = facing * (1.0 - wall.w) * smoothstep(-3.0, -1.65, wall.z);
  if (cove) {
    // The smaller cove rocks also receive a thin wash along the flanks.
    // Stop before the crest of each rock and fade uncut, submerged shelves.
    face = (0.53 + 0.47 * facing) * (1.0 - 0.74 * wall.w)
         * smoothstep(-1.08, -0.33, wall.z) * (1.0 - smoothstep(0.12, 0.48, wall.z));
  }
  face *= smoothstep(-0.85, -0.22, p.y);
  if (face <= 0.0) { return vec3f(0.0); }
  let gap = 0.14;
  let e = p.xz + wall.xy * (gap - wall.z);
  let sh = shoreSample(e);
  let tr = travelSample(e);
  let amplitude = u_w.shoreWave.x * shoreGroup(e) * shoreExposure(shoreDir(sh, tr));
  let surf = surfSample(e);
  let head = min(amplitude, 0.42 * min(max(-sh.x, 0.0), surf) + 0.035);
  let omega = sqrt(9.81 * TWO_PI / u_w.shoreWave.y) * u_w.shoreWave.z;
  let k = omega * inverseSqrt(9.81 * clamp(-sh.x, 0.42, 14.0));
  let offset = shoreNoisePhase(e) - rockPhaseLag(e, sh.x);
  let t = u_w.camPosTime.w;
  let phase = omega * (tr.x + t) + offset - 2.0 * k * gap;
  let secondary = (phase - offset) * inverseSqrt(0.61) + offset * 1.37 + 2.1;
  let pulse = max(smoothstep(-0.38, 0.92, cos(phase)),
                  0.46 * smoothstep(-0.38, 0.92, cos(secondary)));
  // The draining tail peaks after the wall pressure. Its footprint
  // contracts into channels, leaving glossy dark stone above them.
  let drain = smoothstep(-0.57, 0.85, cos(phase - 1.49));
  let strength = pulse + 0.76 * drain * (1.0 - pulse);
  let across = dot(p.xz - u_w.rockParams.xy, vec2f(-incident.y, incident.x));
  let grooves = tn(vec2f(across * 1.77 + 0.36 * crag.r, p.y * 0.76));
  var reach = head * (0.58 + 2.93 * strength) * (0.42 + 0.58 * face);
  var supply = smoothstep(0.015, 0.2, head);
  var retained = 0.0;
  if (cove) {
    // Sample seaward of the mesh cut. The history tile is deliberately empty
    // inside stone. A damp patch on the beach cannot wet the entire cliff.
    let memory = coastalSample(e);
    let wave = head * (1.0 - 0.84 * wall.w) * (0.82 + 1.78 * facing) * strength;
    let shallow = smoothstep(-0.54, 0.025, sh.x);
    var wash = 0.0;
    if (shallow > 0.0) {
      // Match the thin wedge in interact(), including the sheltered side.
      let front = uprush(e, min(amplitude, 0.42 * surf + 0.02) * smoothstep(0.35, 0.8, length(sh.zw)), omega * t + offset);
      let sheet = front.x * swashLevel(front.y) * (1.0 - 0.87 * wall.w) - sh.x;
      wash = sh.x + clamp(sheet * 0.62, -0.22, 0.135);
      supply = mix(supply, smoothstep(-0.018, 0.075, sheet), shallow);
    }
    reach = mix(wave, wash + wave * 0.64, shallow);
    retained = memory.z * (1.0 - smoothstep(0.01, 0.29, p.y - max(sh.x, 0.0) - head * (0.67 + grooves)));
  }
  let top = min(2.31, reach * (0.53 + 0.82 * grooves) + select(0.32, 0.12, cove) * (grain.r - 0.5));
  // Let thin channels drain downhill. Using run-up height as a texture
  // coordinate projects the phase contours back onto the stone as stripes.
  let cut = dot(p.xz, incident);
  let rivulet = tn(vec2f(across * 10.4 + 1.47 * grooves + .57 * cut + 1.25 * crag.g,
                         p.y * 3.9 + 1.5 * cut + 1.8 * t + .66 * grain.r));
  let sheet = 1.0 - smoothstep(select(-0.26, -0.086, cove), 0.08, p.y - top);
  let coat = sheet * face * supply;
  let bubbles = 0.48 * rivulet + 0.24 * grain.b + 0.19 * grain.r + 0.09 * grooves;
  let foam = coat * smoothstep(0.45, 0.78, bubbles + 0.11 * pulse) * (0.26 + 0.51 * strength);
  let damp = face * max(retained, 1.0 - smoothstep(0.0, select(0.63, 0.26, cove), p.y - top - head * drain))
           * (1.0 - smoothstep(2.33, 2.6, p.y));
  return vec3f(0.05 * coat, foam, damp);
}

// Sheet thickness, breaking edge, retained moisture and rock contact.
fn evalSwash(xz: vec2f, hgt: f32, camXZ: vec2f) -> vec4f {
  if (!COAST_MAIN && u_w.rockParams.w < 0.0) { return vec4f(0.0); }
  if (hgt < -0.3 || hgt >= 1.74 * u_w.shoreWave.x) { return vec4f(0.0); }
  let S = swashWithPhase(xz, shoreNoisePhase(xz) - rockPhaseLag(xz, hgt));
  let dim = vec2i(textureDimensions(rockIdxTex, 0));
  let uv = xz / u_w.shoreParams.x + 0.5;
  var rk = vec2f(0.0);
  let field = sampleRockField(xz);
  if (field.z < 63.0) {
    rk = vec2f(field.w, 0.0);
  } else if (all(uv >= vec2f(0.0)) && all(uv <= vec2f(1.0))) {
    let px = clamp(vec2i(uv * vec2f(dim)), vec2i(0), dim - vec2i(1));
    let ids = textureLoad(rockIdxTex, px, 0).xy;
    rk = max(rockSwash(xz, S.dir, ids.x), rockSwash(xz, S.dir, ids.y));
  }
  let R = S.R * (1.0 - 0.87 * rk.x);
  let up = 1.0 + 1.1 * rk.y;
  // Crevices at the foot of a boulder hold water between washes. Reuse
  // the mesh cut, fading vertically where the rock tapers away from it.
  let contact = (1.0 - smoothstep(-0.13, 0.27, field.z)) * smoothstep(-0.30, -0.11, hgt)
              * (1.0 - smoothstep(0.11, 0.38, hgt)) * smoothstep(0.0, 0.14, 1.74 * u_w.shoreWave.x - hgt);
  let supply = smoothstep(0.01, 0.055, R);
  if (supply <= 0.0) { return vec4f(0.0, 0.0, 0.0, contact); }
  let reach = R * up;
  if (hgt > reach) {
    let wick = 1.0 - smoothstep(0.0, max(0.036, 0.5 * reach), hgt - reach);
    return vec4f(0.0, 0.0, 0.5 * wick * supply, contact);
  }
  let s = S.s;
  var eta = R * swashLevel(s);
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
  let dry = select(s + 1.0 - sPass, s - sPass, s >= sPass) * TWO_PI / max(S.w, 1e-4);
  // Blend the edge of the wetted footprint. With a hard cut at R even
  // a tiny change in wave group could flip a whole patch from wet to dry.
  let moisture = mix(exp(-dry / 5.0), 1.0, smoothstep(-aa, aa, th));
  let retained = mix(0.5, moisture, smoothstep(0.0, 0.033, reach - hgt));
  return vec4f(vec3f(max(th, 0.0), edge, retained) * supply, contact);
}

fn brdfEnvAB(rg: f32, nv: f32) -> vec2f {
  let r = rg * vec4f(-1.0, -0.0275, -0.572, 0.022) + vec4f(1.0, 0.0425, 1.04, -0.04);
  let a = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
  return vec2f(-1.04, 1.04) * a + r.zw;
}

// Close canyon walls, gravel bars and vegetation share a much smaller
// lighting path. There is no tidal history or ocean shoreline inland.
fn valleyLight(i: TerOut, Ng: vec3f, eye: vec3f, mirror: bool) -> vec4f {
  let p = i.wPos;
  let V = normalize(eye - p);
  let dist = distance(eye, p);
  let L = u_w.sunDirBias.xyz;
  let sun = u_w.sunColorFloatBias.xyz;
  let sky = textureSampleLevel(skyIrrCube, linClampSmp, Ng, 0.0).rgb;
  var N = Ng;
  var color = select(i.vCol, i.paint, surfaceMode() == 3u);
  var specular = 0.0;
  var ambient = 0.83;
  let leaf = surfaceMode() == 3u;
  if (leaf) {
    // Let warm light through the back of thin fronds.
    let uv = (p.xz + p.y * vec2f(0.67, -0.82)) * 0.9;
    let mottling = textureSample(strataTex, linRepSmp, uv);
    color *= vec3f(0.81,0.75,0.64) * (0.49 + mottling.b * 1.08);
    ambient = 0.63 + 0.18 * smoothstep(1.0, 7.0, p.y);
  } else {
    let flat = smoothstep(0.51,0.94,Ng.y);
    let stream = select(0.0, i.vCol.b, surfaceMode() == 0u);
    var jointPos = p;
    var wall = 0.0;
    var flute = 0.0;
    if (surfaceMode() == 0u || surfaceMode() == 8u) {
      // Bend the broad fracture network across both the canyon and its
      // projecting slabs. Keep the fine mineral grain in true metre space.
      wall = smoothstep(1.8,6.2,p.y) * (1.0 - flat) * (1.0 - stream);
      let fold = sin(vec2f(dot(p,vec3f(.253,.364,-.207)), dot(p,vec3f(.71,.057,.493))));
      jointPos += wall * vec3f(.83 * fold.x, .61 * fold.y - .32 * fold.x, -.74 * fold.x);
      flute = fold.y + .29 * fold.x;
    }
    let base = stoneDetail(jointPos * vec3f(0.094, 0.14, 0.094), Ng);
    let rock = stoneDetail(p * vec3f(0.43,0.72,0.43) + vec3f(0.36,0.06,0.17), Ng);
    let blotch = textureSample(strataTex, linRepSmp, vec2f(p.x + 0.6 * p.z, p.y + 0.15 * p.z) * 0.031);
    let cracks = max(base.g, 0.78 * rock.g);
    let oxide = smoothstep(0.31,0.69,base.r * 0.58 + 0.3 * blotch.r + rock.b * 0.12);
    let stone = mix(vec3f(0.046,0.053,0.052), vec3f(0.27,0.219,0.146), oxide);
    let ledges = 0.5 * flat + base.b * 0.69 + 0.34 * blotch.b + 0.17 * cracks;
    let boulder = surfaceMode() == 1u;
    let waterline = select(p.y, i.vCol.g + .12 * (base.r - .5), boulder && p.z < .45 && p.y > 11.);
    let damp = 1.0 - smoothstep(1.0, 14.0, length(vec2f(max(abs(p.x) - 3.0,0.0), p.z)));
    let growth = smoothstep(0.5,0.77,ledges + 0.14 * damp + 0.32 * (rock.r - 0.5))
               * smoothstep(-0.1,1.2,p.y + base.r - 0.6) * (1.0 - smoothstep(24.0,48.0,p.y))
               * (1.0 - .96 * stream);
    let moss = mix(vec3f(0.009,0.024,0.007),vec3f(0.104,0.168,0.041),smoothstep(0.31,0.78,rock.b + 0.35 * (base.r-0.5)));
    let cavity = clamp(0.17 + base.r * 1.04 + 0.63 * rock.r + 0.38 * (rock.b - 0.5) - 0.76 * cracks,0.17,1.49);
    color = mix(stone, moss, growth) * cavity;
    if (surfaceMode() == 0u || surfaceMode() == 8u) {
      // Rain darkens long flutes, leaving warmer iron stains on the drier
      // shoulders. Break each trail at a different seam in the parent rock.
      let seep = smoothstep(.24,1.04,.57 * flute + .83 * (1.0 - blotch.r) + .24 * cracks);
      let rind = mix(vec3f(1.06,.96,.86), vec3f(.55,.69,.75), seep);
      color *= mix(vec3f(1.0), rind, wall * (1.0 - .78 * growth));
    }
    if (surfaceMode() == 8u) {
      // Exposed ledges bleach, while fractured undersides and the deep
      // vertical seams are sheltered. Keep the mesh's baked cavity tint.
      // Crag tint has symmetric red and blue offsets. Recover its original
      // green here so the attribute can carry sky visibility instead.
      let tint = vec3f(i.vCol.r, .5 * (i.vCol.r + i.vCol.b), i.vCol.b);
      color *= tint * mix(vec3f(0.79,0.85,0.86),vec3f(1.18,1.13,1.05),flat);
    }
    let wet = max(max(stream, damp * 0.76), 1.0 - smoothstep(0.04,0.82,waterline + 0.44 * (base.r-0.5)));
    if (boulder) {
      let stained = mix(vec3f(.052,.063,.061),vec3f(.24,.184,.129),.59 * oxide + .41 * i.vCol.b);
      let lichen = growth * smoothstep(.13,.76,waterline) * (.4 + .56 * blotch.g);
      color = mix(stained, moss, lichen) * cavity * (0.61 + .6 * i.vCol.r);
    }
    color *= 1.0 - 0.43 * wet;
    // Subpixel pits contribute to roughness as they recede. Reconstructing
    // their normals from a single screen derivative creates checkerboard
    // highlights, particularly on wet boulders seen across the gorge.
    let nearDetail = 1.0 - smoothstep(4.0, 32.0, dist);
    // Keep mineral speckle in the colour. Its high frequencies become
    // square glints when differentiated in 2x2 shading groups.
    var bump = (base.r * 0.133 - 0.041 * base.g) * (.69 + .31 * nearDetail)
             + (0.008 + 0.018 * nearDetail) * (rock.r + .28 * rock.g);
    if (!mirror) {
      // This is the fine grit between the larger, individually modelled stones.
      let uv = p.xz * 0.86 + 0.018 * blotch.rb;
      let dx = dpdx(uv); let dy = dpdy(uv);
      let bar = flat * max(stream * .76, 1.0 - smoothstep(-0.02,1.14,p.y + 0.54 * (base.r - 0.5)));
      if (!boulder && bar > 0.001) {
        let chips = textureSampleGrad(bedDetail,linRepSmp,uv,dx,dy);
        let gravel = mix(vec3f(0.157,0.144,0.117),vec3f(0.61,0.46,0.27),base.r) * (0.48 + rock.r);
        let grit = mix(vec3f(0.25,0.25,0.23),vec3f(0.77,0.65,0.44),blotch.r) * (chips.b + 0.07);
        color = mix(color, mix(gravel,grit,0.45 * chips.a) * (1.0 - wet * 0.34),bar);
        bump *= 1.0 - 0.86 * bar;
        N = normalize(Ng + vec3f(chips.r-0.5,0.0,chips.g-0.5) * (bar * 0.62));
      }
      if (surfaceMode() == 0u) { color *= groveAO(p.xz, true); }
      N = materialNormal(p, N, bump);
      specular = (0.035 + 0.22 * wet) * (0.59 + 0.41 * nearDetail)
               * pow(max(dot(N,normalize(V+L)),0.0),25.0 + 14.0 * nearDetail);
    }
    ambient = (0.54 + 0.29 * flat) * (0.73 + 0.32 * cavity);
    if (surfaceMode() == 0u || surfaceMode() == 8u) { ambient *= i.vCol.g; }
  }
  let below = max(-p.y,0.0);
  let rsun = refract(-L, vec3f(0.0,1.0,0.0), 0.75188);
  let entry = p.xz + rsun.xz / min(rsun.y,-0.05) * below;
  let fw = fwidth(entry);
  let shade = sampleSunShadowOnly(select(p + Ng * 0.04, vec3f(entry.x,0.05,entry.y),below > 0.04));
  let nl = dot(N,select(L,-rsun,below > 0.04));
  var diffuse = max(nl,select(0.0,0.095 - nl * 0.32,leaf));
  if (below > 0.03) {
    let focus = waveCaustic(entry, below, log2(max(1.0,max(fw.x,fw.y) * CAUSTIC_TEXELS_PER_M)));
    diffuse *= mix(1.0,focus,u_w.foamTintCaustic.w * smoothstep(0.05,0.6,below));
    color *= exp(-u_w.absorptionSkyLod.xyz * below / max(-rsun.y,0.2));
  }
  let lit = color * sky * ambient + (color * diffuse + specular) * sun * shade;
  let haze = marineLight(-V,L,sun,sky);
  return vec4f(mix(lit,haze,marineMist(dist,u_w.opticsParams.w)),1.0);
}

// The 12 m FFT tile already focuses light from short ripples. Project
// it through the longer shore swell as well. Backtrack a refracted ray
// at first order in slope. The two crest phases match shoreWavesFrag.
fn coastCaustic(entry: vec2f, depth: f32, lod: f32, envelope: vec2f) -> f32 {
  var sampleXZ = entry;
  if (depth < 12.0 && u_w.shoreWave.x > 0.0 && (COAST_MAIN || u_w.rockParams.w >= 0.0)) {
    let tr = travelSample(entry);
    var phase = envelope.x;
    var group = envelope.y;
    if (surfaceMode() != 0u) {
      phase = shoreNoisePhase(entry);
      group = shoreGroup(entry);
    }
    let omega = sqrt(9.81 * TWO_PI / u_w.shoreWave.y) * u_w.shoreWave.z;
    let t = (u_w.camPosTime.w + tr.x) * omega;
    let slope = dot(vec2f(1.0, 0.576166), sin(vec2f(t + phase, 1.2803688 * t + 1.37 * phase + 2.1)));
    let a = min(0.42 * depth, u_w.shoreWave.x * shoreExposure(tr.yz) * tr.w * group);
    let k = omega * inverseSqrt(9.81 * max(depth, 0.3));
    let fade = 1.0 - smoothstep(6.0, 12.0, depth);
    sampleXZ -= tr.yz * (0.25 * depth * fade * clamp(a * k * slope, -0.32, 0.32));
  }
  // The finite sun disc and unresolved capillary waves spread each
  // focus with distance. Preserve unit flux for uniform illumination.
  let spread = max(lod, log2(max(1.0, depth * 0.022 * CAUSTIC_TEXELS_PER_M)));
  let contrast = 1.0 / (1.0 + depth * u_w.underParams.x * 1.7);
  return mix(1.0, waveCaustic(sampleXZ, depth, spread), contrast);
}

${JET_SKI_FINISH_WGSL}

@fragment
fn fs_terrain(i: TerOut) -> @location(0) vec4f {
  let isRefl = !COAST_MAIN && u_cam.eyeFlags.w > 0.5;
  let camPos = select(u_w.camPosTime.xyz, u_cam.eyeFlags.xyz, isRefl);
  let tTime = u_w.camPosTime.w;
  let sunDir = u_w.sunDirBias.xyz;
  let sunColor = u_w.sunColorFloatBias.xyz;
  let absorption = u_w.absorptionSkyLod.xyz;

  // Uniform control flow derivatives (move rock-only dpdx/dpdy/fwPosLen inside uniform mode == 1u!)
  let fwXZ = fwidth(i.wPos.xz);

  let Ng = normalize(i.wNrm);
  if (!COAST_MAIN && u_w.rockParams.w < 0.0 && (surfaceMode() < 2u || surfaceMode() == 3u || surfaceMode() == 8u)) {
    return valleyLight(i, Ng, camPos, isRefl);
  }
  let dxyN = max(abs(dpdx(Ng)), abs(dpdy(Ng)));
  let geoRough = max(max(dxyN.x, dxyN.y), dxyN.z);
  let hgt = i.wPos.y;
  let flat_ = clamp(Ng.y, 0.0, 1.0);
  let wdepth = select(max(-hgt, 0.0), 0.0, isRefl);
  let rsun = refract(-sunDir, vec3f(0.0, 1.0, 0.0), 1.0 / 1.33);
  let entry = i.wPos.xz + rsun.xz / min(rsun.y, -0.05) * wdepth;
  let fwc = fwidth(entry);
  let causticLod = log2(max(max(fwc.x, fwc.y) * CAUSTIC_TEXELS_PER_M, 1.0));

  let painted = surfaceMode() == 3u || surfaceMode() == 5u || surfaceMode() == 7u;
  var albedo = select(i.vCol, i.paint, painted);
  var jetPixelHeight = 0.0;
  var jetDielectric = 0.04;
  var jetSheen = 0.0;
  var rough = u_draw.roughness;
  // Specialised ground, basalt, foliage and shingle draws are dielectrics.
  // Let those pipelines discard the unused metallic multiscattering lobe.
  let dielectricDraw = SURFACE == 0u || SURFACE == 1u || SURFACE == 3u || SURFACE == 7u;
  var metal = select(u_draw.metallic, 0.0, dielectricDraw);
  var varnish = 0.0;
  var N = Ng;
  var runoff = vec3f(0.0);
  var useRunoff = false;

  if (surfaceMode() == 7u) {
    // Roll mineral colour around the rim, then settle coarse grains into
    // the fractures. Their packed slopes survive filtering at grazing angles.
    let mineral = stoneDetail(i.wPos * 1.87, Ng);
    let pigment = mineral.r + 0.28 * mineral.g;
    let wet = 1.0 - smoothstep(0.025, 0.48, hgt + 0.12 * (pigment - 0.5));
    let vein = smoothstep(0.32, 0.84, mineral.g) * smoothstep(0.26, 0.63, pigment);
    let grain = (mineral.b - 0.52) * 0.39 + (pigment - 0.49) * 0.69;
    albedo = mix(albedo, vec3f(0.72, 0.68, 0.57), 0.17 * vein);
    albedo *= (1.0 + grain) * (1.0 - 0.32 * wet);
    let tidal = smoothstep(-0.30, 0.0, hgt);
    rough = mix(0.77, 0.39, wet) + 0.17 * grain + 0.25 * smoothstep(0.0, 0.16, wdepth);
    varnish = wet * smoothstep(-0.08, 0.03, hgt) * 0.5;
    let uv = (i.wPos.xz + i.wPos.y * vec2f(0.63, -0.47)) * 1.34;
    let du = dpdx(uv);
    let dv = dpdy(uv);
    if (tidal > 0.0 && !isRefl) {
      // Match the larger axis on the rolled shoulder. Resolving isolated
      // bright grains along its shorter axis produces dancing highlights.
      let texels = f32(textureDimensions(sandTex, 0).x);
      let footprint = texels * texels * max(dot(du, du), dot(dv, dv));
      let grit = textureSampleLevel(sandTex, linRepSmp, uv, 0.5 * log2(max(1.0, footprint)) + 0.25);
      let polish = smoothstep(0.27, 0.79, mineral.r + 0.27 * grit.b - 0.32 * mineral.g);
      let salt = smoothstep(0.43, 0.79, grit.b + 0.36 * mineral.g);
      let dust = vec3f(0.66, 0.53, 0.39) * (0.57 + 0.54 * grit.b);
      albedo *= 1.0 + tidal * (0.68 * (grit.b - 0.53) - 0.28 * mineral.g);
      albedo = mix(albedo, dust, tidal * salt * (0.22 - 0.16 * polish));
      rough = mix(rough, 0.85 - 0.29 * wet - 0.091 * polish + 0.10 * (grit.b - 0.5), tidal);
      varnish *= 0.13 + 0.38 * polish;
      let chips = grit.rg - 0.5;
      let g = vec3f(chips.x, dot(chips, vec2f(0.63, -0.47)), chips.y);
      N = normalize(Ng - (g - Ng * dot(g, Ng)) * tidal * (0.69 - 0.38 * polish));
    }
  } else if (surfaceMode() == 6u) {
    // Derivatives must be evaluated before the depth-dependent early return.
    jetPixelHeight = fwidth(i.jetLocal.y);
    let finish = jetSkiFinish(i, Ng);
    albedo = finish.base;
    N = finish.normal;
    rough = finish.rough;
    metal = finish.metal;
    varnish = finish.coat;
    jetDielectric = finish.dielectric;
    jetSheen = finish.sheen;
  } else if (surfaceMode() == 3u && !isRefl) {
    let p = i.wPos.xz + i.wPos.y * vec2f(0.67, -0.82);
    let mottling = tn(p * 2.8);
    let fleck = tn(p * 13.2);
    let textureWeight = 1.0 - smoothstep(0.03, 0.14, max(fwXZ.x, fwXZ.y));
    albedo *= 0.78 + 0.43 * mottling + (fleck - 0.5) * 0.48 * textureWeight;
  } else if (surfaceMode() == 5u && !isRefl) {
    let p = i.wPos;
    let isDeck = abs(Ng.y) > 0.75;
    // The end beams overlap both piles. A world-space box turns the
    // grain sideways partway down the uprights and their knee braces.
    let horizontal = isDeck || albedo.r < 0.0;
    albedo.r = abs(albedo.r);
    let postUV = vec2f(p.y, p.x + 0.79 * p.z);
    let longUV = vec2f(p.x - 0.32 * p.z, select(p.y, p.z + 0.32 * p.x, isDeck));
    let uv = select(postUV, longUV, horizontal);
    let ring = textureSample(strataTex, linRepSmp, uv * vec2f(0.56, 1.67));
    let pores = textureSample(strataTex, linRepSmp, uv * vec2f(1.43, 3.1) + 0.026 * ring.r);
    let wood = smoothstep(0.11, 0.26, (albedo.g - albedo.b) / max(albedo.g, 0.01))
             * (1.0 - smoothstep(2.0, 3.0, albedo.r / max(albedo.g, 0.01)));
    let steel = albedo.b > albedo.g && albedo.r > 0.14;
    let scars = (1.0 - smoothstep(0.10, 0.27, ring.a)) * smoothstep(0.19, 0.56, ring.r);
    let wet = 1.0 - smoothstep(0.15, 0.61, p.y + 0.29 * ring.r - 0.11 * pores.b);
    let salt = smoothstep(0.51, 0.71, pores.b) * (1.0 - smoothstep(0.02, 0.23, abs(p.y + 0.19 * ring.r - 0.56)));
    let algae = smoothstep(0.34, 0.75, ring.r + 0.15 * pores.a) * wet;
    let grain = clamp(0.21 + 1.02 * ring.a + 0.56 * pores.a - 0.45 * scars + 0.21 * (ring.b - 0.5), 0.19, 1.65);
    let bleach = vec3f(0.56, 0.50, 0.40) * (0.74 + 0.46 * ring.r);
    let oldOak = mix(albedo, bleach, 0.33 * smoothstep(0.42, 0.86, ring.r + 0.17 * ring.b));
    albedo = mix(albedo, mix(oldOak * grain, vec3f(0.063, 0.096, 0.048) * grain, 0.79 * algae), wood);
    albedo = mix(albedo * (1.0 - 0.28 * wet), bleach, 0.68 * wood * salt);
    N = materialNormal(p, Ng, (0.0021 * ring.a + 0.0013 * pores.a - 0.0012 * scars + wet * 0.0033 * pores.b) * wood);
    metal = select(0.0, 0.87, steel);
    rough = select(mix(0.57 + 0.23 * ring.a, 0.29, wet), 0.22 + 0.14 * ring.b, steel);
    varnish = select(max(0.36 * wet, 0.0), 0.72, steel);
  } else if (surfaceMode() == 4u) {
    let p = i.wPos;
    // The green sign is constant across each face. Use the mip-filtered
    // pore channel on living tissue and reserve deep fissures for the rock.
    let living = albedo.g < 0.0;
    albedo.g = abs(albedo.g);
    let shelf = stoneDetail(p * select(0.65, 0.87, living), Ng);
    let polyps = stoneDetail(p * 2.17 + vec3f(0.37, 0.12, 0.58), Ng);
    let footprint = fwidth(p);
    var relief: f32;
    if (living) {
      // Undo the fracture term from weathering() to recover the broad
      // pigment variation between patches of polyps.
      let pigment = shelf.r + 0.28 * shelf.g;
      // The fine pore map has about 104 cells per metre. Raise a pale
      // rim around each recessed centre only when it spans several pixels.
      // Use the two existing filtered samples so growth follows the mesh.
      let resolved = 1.0 - smoothstep(.0016, .0058, max(footprint.x, max(footprint.y, footprint.z)));
      let pore = (1.0 - smoothstep(.16, .41, polyps.b)) * resolved;
      let rim = (1.0 - smoothstep(.025, .122, abs(polyps.b - .385))) * resolved;
      let band = smoothstep(.39, .75, shelf.b) * smoothstep(.30, .68, pigment);
      albedo *= clamp(.09 + .96 * pigment + .43 * shelf.b + .42 * polyps.b, .42, 1.66);
      albedo *= (1.0 - .44 * pore + .25 * rim) * mix(vec3f(.97, .87, .86), vec3f(1.07, 1.08, 1.19), band);
      relief = .007 * pigment + .0018 * shelf.b + .00075 * polyps.b + .00066 * rim - .0009 * pore;
    } else {
      let algae = smoothstep(0.41, 0.72, shelf.r * 0.8 + polyps.r * 0.38) * (0.55 + 0.45 * flat_);
      let sponge = smoothstep(0.55, 0.81, shelf.b + 0.28 * polyps.g) * smoothstep(0.48, 0.67, polyps.r);
      let cavity = clamp(1.0 - 0.83 * shelf.g - 0.59 * polyps.g, 0.19, 1.0);
      let fleck = 0.38 + 0.64 * polyps.b + 0.66 * shelf.r + 0.23 * (polyps.r - 0.5);
      albedo *= mix(vec3f(1.27, 1.15, 1.05), vec3f(0.78, 1.03, 0.59), algae);
      albedo = mix(albedo, vec3f(0.69, 0.28, 0.18), 0.56 * sponge) * (cavity * fleck);
      relief = 0.033 * shelf.r + 0.009 * polyps.r + 0.0016 * polyps.b;
    }
    N = materialNormal(p, Ng, relief);
    // The reef is fully submerged. The water/limestone interface has
    // very low specular reflectance. Shade it directly in the transmitted
    // light field, omitting the above-water GGX and sky-reflection lobes.
    let direct = sampleCombinedShadow(vec3f(entry.x, 0.05, entry.y));
    let pattern = coastCaustic(entry, wdepth, causticLod, i.vCol.gb);
    let flux = max(0.0, mix(1.0, pattern, u_w.foamTintCaustic.w * mix(0.94, 0.62, smoothstep(1.5, 6.0, wdepth))));
    let solar = max(sunDir.y, 0.0);
    let trans = 0.98 * (1.0 - pow(1.0 - solar, 5.0));
    let bounce = vec3f(0.76, 0.91, 0.83) * (solar * (0.10 + 0.20 * (1.0 - flat_)));
    let ambient = textureSampleLevel(skyIrrCube, linClampSmp, N, 0.0).rgb;
    let incident = dot(N, -rsun);
    let diffuse = select(max(incident, 0.0), max(incident, 0.066 - 0.074 * incident), living);
    let irradiance = ambient * 0.90 + sunColor * (bounce + vec3f(direct * trans * flux * diffuse));
    let path = wdepth * (0.6 / max(-rsun.y, 0.1) + 0.4);
    return vec4f(albedo * irradiance * exp(-absorption * path), 1.0);
  } else if (surfaceMode() < 2u) {
    var n1 = i.vCol.g;
    if (surfaceMode() == 0u) { n1 = tn(i.wPos.xz * 0.08); }
    var dampHeight = hgt;
    var settling = 0.0;
    var shingle = 0.0;

    if (surfaceMode() == 1u) {
      let r1 = i.vCol.g;
      let r2 = i.vCol.b;
      let strata = sin(hgt * 2.2 + r1 * 3.0) * 0.5 + 0.5;
      var rockCol = mix(vec3f(0.085, 0.09, 0.102), vec3f(0.35, 0.29, 0.21), r1 * 0.6 + strata * 0.25 + r2 * 0.15);
      // Recesses stay damp as the raised ridges dry. Break up the tide mark
      // using the same eroded beds and pits as the stone beneath it.
      dampHeight += 0.26 * (r1 - 0.5) + 0.13 * (r2 - 0.5);
      let tide = (1.0 - smoothstep(0.23, 0.95 + 0.43 * r1, dampHeight)) * smoothstep(-3.0, -0.8, hgt);
      rockCol = mix(rockCol, vec3f(0.093, 0.113, 0.076) * (0.7 + 0.6 * r2), tide * 0.67);
      rockCol = mix(rockCol, vec3f(0.80, 0.78, 0.72), smoothstep(0.7, 0.92, flat_) * smoothstep(1.0, 2.0, hgt) * smoothstep(0.55, 0.8, r2) * 0.55);
      albedo = rockCol; // vertex cavity AO applied after wet-pore darkening (matches upstream vertex-color multiply order)

      if (!isRefl) {
        let p = i.wPos;
        let scale = vec3f(0.19, 0.32, 0.19);
        let q = p * scale;
        let x = stonePlane(q.zy);
        let y = stonePlane(q.xz);
        let z = stonePlane(q.xy);
        let s = Ng * Ng;
        let w = s * s / dot(s, s);
        let crag = x.color * w.x + y.color * w.y + z.color * w.z;
        let grain = stoneDetail(p * 1.48 + vec3f(0.17, 0.32, 0.23), Ng);
        let stratum = p.y + dot(p.xz, vec2f(0.32, -0.11)) + 0.32 * r2 + 0.055 * crag.r;
        let crack = basaltJoint(stratum, fwidth(stratum), i.clip.w,
                                smoothstep(0.32, 0.66, r1 + 0.3 * grain.r), crag.g);
        let shell = smoothstep(0.63, 0.81, grain.b + 0.16 * crag.g)
                  * (1.0 - smoothstep(0.15, 0.86, abs(hgt + 0.32 * crag.r - 0.44)));
        dampHeight += 0.14 * (crag.r - 0.5) - 0.10 * crack;
        let patina = smoothstep(0.44, 0.86, r2 + 0.19 * grain.r + 0.13 * crack) * tide;
        albedo *= mix(vec3f(1.0), vec3f(0.73, 1.19, 0.60), patina);
        // Salt blooms on dry ledges. Exposed iron stains the fracture
        // margins, leaving small, cooler inclusions on intact planes.
        let salt = smoothstep(.49, .76, grain.b + .26 * crag.g)
                 * smoothstep(.31, .96, dampHeight) * (.24 + .76 * flat_);
        let oxide = smoothstep(.43, .75, crag.r + .29 * crack) * (1. - tide);
        albedo *= mix(vec3f(.85, .92, 1.03), vec3f(1.23, .93, .68), oxide);
        albedo = mix(albedo, vec3f(.57, .54, .46), .49 * salt);
        albedo *= clamp(-.14 + 1.03 * crag.r + .83 * grain.b + .67 * grain.r - .76 * crack - .82 * grain.g, .18, 1.92);
        albedo = mix(albedo, vec3f(0.55, 0.51, 0.38), 0.61 * shell);
        // Rotate each local gradient into the same world axes before mixing.
        let gradient = scale * (vec3f(0.0, x.slope.yx) * w.x + vec3f(y.slope.x, 0.0, y.slope.y) * w.y
                               + vec3f(z.slope, 0.0) * w.z);
        let tangent = gradient - Ng * dot(gradient, Ng);
        N = normalize(Ng - tangent * inverseSqrt(1.0 + 3.2 * dot(tangent, tangent)));
        let delta = p.xz - u_w.rockParams.xy;
        let toCove = abs(p.xz - vec2f(0.0, 144.0));
        let cove = max(toCove.x, toCove.y) < 28.0;
        useRunoff = cove || dot(delta, delta) < 2.25 * u_w.rockParams.z * u_w.rockParams.z;
        if (useRunoff) { runoff = rockRunoff(p, crag, grain, cove); }
      }
    } else {
      let n2 = tn(i.wPos.xz * 0.6);
      let n3 = tn(i.wPos.xz * 0.013);
      let sandLine = 1.7 + 1.45 * n3 + 0.65 * n1 + .46 * (n2 - .5);
      let sand = mix(vec3f(0.91, 0.82, 0.66), vec3f(0.67, 0.51, 0.32), n1) * (0.88 + 0.24 * n2);
      // Moisture wicks further up the bank in fine-grained patches. This
      // only affects the material. The swash always uses the mesh height.
      dampHeight += 0.14 * (n1 - 0.5) + 0.078 * (n2 - 0.5);
      // Broken patches of turtle grass between sand bars make the depth
      // and the shape of the shoals legible even from high above the rim.
      let meadow = smoothstep(0.48, 0.67, n1 * 0.38 + n3 * 0.41 + n2 * 0.21) * smoothstep(0.61, 3.15, -hgt);
      let seabed = mix(vec3f(0.78, 0.69, 0.52), vec3f(0.056, 0.119, 0.085), meadow) * (0.72 + 0.43 * n2);
      let grass = mix(vec3f(0.045, 0.12, 0.035), vec3f(0.18, 0.27, 0.073), n1) * (0.65 + 0.55 * n2);
      let rock = mix(vec3f(0.088, 0.094, 0.096), vec3f(0.28, 0.245, 0.197), n2) * (0.64 + 0.55 * n3);
      var tc = mix(seabed, sand, smoothstep(-0.35, 0.18, hgt));
      tc = mix(tc, grass, smoothstep(sandLine, sandLine + 1.5, hgt) * smoothstep(0.62, 0.8, flat_));
      tc = mix(tc, rock, smoothstep(0.78, 0.62, flat_) * smoothstep(-6.0, 1.0, hgt));
      tc = mix(tc, rock, smoothstep(69.0, 100.0, hgt + n1 * 13.0));
      if (!isRefl) {
        // Long vertical rain channels cross shorter, dipping beds. Project
        // onto all three faces so a near-vertical wall keeps its resolution.
        let terrainDX = dpdx(i.wPos);
        let terrainDY = dpdy(i.wPos);
        let inland = smoothstep(sandLine, sandLine + 2.4, hgt);
        if (inland > 0.0) {
          let tile = vec3f(0.026, 0.0074, 0.026);
          let q = i.wPos * tile + vec3f(0.071 * n3, 0.024 * n1, -0.046 * n3);
          let dx = terrainDX * tile;
          let dy = terrainDY * tile;
          let s = Ng * Ng;
          let w = s * s / dot(s, s);
          let ribs = textureSampleGrad(strataTex, linRepSmp, q.zy, dx.zy, dy.zy).rgb * w.x
                   + textureSampleGrad(strataTex, linRepSmp, q.xz, dx.xz, dy.xz).rgb * w.y
                   + textureSampleGrad(strataTex, linRepSmp, q.xy, dx.xy, dy.xy).rgb * w.z;
          let bedPlane = mat3x2f(vec2f(0.016, 0.007), vec2f(0.0, 0.045), vec2f(-0.021, -0.004));
          let bedUV = bedPlane * i.wPos + vec2f(0.048 * n3, 0.031 * n1);
          let bedFit = filteredPlane(bedUV, max(length(bedPlane * terrainDX), length(bedPlane * terrainDY)));
          let bed = bedFit.color;
          let fissure = max(ribs.g, bed.g * 0.69);
          let pale = smoothstep(0.27, 0.71, 0.64 * ribs.r + 0.36 * bed.r + 0.23 * (n3 - 0.5));
          let basalt = mix(vec3f(0.052, 0.059, 0.064), vec3f(0.265, 0.233, 0.184), pale);
          // Soil collects on benches and damp cuts. Interrupt the canopy
          // with individual clumps along the exposed ledges.
          let leaves = 0.64 * ribs.b + 0.36 * bed.b;
          let pocket = 0.28 * (n1 - 0.5) + 0.36 * (n3 - 0.5) + 0.68 * (leaves - 0.5);
          // The old height threshold let ground cover climb all the way
          // up sheer faces. Soil accumulates in breaks between harder ribs.
          let scour = .21 * smoothstep(.43,.65, ribs.r + .36 * (bed.r - .5));
          let scrub = smoothstep(0.48, 0.74, flat_ + pocket + 0.08 * fissure - scour)
                    * (1.0 - smoothstep(63.0, 105.0, hgt + 17.0 * n1));
          let canopy = mix(vec3f(0.016, 0.047, 0.022), vec3f(0.108, 0.183, 0.039),
                           smoothstep(0.31, 0.76, leaves + 0.31 * (bed.r - 0.5)));
          let cavity = clamp(0.91 + 0.85 * (bed.r - 0.5) + 0.48 * (ribs.b - 0.5) - 0.51 * fissure, 0.21, 1.48);
          tc = mix(tc, mix(basalt, canopy, scrub) * cavity, inland);
          // Bed relief is attached to the hillside. Differentiating the
          // scrub mask in screen space put a checkerboard on distant faces.
          let gradient = (bedFit.slope * bedPlane) * (inland * mix(5.2, 2.3, scrub));
          let tangent = gradient - Ng * dot(gradient, Ng);
          N = normalize(Ng - tangent * inverseSqrt(1.0 + 3.1 * dot(tangent, tangent)));
        }
      }
      albedo = tc;

      if (!isRefl) {
        // Preserve both pixel axes for grazing views. Compute derivatives
        // before rejecting distant tiles and steep faces.
        let p = i.wPos.xz;
        let uvA = p / 4.8 + vec2f(0.27 * n1, 0.05 * n2 + 0.16 * n1);
        let turn = mat2x2f(vec2f(0.8, -0.6), vec2f(0.6, 0.8));
        let uvB = turn * p * 0.67 + 0.15 * n2;
        let ax = dpdx(uvA);
        let ay = dpdy(uvA);
        let bx = dpdx(uvB);
        let by = dpdy(uvB);
        let px = max(fwXZ.x, fwXZ.y);
        let sandMask = (1.0 - smoothstep(sandLine - 0.5, sandLine + 0.5, hgt))
                     * smoothstep(0.85, 0.95, flat_) * (1.0 - smoothstep(0.10, 0.26, px));
        if (sandMask > 0.001) {
          let sandA = textureSampleGrad(sandTex, linRepSmp, uvA, ax, ay);
          let sandB = textureSampleGrad(sandTex, linRepSmp, uvB, bx, by);
          let sorted = (sandA.a - 0.5) * (0.38 + 0.7 * n2) + 0.48 * (sandB.a - 0.5);
          // Fine, dark grains below the ripple crest hold water longest.
          // Both scales are mip-filtered before the moisture threshold.
          settling = sandMask * (sorted - 0.15 * (sandB.b - 0.5));
          dampHeight -= 0.083 * settling;
          // Backwash leaves broken deposits of dark mineral grains and
          // pale shell chips along successive, uneven high-water marks.
          let oldRun = abs(dampHeight - 0.38 + 0.13 * (n3 - 0.5) + 0.05 * sorted);
          let newRun = abs(dampHeight - 0.15 - 0.18 * (n1 - 0.5));
          let edge = min(oldRun, newRun * 1.54);
          let line = 1.0 - smoothstep(0.002, 0.032 + 0.067 * px, edge);
          let deposit = line * smoothstep(0.4, 0.78, n2 + 1.14 * sorted);
          let grain = 0.84 * (sandA.b - 0.5) + 0.91 * (sandB.b - 0.5);
          let shell = smoothstep(0.74, 0.94, max(sandA.b, sandB.b) + 0.09 * deposit);
          let shore = smoothstep(-0.47, -0.035, hgt);
          let tint = vec3f(0.31, 0.41, 0.51) * sorted + vec3f(0.37, 0.43, 0.48) * deposit
                   + shore * (vec3f(0.29, 0.30, 0.28) * sorted + vec3f(0.24, 0.23, 0.18) * deposit);
          // The same carbonate chips are stained and partly buried in the
          // submerged meadows. Preserve the pale, dry chips on the beach.
          let stained = smoothstep(.4, 2., wdepth) * (.5 + .5 * meadow);
          let base = albedo * max(vec3f(0.14), 1.0 - tint)
                   * clamp(1.0 + (1.16 + 0.40 * shore) * grain, 0.22, 1.31 - 0.17 * stained);
          let chip = mix(vec3f(.96, .89, .76), albedo * 1.27, stained);
          albedo = mix(albedo, min(mix(base, chip, shell * (1.0 - .48 * stained)), vec3f(.98)), sandMask);
          rough += sandMask * (0.18 * sorted - 0.33 * shell - 0.06);

          // The active swash smooths out relief. Wind ripples return
          // above the wet line and stronger wave ripples below it.
          let wash = smoothstep(-0.54, 0.02, hgt) * (1.0 - smoothstep(0.24, 0.87, dampHeight));
          let ripple = mix(.40, 1.0, smoothstep(.2,.8,n2)) * (1.0 + .29 * smoothstep(.2,.62,hgt));
          let g = (sandA.rg - 0.5) * (0.49 * ripple)
                + transpose(turn) * (sandB.rg - 0.5) * (0.17 + 0.15 * shore);
          N = normalize(N - vec3f(g.x, 0.0, g.y) * sandMask * (1.0 - 0.53 * wash));
        }
        shingle = 1.0 - pebbleAO(i.wPos.xz, px);
        albedo *= 1.0 - shingle;
        dampHeight -= 0.091 * shingle;
        if (hgt > 0.5) { albedo *= groveAO(i.wPos.xz, false); }
      }
    }

    // At depth the sand is fully saturated and lit by the refracted sun.
    // Its water/mineral interface has very low specular contrast. Treat it
    // as diffuse, retaining the ripples, caustics, skylight and direct shadows.
    if (surfaceMode() == 0u && wdepth >= 0.8) {
      let path = wdepth * (0.6 / max(-rsun.y, 0.1) + 0.4);
      let bed = albedo * .6 * exp(-absorption * path);
      let sky = textureSampleLevel(skyIrrCube, linClampSmp, N, 0.0).rgb;
      let shade = sampleCombinedShadow(vec3f(entry.x, 0.05, entry.y));
      let flux = coastCaustic(entry, wdepth, causticLod, i.vCol.gb);
      let strength = u_w.foamTintCaustic.w * mix(0.85, 0.34, smoothstep(1.4, 9.0, wdepth));
      let focus = max(0.0, mix(1.0, flux, strength));
      let transmitted = 0.98 * (1.0 - pow(1.0 - max(sunDir.y, 0.0), 5.0));
      let light = sunColor * (shade * transmitted * focus * max(dot(N, -rsun), 0.0));
      return vec4f(bed * (sky * 0.9 + light), 1.0);
    }
    var sw = vec4f(runoff.x, 0.0, runoff.z, 0.0);
    if (!useRunoff) { sw = evalSwash(i.wPos.xz, hgt, camPos.xz); }
    var history = vec4f(0.0);
    if (surfaceMode() == 0u && (COAST_MAIN || u_w.rockParams.w >= 0.0)) { history = coastalSample(i.wPos.xz); }
    let wick = select(vec2f(0.083, 0.27 + 0.12 * n1), vec2f(0.12, 0.43 + 0.2 * n1), surfaceMode() == 1u);
    let wet = max(max(1.0 - smoothstep(wick.x, wick.y, dampHeight - 0.095 * sw.w), sw.z), history.z);
    let darkening = select(vec3f(0.47, 0.415, 0.35), vec3f(0.59, 0.61, 0.63), surfaceMode() == 1u);
    albedo *= mix(vec3f(1.0), mix(darkening, vec3f(0.6), smoothstep(0.0, -0.8, hgt)), wet);
    let film = smoothstep(0.0, 0.032 + 0.035 * n1, sw.x) * smoothstep(-0.05, 0.05, hgt);
    albedo *= mix(vec3f(1.0), vec3f(0.9, 0.97, 0.97), smoothstep(0.0, 0.06, sw.x) * film);
    let fwP = max(fwXZ.x, fwXZ.y);
    if (sw.y > 0.0) {
      var lace = smoothstep(0.75 - 0.4 * sw.y, 0.92 - 0.3 * sw.y, tn(i.wPos.xz * 3.1 + tTime * 0.15) * 0.6 + tn(i.wPos.xz * 7.3) * 0.4);
      lace = mix(lace, 0.3, smoothstep(0.05, 0.3, fwP));
      albedo = mix(albedo, albedo * 0.4 + vec3f(0.42, 0.41, 0.38), min(sw.y * 1.4, 1.0) * lace * 0.7);
    }
    let drying = smoothstep(0.46, 0.99, history.z) * smoothstep(-0.15, 0.0, hgt);
    varnish = max(film, drying) * smoothstep(-0.08, 0.02, hgt);
    if (surfaceMode() == 0u) {
      // Saturated grains darken first. A much thinner layer of free water
      // reflects the sky after the wave recedes. Drain that film from high
      // points first, retaining short streaks in rills and by buried stones.
      let basin = clamp(0.51 + 1.42 * settling + 0.54 * shingle, 0.0, 1.0);
      let fresh = smoothstep(0.51, 0.97, max(history.z, sw.z) + (basin - 0.5) * 0.22);
      let edge = 1.0 - smoothstep(0.024, 0.175, dampHeight);
      // The last thin film survives in the dark troughs. Exposed crests
      // regain their roughness as soon as the water drains through them.
      let glaze = max(fresh, edge * (0.22 + 0.75 * basin));
      // The rendered wave supplies its own interface. Attenuate the bed's
      // specular lobe by local water thickness rather than a sea-level cut.
      let covered = smoothstep(0.003, 0.061, max(sw.x, -hgt));
      varnish = glaze * (1.0 - covered);
      let dampRoughness = mix(rough, 0.39 - 0.14 * basin, wet);
      rough = mix(mix(dampRoughness, 0.113, glaze), 0.69, covered);
      N = normalize(mix(N, Ng, glaze * flat_ * 0.83));
      albedo *= (1.0 - 0.40 * sw.w) * (1.0 - 0.34 * varnish);
    } else {
      // The new sheet catches the sky. A damp surface below it keeps more
      // of its mineral roughness once the last rivulets have drained.
      varnish *= 0.58;
      rough = mix(0.81, 0.40, wet) + 0.11 * (1.0 - flat_) - 0.14 * film;
      N = normalize(mix(N, Ng, 0.33 * film));
    }
  }

  // Underwater absorption & direct sun (oblique reflection plane clips y < 0, so skip underwater branch when isRefl!)
  if (wdepth > 0.0) {
    let sunPath = wdepth / max(-rsun.y, 0.1);
    albedo *= exp(-absorption * (sunPath * 0.6 + wdepth * 0.4));
  }
  if (surfaceMode() == 1u) {
    albedo *= i.vCol.r;
    if (useRunoff) {
      // White water bridges small cavities instead of inheriting rock AO.
      albedo = mix(albedo, mix(u_w.foamTintCaustic.rgb, vec3f(0.94), 0.69), runoff.y);
      rough = mix(rough, 0.52, runoff.y);
      varnish *= 1.0 - runoff.y;
    }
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
  let V = normalize(camPos - i.wPos);
  let NoV = max(dot(N, V), 1e-4);
  // Back-lit fronds transmit part of the light through their thin blades.
  let nl = dot(N, L);
  let NoL = max(nl, select(0.0, 0.18 - 0.24 * nl, surfaceMode() == 3u && albedo.g > albedo.r));
  // Under water the refractive-index contrast of a quartz pebble against
  // its surroundings falls to about 0.5% reflectance at normal incidence.
  let dielectric = select(jetDielectric, mix(0.04, 0.005, under), surfaceMode() == 7u);
  let F0 = mix(vec3f(dielectric), albedo, metal);
  var directDiff = vec3f(0.0);
  var directSpec = vec3f(0.0);
  if (NoL > 0.0) {
    let shadow = sampleCombinedShadow(shadowAt);
    if (shadow > 0.001) {
      directSun *= shadow;
      var causticMul = 1.0;
      if (wdepth > 0.0 && rsun.y < -0.05) {
        let c = coastCaustic(entry, wdepth, causticLod, i.vCol.gb);
        let cs = u_w.foamTintCaustic.w * mix(0.94, 0.62, smoothstep(1.5, 6.0, wdepth)) * smoothstep(0.0, 0.36, wdepth);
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
  let envScale = select(0.9, 1.0, surfaceMode() == 2u);
  // Recessed folds get less skylight. Direct sunlight uses the shadow map.
  let skyVisibility = select(1.0, i.vCol.r, surfaceMode() == 0u);
  let envDiff = textureSampleLevel(skyIrrCube, linClampSmp, N, 0.0).rgb * (envScale * skyVisibility);
  var envSpec = textureSampleLevel(skyPrefCube, linClampSmp, R, rough * 4.0).rgb * envScale;
  if (surfaceMode() == 6u) {
    // Glazing and clear enamel resolve the actual cloud field. The sky
    // cube also includes sea Fresnel below the horizon. Retain that sweep
    // of light on the visor as the rider banks through a turn.
    // On the curved visor the reflected ray turns twice as fast as the
    // normal. Filter at least that much of the 1024-pixel cube face.
    let visor = i.jetLocal.y > 1.22 && metal > 0.5 && metal < 0.9;
    let span = jetPixelHeight * VISOR_CURVATURE * f32(textureDimensions(skyCube, 0).x);
    let mip = max(2.2 + 6.4 * rough, select(0.0, log2(max(1.0, span)), visor));
    let angular = textureSampleLevel(skyCube, linClampSmp, R, mip).rgb;
    let crisp = 1.0 - smoothstep(0.13, 0.42, rough);
    envSpec = mix(envSpec, angular, crisp);
    let bounce = u_w.scatterGlint.rgb * (envDiff + sunColor * max(sunDir.y, 0.0));
    envSpec += bounce * smoothstep(0.08, 0.69, -R.y) * 0.57;
  }
  let fab = brdfEnvAB(rough, NoV);
  let ess = fab.x + fab.y;
  let ems = 1.0 - ess;
  // Dielectric multiscattering (F0 set by the surface finish)
  let fssD = vec3f(dielectric * fab.x + fab.y);
  let favgD = vec3f(dielectric + (1.0 - dielectric) * 0.047619);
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
  if (surfaceMode() == 6u) {
    // Soft return from sunlit shallows on the shaded planes of the hull
    // and a narrow grazing sheen on the woven rescue vest and wetsuit.
    let sea = u_w.scatterGlint.rgb * sunColor * max(sunDir.y, 0.0);
    outgoing += albedo * sea * (1.0 - N.y) * (1.0 - metal) * 0.57;
    if (jetSheen > 0.0) {
      let rim = 1.0 - min(NoV, 1.0);
      let fibres = mix(vec3f(1.0), sqrt(albedo), 0.34);
      outgoing += envDiff * fibres * (jetSheen * rim * rim);
    }
  }
  if (surfaceMode() == 1u) {
    // Sunlit sand returns warm light to the landward planes of low rocks.
    // The same hemisphere on the seaward side sees blue-green shallows.
    // Keep the equilibrated light out of cavities and submerged surfaces.
    let facing = smoothstep(-0.48, 0.68, dot(Ng.xz, u_w.shoreParams.zw));
    let ground = mix(vec3f(0.070, 0.158, 0.149), vec3f(0.54, 0.435, 0.31), facing);
    let horizon = 0.5 - 0.5 * N.y;
    let clearance = smoothstep(-0.02, 0.42, hgt) * (1.0 - smoothstep(2.8, 6.0, hgt));
    outgoing += albedo * ground * sunColor * (max(sunDir.y, 0.0) * clearance * horizon * 0.76);
  }
  if (surfaceMode() == 5u || surfaceMode() == 1u) {
    // Diffuse return from the bright seabed reaches shaded walls and the
    // undersides of shelves. It is already attenuated along the sun path.
    outgoing += under * (0.10 + 0.20 * (1.0 - flat_)) * albedo * sunColor *
                vec3f(0.76, 0.91, 0.83) * max(sunDir.y, 0.0);
  }
  if (varnish > 0.0 && !isRefl) {
    let fresnel = 0.021 + 0.979 * pow(1.0 - min(NoV, 1.0), 5.0);
    var filmLight = envSpec;
    if (surfaceMode() == 0u && u_w.underFlags.w > 0.5) {
      // The mirror eye sits below sea level. For the raised strand,
      // project a direction from that eye so the film never samples
      // the underside of its own bed. Break the image up on sand ridges.
      let ray = reflect(-V, normalize(mix(vec3f(0.,1.,0.), N, .32)));
      let clip = u_w.reflMatrix * vec4f(ray, 0.);
      let uv = clip.xy / max(clip.w, .001);
      let rim = abs(uv - .5);
      let weight = (1. - smoothstep(.45, .5, max(rim.x, rim.y)))
                 * smoothstep(.0, .12, ray.y) * (1. - smoothstep(.14, .38, hgt));
      let reflected = textureSampleLevel(bedDetail, linClampSmp, uv, 1.35 + 3.8 * rough);
      filmLight += (weight * planarFade(u_w.camPosTime.y)) * (reflected.rgb - reflected.a * envSpec);
    }
    let waterFilm = select(0.58, 0.96, surfaceMode() == 0u);
    outgoing = mix(outgoing, filmLight + directSpec, waterFilm * varnish * fresnel);
  }

  // Share the marine layer with the water, using the mirrored eye for
  // reflected headlands. A higher ridge spends less of its path in mist.
  let toW = i.wPos - camPos;
  let dist = length(toW);
  let fdir = toW / max(dist, 1e-4);
  let pathDensity = u_w.opticsParams.w / (1.0 + 0.007 * max(hgt, 0.0));
  let fogAmt = marineMist(dist, pathDensity);
  let skyLight = textureSampleLevel(skyCube, linClampSmp, vec3f(0.0, 1.0, 0.0), u_w.absorptionSkyLod.w).rgb;
  outgoing = mix(outgoing, marineLight(fdir, sunDir, sunColor, skyLight), fogAmt);

  return vec4f(max(outgoing, vec3f(0.0)), 1.0);
}
`;

export const SHADOW_DEPTH_WGSL = /* wgsl */`
${RIDER_POSE_WGSL}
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
fn vs_shadow(@location(0) pos: vec3f, @builtin(instance_index) ii: u32,
             @builtin(vertex_index) vi: u32) -> @builtin(position) vec4f {
  var m = models[u_sdraw.baseInst + ii];
  if (u_sdraw.mode == 6u && vi >= HELMET_FIRST) { m = riderPose(m); }
  let wp = m * vec4f(pos, 1.0);
  return u_lightVP * wp;
}
`;

const MAX_FLOATER_INSTANCES = 32;

export class TerrainSystem {
  constructor(device, sharedBuf, shore, sky, caustics, shadows, samplers, msaa, sand, strata, shingle) {
    this.device = device;
    this.causticStrength = 1.0;

    // Inshore cell spacing is 1.875 m. Outer shelf cells widen with depth.
    const ter = buildTerrain();
    this.heightAt = ter.heightAt;
    const terInterleaved = interleavePNCA(ter.positions, ter.normals, null);
    markCausticVertices(ter, terInterleaved);
    bakeRidgeVisibility(ter, terInterleaved);
    this.terVb = device.createBuffer({ size: terInterleaved.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.terVb, 0, terInterleaved);
    const { packed, main, mirror } = coastIndices(ter);
    this.terIb = device.createBuffer({ size: packed.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.terIb, 0, packed);
    this.terIndexCount = ter.indices.length;
    this.terTiles = main;
    this.mirrorTiles = mirror;
    this.visibleTiles = new Uint8Array(ter.tiles.length);
    this._coastSides = new Float32Array(24);
    this.worldAabb = ter.aabb;
    this.aboveAabb = ter.aboveAabb;
    this._planes = new Float32Array(24);

    let seed = 7;
    const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const spots = placeRocks(90, rand);
    const scattered = spots.length;
    spots.push({ ...heroRock, y: islandHeight(heroRock.x, heroRock.z) - 1.6, s: 0, hero: true });
    for (const rock of coveRocks) {
      const { x, z, r } = rock;
      spots.push({ x, z, r, y: ter.heightAt(x, z), local: true });
    }
    const groves = buildGroves(ter.heightAt, covePiles.concat(coveRocks));

    const rockMesh = buildRockGeometry();
    this.rockPositions = rockMesh.positions;
    const { pool: basePool, levels, backend } = buildRockLevels(rockMesh);
    this.rockBackend = backend;
    this.rockLevels = levels;
    // Surf rock and the main Beach walk boulder share the same refined cut.
    // Cluster the new mesh once. These two instances must always retain
    // their source silhouette, so skip constructing unused coarser levels.
    const high = buildForegroundRock();
    const meshes = spots.map((s, i) => s.hero || i === scattered + 1 ? high : rockMesh);
    const highLods = buildRockLevels(high, { maxLodLevels: 1, autoLodLevels: false });
    const baseN = rockMesh.positions.length / 3;
    const positions = new Float32Array(rockMesh.positions.length + high.positions.length);
    positions.set(rockMesh.positions);
    positions.set(high.positions, rockMesh.positions.length);
    const baseRange = { ...levels[0], vertexStart: 0, vertexEnd: baseN };
    const highRange = { firstIndex: basePool.length, count: highLods.levels[0].count,
      vertexStart: baseN, vertexEnd: positions.length / 3 };
    const pool = new Uint32Array(basePool.length + highRange.count);
    pool.set(basePool);
    for (let i = 0; i < highRange.count; i++) pool[basePool.length + i] = baseN + highLods.pool[i];
    const rockInterleaved = new Float32Array(positions.length * 3);
    rockInterleaved.set(interleavePNCA(rockMesh.positions, rockMesh.normals, rockMesh.colors));
    rockInterleaved.set(interleavePNCA(high.positions, high.normals, high.colors), baseN * 9);
    this.rockVb = device.createBuffer({ size: rockInterleaved.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.rockVb, 0, rockInterleaved);
    this.rockIndexCount = levels[0].count;
    this.rockCount = spots.length;

    // Pack model matrices: [identity, rocks, grove instances, dynamic floaters].
    const plantSlot = 1 + this.rockCount;
    this.floaterBaseSlot = plantSlot + groves.palms.length + groves.scrub.length + groves.grass.length;
    const totalSlots = this.floaterBaseSlot + MAX_FLOATER_INSTANCES;
    this._modelData = new Float32Array(totalSlots * 16);
    // Slot 0 = identity
    this._modelData[0] = 1; this._modelData[5] = 1; this._modelData[10] = 1; this._modelData[15] = 1;
    this.rocksAabb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    this.rockPatches = [];
    spots.forEach((s, i) => {
      const euler = [rand() * 0.6, rand() * Math.PI * 2, rand() * 0.6];
      const sc = s.hero ? [9, 6, 7.5] : s.local
        ? [s.r * 1.12, s.r * (0.83 + rand() * 0.29), s.r * 0.98]
        : [s.s * (0.8 + rand() * 0.6), s.s * (0.5 + rand() * 0.5), s.s * (0.8 + rand() * 0.6)];
      composeTRS([s.x, s.y, s.z], euler, sc, this._modelData, (1 + i) * 16);
      if (!s.local) s.r = (0.95 * (sc[0] + sc[2])) / 2;
      const rad = Math.max(sc[0], sc[1], sc[2]) * 1.6;
      const ra = this.rocksAabb;
      if (s.x - rad < ra[0]) ra[0] = s.x - rad;
      if (s.y - rad < ra[1]) ra[1] = s.y - rad;
      if (s.z - rad < ra[2]) ra[2] = s.z - rad;
      if (s.x + rad > ra[3]) ra[3] = s.x + rad;
      if (s.y + rad > ra[4]) ra[4] = s.y + rad;
      if (s.z + rad > ra[5]) ra[5] = s.z + rad;
      // placeRocks emits groups of four. Preserve their original storage
      // order so adjacent visible groups can still be instanced together.
      const detailed = meshes[i] === high;
      const boundary = s.local && ((i - scattered - 1) % 3 === 0 || meshes[i] !== meshes[i - 1]);
      if ((i < scattered && i % 4 === 0) || s.hero || boundary) {
        // The cove and surf rocks define the exact boundary used for waves,
        // foam and spray. Never trade away that silhouette as the camera
        // approaches or recedes. Their reflection uses the same triangles.
        this.rockPatches.push({ first: i, count: 0, scale: 0, main: -1, mirror: -1,
          fixedSurface: !!(s.local || s.hero), range: detailed ? highRange : baseRange,
          views: detailed ? rockEyeCells(s.hero) : null,
          bounds: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity] });
      }
      const patch = this.rockPatches[this.rockPatches.length - 1];
      if (import.meta.env?.VITE_COAST_STRESS === 'rock' && detailed && s.local) this.covePatch = patch;
      patch.scale = Math.max(patch.scale, sc[0], sc[1], sc[2]);
      patch.count++;
      const b = patch.bounds;
      b[0] = Math.min(b[0], s.x - rad); b[3] = Math.max(b[3], s.x + rad);
      b[1] = Math.min(b[1], s.y - rad); b[4] = Math.max(b[4], s.y + rad);
      b[2] = Math.min(b[2], s.z - rad); b[5] = Math.max(b[5], s.z + rad);
    });
    const rockPool = rockIndices(positions, pool, this._modelData, this.rockPatches);
    this.rockIb = device.createBuffer({ size: rockPool.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.rockIb, 0, rockPool);
    // Build both near-field boundaries from the transformed rock triangles.
    // One read-only upload serves the mesh, hull queries, spray and lens.
    const rockField = bakeWavePaths(bakeRockField({ ...rockMesh, models: this._modelData, spots, heroRock, meshes }), 256, 5);
    settleGroves(groves, ter.heightAt, this.rockPositions, this._modelData.subarray(16, plantSlot * 16), false, meshes);
    // The two wave-path layers hold dive-bed contacts in their spare alpha.
    // The next layer holds shingle contacts, the last holds plant contacts.
    const colonies = buildIntertidal(high, this._modelData, [scattered + 1, scattered + 2]);
    this.scenery = uploadScenery(device, ter.heightAt, groves, this._modelData, plantSlot, false, rockField, null, colonies);
    this.boundaryTex = device.createTexture({
      label: 'uw-rock-boundaries', format: 'rgba16float', size: [256, 256, 6],
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    device.queue.writeTexture({ texture: this.boundaryTex }, f32ToF16Array(rockField),
      { bytesPerRow: 256 * 8, rowsPerImage: 256 }, [256, 256, 5]);
    uploadGroveContact(device, this.boundaryTex, groves, false);
    shore.rockField = this.boundaryTex.createView({ dimension: '2d-array' });
    const bounds = [this.rocksAabb, this.scenery.pierBounds, ...this.scenery.groups.map(g => g.bounds),
      ...this.scenery.pebbles.tiles.map(t => t.bounds)];
    // Include the extended fronds in the reflection test, even at maximum gust.
    for (const box of bounds) for (let k = 0; k < 3; k++) {
      this.worldAabb[k] = Math.min(this.worldAabb[k], box[k]);
      this.worldAabb[k + 3] = Math.max(this.worldAabb[k + 3], box[k + 3]);
      this.aboveAabb[k] = Math.min(this.aboveAabb[k], box[k]);
      this.aboveAabb[k + 3] = Math.max(this.aboveAabb[k + 3], box[k + 3]);
    }
    this.aboveAabb[1] = -0.5;
    this.shoreRocks = spots.filter((s) => !s.hero && islandHeight(s.x, s.z) > -3 && islandHeight(s.x, s.z) < 2.5);
    this.shoreRocks.push(...covePiles);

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
      if (kind === 'jetski') markJetSkiFabric(tpl.mesh, vdata);
      const vb = device.createBuffer({ size: vdata.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(vb, 0, vdata);
      const fm = { vb, vertexCount: tpl.mesh.positions.length / 3, rough: tpl.rough, metal: tpl.metal };
      const indices = tpl.mesh.indices;
      if (indices) {
        fm.ib = device.createBuffer({ label: 'uw-ski-detail', size: indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
        device.queue.writeBuffer(fm.ib, 0, indices);
        fm.indexCount = indices.length;
      }
      this.floaterMeshes.set(kind, fm);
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
        { binding: 17, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 18, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 19, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 20, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 21, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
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

    const mkBg0 = (camBuf, bedDetail = shingle) => device.createBindGroup({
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
        { binding: 17, resource: shore.history },
        { binding: 18, resource: sand },
        { binding: 19, resource: shore.rockField },
        { binding: 20, resource: strata },
        { binding: 21, resource: bedDetail },
      ],
    });
    this.mainBg0 = mkBg0(this.mainCamBuf);
    this._reflBg0Cache = new WeakMap();
    this._mkBg0 = mkBg0;

    // Per-draw uniform buffers + bind groups
    const mkDraw = (mode, baseInst, rough, metal, models = this.modelBuf) => {
      const buf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const ab = new ArrayBuffer(16);
      new Uint32Array(ab, 0, 2).set([mode, baseInst]);
      new Float32Array(ab, 8, 2).set([rough, metal]);
      device.queue.writeBuffer(buf, 0, ab);
      const bg = device.createBindGroup({
        layout: bgl1,
        entries: [{ binding: 0, resource: { buffer: buf } }, { binding: 1, resource: { buffer: models } }],
      });
      return { buf, bg };
    };
    this.terDraw = mkDraw(0, 0, 0.92, 0.0);
    this.rockDraw = mkDraw(1, 1, 0.85, 0.0);
    this.groveDraw = mkDraw(3, 0, 0.74, 0.0);
    this.reefDraw = mkDraw(4, 0, 0.76, 0.0);
    this.pierDraw = mkDraw(5, 0, 0.66, 0.0);
    this.pebbleDraw = mkDraw(7, 0, 0.6, 0.0);
    this.cliffDraw = mkDraw(8, 0, 0.83, 0.0);
    // firstInstance selects a slot. Each material needs only one bind group,
    // regardless of the number of props or changes to their ordering.
    for (const [kind, fm] of this.floaterMeshes) {
      fm.draw = mkDraw(kind === 'jetski' ? 6 : 2, this.floaterBaseSlot, fm.rough, fm.metal);
    }

    this._pipes = new Map();
    this._staticBundles = new Map();
    this.getPipeline(msaa);
    this.getPipeline(msaa, true);
    this.getPipeline(1);
    this.getPipeline(1, true);
    for (const mode of [0, 1, 3]) {
      this.getPipeline(msaa, mode === 3, mode, true);
      this.getPipeline(1, mode === 3, mode, true);
    }
    for (const mode of [0, 1, 4, 5, 7]) {
      this.getPipeline(msaa, false, mode);
      this.getPipeline(1, false, mode);
    }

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
    const ski = this.floaterMeshes.get('jetski');
    ski.shadow = device.createBindGroup({ layout: shBgl1, entries: [
      { binding: 0, resource: { buffer: ski.draw.buf } }, { binding: 1, resource: { buffer: this.modelBuf } },
    ] });
    this.shTerBg1 = device.createBindGroup({ layout: shBgl1, entries: [{ binding: 0, resource: { buffer: this.terDraw.buf } }, { binding: 1, resource: { buffer: this.modelBuf } }] });
    this.shRockBg1 = device.createBindGroup({ layout: shBgl1, entries: [{ binding: 0, resource: { buffer: this.rockDraw.buf } }, { binding: 1, resource: { buffer: this.modelBuf } }] });
    this._valleyBinding = (mode, slot, roughness, models) => {
      const draw = mkDraw(mode, slot, roughness, 0, models);
      draw.shadow = device.createBindGroup({ layout: shBgl1, entries: [
        { binding: 0, resource: { buffer: draw.buf } }, { binding: 1, resource: { buffer: models } },
      ] });
      return draw;
    };

    this._floaterGroups = [];
    this._floaterBodies = [];
  }

  getPipeline(msaa, twoSided = false, mode = twoSided ? 3 : 255, coastMain = false) {
    const key = (coastMain ? 4096 : 0) + 16 * mode + msaa + (twoSided ? 8 : 0);
    let p = this._pipes.get(key);
    if (!p) {
      const constants = { SURFACE: mode, COAST_MAIN: Number(coastMain) };
      p = this.device.createRenderPipeline({
        layout: this.layout,
        vertex: { module: this.mod, entryPoint: 'vs_terrain', constants, buffers: this.vbLayout },
        fragment: { module: this.mod, entryPoint: 'fs_terrain', constants, targets: [{ format: 'rgba16float' }] },
        primitive: { topology: 'triangle-list', cullMode: twoSided ? 'none' : 'back', frontFace: 'ccw' },
        depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'greater-equal' },
        multisample: { count: msaa },
      });
      this._pipes.set(key, p);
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
      enc.setIndexBuffer(this.rockIb, 'uint16');
      this._drawRockSources(enc);
      b = enc.finish();
      this._staticBundles.set(key, b);
    }
    return b;
  }

  /** Sync active floater transforms grouped by kind into GPU modelBuf (single writeBuffer!). */
  syncFloaters(bodies) {
    this._floaterGroups.length = 0;
    if (!bodies.length) { this._floaterBodies.length = 0; return; }
    let slot = 0;
    for (const kind of FLOATER_KINDS) {
      const start = slot;
      for (const b of bodies) {
        if (b.kind !== kind || slot >= MAX_FLOATER_INSTANCES) continue;
        this._modelData.set(b.matrix, (this.floaterBaseSlot + slot) * 16);
        this._floaterBodies[slot] = b;
        slot++;
      }
      if (slot > start) {
        const fm = this.floaterMeshes.get(kind);
        fm.start = start;
        fm.count = slot - start;
        this._floaterGroups.push(fm);
      }
    }
    this._floaterBodies.length = slot;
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

  _drawCulledStatic(renderPass, msaa, bg0, bundleKey, viewProj, aboveOnly, height, seaClip = false, eye = null) {
    const planes = viewProj ? extractFrustumPlanesRZ(viewProj, this._planes) : null;
    // Let the depth buffer reject occluded sand and relief fragments.
    // Scene groups and the bed share the same camera planes.
    this._drawProps(renderPass, msaa, bg0, planes);
    this._drawScenery(renderPass, viewProj, msaa, bg0, aboveOnly);
    if (import.meta.env?.VITE_COAST_STRESS === 'matched') {
      this.outcrops?.draw(renderPass, msaa, bg0, planes, height, viewProj, eye, aboveOnly);
    }
    if (!viewProj) {
      const bundle = this._getStaticBundle(msaa, bg0, bundleKey);
      if (bundle) { renderPass.executeBundles([bundle]); return; }
    }
    if (!visible(planes, aboveOnly ? this.aboveAabb : this.worldAabb)) return;
    const rocksVis = visible(planes, this.rocksAabb);
    const tiles = seaClip ? this.mirrorTiles : this.terTiles;
    let visCount = 0;
    for (let i = 0; i < tiles.length; i++) {
      const a = tiles[i].aabb;
      this.visibleTiles[i] = (!aboveOnly || a[4] > -0.5) && visible(planes, a);
      visCount += this.visibleTiles[i];
    }
    if (visCount === 0 && !rocksVis) return;
    renderPass.setBindGroup(0, bg0);
    if (rocksVis) {
      renderPass.setPipeline(this.getPipeline(msaa, false, 1, !aboveOnly));
      renderPass.setBindGroup(1, this.rockDraw.bg);
      renderPass.setVertexBuffer(0, this.rockVb);
      renderPass.setIndexBuffer(this.rockIb, 'uint16');
      const slot = aboveOnly ? 'mirror' : 'main';
      const pixels = viewProj ? height * 0.5 * Math.hypot(viewProj[1], viewProj[5], viewProj[9]) : Infinity;
      let first = 0, count = 0, active = null;
      for (const patch of this.rockPatches) {
        // Only the opt-in close-rock trial replaces the main-view draw.
        // Shadows, reflections and the water boundary retain the source.
        if (import.meta.env?.VITE_COAST_STRESS === 'rock' && !aboveOnly && this.forwardRock === patch) continue;
        if (!visible(planes, patch.bounds)) continue;
        patch[slot] = patch.fixedSurface ? 0 : rockLevel(this.rockLevels,
          pixels * patch.scale / Math.max(1, patch.trackDepth ?? nearDepth(viewProj, patch.bounds)), patch[slot]);
        let level = patch.fixedSurface ? (seaClip ? patch.mirrorRange : patch.range) : this.rockLevels[patch[slot]];
        if (patch.views && patch.count === 1 && eye && aboveOnly === seaClip) {
          level = rockEyeRange(patch.views, eye, seaClip, level);
        }
        if (!level.count) continue;
        if (level !== active || patch.first !== first + count) {
          if (count) renderPass.drawIndexed(active.count, count, active.firstIndex, 0, first);
          active = level;
          first = patch.first;
          count = 0;
        }
        count += patch.count;
      }
      if (count) renderPass.drawIndexed(active.count, count, active.firstIndex, 0, first);
    }
    if (visCount > 0) {
      renderPass.setPipeline(this.getPipeline(msaa, false, 0, !aboveOnly));
      renderPass.setBindGroup(1, this.terDraw.bg);
      renderPass.setVertexBuffer(0, this.terVb);
      renderPass.setIndexBuffer(this.terIb, 'uint32');
      // The oblique reflection changes the depth planes after the
      // ordinary mirror VP is computed. Only its four sides are valid
      // for finer rejection. copyAboveSea already handles the waterline.
      let rangePlanes = planes;
      if (seaClip && planes) {
        rangePlanes = this._coastSides;
        for (let k = 0; k < 16; k++) rangePlanes[k] = planes[k];
      }
      drawCoastRanges(renderPass, tiles, this.visibleTiles, rangePlanes);
    }
  }

  // The coast never pays for the inland mesh or its instancing buffers.
  // Changes of heading can move whole visible groves through a clip-depth
  // threshold. Pick detail once from the nearest approach along the track.
  // Culling still uses the current frustum, including the reflected view.
  setTrackBounds(bounds) {
    if (!bounds && !this.trackBounds) return;
    this.trackBounds = bounds;
    // A radial distance slightly overestimates forward depth. Leave ten
    // percent headroom for groups near the edges of the 50 degree view.
    const distance = b => bounds && .9 * Math.hypot(
      Math.max(0, b[0] - bounds[2], bounds[0] - b[3]),
      Math.max(0, b[2] - bounds[3], bounds[1] - b[5]));
    for (const p of this.scenery.groups) p.trackDepth = distance(p.bounds);
    for (const p of this.rockPatches) {
      p.trackDepth = distance(p.bounds);
      p.main = p.mirror = -1;
    }
  }

  // Reuse the same closed Gelatin LOD chain and the coast's stone material.
  setInland(active) {
    this.inland = active;
    // A camera cut starts a fresh LOD decision for both views. Retain
    // hysteresis within a shot, never inherit it from the previous angle.
    const previous = active ? this.valley?.patches : this.rockPatches;
    if (previous) for (const p of previous) p.main = p.mirror = -1;
    if (!active || this.valley) return this.valley;
    const { device } = this;
    const t = buildValley();
    const groves = buildRiverGroves(t.heightAt, riverCenter, riverHalfWidth);
    const crags = buildCrags(t.heightAt);
    applyValleyVisibility(t, crags);
    groves.scrub.push(...crags.anchors);
    let seed = 983;
    const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    const spots = [], rocks = [];
    function place(x, z, r, crest) {
      const bed = t.heightAt(x, z);
      const top = crest ?? bed + (0.67 + rand() * 0.64) * r;
      // The rock mesh tapers below the equator and ends at roughly -0.5.
      // Reserve enough of the lower half to penetrate the rendered bed,
      // even on the back side of a ledge where the flow drops away.
      const sy = Math.max(.8 * r, (top - bed) * .87);
      const y = top - sy;
      spots.push({ x, y, z, r, sy, bank: z < 0 && crest == null });
      if (z >= 0 && Math.abs(y) < sy) rocks.push({ x, z, r: 0.94 * r * Math.sqrt(1 - (y / sy) ** 2) });
    }
    for (const side of [-1, 1]) {
      for (let z = 2; z < 118; z += rand() * 4 + 1) {
        const r = 0.32 + rand() ** 2 * (z < 24 ? 2.8 : 1.65);
        const x = riverCenter(z) + side * (riverHalfWidth(z) - 1.45 + rand() * 2.25);
        place(x, z, r);
        if (r > 0.86) {
          place(x - side * r * 0.84, z + r * 0.67, r * 0.54);
          place(x - side * r * 0.58, z - r * 0.95, r * 0.39);
        }
      }
      place(side * 6, 1.8, 2.2, 2.7);
      place(side * 8.9, 2.2, 3.1, side > 0 ? 4.3 : 5.7);
      place(side * 10.5, 5.7, 2.4, 1.35);
      place(side * 5.7, 4.5, 1.25, 0.64);
    }
    for (const [dx, z, r, crest] of [
      [-3.8, 70.7, 1.55, 1.12], [-2.55, 71.5, 0.56, 0.29], [-4.4, 72.4, 0.65, 0.18],
      [3.85, 66, 1.44, 0.87], [2.6, 66.5, 0.67, 0.38], [1.6, 67.3, 0.38, 0.14],
      [0.8, 55.4, 0.82, 0.39], [-0.36, 54.9, 0.41, 0.13], [-2.3, 44, 1.3, 0.69],
    ]) place(riverCenter(z) + dx, z, r, crest);

    // Protruding outcrops divide the flow where the curtain parts. Their
    // bases stay sunk into the sill and the upper channel's tilted bed.
    place(-1.44, -.21, .44, 16.46);
    place(2.17, -.23, .34, 16.39);
    for (const side of [-1, 1]) {
      place(4.64 * side, -.5, 1.06, 16.92);
      for (let s = 1.6; s < 54; s += .78 + rand() * 1.51) {
        const c = channel(s), r = .27 + rand() ** 2 * 1.36;
        const rim = streamSection(s, c.center + side * c.width, c);
        // Leave stones on stable benches. Keep the steep face itself
        // clear of individual boulders with a circular silhouette.
        const chute = (s >= 4.55 && s <= 8.8) || (s >= 12 && s <= 16.3);
        const steep = chute || rim.grade > .26 || c.grade > .26;
        const inset = steep ? 1.21 * r + .27 + rand() * .37 : rand() * 1.58 - .91;
        const x = c.center + side * (c.width + inset);
        place(x, -s, r);
        if (r > .77) place(x - side * (inset > 0 ? .27 : .69) * r, -s + r * .72, r * .53);
      }
    }
    for (const [dx, s, r] of [[1.42, 3.8, .78], [-.52, 9.46, .61], [-1.06, 9.88, .39],
      [2.57, 10.82, 1.28], [-1.9, 19.1, .78], [.3, 21.6, .94]]) {
      const c = channel(s);
      const x = c.center + dx;
      place(x, -s, r, streamSection(s, x, c).level + r * .44);
    }
    // Draw every rotation in the original order, even for rejected stones,
    // so a steep bank never changes the silhouette of the sill or lower river.
    const model = new Float32Array(16);
    const seated = spots.slice().sort((a, b) => a.z - b.z).filter(p => {
      p.rotation = [rand() * .34, rand() * Math.PI * 2, rand() * .27];
      if (!p.bank) return true;
      composeTRS([p.x, p.y, p.z], p.rotation, [1.14 * p.r, p.sy, p.r], model, 0);
      const sink = bankRockSink(t.heightAt, this.rockPositions, model, p.r, p.sy);
      if (sink == null) { p.rejected = true; return false; }
      p.y -= sink;
      return true;
    });
    splitHeadwaters(t.headwaters, spots.filter(p => !p.rejected));
    const offset = 1 + seated.length;
    const models = new Float32Array(16 * (offset + groves.palms.length + groves.scrub.length + groves.grass.length));
    models[0] = models[5] = models[10] = models[15] = 1;
    const patches = seated.map(({ x, y, z, r, sy, rotation }, first) => {
      composeTRS([x, y, z], rotation, [1.14 * r, sy, r], models, (first + 1) * 16);
      const scale = Math.max(r * 1.14, sy), d = scale * 1.6;
      return { bounds: [x - d, y - d, z - d, x + d, y + d, z + d], first, scale, main: -1, mirror: -1 };
    });
    settleGroves(groves, t.heightAt, this.rockPositions, models.subarray(16, offset * 16), true);
    uploadGroveContact(device, this.boundaryTex, groves, true);
    const scenery = uploadScenery(device, t.heightAt, groves, models, offset, true, null, crags);
    const upload = (data, usage) => {
      const buf = device.createBuffer({ size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(buf, 0, data);
      return buf;
    };
    const gpuModels = upload(models, GPUBufferUsage.STORAGE);
    this.valley = {
      heightAt: t.heightAt, headwaters: t.headwaters, scenery, rocks, patches, models: gpuModels, tiles: t.tiles,
      vb: upload(interleavePNCA(t.positions, t.normals, t.colors), GPUBufferUsage.VERTEX),
      ib: upload(t.indices, GPUBufferUsage.INDEX),
      groves: this._valleyBinding(3, 0, 0.74, gpuModels), stones: this._valleyBinding(1, 1, 0.85, gpuModels),
    };
    return this.valley;
  }

  _drawValley(pass, msaa, bg0, vp, height, mirror, shadow) {
    const v = this.valley;
    const planes = vp ? extractFrustumPlanesRZ(vp, this._planes) : null;
    // Dense foliage covers much of the banks. Write its depth ahead of
    // the more expensive rock and gravel shading.
    if (!shadow) this._drawScenery(pass, vp, msaa, bg0, mirror, false);
    pass.setPipeline(shadow ? this.shadowPipe : this.getPipeline(msaa, false, 1));
    pass.setBindGroup(0, bg0);
    pass.setBindGroup(1, shadow ? v.stones.shadow : v.stones.bg);
    pass.setVertexBuffer(0, this.rockVb);
    pass.setIndexBuffer(this.rockIb, 'uint16');
    const slot = mirror ? 'mirror' : 'main';
    const pixels = vp ? height * 0.5 * Math.hypot(vp[1], vp[5], vp[9]) : 0;
    let first = 0, count = 0, active = null;
    for (const p of v.patches) {
      if (!visible(planes, p.bounds)) continue;
      if (!shadow) p[slot] = rockLevel(this.rockLevels, pixels * p.scale / Math.max(1, nearDepth(vp, p.bounds)), p[slot]);
      const level = this.rockLevels[shadow ? Math.min(3, this.rockLevels.length - 1) : p[slot]];
      if (level !== active || p.first !== first + count) {
        if (count) pass.drawIndexed(active.count, count, active.firstIndex, 0, first);
        active = level;
        first = p.first;
        count = 0;
      }
      count++;
    }
    if (count) pass.drawIndexed(active.count, count, active.firstIndex, 0, first);
    if (!shadow) pass.setPipeline(this.getPipeline(msaa, false, 0));
    pass.setBindGroup(1, shadow ? this.shTerBg1 : this.terDraw.bg);
    pass.setVertexBuffer(0, v.vb);
    pass.setIndexBuffer(v.ib, 'uint32');
    let start = 0, indices = 0, row;
    const upstream = vp && vp[11] < 0;
    for (let j = 0; j < v.tiles.length; j++) {
      const tile = v.tiles[upstream ? v.tiles.length - 1 - j : j];
      if (!visible(planes, tile.bounds)) continue;
      const contiguous = upstream ? tile.firstIndex + tile.indexCount === start : tile.firstIndex === start + indices;
      if (indices && (!contiguous || (!shadow && tile.bounds[2] !== row))) {
        pass.drawIndexed(indices, 1, start);
        indices = 0;
      }
      if (upstream || !indices) start = tile.firstIndex;
      indices += tile.indexCount;
      row = tile.bounds[2];
    }
    if (indices) pass.drawIndexed(indices, 1, start);
    if (shadow) this._drawScenery(pass, vp, msaa, bg0, mirror, true);
  }

  // The caller extracts the planes once for all scene groups.
  // Shadow renders occur only when the sun changes. Low-detail templates are
  // also used in the half-resolution mirror. Neither needs individual blades.
  _drawScenery(pass, vp, msaa, bg0, reflection = false, shadow = false) {
    const planes = vp ? this._planes : null;
    const valley = this.inland ? this.valley : null;
    const scene = valley ? valley.scenery : this.scenery;
    const showReef = !valley && !reflection && visible(planes, scene.reefBounds);
    if (!valley && !showReef && !visible(planes, reflection ? this.aboveAabb : this.worldAabb)) return;
    if (shadow) {
      pass.setBindGroup(1, valley ? valley.groves.shadow : this.shTerBg1);
    } else {
      // executeBundles invalidates the current pipeline and groups.
      pass.setPipeline(this.getPipeline(msaa, true, 3, !reflection && !valley));
      pass.setBindGroup(0, bg0);
      pass.setBindGroup(1, valley ? valley.groves.bg : this.groveDraw.bg);
    }
    pass.setVertexBuffer(0, scene.vb);
    pass.setIndexBuffer(scene.ib, 'uint32');
    // Oblique mirror clipping changes the depth planes. Only reuse the
    // four sides. Keep the original shadow and inland draws untouched.
    let plantPlanes = !shadow && scene.groveBoxes ? planes : null;
    if (reflection && plantPlanes) {
      plantPlanes = this._coastSides;
      for (let k = 0; k < 16; k++) plantPlanes[k] = planes[k];
    }
    let last = null, start = 0, count = 0;
    for (const patch of scene.groups) {
      if (!visible(planes, patch.bounds)) continue;
      const depth = patch.trackDepth ?? nearDepth(vp, patch.bounds);
      if (depth > patch.limit) continue;
      const range = reflection || shadow || depth > 110 ? patch.proxy : patch.template;
      if (!range) continue;
      if (range !== last || start + count !== patch.first) {
        if (last) drawGroveRun(pass, plantPlanes, scene.groveBoxes, last, start, count);
        start = patch.first;
        count = 0;
        last = range;
      }
      count += patch.count;
    }
    if (last) drawGroveRun(pass, plantPlanes, scene.groveBoxes, last, start, count);
    if (shadow) {
      // World-space pebbles use identity slot zero in both scene buffers.
      pass.setBindGroup(1, this.shTerBg1);
    } else {
      pass.setPipeline(this.getPipeline(msaa, false, 7));
      pass.setBindGroup(1, this.pebbleDraw.bg);
    }
    drawPebbleTiles(pass, planes, scene.pebbles, reflection || shadow);
    if (valley) {
      if (!shadow) {
        pass.setPipeline(this.getPipeline(msaa));
        pass.setBindGroup(1, this.cliffDraw.bg);
      }
      drawPebbleTiles(pass, planes, scene.crags, false);
      return;
    }
    const showPier = visible(planes, scene.pierBounds);
    if (showPier) {
      if (!shadow) {
        pass.setPipeline(this.getPipeline(msaa, false, 5));
        pass.setBindGroup(1, this.pierDraw.bg);
      }
      const p = reflection ? scene.pierProxy : scene.pier;
      pass.drawIndexed(p.count, 1, p.firstIndex, p.baseVertex);
    }
    if (showReef) {
      if (!shadow) {
        pass.setPipeline(this.getPipeline(msaa, false, 4));
        pass.setBindGroup(1, this.reefDraw.bg);
      }
      const r = scene.reef;
      pass.drawIndexed(r.count, 1, r.firstIndex, r.baseVertex);
    }
  }

  _drawProps(renderPass, msaa, bg0, planes) {
    if (!this._floaterGroups.length) return;
    let bound = false;
    for (const fm of this._floaterGroups) {
      // WaterVisibility.sync fills the boxes just before the mirror pass.
      // Trim only invisible ends to keep one draw per kind. The light may
      // still see every floater, so leave its original shadow range alone.
      let first = fm.start, end = first + fm.count;
      if (planes) {
        while (first < end) {
          const b = this._floaterBodies[first].waterBounds;
          if (!b || visible(planes, b)) break;
          ++first;
        }
        if (first === end) continue;
        while (first + 1 < end) {
          const b = this._floaterBodies[end - 1].waterBounds;
          if (!b || visible(planes, b)) break;
          --end;
        }
      }
      if (!bound) {
        renderPass.setPipeline(this.getPipeline(msaa));
        renderPass.setBindGroup(0, bg0);
        bound = true;
      }
      renderPass.setBindGroup(1, fm.draw.bg);
      renderPass.setVertexBuffer(0, fm.vb);
      if (fm.ib) {
        renderPass.setIndexBuffer(fm.ib, 'uint32');
        renderPass.drawIndexed(fm.indexCount, end - first, 0, 0, first);
      } else renderPass.draw(fm.vertexCount, end - first, 0, first);
    }
  }

  drawMain(renderPass, msaa = 4, viewProj = null, height = 1080, eye = null, mirror = null) {
    if (this.inland) return this._drawValley(renderPass, msaa, this.mainBg0, viewProj, height, false, false);
    // Keep this view out of the mirror pass itself. Rebind only on resize,
    // including while reflections are disabled (underFlags.w gates sampling).
    if (mirror && this._strandView !== mirror) {
      this._strandView = mirror;
      this._strandBg = this._mkBg0(this.mainCamBuf, mirror);
      this._staticBundles.clear();
    }
    this._drawCulledStatic(renderPass, msaa, mirror ? this._strandBg : this.mainBg0, `main:${msaa}`, viewProj, false, height, false, eye);
  }

  drawReflection(renderPass, reflCamBuf, reflViewProj = null, height = 540, seaClip = false, eye = null) {
    let bg0 = this._reflBg0Cache.get(reflCamBuf);
    if (!bg0) {
      bg0 = this._mkBg0(reflCamBuf);
      this._reflBg0Cache.set(reflCamBuf, bg0);
    }
    if (this.inland) return this._drawValley(renderPass, 1, bg0, reflViewProj, height, true, false);
    this._drawCulledStatic(renderPass, 1, bg0, 'refl:1', reflViewProj, true, height, seaClip, eye);
  }

  // Full-resolution bundle and shadow passes use the same instance
  // ranges as the visible rocks, including the two detailed outcrops.
  _drawRockSources(pass) {
    let range = null, start = 0, count = 0;
    for (const patch of this.rockPatches) {
      if (range !== patch.range) {
        if (count) pass.drawIndexed(range.count, count, range.firstIndex, 0, start);
        range = patch.range;
        start = patch.first;
        count = 0;
      }
      count += patch.count;
    }
    if (count) pass.drawIndexed(range.count, count, range.firstIndex, 0, start);
  }

  drawStaticShadow(renderPass) {
    if (this.inland) return this._drawValley(renderPass, 1, this.shSunBg0, null, 4096, false, true);
    renderPass.setPipeline(this.shadowPipe);
    renderPass.setBindGroup(0, this.shSunBg0);
    renderPass.setBindGroup(1, this.shTerBg1);
    renderPass.setVertexBuffer(0, this.terVb);
    renderPass.setIndexBuffer(this.terIb, 'uint32');
    renderPass.drawIndexed(this.terIndexCount);
    renderPass.setBindGroup(1, this.shRockBg1);
    renderPass.setVertexBuffer(0, this.rockVb);
    renderPass.setIndexBuffer(this.rockIb, 'uint16');
    this._drawRockSources(renderPass);
    if (import.meta.env?.VITE_COAST_STRESS === 'matched') this.outcrops?.shadow(renderPass);
    this._drawScenery(renderPass, null, 1, null, false, true);
  }

  drawFloatersShadow(renderPass) {
    if (!this._floaterGroups.length) return;
    renderPass.setPipeline(this.shadowPipe);
    renderPass.setBindGroup(0, this.shFloatBg0);
    let bound;
    for (const fm of this._floaterGroups) {
      // The ski draw already includes floaterBaseSlot in its uniform.
      const group = fm.shadow ?? this.shTerBg1;
      if (bound !== group) { renderPass.setBindGroup(1, group); bound = group; }
      renderPass.setVertexBuffer(0, fm.vb);
      const first = fm.shadow ? fm.start : this.floaterBaseSlot + fm.start;
      if (fm.ib) {
        renderPass.setIndexBuffer(fm.ib, 'uint32');
        renderPass.drawIndexed(fm.indexCount, fm.count, 0, 0, first);
      } else renderPass.draw(fm.vertexCount, fm.count, 0, first);
    }
  }

  dispose() {
    if (this.valley) {
      const v = this.valley;
      for (const buf of [v.vb, v.ib, v.models, v.scenery.vb, v.scenery.ib, v.groves.buf, v.stones.buf]) buf.destroy();
    }
    this.terVb.destroy(); this.terIb.destroy();
    this.rockVb.destroy(); this.rockIb.destroy(); this.boundaryTex.destroy();
    this.scenery.vb.destroy(); this.scenery.ib.destroy();
    this.groveDraw.buf.destroy(); this.reefDraw.buf.destroy(); this.pierDraw.buf.destroy();
    this.pebbleDraw.buf.destroy();
    this.cliffDraw.buf.destroy();
    this.modelBuf.destroy(); this.rockIdxTex.destroy(); this.rockDataBuf.destroy();
    this.mainCamBuf.destroy(); this.terDraw.buf.destroy(); this.rockDraw.buf.destroy();
    for (const fm of this.floaterMeshes.values()) {
      fm.vb.destroy();
      fm.ib?.destroy();
      fm.draw.buf.destroy();
    }
  }
}
