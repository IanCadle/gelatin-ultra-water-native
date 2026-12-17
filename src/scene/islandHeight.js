import { fbm, ridged, valueNoise } from './noise.js';

// Island footprint in world units (metres). Terrain mesh and the shore heightmap share it.
export const ISLAND_SIZE = 2400;

const smooth = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Positive inland. Blend the ridges so waves can roll into the coves without a
// straight seam where two headlands meet. All dimensions are in metres.
function ridge(a, b, width) {
  const overlap = Math.max(width - Math.abs(a - b), 0);
  return Math.max(a, b) + overlap * overlap / (4 * width);
}

function oval(x, z, rx, rz) {
  const u = x / rx, v = z / rz;
  return (1 - Math.sqrt(u * u + v * v)) * Math.min(rx, rz);
}

// The long fractures of the two headlands run down their faces. Short,
// cross-cutting faults turn the seams into uneven stacks of ledges.
function weatherBluff(x, z, span, h, relief, crags) {
  const exposed = smooth(11, 31, h) * smooth(151, 172, span) * smooth(246, 216, span) * smooth(0, 77, z);
  if (!exposed) return h;
  const r = span - 185;
  const joint = valueNoise(x * .045, z * .039, 701);
  const seam = z + r * .23 + 5 * joint;
  const cleft = valueNoise(seam * .079, x * .018 + z * .013, 311);
  const pillar = valueNoise(seam * .043, x * .027, 177);
  const channel = 1 - smooth(.02, .47, Math.abs(cleft));
  const fault = valueNoise(seam * .118 - r * .073, x * .071, 827);
  // Ease the sharp ridged-noise peaks back into broader shoulders.
  const crest = smooth(27, 61, h);
  const fluting = 2 * cleft - (channel - .28) * 10 + fault * 4.3;
  const wall = h + 4 * pillar + fluting * (1 - crest * .46) - crest * (.71 * relief + 13 * (crags - .48));
  const layer = (wall + 4 * joint - 5 * pillar + 4 * fault) * .1;
  const lip = layer - Math.floor(layer);
  const chips = valueNoise(r * .174 - z * .081, seam * .158 + r * .027, 941);
  const weathered = wall + 6 * (smooth(.3, .62, lip) - lip) + 2.1 * chips;
  // Leave the 11 m contour and shoreline intact. A second set of faults
  // cuts the steep sunlit western wall, between the talus and the crest.
  let y = Math.max(11, h + exposed * (weathered - h));
  const flank = smooth(19, 31, y) * smooth(68, 47, y) * smooth(162, 175, -x) * smooth(225, 199, -x)
              * smooth(48, 76, z) * smooth(209, 179, z);
  if (flank) {
    const dip = z + .16 * x + 2.8 * joint + 1.8 * fault;
    const ribs = valueNoise(.117 * dip, .019 * x, 831);
    const chutes = valueNoise(.052 * dip, .035 * x, 658);
    const split = 1 - smooth(.06, .46, Math.abs(ribs));
    const fracture = valueNoise(.21 * x + .11 * z, .24 * dip, 117);
    const stones = valueNoise(dip * .24 + .14 * x, x * .26, 231);
    const cut = 3 * chutes + 2 * ribs - 6 * split + 3 * fracture + 2.1 * stones;
    const layers = (y + cut * .48 + .12 * z + 4.5 * chutes + 1.2 * fracture) / 11;
    const slab = layers - Math.floor(layers);
    // Deeper cuts shed loose rock onto the foot of the bluff.
    y += Math.max(.85 * (19 - y), flank * (cut + 7 * (smooth(.28, .58, slab) - slab)));
  }
  // Plane back the highest spires on both headlands. Blend a rolling
  // shoulder with the original rock to retain the smaller skyline breaks.
  const lipZone = smooth(29, 52, y) * exposed * smooth(35, 100, z);
  const profile = (x < 0 ? 59 - 25 * smooth(155, 236, z) : 57 - 24 * smooth(130, 282, z))
                + 8 * valueNoise(z * .032, r * .026, 516);
  y += .65 * lipZone * (-ridge(-y, -profile, 10) - y);
  return y;
}

function coastline(x, z) {
  // The breached caldera opens to +Z, with a longer eastern horn and
  // remnants of the rim forming detached cays on the windward side.
  const u = x + 32 * fbm(x * 0.009, z * 0.009, 3, 8);
  const v = z + 26 * fbm(x * 0.011, z * 0.011, 3, 43);
  let d = oval(u + 20, v + 68, 338, 210);
  d = ridge(d, oval(u - 211, v - 82, 110, 241), 60);
  d = ridge(d, oval(u + 219, v - 96, 116, 193), 50);
  d = ridge(d, oval(u - 142, v + 161, 110, 188), 32);
  d = ridge(d, oval(u + 178, v + 154, 145, 170), 45);
  d = ridge(d, oval(u - 354, v - 186, 32, 57), 14);
  d = ridge(d, oval(u + 140, v - 324, 37, 26), 18);
  return d;
}

// Height above sea level. The terrain, breaker field and buoyancy contacts
// use one surface, including the gradual inner shelf and the outer drop-off.
export function islandHeight(x, z) {
  const d = coastline(x, z);
  const detail = valueNoise(x * 0.071, z * 0.071, 9);
  if (d < 0) {
    const shelf = Math.min(42, -d * 0.067 + 15 * smooth(135, 360, -d));
    const banks = valueNoise(x * 0.027, z * 0.027, 42);
    return -shelf + (0.33 * detail + 1.3 * banks * smooth(15, 120, -d)) * smooth(42, 18, shelf);
  }
  const mountain = smooth(28, 142, d);
  let h = d * 0.096 + 0.33 * detail;
  if (d > 3) {
    const crags = ridged(x * 0.013, z * 0.013, 4, 1);
    const west = Math.exp(-(((x + 103) / 110) ** 2 + ((z + 64) / 155) ** 2));
    const east = Math.exp(-(((x - 130) / 81) ** 2 + ((z + 101) / 143) ** 2));
    h += mountain * (9 + 74 * west + 51 * east + 54 * crags);
    const bluff = smooth(130, 194, Math.abs(x)) * smooth(-20, 212, z);
    h += smooth(3, 34, d) * (bluff * (11 + 26 * crags) + 6 * crags);
    if (h > 3) {
      // Long ribs point down the flanks of the two horns. A low-frequency
      // warp splits their drainage channels and avoids parallel furrows.
      // Keep the 3 m contour and shallower parts of the island unchanged.
      const span = Math.abs(x);
      const shoulder = smooth(55, 160, z);
      const across = z + shoulder * (span - 185) * .36 + fbm(x * .018, z * .021, 2, 911) * 11;
      const face = valueNoise(across * .048, x * .015, 983);
      const ribs = ridged(across * .044, x * .013, 2, 614);
      const gully = 1 - smooth(.02, .43, Math.abs(face));
      // Different layers weather at different rates. Broad ledges catch
      // vegetation, interrupted by darker, more exposed vertical seams.
      const strata = h + 3.2 * valueNoise(x * .025, z * .026, 517);
      const step = strata * .115 - Math.floor(strata * .115);
      const bench = (smooth(.24, .69, step) - step) * 5.8;
      const relief = (ribs - .47) * 11.2 - gully * 4.8 + bench;
      h += Math.max(3 - h, smooth(3, 22, h) * relief);
      if (h > 11) h = weatherBluff(x, z, span, h, relief, crags);
    }
  }
  return h;
}
