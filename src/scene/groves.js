// Indexed plant templates in metres, reused across the island. Vertex colours
// are linear and include the occlusion at leaf bases and inside the crowns.
import { valueNoise } from './noise.js';
import { rockClearance } from './rockClearance.js';
import { channel, UPPER_REACH } from './headwaters.js';

function randomStream(seed) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
}

// Four neighbouring strips per scene, one per channel. The shore uses the
// first 128 rows of the atlas layer and the valley loads the rest on demand.
// Duplicate both sides of each seam to keep one bilinear fetch continuous.
const DUNE = [-50.8, 112, 25.4, 16], BANK = [-19, 4, 38, 19];
export const GROVE_AO_WGSL = /* wgsl */`
fn groveAO(p: vec2f, bank: bool) -> f32 {
  let strip = select(vec4f(${DUNE.join(', ')}), vec4f(${BANK.join(', ')}), bank);
  let q = (p - strip.xy) / strip.zw;
  let along = select(q, q.yx, bank);
  if (any(along < vec2f(0.0)) || any(along >= vec2f(4.0, 1.0))) { return 1.0; }
  let origin = vec2f(1.0, select(1.0, 129.0, bank));
  let uv = (origin + fract(q) * vec2f(254.0, 126.0)) / 256.0;
  return 1.0 - textureSampleLevel(rockField, linClampSmp, uv, 5, 0.0)[u32(along.x)];
}
`;

export function groveContact({ palms, scrub, grass }, inland) {
  const mask = new Float32Array(256 * 128 * 4);
  const [west, north, w, h] = inland ? BANK : DUNE;
  const width = inland ? w : 4 * w, depth = inland ? 4 * h : h;
  const dx = w / 254, dz = h / 126;
  function shade(x, z, radius, strength) {
    const u = x - west, v = z - north;
    if (u < -radius || v < -radius || u > width + radius || v > depth + radius) return;
    for (let c = 0; c < 4; c++) {
      const x0 = inland ? 0 : w * c, z0 = inland ? h * c : 0;
      const left = Math.max(0, Math.floor((u - x0 - radius) / dx));
      const right = Math.min(255, Math.ceil((u - x0 + radius) / dx + .5));
      const bottom = Math.max(0, Math.floor((v - z0 - radius) / dz));
      const top = Math.min(127, Math.ceil((v - z0 + radius) / dz + .5));
      for (let j = bottom; j <= top; j++) {
        const b = z0 + (j - .5) * dz;
        const row = 1 - ((b - v) / radius) ** 2;
        for (let i = left; i <= right; i++) {
          const a = x0 + (i - .5) * dx;
          const t = row - ((a - u) / radius) ** 2;
          if (t <= 0) continue;
          const fade = Math.max(0, Math.min(1, a - dx, width - a - dx, b - dz, depth - b - dz));
          const k = 4 * (j * 256 + i) + c;
          const shade = strength * t * t * t * fade;
          mask[k] = Math.min(.72, mask[k] + (1 - mask[k]) * shade);
        }
      }
    }
  }
  // Project only settled plants. Centre the palm stain on the trunk at
  // soil level. Split the broad shelter of each fan into its three stems.
  for (const p of palms) {
    const offset = .16 * p.size;
    shade(p.x + offset * Math.cos(p.yaw), p.z - offset * Math.sin(p.yaw), 1.18 * p.size, .74);
  }
  for (const p of scrub) {
    if (inland && p.y > 5) continue; // no projection from elevated crags
    shade(p.x, p.z, (inland ? .99 : 1.4) * p.size, inland ? .55 : .27);
    if (!inland) for (let i = 0; i < 3; i++) {
      const angle = 2.4 * i - p.yaw;
      shade(p.x + .37 * p.size * Math.cos(angle), p.z + .37 * p.size * Math.sin(angle), .55 * p.size, .48);
    }
  }
  for (const p of grass) shade(p.x, p.z, .18 + .25 * p.size, .54);
  return mask;
}

// Test the whole root flare against the triangles used by the renderer.
// A point on a near-vertical wall is enough for a fern, but not a palm.
function palmSoil(heightAt, x, z, size, height, yaw) {
  const y = heightAt(x, z);
  const radius = .53 * size;
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    const ground = heightAt(x + radius * Math.cos(a), z + radius * Math.sin(a));
    if (ground <= 0 || Math.abs(y - ground) > Math.min(.43 * height, .79 * radius)) return false;
  }
  // An uphill lean can run into the next terrace despite a level base.
  const dx = size * Math.cos(yaw), dz = -size * Math.sin(yaw);
  return heightAt(x + .8 * dx, z + .8 * dz) < y + 1.1 * height &&
    heightAt(x + 1.66 * dx, z + 1.66 * dz) < y + 4 * height &&
    heightAt(x + 2.15 * dx, z + 2.15 * dz) < y + 8 * height;
}

// A tiny shelf in the basalt can support the trunk flare but has no soil
// for a root system. Look beyond the flare on the lower alluvial benches,
// including when a nearby boulder forces an already planted tree to move.
function riverPalmBench(heightAt, x, y, z, size) {
  if (y <= .72 || y > 5) return false;
  const radius = Math.max(1, 1.25 * size);
  for (let j = 0; j < 12; j++) {
    const a = j * Math.PI / 6;
    const outer = heightAt(x + radius * Math.cos(a), z + radius * Math.sin(a));
    if (outer <= 0 || Math.abs(outer - y) > radius) return false;
  }
  return true;
}

// Run only at upload, after all rotations, scales and rock heights are known.
// Keep the original random streams intact: moving one boulder should not
// regenerate the whole forest. No new model slots are needed.
export function settleGroves(groves, heightAt, positions, models, inland = false, meshes) {
  const clear = rockClearance(positions, models, meshes);
  const { palms, grass, scrub } = groves;
  const sheltered = [];
  function fits(p) {
    // Both trunk meshes lean along local +X. Cover the base, arc, bark
    // ridges and maximum lateral wind displacement up to the crown.
    const dx = 2.15 * p.size * Math.cos(p.yaw), dz = -2.15 * p.size * Math.sin(p.yaw);
    return clear(p, .5 * p.size + .2, 11.3 * p.height, dx, dz);
  }
  let count = 0;
  for (const p of palms) {
    if (fits(p) && (!inland || riverPalmBench(heightAt, p.x, p.y, p.z, p.size))) palms[count++] = p;
    else sheltered.push(p);
  }
  palms.length = count;
  // Give priority to trees already clear of the rocks. Search nearby
  // contour pockets for the few blocked trunks without filling the path.
  for (const p of sheltered) {
    for (let i = 1; i <= 24; i++) {
      const a = p.yaw + i * 2.39996, d = Math.sqrt(i) * 1.25;
      const x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
      const y = heightAt(x, z);
      if (Math.abs(y - p.y) > 2.4 || y < (inland ? .72 : 1.55)) continue;
      if (inland && !riverPalmBench(heightAt, x, y, z, p.size)) continue;
      if (!inland && z > 114 && z < 132 && Math.abs(x - 12) < 3) continue;
      const moved = { ...p, x, y, z };
      if (!fits(moved) || !palmSoil(heightAt, x, z, p.size, p.height, p.yaw)) continue;
      if (palms.some(q => (q.x - x) ** 2 + (q.z - z) ** 2 < 12)) continue;
      palms.push(moved);
      break;
    }
  }
  groves.scrub = scrub.filter(p => clear(p, (inland ? .25 : .53) * p.size + .07, p.height));
  // Fresh ledge anchors are added after the banks have been planted.
  if (inland) for (const p of groves.scrub) p.bracken ??= fernSpecies(p.x, p.y, p.z);
  groves.grass = grass.filter(p => clear(p, .27 * p.size + .04, .55 * p.height));
  // Neighbouring cells usually choose the same level. Keep consecutive
  // model slots together so the culler can submit them in a single draw.
  if (!inland) {
    const byCell = span => (a, b) => Math.floor(a.z / span) - Math.floor(b.z / span)
      || Math.floor(a.x / span) - Math.floor(b.x / span);
    palms.sort(byCell(32));
    groves.scrub.sort(byCell(64));
    groves.grass.sort(byCell(16));
  }
}

function plant() {
  const positions = [], normals = [], colors = [], indices = [];
  function point(x, y, z, nx, ny, nz, color, light) {
    const i = positions.length / 3;
    positions.push(x, y, z);
    const length = Math.hypot(nx, ny, nz);
    normals.push(nx / length, ny / length, nz / length);
    colors.push(color[0] * light, color[1] * light, color[2] * light);
    return i;
  }
  // The vegetation subpass has back-face culling disabled. Emit the leaf
  // surface only once, including in the shadow and reflection proxies.
  function quad(a, b, c, d) {
    indices.push(a, b, c, c, d, a);
  }
  function mesh() {
    return {
      positions: new Float32Array(positions), normals: new Float32Array(normals),
      colors: new Float32Array(colors), indices: new Uint32Array(indices),
    };
  }
  return { point, quad, mesh, cap: (a, b, c) => indices.push(a, b, c) };
}

function palm(detailed) {
  const geo = plant(), random = randomStream(130), blade = randomStream(239), scar = randomStream(591);
  const sides = detailed ? 8 : 5;
  const levels = detailed ? 36 : 5;
  const bark = [0.221, 0.164, 0.117];
  // The trunk leans over the sand, then straightens as it approaches the sun.
  const bend = t => 3.45 * t - 1.34 * t * t + 0.31 * Math.sin(t * Math.PI);
  for (let j = 0; j <= levels; j++) {
    // Keep the collar and crown attachments. Use three rings per scar at
    // eye level for a rounded shoulder, a narrow recess and a rolled lip.
    // Higher up, pairs of rings suffice within the same 36 intervals.
    const lower = detailed && j >= 3 && j <= 20;
    const pair = lower ? Math.floor(j / 3) : Math.ceil(j / 2);
    const groove = lower ? j % 3 === 1 : detailed && j % 2 === 1;
    const lip = lower && j % 3 === 2;
    let t = (j + (groove ? .74 : 0)) / levels;
    if (detailed && (j === 1 || j === 2)) {
      // Leave the first scar above the root knees even at the low side
      // of the ring, so the collar tapers into the trunk without folding.
      t = groove ? .072 : .079;
    } else if (lower) {
      const centre = .10 + .055 * (pair - 1) + .006 * Math.sin(4.7 * pair);
      t = centre + (groove ? 0 : lip ? .004 : -.006);
    } else if (detailed && j > 20) {
      t = .375 + .625 * (pair - 10) / 8 + (pair < 18 ? .009 * Math.sin(4.7 * pair) : 0)
        - (groove ? .006 : 0);
    }
    const y = 11.5 * t - .5;
    const r = .25 - .13 * t + .204 * (1 - t) ** 10 + .24 * t ** 12;
    const k = .54 + .53 * t - .86 * t ** 5;
    const slope = (.85 * Math.cos(t * Math.PI) + 3.45 - 2.68 * t) / 11.5;
    for (let i = 0; i < sides; i++) {
      const a = i * Math.PI * 2 / sides;
      const x = Math.cos(a), z = Math.sin(a);
      // Old scars weather away unevenly around the trunk. Keep a shallow,
      // broken ridge with subtle grain running along the fibres.
      const wear = .62 + .24 * Math.sin(2 * a + pair * 1.77) + .12 * Math.cos(a - pair * 2.4);
      const ridge = groove ? -wear : lip ? wear : 0;
      const grain = .11 * Math.cos(3 * a + t * 3.6) + .08 * Math.sin(a + t * 13.7);
      const height = y + .052 * Math.cos(a - pair * 2.4) + .018 * scar() - (j ? 0 : .11);
      const radius = r * (.974 + .04 * scar() + .039 * ridge + .062 * grain);
      const stain = 1 + ridge * (groove ? (lower ? .54 : .24) : .16);
      const p = geo.point(bend(t) + x * radius, height, z * radius, x, .039 + .31 * ridge - x * slope,
        z, bark, k * (.91 + grain + .17 * scar()) * stain * (j ? 1 : .26));
      if (!j) continue;
      const q = (i + 1) % sides + j * sides;
      if (!detailed || j > 1) geo.quad(p - sides, p, q, q - sides);
    }
  }
  if (detailed) {
    // Uneven ridges in the swollen root collar taper into the trunk. Keep
    // the toe inside the radius tested against the soil and nearby rocks.
    const root = randomStream(23);
    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides;
      const a = (i + .35 + root() * .3) * Math.PI * 2 / sides;
      const x = Math.cos(a), z = Math.sin(a);
      const reach = .46 + .055 * root();
      const toe = geo.point(x * reach, -.65, z * reach, x, .12, z, bark, .14);
      // Taper taller knees into the first bark ring to avoid a shelf
      // on the silhouette.
      const rise = .015 + .13 * root();
      const r = .395 + .024 * root() - .18 * rise;
      const knee = geo.point(bend((rise + .5) / 11.5) + x * r, rise, z * r,
        x, .21, z, bark, .29 + root() * .18);
      geo.quad(i, i + sides, knee, toe);
      geo.cap(i + sides, next + sides, knee);
      geo.quad(toe, knee, next + sides, next);
    }
  }

  // Keep the same crown and midrib trajectories in the mirror and in the
  // main view. The detailed path splits the curved wings into pinnae.
  const fronds = 18, steps = detailed ? 14 : 8;
  for (let j = 0; j < fronds; j++) {
    const age = j / (fronds - 1);
    const a = j * 2.39996 + random() * 0.39;
    const dx = Math.cos(a), dz = Math.sin(a);
    const size = 1.48 + 3.43 * Math.sin(age * 2.72) + random() * 0.39;
    const lift = 5.4 - 4.95 * age + random() * .58;
    const curl = 1.65 + 2.78 * age + random() * .48;
    const twist = (random() - .5) * .83;
    const sweep = (random() - .5) * .94;
    // The upright spear unfolds from the centre outwards. The mature
    // pinnae spread into broader groups and fall away from the midrib.
    const folded = Math.max(0, 1 - age * 4.4);
    const width = (.6 + random() * .26) * (1 - .41 * folded);
    const taper = (detailed ? .62 : .58) + .42 * folded;
    const green = age > .95 ? [.135, .10, .048] :
      [.037 + .038 * (1 - age) ** 2, .079 + .064 * (1 - age) + .041 * random(), .038 + .009 * age];
    const leaf = (t, side, light, sag = 0) => {
      const r = size * t;
      const fold = folded * (1 - .52 * t);
      const y = 11.14 - age * .43 + lift * t - curl * t * t
        - Math.abs(side) * (.53 - .87 * fold) + side * twist * t - sag * (1 - fold);
      const slope = (2 * curl * t - lift) / size;
      const z = side + sweep * t * t;
      const roll = (.87 - 1.62 * fold) * side - twist * t;
      const color = Math.abs(side) < .08 ? [green[0] * 1.35, green[1] * 1.05, green[2] * .82] : green;
      return geo.point(bend(1) + r * dx - z * dz, y, r * dz + z * dx,
        slope * dx - roll * dz, 1, slope * dz + roll * dx, color, light * (.24 + .87 * Math.sqrt(t)));
    };
    let left, right;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      if (!detailed) {
        // Overlap at the spine fills the inner canopy without losing the
        // gaps and shadows between the comb tips at a distance.
        if (i) {
          const mid = leaf(Math.max(0, (i - 1.49) / steps), 0, .91);
          const spine = leaf(t, 0, 1.13);
          const w = width * Math.sin((i - .5) * Math.PI / steps) ** taper;
          const l = leaf(t + w * .082, -w * (.67 + blade() * .44), .67, .12 * blade());
          const r = leaf(t + w * .096, w * (.68 + blade() * .47), .88, .16 * blade());
          geo.cap(mid, l, spine);
          geo.cap(mid, spine, r);
        }
        continue;
      }
      const rib = .016 + .052 * (1 - t);
      const l = leaf(t, -rib, 1.28), r = leaf(t, rib, 1.05);
      if (i) {
        geo.quad(left, l, r, right);
        for (const s of [-1, 1]) {
          const fan = Math.sin((i - .5) * Math.PI / steps);
          const spread = width * (.64 + blade() * .51) * fan ** taper;
          const forward = spread * (.066 + .12 * t + blade() * .068);
          const sag = spread * (.07 + blade() * .44);
          const tip = leaf(t + forward, spread * s, .76 + blade() * .41, sag);
          const base = leaf(t + forward - (.31 + blade() * .38) / steps, spread * s * .76, .61 + blade() * .4, sag * .53);
          geo.quad(s < 0 ? left : right, s < 0 ? l : r, tip, base);
        }
      }
      left = l;
      right = r;
    }
  }
  return geo.mesh();
}

// Carry a warm vein along the folded centre, with cooler flanks and a dry
// margin on older leaves. Bake it into the existing near and proxy panels.
function leafTint(color, t, across, age) {
  const edge = Math.min(1, Math.abs(across));
  const rib = (1 - edge) ** 3 * (1 - t * t);
  const wear = age * t ** 4;
  return [color[0] * (1 + .51 * rib) + .046 * wear,
    color[1] * (1 - .14 * edge - .22 * wear), color[2] * (1 - .19 * rib - .26 * wear)];
}

function thicket(detailed) {
  const geo = plant(), random = randomStream(33), blade = randomStream(649);
  // Three staggered fans. Both detail levels use the same stem and tip
  // positions. Keep silhouette variation on its own random stream.
  const palette = [[.073, .131, .044], [.038, .110, .055], [.051, .115, .042], [.041, .101, .051]];
  for (let j = 0; j < 3; j++) {
    const dx = Math.cos(2.4 * j) * .37, dz = Math.sin(2.4 * j) * .37;
    const root = geo.point(dx, -.27, dz, dx, .41, dz, palette[3], .085);
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2 + j * 2.53 + random() * .68;
      const x = Math.cos(a), z = Math.sin(a);
      const length = 1.3 + random() * .73 + .12 * j;
      const tipY = 1.46 + .91 * random() - j * .41 - i * .19;
      const arch = .39 + random() * .65;
      const light = (.84 + random() * .45) * (1 - j * .13);
      const width = .208 + random() * .219;
      const twist = random() - .5;
      const curve = random() * .98 - .49;
      const color = palette[(i + j * 3) % palette.length];
      function leaf(t, side, k) {
        const r = t * length, w = width * side;
        const cross = w + curve * t * t;
        const sag = Math.abs(w) * (.28 + .21 * t) - twist * w * 1.32 * t;
        const y = -.27 + (tipY + .27) * t + 4 * t * (1 - t) * arch - sag;
        // The midrib bends sideways as well as down. Correct the tangent
        // for that sweep so edge highlights follow the twist of the leaf.
        const roll = side * (.46 + .32 * t) - twist * 1.32 * t;
        const slope = (4 * arch * (2 * t - 1) - tipY - .27
          + .21 * Math.abs(w) - 1.32 * twist * w - 2 * t * curve * roll) / length;
        const tint = leafTint(color, t, side, (j + .52 * i) / 3.56);
        return geo.point(dx + x * r + z * cross, y, dz + z * r - x * cross,
          slope * x + z * roll, 1, slope * z - x * roll, tint, light * k);
      }
      const point = leaf(1, .18 * twist, .93);
      const turn = twist < 0 ? -1 : 1;
      if (!detailed) {
        const lip = leaf(.77 + blade() * .1, turn * (.36 + blade() * .24), .85);
        const l = leaf(.48, turn, .64), r = leaf(.58, -turn, .83);
        geo.cap(root, l, r);
        geo.quad(l, lip, point, r);
        continue;
      }
      // Keep both margins curving out from the rib and back into the tip,
      // even in the sheltered whorl. Spend 8/7/6 triangles per blade.
      const mid = leaf(.59 + blade() * .06, 0, 1.13);
      const neck = j < 2 ? leaf(.29, turn * .32, .46) : root;
      const other = j === 0 ? leaf(.29, -turn * .32, .46) : root;
      if (j === 0) geo.cap(root, neck, other);
      if (j < 2) geo.cap(neck, mid, other);
      for (const side of [turn, -turn]) {
        const wide = leaf(.50 + blade() * .08, side * (.68 + blade() * .14), .78);
        const lip = leaf(.76 + blade() * .06, side * (.43 + blade() * .11), .88);
        geo.cap(side === turn ? neck : other, wide, mid);
        geo.quad(mid, wide, lip, point);
      }
    }
  }
  return geo.mesh();
}

function marram() {
  const geo = plant(), random = randomStream(773);
  // The folded new blades stand proud. Dry outer leaves splay and curl
  // towards the ground. Spend the last triangle on a sharp tip.
  for (let i = 0; i < 16; i++) {
    const age = i / 15, a = i * 2.39996 + random() * .43;
    const dx = Math.cos(a), dz = Math.sin(a);
    const h = .52 + random() * .29 - .22 * age, r = .067 * age + .042 * random();
    const bend = .062 + .21 * age + .093 * random(), fall = .88 * age * age;
    const color = random() > age * .65 ? [.145, .207, .062] : [.32, .248, .082];
    const width = .012 + .012 * random(), twist = 1.56 * (random() - .5);
    const sun = .81 + .33 * random();
    for (let j = 0; j <= 3; j++) {
      const t = j / 3, d = r + bend * t * t;
      const w = width * (1 - t * t);
      const x = dx * d + .096 * t * t, z = dz * d;
      const y = h * (t + fall * t * (.58 - t)) - .093;
      const nx = Math.cos(a + twist * t), nz = Math.sin(a + twist * t);
      const k = sun * (.061 + 1.07 * t);
      const l = geo.point(x + nz * w, y, z - nx * w, nx, t, nz, color, k);
      if (j === 3) {
        geo.cap(l - 2, l - 1, l);
        break;
      }
      geo.point(x - nz * w, y, z + nx * w, nx, t, nz, color, 1.16 * k);
      if (j) geo.quad(l - 2, l - 1, l + 1, l);
    }
  }
  return geo.mesh();
}

function rootGrass(grass, mesh, heightAt) {
  // Fit the spun footprint of every blade. A small tuft straddling two
  // bank triangles can otherwise leave a few cut ends in mid-air.
  const p = mesh.positions;
  const roots = [];
  for (let i = 0; i < p.length; i += 3) if (p[i + 1] < 0) roots.push(i);
  for (const g of grass) {
    const c = g.size * Math.cos(g.yaw), s = g.size * Math.sin(g.yaw);
    for (const j of roots) {
      const x = g.x + c * p[j] + s * p[j + 2], z = g.z - s * p[j] + c * p[j + 2];
      g.y = Math.min(g.y, heightAt(x, z) - p[j + 1] * g.height - .012);
    }
  }
}

// Broad wind-pruned shrubs share the second foliage slot with the inland
// ferns. Three overlapping, uneven boughs meet the same buried root offsets
// as the open fans. The cheaper silhouette keeps the dark lower skirt.
function seaGrape(detailed) {
  const geo = plant(), random = randomStream(2481), tips = randomStream(72);
  const tints = [[.062, .139, .041], [.031, .088, .047], [.096, .141, .033]];
  for (let i = 0; i < 3; i++) {
    const x = Math.cos(i * 2.4), z = Math.sin(i * 2.4);
    const tint = tints[i], h = 1.63 - .23 * i;
    const root = geo.point(.37 * x, -.27, .37 * z, x, .17, z, tint, .089);
    for (let j = 0; j < 4; j++) {
      const a = j * Math.PI * .5 + i * 1.78 + random() * .77;
      const u = Math.cos(a), v = Math.sin(a), span = 1.15 + random() * .84 + i * .16;
      const reach = h * (.64 + .55 * random()), width = .21 + random() * .24;
      const sag = .29 + random() * .57, light = .79 + random() * .39;
      const tipY = Math.max(.18, reach - sag);
      const arch = reach + .08 - .5 * (tipY - .27);
      function leaf(t, across, k) {
        const r = span * t, w = width * across;
        const y = -.27 * (1 - t) + tipY * t + 4 * t * (1 - t) * arch - .37 * Math.abs(w);
        const slope = (4 * arch * (2 * t - 1) - tipY - .27) / span;
        return geo.point(.37 * x + u * r - v * w, y, .37 * z + v * r + u * w,
          slope * u - v * w, 1, slope * v + u * w, leafTint(tint, t, across, i * .35), light * k);
      }
      const l = leaf(.46 + .17 * random(), -1, .73);
      const r = leaf(.51 + .15 * random(), 1, .8);
      const tip = leaf(1, 0, .87);
      if (!detailed) {
        geo.cap(root, l, tip);
        geo.cap(root, tip, r);
        continue;
      }
      // The fifth triangle follows the curled margin instead of sticking
      // up as a separate triangular tuft above the crown.
      const mid = leaf(.65, .05, 1.09);
      const lip = leaf(.77 + .07 * tips(), (j % 2 ? 1 : -1) * (.53 + .15 * tips()), .88);
      geo.cap(root, l, mid); geo.cap(root, mid, r);
      geo.quad(mid, j % 2 ? r : l, lip, tip);
      geo.cap(mid, tip, j % 2 ? l : r);
    }
  }
  return geo.mesh();
}

function windwardGroves(heightAt, palms, scrub, grass) {
  const random = randomStream(39615);
  const range = (lo, hi) => lo + random() * (hi - lo);
  // Thin overlapping crowns on the high, outer ridges first. Preserve the
  // lower colonies and the entire inner cove. Spend the recovered instances
  // on the more exposed lower margin where the sand meets the forest.
  let n = 0;
  for (const p of scrub) {
    if (p.y > 7 && (p.z < 70 || p.x < -110 || p.x > 240)) {
      let crowded = false;
      for (let j = 0; j < n; j++) {
        const q = scrub[j];
        if ((q.x - p.x) ** 2 + (q.z - p.z) ** 2 < (.84 * (p.size + q.size)) ** 2) {
          crowded = true;
          break;
        }
      }
      if (crowded) continue;
    }
    scrub[n++] = p;
  }
  scrub.length = n;

  // Find an irregular contour on the east-facing mainland, stopping short
  // of the offshore cay. Sheltered hollows support taller crowns further
  // inland. Low pioneers reach onto the sand in fingers between bare gaps.
  function shrub(x, z, size, height, bracken) {
    const y = heightAt(x, z);
    if (y < 1.65 || y > 38) return;
    scrub.push({ x, z, y: y - .18 * height, yaw: range(0, 6.28), size, height, bracken });
  }
  for (let z = -115; z < 157; z += range(2.8, 5.52)) {
    const shelter = valueNoise(z * .058, 8, 263);
    const level = 2.97 - .62 * shelter + range(-.39, .32);
    let x = 325;
    while (x > 243 && heightAt(x, z) < level) x -= 1;
    if (x <= 243) continue;
    const fan = range(.72, 1.43);
    if (shelter > -.58) shrub(x + range(-1, 3.4), z, fan, fan * range(.52, .86), shelter > -.13);
    const width = range(1.04, 2.11);
    shrub(x - range(1.6, 5.64), z + range(-1.25, 1.25), width, width * range(.69, 1.14), true);
    const tall = range(1.67, 2.83);
    shrub(x - range(5, 12.72), z + range(-2, 2), tall, tall * range(.76, 1.26), true);
    if (shelter > .12) {
      shrub(x - range(16, 34), z + range(-5, 5), range(1.67, 3.15), range(2.11, 4.62), true);
    }
    if (z < -26 && z > -83 && shelter > -.39) {
      for (let i = 0; i < 3; i++) {
        const u = x + range(2, 7), v = z + range(-1.42, 1.42), y = heightAt(u, v);
        if (y > 1.4) grass.push({ x: u, y, z: v, yaw: range(0, 6.28), size: range(.91, 1.68), height: range(.61, 1.53) });
      }
    }
  }
  // Keep an open strand in front of each clump and avoid straight rows.
  for (const [u, v] of [[289,-57],[299,-45],[299,27],[291,62],
    [302,81],[307,105],[307,131],[338,152]]) {
    for (let i = 0; i < 2; i++) {
      const x = u + range(-8, 5), z = v + range(-6.4, 6.4), y = heightAt(x, z);
      if (y < 2 || y > (z < -30 ? 4.26 : 12) || palms.some(p => (p.x - x) ** 2 + (p.z - z) ** 2 < 22)) continue;
      const size = range(.55, 1.02);
      palms.push({ x, y, z, size, height: size * range(.86, 1.27), yaw: range(-1.19, 1.28) });
    }
  }
  // The eroded spit and detached cay have little soil. A close apron of
  // small fans and salt-tolerant shrubs shelters the roots of older palms.
  for (const p of palms) {
    if (p.x < 292 || p.z < 116 || p.z > 165) continue;
    for (let j = 0; j < 4; j++) {
      const a = 2.4 * j, d = range(.7, 2.7);
      shrub(p.x + Math.cos(a) * d, p.z + Math.sin(a) * d, range(.79, 1.52), range(.61, 1.19), j % 2 === 0);
    }
  }
}

export function buildGroves(heightAt, rocks) {
  const random = randomStream(867);
  const palms = [], scrub = [], grass = [];
  const clear = (x, z) => !(z > 114 && z < 132 && Math.abs(x - 12) < 3) &&
    !rocks.some(r => (r.x - x) ** 2 + (r.z - z) ** 2 < (r.r + 1.2) ** 2);
  function sprout(x, z, scale) {
    const y = heightAt(x, z);
    if (y < 1.55 || y > 16 || !clear(x, z)) return;
    if (palms.some(p => (p.x - x) ** 2 + (p.z - z) ** 2 < 12)) return;
    // Trunks tend to reach down the local bank towards open light.
    const yaw = -Math.atan2(heightAt(x, z - 4) - heightAt(x, z + 4),
      heightAt(x - 4, z) - heightAt(x + 4, z)) + (random() - 0.5) * 2.4;
    palms.push({ x, y, z, yaw, size: scale, height: scale * (0.77 + random() * 0.48) });
    for (let i = 0; i < 3; i++) {
      const u = x + random() * 6 - 3, v = z + random() * 6 - 3;
      const h = heightAt(u, v);
      if (h > 1.4 && clear(u, v)) scrub.push({ x: u, y: h, z: v, yaw: random() * 6.28, size: 0.44 + random() * 0.77, height: 0.38 + random() * 0.66 });
    }
  }
  // Leave a sand path through the middle of the lagoon. Satellite clumps
  // follow the littoral band around the basalt arms and outlying cays.
  for (const x of [-72, -42, -20, -11, 12, 23, 50, 76]) {
    for (let i = 0; i < 6; i++) sprout(x + random() * 12 - 6, 106 + random() * 19, 0.65 + random() * 0.68);
  }
  for (let i = 0; i < 1200 && palms.length < 144; i++) {
    const x = random() * 760 - 380, z = random() * 710 - 355;
    const y = heightAt(x, z);
    if (y < 2 || y > 10) continue;
    for (let k = 0; k < 5; k++) sprout(x + random() * 24 - 12, z + random() * 24 - 12, 0.55 + random() * 0.67);
  }
  // Colonies follow broad bands of soil on the volcanic ledges. Generate
  // compact overlapping clumps rather than scattering isolated silhouettes.
  const seedling = randomStream(2397);
  function colony(cx, cz, span) {
    const elevation = heightAt(cx, cz);
    if (elevation < 3 || elevation > 94) return;
    const centre = seedling() * 6.28;
    const members = 5 + Math.floor(seedling() * 5);
    for (let j = 0; j < members; j++) {
      const angle = centre + j * 2.39996, r = Math.sqrt(j) * span;
      const x = cx + r * Math.cos(angle), z = cz + r * Math.sin(angle);
      const h = heightAt(x, z);
      if (h < 2.32 || !clear(x, z)) continue;
      const size = span * (.7 + .53 * seedling()) * (1 - j * .038);
      const height = size * (.67 + seedling() * .51);
      scrub.push({ x, z, y: h - height * .19, yaw: seedling() * 6.28, size, height });
    }
  }
  for (let i = 0; i < 250; i++) {
    const x = seedling() * 700 - 350, z = seedling() * 630 - 330;
    if (valueNoise(x * .026, z * .026, 79) > -.22) colony(x, z, 1.25 + seedling() * 1.58);
  }
  // The inside of the east headland is prominent in the low beach shot.
  // Vary canopy height up the slope and leave intermittent rock faces bare.
  for (let i = 0; i < 80; i++) {
    const z = 83 + seedling() * 210;
    const x = 139 + (z - 155) * .17 + seedling() * 90;
    if (valueNoise(x * .041, z * .03, 72) > -.3) colony(x, z, 1.5 + seedling() * 1.3);
  }
  // A dense, irregular belt of low understory behind the first sand dune.
  for (let i = 0; i < 185; i++) {
    const x = random() * 171 - 82, z = 88 + random() * 26;
    const y = heightAt(x, z), size = 0.82 + random() * 1.41;
    if (y < 3 || !clear(x, z)) continue;
    scrub.push({ x, y: y - 0.5, z, yaw: random() * 6.28, size, height: size * (0.8 + random() * 0.72) });
  }
  for (let i = 0; i < 56; i++) {
    const cx = random() * 116 - 58, cz = random() * 10 + 117;
    for (let j = 0; j < 7; j++) {
      const x = cx + random() * 2.9, z = cz + random() * 1.4, y = heightAt(x, z);
      if (y < 1.1 || y > 3.1 || !clear(x, z)) continue;
      grass.push({ x, y, z, yaw: random() * 6.28, size: 0.78 + random(), height: 0.5 + random() });
    }
  }
  // The low eastern shoulder frames the pier. Use small fans in front of
  // taller palms along the ridge, keeping the central sand path clear.
  const shoulders = [[-27, 121], [30, 119], [38, 109], [43, 121], [64, 106], [95, 117],
    [102, 136], [110, 140], [121, 135], [127, 153], [136, 168], [139, 174]];
  for (const [cx, cz] of shoulders) {
    for (let i = 0; i < 6; i++) {
      const x = cx + (random() - .5) * 15, z = cz + (random() - .5) * 12;
      sprout(x, z, .61 + random() * .42 + Math.max(0, 118 - z) * .023);
    }
    for (let i = 0; i < 11; i++) {
      const x = cx + (random() - .5) * 19, z = cz + (random() - .5) * 15;
      const y = heightAt(x, z), size = 1 + random() * 1.24;
      if (y > 2.3 && y < 17 && clear(x, z)) {
        scrub.push({ x, y: y - .38, z, yaw: random() * 6.28, size, height: size * (.68 + random() * .72) });
      }
    }
  }
  windwardGroves(heightAt, palms, scrub, grass);
  // All blades share three stems within .37 radii of the centre. Sample
  // the actual ground beneath each stem after yaw and sink the cluster just
  // enough to keep every stem planted. Skip near-vertical exposed faces.
  let kept = 0;
  for (const s of scrub) {
    let ground = heightAt(s.x, s.z);
    for (let j = 0; j < 3; j++) {
      const angle = 2.4 * j - s.yaw;
      ground = Math.min(ground, heightAt(s.x + .37 * s.size * Math.cos(angle), s.z + .37 * s.size * Math.sin(angle)));
    }
    if (s.y - ground > .56 * s.height) continue;
    s.y = Math.min(s.y, ground + s.height * .095);
    // The stems can all fit on a narrow summit while the canopy hangs
    // over a cliff. Tall upland fans need soil out to one crown radius.
    if (s.y > 38 && s.height > 3) {
      let rim = s.y;
      for (let i = 0; i < 8; i++) {
        const a = i * Math.PI / 4;
        rim = Math.min(rim, heightAt(s.x + s.size * Math.cos(a), s.z + s.size * Math.sin(a)));
      }
      if (s.y - rim > s.size) continue;
    }
    scrub[kept++] = s;
  }
  scrub.length = kept;
  const dune = marram();
  rootGrass(grass, dune, heightAt);
  return {
    palms: palms.filter(p => palmSoil(heightAt, p.x, p.z, p.size, p.height, p.yaw)),
    scrub, grass, close: palm(true), distant: palm(false),
    thicket: thicket(true), lowThicket: thicket(false), marram: dune,
    bracken: seaGrape(true), lowBracken: seaGrape(false),
  };
}

function fernSpecies(x, y, z) {
  // Colonies prefer the same damp pockets, with a mix at their edges.
  const habitat = valueNoise(x * .33, (z + y) * .29, 937);
  const local = valueNoise(x * 3.17 + y * 1.35, z * 3.13, 476);
  return .4 * habitat + .6 * local > (z < 7 && z > -4 && y > 2 ? -.17 : -.055);
}

// Slender arched fronds grow over a shaded ledge. Their divided leaflets
// point towards each frond tip and fold down either side of the rachis.
function bracken(detailed) {
  const geo = plant(), rand = randomStream(1302), edge = randomStream(1008);
  const palette = [[.069, .126, .042], [.039, .108, .047], [.029, .081, .042]];
  const root = geo.point(0, -.13, 0, 0, 1, 0, palette[2], .095);
  for (let i = 0; i < 6; i++) {
    const age = i / 5, a = 2.4 * i + rand() * .68;
    const x = Math.cos(a), z = Math.sin(a);
    const length = .87 + .91 * Math.sin(age * 2.36) + rand() * .28;
    const reach = 1.22 - 1.65 * age + rand() * .21;
    const arch = .49 + .33 * rand(), sweep = (rand() - .5) * .84;
    const spread = .2 + rand() * .14;
    const color = palette[Math.floor(age * 2.95)];
    function blade(t, w, light) {
      const d = t * length, side = w + sweep * t * t;
      const h = -.13 + t * reach + 4 * arch * t * (1 - t) - .38 * Math.abs(w);
      const slope = ((8 * t - 4) * arch - reach) / length;
      return geo.point(x * d - z * side, h, z * d + x * side,
        x * slope - z * w * 2, 1, z * slope + x * w * 2, color, light);
    }
    // A continuous curling ribbon carries the pinnae. Every individual
    // leaflet shares a full edge with it, including the drooping last pair.
    let l = root, r = root;
    for (let j = 1; j <= 4; j++) {
      const t = j / 4, mid = t - .125;
      const w = spread * Math.sin(t * Math.PI) * (detailed ? .26 : .82);
      const nextL = blade(t, -w, .3 + .66 * t);
      const nextR = j === 4 ? nextL : blade(t, w, .49 + .76 * t);
      if (j === 1) geo.cap(root, nextL, nextR);
      else if (j === 4) geo.cap(l, nextL, r);
      else geo.quad(l, nextL, nextR, r);
      if (detailed) {
        for (const sign of [-1, 1]) {
          const width = spread * (.84 + .41 * edge()) * Math.sin(mid * Math.PI) ** .71;
          const along = Math.min(.94 + .05 * edge(), t + width * (.21 + .38 * edge()));
          const end = blade(along, sign * width, .44 + edge() * .34);
          if (sign < 0) geo.cap(l, end, nextL);
          else geo.cap(r, nextR, end);
        }
      }
      l = nextL; r = nextR;
    }
  }
  if (detailed) {
    // Short hanging runners break up the lower silhouette against stone.
    for (const side of [-1, 1]) {
      let a = root, b = root;
      for (let i = 0; i < 3; i++) {
        const x = side * (.17 + edge() * .21), z = .47 + i * .13;
        const y = .14 - i * (side > 0 ? .53 : .37);
        const l = geo.point(x, y, z, 0, .3, 1, palette[1], .51);
        const r = geo.point(x + .036, y, z, 0, .6, 1, palette[1], .81);
        if (!i) geo.cap(root, l, r);
        else {
          geo.quad(a, b, r, l);
          const end = geo.point(x + (i === 1 ? .23 : -.18), y + .16, z + .14, side, 1, 1, palette[0], .73);
          geo.cap(a, l, end);
        }
        a = l; b = r;
      }
    }
  }
  return geo.mesh();
}

// A shared rosette grows from one buried point. Its youngest fronds stand
// upright, while the outermost fan curves below the attachment on a cliff.
function riverFern(detailed) {
  const geo = plant(), rand = randomStream(707), edge = randomStream(207);
  const colors = [[.064, .125, .038], [.037, .104, .044], [.028, .084, .038], [.052, .107, .035]];
  const root = geo.point(0, -.13, 0, 0, 1, 0, colors[2], .09);
  for (let i = 0; i < 8; i++) {
    const age = i / 7, a = i * 2.4 + .78 * rand();
    const dx = Math.cos(a), dz = Math.sin(a);
    const span = .73 + 1.12 * Math.sin(age * 2.07) + .39 * rand();
    const lift = 1.39 - age * 2.02 + .44 * rand();
    const bow = .41 + .42 * rand(), swing = rand() - .5;
    const color = colors[i % 4], roll = 1.31 * (rand() - .5);
    const width = .112 + .133 * rand();
    function blade(t, w, k) {
      const r = t * span, u = w + swing * t * t;
      const h = -.13 + t * lift + 4 * bow * t * (1 - t) - .42 * Math.abs(w) + roll * w * t;
      const tilt = .55 * w / width - roll * t;
      const slope = ((8 * t - 4) * bow - lift - roll * w - 2 * t * swing * tilt) / span;
      return geo.point(dx * r - dz * u, h, dz * r + dx * u,
        dx * slope - dz * tilt, 1, dz * slope + dx * tilt, leafTint(color, t, w / width, age), k);
    }
    // A folded, continuous leaf with a pale raised midrib. Adjacent
    // panels share edges, so a low camera sees no diamond-shaped gaps.
    const low = blade(detailed ? .29 : .49, 0, .69);
    const high = detailed ? blade(.63, 0, 1.13) : low;
    const tip = blade(1, 0, .93);
    for (const sign of [-1, 1]) {
      const l = blade((detailed ? .25 : .46) + edge() * .1, sign * width * (detailed ? .36 : .88), .31 + edge() * .22);
      geo.cap(root, l, low);
      if (!detailed) {
        geo.cap(low, l, tip);
        continue;
      }
      const h = blade(.5 + edge() * .14, sign * width * (.72 + .35 * edge()), .61 + edge() * .21);
      const curl = blade(.77 + .11 * edge(), sign * width * (.32 + .27 * edge()), .68 + edge() * .22);
      geo.quad(low, l, h, high);
      geo.quad(high, h, curl, tip);
    }
  }
  // The local +Z axis points down the bank. Two trailing vines ride over
  // the ledge and hang into space, with leaves attached to the bent stems.
  if (detailed) {
    for (const side of [-1, 1]) {
      const color = side < 0 ? colors[1] : colors[3];
      let l = root, r = root;
      for (let j = 0; j < 4; j++) {
        const x = side * (.22 + .11 * edge());
        const y = .21 - j * (side < 0 ? .39 : .31);
        const z = .39 + .053 * j + .09 * edge();
        const left = geo.point(x - .021, y, z, 0, .43, 1, color, .57);
        const right = geo.point(x + .021, y, z, 0, .43, 1, color, .72);
        if (j) geo.quad(l, r, right, left);
        else geo.cap(root, right, left);
        if (j) {
          const end = geo.point(x + (j % 2 ? .19 : -.15), y - .03, z + .08, side, 1, 1, color, .86);
          geo.cap(l, end, left);
        }
        l = left; r = right;
      }
    }
  }
  return geo.mesh();
}

// Reuse the coastal mesh ranges and instance layout. The first exposed ground
// on each bank sets the position of the reed bed, fern belt and upper canopy.
export function buildRiverGroves(heightAt, riverCenter, riverHalfWidth) {
  const random = randomStream(39255);
  const range = (a, b) => a + (b - a) * random();
  const palms = [], scrub = [], grass = [];
  function fern(x, z, size, height, cliff = false) {
    const y = heightAt(x, z);
    if (!(y > .08) || (z < 4 && Math.abs(x) < 6.5)) return;
    const sx = heightAt(x - .24, z) - heightAt(x + .24, z);
    const sz = heightAt(x, z - .24) - heightAt(x, z + .24);
    const yaw = Math.atan2(sx, sz) + range(-1.18, 1.18);
    // A single attachment at the sampled face avoids exposed aerial roots
    // between leaves spanning metres of vertical relief.
    const narrow = cliff || Math.hypot(sx, sz) > .84;
    const bracken = fernSpecies(x, y, z);
    const soil = narrow ? .71 + .24 * valueNoise(x * 1.92, z - y, 721) : 1;
    const width = Math.min(1.32, size) * soil;
    const rise = Math.min(1.38, height) * soil * (narrow ? .81 : 1);
    scrub.push({ x, y, z, yaw, size: width, height: rise, bracken });
  }
  function canopy(x, z, size, yaw) {
    const y = heightAt(x, z);
    if (!(y > .72) || palms.some(p => (p.x - x) ** 2 + (p.z - z) ** 2 < 12)) return;
    const height = size * range(.86, 1.29);
    if (!palmSoil(heightAt, x, z, size, height, yaw)) return;
    palms.push({ x, y, z, yaw, size, height });
  }

  // Locate a crack on the rendered wall, rather than suspending foliage
  // above an estimated rock position or missing the near-vertical face.
  function cliffAt(x, target) {
    let back = -2, front = 10;
    if (heightAt(x, back) < target || heightAt(x, front) > target) return null;
    for (let k = 0; k < 11; k++) {
      const z = (back + front) * .5;
      if (heightAt(x, z) > target) back = z;
      else front = z;
    }
    return back;
  }

  for (const side of [-1, 1]) {
    for (let z = 3.8; z < 131; z += range(1.3, 2.5)) {
      const centre = riverCenter(z), width = riverHalfWidth(z);
      // The pool widens abruptly above the river. Find the actual contact
      // with the rendered ground instead of assuming a vertical river bank.
      let d = Math.max(3, width * .64);
      while (d < width + 15 && heightAt(centre + side * d, z) < .08) d += .4;
      const bank = centre + side * d;
      const lush = valueNoise(z * .087, side, 93);
      if (lush > -.37) {
        for (let i = 0; i < 5; i++) {
          const x = bank + side * range(.02, 1.02), v = z + range(-.64, .64);
          const y = heightAt(x, v);
          if (y > .026 && y < 1.45) {
            const size = range(.51, 1.32), height = range(.65, 1.61);
            const r = .19 * size;
            const floor = Math.min(y, heightAt(x - r, v), heightAt(x + r, v), heightAt(x, v - r), heightAt(x, v + r));
            if (floor > 0) grass.push({ x, y: floor, z: v, yaw: range(0, 6.28), size, height });
          }
        }
      }
      // A few overhanging fans against the gravel, overlapping larger leaves
      // between the trunks, then broad dark crowns high up the valley wall.
      for (let layer = 0; layer < 3; layer++) {
        const size = range(.36, .76) * (1 + layer * 1.05);
        const x = bank + side * (layer * layer * 2.7 + range(.58, 2.12));
        for (let j = 0; j < (lush > .18 ? 3 : 2); j++) {
          const span = j * size;
          fern(x + range(-span, span), z + range(-span, span), size * range(.72, 1.3), size * range(.71, 1.32));
        }
      }
      // Smaller palms lean over the water. Taller ones rise through the
      // canopy further back, with irregular gaps in the skyline.
      if (random() < .52) canopy(bank + side * range(3, 7), z, range(.57, .94), Math.atan2(range(-.86, .86), -side));
      if (random() < .58) canopy(bank + side * range(10, 22), z, range(.95, 1.49), range(0, 6.28));
    }
    // Broken curtains of ferns frame the cascade, leaving the lip open.
    for (let i = 0; i < 29; i++) {
      const x = side * range(6.7, 32), z = range(-3, 5);
      const size = range(.29, 1.33);
      for (let j = 0; j < 3; j++) {
        fern(x + range(-1, 1), z + range(-.74, .74), size * range(.53, 1.12), size * range(.91, 1.42));
      }
    }
    // The free-fall wall is too steep for area sampling in XZ. Choose
    // pockets by elevation and walk each little colony along its contour.
    for (let i = 0; i < 23; i++) {
      const centre = side * range(7.1, 17.7), lip = range(3.2, 21);
      const drift = range(-.4, .4);
      for (let j = 0; j < 6; j++) {
        const x = centre + range(-.85, .85) + j * drift;
        const target = lip - .65 * j + range(-.24, .24);
        if (target < .73 || Math.abs(x) < 6.6) continue;
        const z = cliffAt(x, target);
        if (z === null) continue;
        const size = (1 - .09 * j) * range(.7, 1.38);
        fern(x, z, size, size * range(.85, 1.61), true);
      }
    }
    // Root palms in the flat alluvial pockets flanking the pool. Leave
    // the bare basalt face and upper lip to ferns and trailing vines.
    for (let i = 0; i < 35; i++) {
      const z = range(5, 21);
      const x = side * (riverHalfWidth(z) + range(.94, 6.5));
      if (heightAt(x, z) > 5) continue;
      canopy(x, z, range(.58, 1.15), Math.atan2(range(-.76, .35), -side));
    }
  }
  // Fill in discontinuous soil pockets where the first pass ran into
  // steep faces. Try high benches first to retain a layered skyline, then
  // work down to the alluvium. No trunks on the plunge face or in the spray.
  for (const side of [-1, 1]) {
    let remaining = 46 - palms.filter(p => (p.x - riverCenter(p.z)) * side > 0).length;
    for (let i = 0; i < 760 && remaining > 0; i++) {
      const z = range(6, 131);
      const ridge = i < 380;
      const x = riverCenter(z) + side * (riverHalfWidth(z) + (ridge ? range(11, 30) : range(2.7, 8.4)));
      if (z < 22 && heightAt(x, z) > 5) continue;
      const before = palms.length;
      canopy(x, z, ridge ? range(.96, 1.5) : range(.61, 1.19), Math.atan2(range(-1, 1), -side));
      remaining -= palms.length - before;
    }
  }
  // The upper course changes elevation by tens of metres. Use the local
  // water surface and actual bank triangles, including the bends that cross
  // X=0. Only shallow moist benches support reeds. Smaller ferns also cling
  // to the pockets above them and trail down the fractured cut banks.
  for (const side of [-1, 1]) {
    for (let s = 3.9; s < UPPER_REACH - 2; s += s < 26 ? range(.39, .83) : range(1.05, 2.55)) {
      const wet = valueNoise(s * .137, side, 681);
      if (wet < -.38) continue;
      const { center, width, level, grade } = channel(s);
      const z = -s, bank = center + side * width;
      const candidates = s < 30 ? 3 : wet > .22 ? 2 : 1;
      for (let j = 0; j < candidates; j++) {
        const x = bank + side * (range(1.44, 3.1) + j * 1.67);
        const y = heightAt(x, z);
        if (y < level + .21 || y > level + 11.4) continue;
        const dx = heightAt(x - .23, z) - heightAt(x + .23, z);
        const dz = heightAt(x, z - .23) - heightAt(x, z + .23);
        const slope = Math.hypot(dx, dz) / .46;
        if (slope > 3.2) continue;
        const size = range(.34, .98) * (slope > 1.4 ? .68 : 1);
        scrub.push({ x, y, z, size, yaw: Math.atan2(dx, dz) + range(-.92, .92),
          height: size * range(.65, 1.31), bracken: fernSpecies(x, y, z) });
      }
      if (grade > .35 || wet < -.08 || s > 94) continue;
      for (let j = 0; j < 2; j++) {
        const x = bank + side * range(.93, 1.95), y = heightAt(x, z);
        if (y < level + .16 || y > level + 1.28) continue;
        grass.push({ x, y, z, yaw: range(0, 6.28), size: range(.48, .87), height: range(.54, 1.16) });
      }
    }
  }
  // Preserve the seeded populations on both banks. Relocate palms from
  // exposed ridges to nearby soil pockets without advancing the random
  // stream or displacing established trees. Follow the bends upstream and
  // downstream on the same side, not a straight line through the channel.
  const displaced = [];
  let kept = 0;
  for (const p of palms) {
    if (riverPalmBench(heightAt, p.x, p.y, p.z, p.size)) palms[kept++] = p;
    else displaced.push(p);
  }
  palms.length = kept;
  for (const p of displaced) {
    const side = Math.sign(p.x - riverCenter(p.z));
    for (let i = 0; i < 320; i++) {
      const a = p.yaw + 2.39996 * i;
      const z = p.z + .42 * i * Math.sin(a);
      if (z <= 5 || z > 131) continue;
      const x = riverCenter(z) + side * (riverHalfWidth(z) + 4.68 + 2.61 * Math.cos(a));
      if (palms.some(q => (q.x - x) ** 2 + (q.z - z) ** 2 < Math.max(2.75, 1.63 * (p.size + q.size)) ** 2)) continue;
      const y = heightAt(x, z);
      if (!riverPalmBench(heightAt, x, y, z, p.size)) continue;
      if (!palmSoil(heightAt, x, z, p.size, p.height, p.yaw)) continue;
      palms.push({ ...p, x, y, z });
      break;
    }
  }
  // The same fine dune-grass template becomes cool green wetland sedge.
  const sedge = marram();
  rootGrass(grass, sedge, heightAt);
  for (let i = 0; i < sedge.colors.length; i += 3) {
    sedge.colors[i] *= .44;
    sedge.colors[i + 1] *= .65;
    sedge.colors[i + 2] *= .83;
  }
  return {
    palms, scrub, grass, close: palm(true), distant: palm(false),
    thicket: riverFern(true), lowThicket: riverFern(false),
    bracken: bracken(true), lowBracken: bracken(false), marram: sedge,
  };
}
