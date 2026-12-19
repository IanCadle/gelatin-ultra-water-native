import { readFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';

// Shared mesh generation. These functions are inserted into the original
// modules so the field bake, reflections, rock cuts and attachments all use
// the same vertices. No work runs on a camera or frame update.
function roundedMin(a, b, width) {
  const t = Math.max(0, width - Math.abs(a - b));
  return Math.min(a, b) - .25 * t * t / width;
}

// Physical erosion radius in metres. Sample the same surface on coarse
// vertices, refined cliff edges and vegetation queries. A rotated stencil
// wears down exposed ridgelines and returns less material to narrow chutes.
// Never touch the low coastal shelf, shore contact patch or cove skylight.
function islandHeight(x, z) {
  const h = unweatheredHeight(x, z);
  if (h <= 22) return h;
  const exposure = smooth(22, 42, h) * smooth(0, 30, Math.max(Math.abs(x) - 92, 72 - z));
  if (exposure <= 0) return h;
  const fracture = valueNoise(.031 * x, .042 * z, 292);
  const u = 3.25 + .92 * fracture, v = 1.12 - .44 * fracture;
  const crest = .25 * (unweatheredHeight(x + u, z + v) + unweatheredHeight(x - u, z - v)
                     + unweatheredHeight(x - v, z + u) + unweatheredHeight(x + v, z - u));
  const delta = crest - h;
  const wear = .68 - .34 * smooth(-1, 2, delta);
  return h + exposure * wear * delta / Math.sqrt(1 + .012 * delta * delta);
}

function weatherBasalt(verts, positions, colors, weathered, refine) {
  // A joint eases out to intact stone with zero slope at either shoulder.
  // Widths are in the unit sphere domain used by refineJoints.
  const groove = (distance, width) => {
    const x = distance / width;
    const w = Math.max(0, 1 - x * x);
    return w * w;
  };
  for (let i = 0; i < verts.length; i++) {
    const [x, y, z] = verts[i];
    // Keep the original large masses. Leave fine chips to the material
    // rather than displacing individual vertices on the coarser cut.
    const n = fbm(x * 1.4 + 3, z * 1.4 + y * .7, 2, 21);
    const grain = fbm(x * 2.45 - .72 * z, y * 2.1 + .6 * z, 2, 5);
    const facet = Math.sqrt(grain * grain + .026);
    const crack = Math.abs(fbm(x * 5.7 + z * 1.9, y * 5.7 - z * 1.3, 2, 9));
    const bed = y + .24 * x - .17 * z + .09 * n + .023 * grain;
    const joint = .89 * x + .51 * z + .11 * y + .06 * n - .017 * grain;

    // Intersect an uneven core with a pair of cleaved sides and a dipping
    // cap. The strike curves continuously through successive beds. Blend
    // the planes before cutting to round both shoulders and corners.
    const rake = .125 * Math.sin(5.8 * bed + .9);
    const flank = Math.abs(x + rake * z - .18 * y + .025);
    const end = Math.abs(z - .17 * x + .09 * y - .016);
    const crown = .96 * y - .13 * x + .084 * z;
    const sides = -roundedMin(-flank, -end, .27);
    const plane = -roundedMin(-sides, -crown, .29);
    const width = (refine ? .768 : .948) + .064 * (x - z) * y + .036 * Math.cos(5 * joint + 2 * bed);
    const core = .984 + .3 * n - .068 * facet + .025 * grain;
    const cut = roundedMin(core, width / Math.max(.35, plane), .19);
    let d = core + .65 * (cut - core);
    let pocket = 0;
    if (weathered) {
      const seam = groove(Math.min(Math.abs(bed - .56), Math.abs(bed - .23), Math.abs(bed + .22)), .085);
      const cleft = groove(Math.min(Math.abs(joint + .29), Math.abs(joint - .41)), .074);
      const wear = fbm(5 * x - 2 * z, 6 * y + 2 * z, 2, 123);
      const bench = refine ? groove(bed + .095 + .032 * grain, .163) : 0;
      d -= (.036 + .012 * wear) * seam + (.043 - .01 * wear) * cleft
        + .009 * seam * cleft + (.047 + .014 * wear) * bench;
      pocket = Math.max(seam * (.58 + .42 * facet), cleft * (.64 + .36 * crack))
        + .24 * seam * cleft + .25 * bench;
    }
    // A continuous sole keeps the same compressed bearing surface without
    // a hard crease where the side of the boulder meets the foot.
    const h = y * d;
    positions[3 * i] = x * d;
    positions[3 * i + 1] = h - .6 * roundedMin(0, h + .2, .12);
    positions[3 * i + 2] = z * d;
    const c = Math.min(Math.max(.78 + .9 * (d - 1), .42), 1)
      * (.65 + .35 * Math.min(crack / .12, 1)) * (1 - .25 * pocket);
    colors[3 * i] = colors[3 * i + 1] = colors[3 * i + 2] = c;
  }
}

// Max's inverse edge weighting compensates for the smaller triangles on the
// refined side of a seam. Accumulate across the welded icosahedron as a whole.
function basaltNormals(p, indices) {
  const normals = new Float32Array(p.length);
  for (let i = 0; i < indices.length; i += 3) {
    const a = 3 * indices[i], b = 3 * indices[i + 1], c = 3 * indices[i + 2];
    const x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2];
    const u = p[c] - p[a], v = p[c + 1] - p[a + 1], w = p[c + 2] - p[a + 2];
    const ab = x * x + y * y + z * z, ac = u * u + v * v + w * w;
    const bc = (u - x) ** 2 + (v - y) ** 2 + (w - z) ** 2;
    const scale = 1 / (ab * ac * bc);
    const nx = (y * w - z * v) * scale;
    const ny = (z * u - x * w) * scale;
    const nz = (x * v - y * u) * scale;
    normals[a] += nx * bc; normals[a + 1] += ny * bc; normals[a + 2] += nz * bc;
    normals[b] += nx * ac; normals[b + 1] += ny * ac; normals[b + 2] += nz * ac;
    normals[c] += nx * ab; normals[c + 1] += ny * ab; normals[c + 2] += nz * ab;
  }
  for (let i = 0; i < normals.length; i += 3) {
    const k = 1 / Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    normals[i] *= k; normals[i + 1] *= k; normals[i + 2] *= k;
  }
  return normals;
}

function once(code, marker) {
  const i = code.indexOf(marker);
  if (i < 0 || code.indexOf(marker, i + 1) !== -1) {
    throw new Error('Native rock mesh expected one occurrence of ' + marker);
  }
  return i;
}

function replace(code, marker, text) {
  const i = once(code, marker);
  return code.slice(0, i) + text + code.slice(i + marker.length);
}

export function transform(code, id) {
  if (id === 'scene/islandHeight.js') {
    const marker = 'export function islandHeight(x, z) {';
    return replace(code, marker, 'export ' + islandHeight + '\n\nfunction unweatheredHeight(x, z) {');
  }
  if (id === 'scene/valleyVisibilityData.js') {
    // The smoothed fans share more vertices and need their own light bake.
    // Expand at bundle time only. The existing runtime decoder is unchanged.
    once(code, 'export const ground = `');
    once(code, 'export const walls = `');
    const bake = JSON.parse(readFileSync(new URL('./rock-visibility.json', import.meta.url), 'utf8'));
    const data = brotliDecompressSync(Buffer.from(bake.packedBrotliBase64.join(''), 'base64'));
    const split = Math.ceil(bake.groundVertices / 2);
    if (data.length !== split + Math.ceil(bake.wallVertices / 2)) throw new Error('Bad native valley bake');
    return 'export const ground = "' + data.toString('base64', 0, split) +
      '";\nexport const walls = "' + data.toString('base64', split) + '";\n';
  }
  if (id === 'scene/terrain.js') {
    const marker = '  const colors = new Float32Array(count * 3);';
    const start = once(code, marker) + marker.length;
    const end = once(code, '  const indices = new Uint32Array(tris.length * 3);');
    once(code.slice(start, end), 'let [vx, vy, vz] = verts[i];');
    code = code.slice(0, start) + '\n  weatherBasalt(verts, positions, colors, weathered, refine);\n' + code.slice(end);
    const entry = 'export function buildRockGeometry(detail = 19, weathered = false, refine = false) {';
    code = replace(code, entry, [roundedMin, weatherBasalt, basaltNormals, entry].join('\n\n'));
    return replace(code, 'const normals = computeVertexNormals(positions, indices);',
      'const normals = basaltNormals(positions, indices);');
  }
  if (id === 'scene/crags.js') {
    const marker = 'const across = [';
    code = replace(code, marker, roundedMin + '\n\n' + marker);
    code = replace(code, 'const cut = Math.min(1, .12 + end, .18 + lip, -.13 + .76 * end + .75 * lip);',
      `const shoulder = roundedMin(.12 + end, .18 + lip, .39);
        const cut = roundedMin(1, roundedMin(shoulder, -.13 + .76 * end + .75 * lip, .31), .36);`);
    code = replace(code, 'saturate(cut + .15 * chip + .24 * weather)', 'saturate(cut + .049 * chip + .17 * weather)');
    code = replace(code, '.34 * weather + .116 * chip', '.28 * weather + .044 * chip');
    return replace(code, 'nx * f.x + ny * f.y + nz * f.z < .76', 'nx * f.x + ny * f.y + nz * f.z < .51');
  }
  return code;
}
