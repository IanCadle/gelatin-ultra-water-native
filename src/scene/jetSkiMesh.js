// One draw per group, including the rider. Metres, Y up, +Z forward.
// The origin sits on the planing waterline under the front of the saddle.
import { contact } from './jetSkiVisibilityData.js';

// Gelatin's vertex colours are linear. Keep flexible trim below the blue
// glass threshold used by surfaceMode 6 in the coastal material.
const ink = 0x13181c, carbon = 0x292f34, slate = 0x464d50, steel = 0x929ea1;
const ivory = 0xe1e1d8, pearl = 0xebece9, flare = 0xf44b19, ember = 0xc03013;
const amber = 0xf58e36, teal = 0x29d7ca, rubber = 0x0e1113, glass = 0x153951;

const sub = (a, b) => a.map((v, i) => v - b[i]);
const cross = ([x, y, z], [u, v, w]) => [y * w - z * v, z * u - x * w, x * v - y * u];
const unit = (p) => {
  const length = Math.hypot(...p);
  return p.map((v) => v / length);
};

// A loft joins equally sized counterclockwise rings along a path. Hard chines
// retain separate normals along each panel, smooth lofts share ring tangents.
function meshBuilder() {
  const positions = [], colors = [], normals = [];
  const palette = new Map();
  function color(hex) {
    if (!palette.has(hex)) {
      palette.set(hex, [16, 8, 0].map((shift) => {
        const c = ((hex >> shift) & 255) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      }));
    }
    return palette.get(hex);
  }

  function loft(rings, paint, hard = false, caps = [ink, ink]) {
    const last = rings.length - 1, n = rings[0].length;
    const along = rings.map((ring, i) => ring.map((_, j) =>
      sub(rings[Math.min(last, i + 1)][j], rings[Math.max(0, i - 1)][j])));
    const emit = (p, normal, c) => {
      positions.push(...p);
      normals.push(...normal);
      colors.push(...c);
    };
    for (let j = 0; j < n; j++) {
      const next = (j + 1) % n;
      const normal = (i, k) => {
        const ring = rings[i];
        const crease = typeof hard === 'function' ? hard(Math.min(k, n - k), ring[k][2]) : hard;
        const normalAt = edge => unit(cross(edge, along[i][k]));
        if (crease === true || crease === 1) return normalAt(sub(ring[next], ring[j]));
        const smooth = normalAt(sub(ring[(k + 1) % n], ring[(k + n - 1) % n]));
        if (!crease) return smooth;
        const sharp = normalAt(sub(ring[next], ring[j]));
        return unit(smooth.map((v, axis) => v + (sharp[axis] - v) * crease));
      };
      for (let i = 0; i < last; i++) {
        const finish = typeof paint === 'function' ? paint(i, j) : paint;
        const c = color(Array.isArray(finish) ? finish[0] : finish);
        const end = Array.isArray(finish) ? color(finish[1]) : c;
        const a = rings[i][j], b = rings[i][next], d = rings[i + 1][j], e = rings[i + 1][next];
        const na = normal(i, j), nb = normal(i, next), nd = normal(i + 1, j), ne = normal(i + 1, next);
        emit(a, na, c); emit(b, nb, c); emit(e, ne, end);
        emit(a, na, c); emit(e, ne, end); emit(d, nd, end);
      }
    }
    for (const [i, hex] of [[0, caps[0]], [last, caps[1]]]) {
      if (hex == null) continue;
      const ring = rings[i], c = color(hex);
      const center = [0, 1, 2].map((k) => ring.reduce((sum, p) => sum + p[k], 0) / n);
      for (let j = 0; j < n; j++) {
        const a = ring[j], b = ring[(j + (i ? 1 : n - 1)) % n];
        const normal = unit(cross(sub(a, center), sub(b, center)));
        emit(center, normal, c); emit(a, normal, c); emit(b, normal, c);
      }
    }
  }

  // Symmetric cross-sections from keel to crown, ordered stern to bow.
  function shell(stations, section, paint, caps, hard = true, rounded = false) {
    const rings = stations.map(([z, ...profile]) => {
      const side = section(...profile, z);
      const other = side.slice(1, -1).reverse().map(([x, y]) => [-x, y]);
      return side.concat(other).map(([x, y]) => [x, y, z]);
    });
    const end = rings[0].length - 1;
    const panel = (i, j) => paint(i, Math.min(j, end - j));
    if (!rounded) {
      loft(rings, panel, hard, caps);
      return rings;
    }
    // Insert a cubic midpoint along each chine. Clamp the tangent at
    // extrema so the beam, panel seams and waterline stations stay fixed.
    const slopes = rings.slice(1).map((ring, i) => ring.map(([x, y, z], j) => {
      const [px, py, pz] = rings[i][j];
      return [(x - px) / (z - pz), (y - py) / (z - pz)];
    }));
    const tangent = (i, j, k) => {
      const a = slopes[Math.max(i - 1, 0)][j][k], b = slopes[Math.min(i, slopes.length - 1)][j][k];
      return a * b > 0 ? 2 * a * b / (a + b) : 0;
    };
    const curved = [rings[0]];
    for (let i = 0; i < slopes.length; i++) {
      const dz = stations[i + 1][0] - stations[i][0];
      const mid = rings[i].map((v, j) => v.map((x, k) =>
        .5 * (x + rings[i + 1][j][k]) + (k === 2 ? 0 : dz * (tangent(i, j, k) - tangent(i + 1, j, k)) / 8)));
      curved.push(mid, rings[i + 1]);
    }
    loft(curved, (i, j) => panel(i >> 1, j), hard, caps);
    return curved;
  }

  // Tapered or banded tubes. Profile is [distance fraction, radius multiplier,
  // optional colour for the interval ahead, optional second radius multiplier].
  function tube(a, b, radius, base, profile = [[0, 1], [1, 1]], sides = 8, caps = [base, base]) {
    const length = sub(b, a), axis = unit(length);
    const u = unit(cross(Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [0, 0, 1], axis));
    const v = cross(axis, u);
    const rings = profile.map(([t, r, , s = r]) => Array.from({ length: sides }, (_, j) => {
      const theta = 2 * Math.PI * j / sides;
      return a.map((x, k) => x + t * length[k] + radius * (r * Math.cos(theta) * u[k] + s * Math.sin(theta) * v[k]));
    }));
    loft(rings, (i) => profile[i][2] ?? base, false, caps);
  }

  // A vertical loft with its seam at the front. Each horizontal ring is
  // [height, fore/aft centre, half width, half depth, pitch offset, lateral centre].
  function suit(rows, paint, sides, caps, side = 1) {
    const rings = rows.map(([y, z, w, d, slope = 0, x = 0]) => Array.from({ length: sides }, (_, j) => {
      const angle = 2 * Math.PI * j / sides;
      return [x * side + w * Math.sin(angle), y + slope * Math.cos(angle), z + d * Math.cos(angle)];
    }));
    loft(rings, (i, j) => paint(i, Math.min(j, sides - 1 - j)), false, caps);
    return rings;
  }

  return {
    shell, tube, suit, loft,
    get vertexCount() { return positions.length / 3; },
    mesh: () => ({
      positions: new Float32Array(positions),
      normals: new Float32Array(normals),
      colors: new Float32Array(colors),
    }),
  };
}

function bodywork({ shell, tube, loft }) {
  // Deep V bottom, two lifting strakes, a dark rub rail and inset deck.
  // Stations specify length, beam radius, keel height and gunwale height.
  const hull = [
    [-1.60, .415, -.168, .112], [-1.47, .501, -.235, .12], [-1.18, .548, -.284, .129],
    [-.86, .577, -.30, .135], [-.46, .6, -.296, .14], [-.10, .61, -.277, .149],
    [.21, .61, -.255, .165], [.52, .592, -.212, .196], [.81, .561, -.16, .24],
    [1.06, .506, -.084, .281], [1.29, .407, .015, .317], [1.47, .299, .126, .358],
    [1.61, .18, .222, .394], [1.675, .032, .271, .409],
  ];
  const stripes = [ink, carbon, rubber, carbon, ink, carbon, ink, slate, ink, rubber, ember, slate, carbon];
  shell(hull, (w, k, y) => {
    const d = y - k;
    return [
      [0, k], [.38 * w, k + .21 * d], [.45 * w, k + .19 * d], [.48 * w, k + .26 * d],
      [.76 * w, k + .49 * d], [.84 * w, k + .46 * d], [.90 * w, k + .59 * d],
      [.94 * w, k + .72 * d], [.965 * w, y - Math.min(.042, .20 * d)], [w, y - .026], [w, y],
      [.968 * w, y + .014], [.89 * w, y + .016], [0, y + .012],
    ];
  }, (i, j) => j === 7 && i < 5 ? ember : stripes[j], [carbon, ink], true, true);

  // Side fairings widen around the fuel tank and sweep back to the seat.
  // An undercut below the shoulder breaks up the hull's reflected sky.
  const cowl = [
    [-1.29, .225, .128, .182, .235], [-1.19, .272, .127, .222, .371],
    [-.93, .279, .13, .216, .456], [-.56, .248, .13, .192, .491],
    [-.25, .224, .137, .16, .516], [.02, .208, .152, .155, .571],
    [.185, .298, .159, .229, .631], [.346, .458, .167, .365, .733],
    [.54, .549, .199, .428, .808], [.72, .538, .221, .423, .827],
    [.947, .482, .252, .39, .757], [1.173, .42, .289, .33, .662],
    [1.36, .345, .321, .264, .58], [1.53, .231, .366, .186, .514], [1.654, .077, .393, .063, .434],
  ];
  const section = (w, b, shoulder, y, z) => {
    const d = y - b;
    // The chine rises into the hood and tapers toward the stem. Under the
    // saddle a second ridge sweeps up to the pillion's hand rail.
    const lower = z < .19 ? .42 - .115 * Math.cos(z * 4.2)
      : .30 + .23 * Math.min(1, Math.max(0, (z - .54) / .78));
    const mid = lower + (.685 - lower) * .51;
    // A recessed intake rises out of the dash then closes up at the stem.
    // The two raised shoulders catch the sky independently of the paint.
    const duct = Math.max(0, Math.min(1, (z - .72) * 5, (1.41 - z) * 4));
    const sill = Math.max(0, Math.min(1, (z - .346) * 5, (.947 - z) * 4.5));
    return [
      [0, b], [.91 * w, b], [w, b + .13 * d], [.956 * w, b + (lower - .041) * d],
      [.937 * w, b + lower * d], [shoulder * 1.056, b + mid * d], [shoulder, b + .685 * d],
      [shoulder * .87, b + .735 * d], [shoulder * .80, b + .81 * d],
      [shoulder * .53, b + .96 * d], [shoulder * .435, b + (.978 - .074 * sill) * d],
      [shoulder * (.261 + .131 * duct), y + d * (.047 * duct - .009 - .131 * sill)],
      [shoulder * (.116 + .191 * duct), y - d * (.079 * duct + .002 + .16 * sill)],
      [0, y - (.093 * duct + .155 * sill) * d],
    ];
  };
  // The shoulder folds and vent creases disappear into a rounded prow.
  // Decals do not influence the normals, even across a colour boundary.
  const crease = (corner, z) => {
    if (corner < 5) return corner !== 2;
    if (corner === 6 || corner === 8) return Math.max(0, Math.min(.82, (1.47 - z) / .49));
    if (corner === 11 || corner === 12) return Math.max(0, Math.min(1, (1.34 - z) / .17));
    return false;
  };
  const fairing = shell(cowl, section, (i, j) => {
    if (j < 2) return ink;
    if (j === 2) return i < 5 ? carbon : 0xa1220f;
    if (j === 3) return i < 5 ? ember : ink;
    if (j < 6) return i < 5 ? (j === 4 ? ink : carbon) : i < 13 ? ivory : ember;
    if (j < 8) return i > 5 && i < 11 ? ink : i < 12 ? ember : flare;
    if (j === 8) return flare;
    if (j === 9) return i < 9 ? ink : i < 12 ? 0xfc581e : flare;
    if (j === 10) return i < 9 ? carbon : flare;
    if (j === 11) return i < 12 ? ink : flare;
    return i < 12 ? rubber : flare;
  }, [ink, flare], crease, true);

  // Swept inlet fins bridge the recessed hood. Interpolate the sill station
  // at each end so the base of each fin stays inside the shoulder moulding.
  function inlet(z) {
    const i = z <= cowl[11][0] ? 10 : 11;
    const [za, ...a] = cowl[i], [zb, ...b] = cowl[i + 1];
    const [ax, ay] = section(...a, za)[12], [bx, by] = section(...b, zb)[12];
    const t = (z - za) / (zb - za);
    return [ax + (bx - ax) * t, ay + (by - ay) * t];
  }
  for (let k = 0; k < 4; k++) {
    const z = .97 + k * .068;
    const vane = [-1, 0, 1].map(s => {
      const at = z + (s ? 0 : .031);
      const [width, y] = inlet(at);
      return [[-.018, -.02], [.023, -.008], [.025, .006], [-.018, .024]]
        .map(([dy, dz]) => [s * (width + .007), y + dy, at + dz]);
    });
    loft(vane, (_, j) => j === 1 ? slate : j === 2 ? carbon : ink, true);
  }
  // Flush quarter-turn release for the front compartment.
  const [, latchY] = inlet(1.279);
  tube([0, latchY - .016, 1.272], [0, latchY + .023, 1.285], .044, rubber,
    [[0, 1.04], [.65, .95, steel], [.8, .74, ink], [1, .70]], 10, [null, carbon]);
  tube([-.021, latchY + .023, 1.286], [.021, latchY + .023, 1.286], .007, steel, undefined, 5);

  // Stepped, piped saddle and contrasting passenger section.
  shell([
    [-1.178, .101, .341, .432], [-1.086, .206, .364, .594], [-.966, .221, .402, .657],
    [-.76, .21, .411, .678], [-.618, .198, .454, .70], [-.52, .184, .48, .664],
    [-.367, .164, .48, .642], [-.115, .141, .50, .65], [.035, .147, .51, .673], [.215, .151, .54, .682],
  ], (w, b, y) => {
    const d = y - b;
    return [[0, b], [.82 * w, b], [w, b + d * .42], [.99 * w, b + d * .67],
      [.96 * w, b + d * .73], [.85 * w, b + d * .86], [.55 * w, y - .006], [0, y]];
  }, (i, j) => j === 3 ? flare : j < 3 ? rubber : i === 2 ? ink : i < 4 ? carbon : rubber, [rubber, ink], false, true);

  // Stern impeller nozzle with recessed aperture, lifting rail and controls.
  // Curve the nozzle lip back into the pump, leaving the shaft bearing
  // recessed behind the mouth and a dark annulus inside the outlet.
  tube([0, .018, -1.675], [0, .018, -1.54], .095, rubber,
    [[.47, .65], [.055, .734, steel], [0, .784, steel], [.01, .872, slate],
      [.12, 1, carbon], [.71, 1.05, steel], [1, 1.11]], 24);
  tube([0, .018, -1.60], [0, .018, -1.664], .024, carbon,
    [[0, 1], [.84, .76, slate], [1, .66]], 10, [null, slate]);
  tube([-.235, .415, -1.26], [.235, .415, -1.26], .022, carbon);
  // Reboarding step and safety grab rail sit above the pump outlet.
  tube([-.285, .097, -1.638], [.285, .097, -1.638], .023, rubber, [
    [0, 1, steel], [.08, 1, flare], [.18, 1], [.82, 1, flare], [.92, 1, steel], [1, 1],
  ], 6);
  for (let k = 0; k < 5; k++) {
    tube([-.346, .127 + k * .003, -1.543 + .048 * k], [.346, .127 + k * .003, -1.543 + .048 * k], .008, rubber, undefined, 6);
  }
  tube([0, .566, .495], [0, .92, .48], .073, ink, [[0, 1.62], [.86, .73, steel], [1, .72]], 8, [null, null]);
  // Reinforced central bar pad and ribs. Switches sit just inboard of
  // the grips, leaving room for the rider to squeeze the levers.
  tube([-.164, .909, .48], [.164, .909, .48], .052, rubber,
    [[0, .67], [.1, .85, carbon], [.16, 1, ink], [.195, 1, rubber], [.23, 1.03, carbon],
      [.77, 1.03, rubber], [.805, 1, ink], [.84, 1, carbon], [.9, .85], [1, .67]], 10);
  tube([0, .946, .49], [0, .968, .483], .026, ink,
    [[0, 1], [.54, .94, slate], [.78, .76, ember], [1, .68]], 12, [null, ember]);
  for (const s of [-1, 1]) {
    const p = (x, y, z) => [x * s, y, z];
    tube(p(.224, .411, -1.26), p(.174, .423, -1.045), .023, carbon, undefined, 6, [null, null]);
    tube(p(.261, .097, -1.637), p(.261, .064, -1.54), .025, steel, undefined, 6, [null, null]);
    tube(p(.177, .285, -1.25), p(.216, .257, -1.275), .035, ink, undefined, 6);
    tube(p(.216, .257, -1.275), p(.176, .243, -1.28), .024, 0xff2412, undefined, 6, [null, ink]);
    // Low rails at the outside of each footwell.
    tube(p(.474, .145, -1.084), p(.528, .16, -.36), .031, ink, [[0, .17], [.19, .83], [1, 1]], 10);
    tube(p(.528, .16, -.36), p(.53, .205, .45), .031, ink, [[0, 1], [.64, 1.13], [1, .37]], 10);
    tube(p(.10, .914, .48), p(.26, .951, .42), .018, steel, undefined, 6, [null, null]);
    tube(p(.177, .932, .458), p(.224, .944, .438), .036, rubber,
      [[0, .8, carbon], [.18, 1, ink], [.81, 1], [1, .88]], 10);
    tube(p(.197, .953, .439), p(.197, .973, .422), .013, ink,
      [[0, 1.14], [.69, 1, carbon], [1, .85]], 8, [null, s > 0 ? ember : slate]);
    tube(p(.206, .943, .441), p(.378, .953, .394), .024, rubber,
      [[0, 1.35, carbon], [.13, 1.33, flare], [.18, 1], [.94, 1, steel], [1, 1.04]]);
    tube(p(.215, .93, .47), p(.356, .935, .445), .007, steel, undefined, 5);
    // Angular side mirrors, nose vents and textured footrests.
    tube(p(.225, .712, .682), p(.369, .747, .634), .021, ink, undefined, 6, [null, null]);
    tube(p(.363, .747, .605), p(.385, .741, .704), .086, glass,
      [[0, .89, ink, .418], [.25, 1, ink, .47], [.39, .99, flare, .513], [.73, .86, ember, .372], [1, .38, ember, .11]], 14, [glass, ember]);
    // Louvres track the actual cut of the two dark shoulder panels.
    const louvre = (fraction, j) => {
      const [za, ...a] = cowl[9], [zb, ...b] = cowl[10];
      const [ax, ay] = section(...a, za)[j], [bx, by] = section(...b, zb)[j];
      return p(ax + (bx - ax) * fraction, ay + (by - ay) * fraction, za + (zb - za) * fraction);
    };
    for (let k = 0; k < 4; k++) {
      const t = .07 + .196 * k;
      const rib = [6, 7, 8].map((j, i) => {
        const [x, y, z] = louvre(t + .1 * i, j);
        const ring = [[-.005, -.011], [.015, .004], [.013, .012], [-.009, .011]]
          .map(([d, dz]) => [x + s * d * .78, y + d * .63, z + dz]);
        return s > 0 ? ring.reverse() : ring;
      });
      loft(rib, (_, j) => j === 1 ? slate : carbon, true);
    }
    // Use the same curved stations as the painted hull underneath. Skipping
    // a midpoint would let the panel break through the tip of the scoop.
    const scoop = [[.54, .065], [.54, .31], [.54, .43], [.55, .418],
      [.57, .372], [.59, .32], [.61, .252], [.67, .18], [.76, .074]].map(([t, radius], i) => {
      const [, , , , [x0, y0, z], [x1, y1]] = fairing[2 * 7 + i];
      const points = [[-1, -.15], [-.94, .17], [-.72, .44], [.5, .45], [.91, .32], [1, -.21]].map(([w, d]) => {
        const dx = x1 - x0, dy = y1 - y0;
        return p(x0 + (t + w * radius) * dx + d * radius * dy,
          y0 + (t + w * radius) * dy - d * radius * dx, z);
      });
      return s > 0 ? points : points.reverse();
    });
    loft(scoop, (_, j) => [ink, flare, rubber, carbon, ink, ink][s > 0 || j === 5 ? j : 4 - j], true);
    // Tapered rubber footholds follow the rise in the floor, seating both boots.
    for (let k = 0; k < 10; k++) {
      const z = -1.147 + .123 * k, y = .144 + k * .0021;
      const tread = [.258, .464].map(x => {
        const ring = [[-.007, -.035], [.011, -.021], [.012, .022], [-.004, .033]]
          .map(([h, dz]) => p(x, y + h, z + x * .14 + dz));
        return s > 0 ? ring : ring.reverse();
      });
      loft(tread, rubber, true, [rubber, rubber]);
    }
  }
  // A curved tinted shield wraps the instrument pod. The kicked-up rear
  // lip and rubber gasket meet a shallow sill upstream of the inlet.
  shell([
    [.544, .183, .696, .896], [.57, .204, .704, .945], [.592, .211, .705, .949],
    [.696, .222, .711, .908], [.823, .197, .686, .849], [.898, .164, .685, .796],
    [.936, .137, .688, .764],
  ], (w, y, top) => {
    const d = top - y;
    return [[0, y], [w, y], [.978 * w, y + d * .365], [.858 * w, y + d * .607],
      [.71 * w, y + d * .788], [.405 * w, y + d * .95], [0, top]];
  }, (i, j) => j < 2 || i === 0 || i === 5 ? ink : j === 2 || i === 1 ? carbon : glass,
  [carbon, rubber], corner => corner <= 2, true);
  // Instrument bezel faces aft. The screen is recessed into two gasket
  // steps, with a separate panel of physical switches on each side.
  const rim = [[.532, .96], [.51, 1], [.504, .91], [.512, .82]].map(([z, r]) =>
    [[0, -.044], [.074, -.044], [.091, -.028], [.101, .029], [.084, .047],
      [-.084, .047], [-.101, .029], [-.091, -.028], [-.074, -.044]]
      .map(([x, y]) => [x * r, .852 + y * r, z + .4 * y * r]).reverse());
  loft(rim, i => i === 1 ? slate : ink, true, [null, rubber]);
  for (const s of [-1, 1]) {
    for (let k = 0; k < 3; k++) {
      const y = .83 + .022 * k;
      tube([s * .127, y, .547], [s * .127, y + .008, .532], .01, carbon,
        [[0, 1.16], [.63, 1.12, slate], [1, .84]], 8, [null, k === 0 ? amber : ink]);
    }
    // Rubber-isolated shield fasteners sit on either side of the brow.
    tube([s * .17, .806, .656], [s * .193, .831, .656], .014, rubber,
      [[0, 1.2], [.67, 1, steel], [1, .67]], 8, [null, carbon]);
  }
}

function rider({ tube, suit, loft }) {
  // The body leans into the steering column. A single section through each
  // knee carries the neoprene continuously over the thigh, patella and shin.
  // Graphite and knee pads are matte wet fabric. The rescue vest has
  // fluorescent woven panels with a lower reflectance than painted enamel.
  const graphite = 0x222a2e, pad = 0x394145, vestOrange = 0xc64b1c;
  for (const s of [-1, 1]) {
    const p = (x, y, z) => [s * x, y, z];
    // Ankle boots with a flat contact patch, lifted toe and separate cuff.
    suit([
      [.164, -.177, .055, .13, .006, .341], [.179, -.17, .063, .147, .008, .342],
      [.188, -.168, .066, .15, .009, .342], [.206, -.168, .066, .147, .003, .342],
      [.229, -.181, .062, .123, -.007, .34], [.255, -.206, .055, .08, -.009, .338],
      [.272, -.209, .058, .072, -.014, .336], [.282, -.204, .054, .069, -.016, .335],
      [.308, -.196, .059, .071, -.017, .334],
    ], (i, j) => i === 0 ? rubber : i === 1 ? pad : i === 2 && j < 2 ? graphite :
      i === 5 ? carbon : i === 7 && j === 3 ? teal : ink, 14, [rubber, ink], s);
    suit([
      [.248, -.216, .043, .055, 0, .335], [.31, -.192, .052, .073, -.016, .33],
      [.346, -.163, .061, .086, -.018, .318], [.399, -.124, .071, .101, -.022, .30],
      [.451, -.073, .067, .103, -.019, .284], [.497, -.021, .063, .091, -.016, .269],
      [.531, .003, .072, .09, -.013, .261], [.572, .012, .081, .088, -.004, .254],
      [.606, -.015, .083, .106, .003, .247], [.634, -.072, .088, .14, .013, .237],
      [.667, -.16, .101, .17, .018, .204], [.716, -.25, .113, .172, .011, .166],
      [.762, -.313, .108, .148, .003, .126], [.814, -.341, .074, .11, 0, .096],
      [.83, -.345, .05, .06, 0, .088],
    ], (i, j) => {
      if (i >= 5 && i < 9 && j < 2) return j === 0 && i > 5 && i < 8 ? pad : graphite;
      if (i === 9 && j === 2) return ember;
      if (i >= 9) return j === 3 || j === 2 && i < 12 ? graphite : ink;
      return j === 4 ? carbon : j === 2 ? graphite : ink;
    }, 14, [null, null], s);

    // Carry the sleeve continuously from the vest to the palm. Ellipse
    // orientation changes through the elbow so the material gathers inside
    // the bend and stretches around the point of the elbow.
    const sleeve = [
      // x, y, z, half width, half depth, angle above horizontal, finish
      [.143, 1.166, -.122, .041, .043, 55, ink],
      [.165, 1.148, -.102, .077, .071, 55, ink],
      [.188, 1.129, -.076, .088, .085, 55, graphite],
      [.218, 1.103, -.05, .086, .089, 55, carbon],
      [.247, 1.075, -.023, .078, .082, 54, graphite],
      [.265, 1.052, -.006, .070, .079, 53, pearl],
      [.274, 1.037, .004, .067, .078, 53, ember],
      [.284, 1.019, .016, .067, .079, 52, graphite],
      [.304, .987, .038, .062, .074, 50, ink],
      [.322, .951, .06, .057, .065, 41, carbon],
      [.33, .935, .077, .054, .062, 26, graphite],
      [.334, .93, .102, .057, .063, 8, ink],
      [.332, .93, .13, .064, .068, -3, graphite],
      [.324, .938, .174, .068, .065, -7, carbon],
      [.312, .952, .245, .055, .049, -9, graphite],
      [.301, .966, .31, .044, .039, -8, ink],
      [.299, .969, .328, .043, .039, -5, teal],
      [.298, .97, .338, .043, .039, 0, rubber],
      [.298, .97, .362, .04, .035, 0],
    ];
    const arm = sleeve.map(([x, y, z, w, d, angle]) => {
      const tilt = angle * Math.PI / 180;
      return Array.from({ length: 14 }, (_, j) => {
        const a = j * Math.PI / 7, r = d * Math.sin(a);
        return [s * x + w * Math.cos(a), y + r * Math.cos(tilt), z + r * Math.sin(tilt)];
      });
    });
    loft(arm, (i, j) => i >= 8 && i <= 12 && j >= 8 && j <= 12 ? pad : sleeve[i][6], false, [ink, null]);
    // Wrap the fingers over the lever and back underneath. The lever
    // slopes aft at the outside of each grip, as do the knuckles.
    tube(p(.298, .97, .332), p(.295, .964, .442), .053, rubber, [
      [0, .82, rubber, .815], [.16, .91, carbon, .85], [.39, 1.04, ember, .82],
      [.72, 1.07, flare, .75], [1, .93, ink, .52],
    ], 8, [null, rubber]);
    for (let finger = 0; finger < 4; finger++) {
      const x = .259 + finger * .024, z = .476 - finger * .005;
      const bend = [[.978, -.061, 1, 0], [.965, -.009, .98, .7],
        [.933, 0, .95, 1.74], [.918, -.031, .81, 2.78]];
      const grip = bend.map(([y, offset, radius, tilt]) => Array.from({ length: 5 }, (_, j) => {
        const a = j * Math.PI * .4, d = .016 * radius * Math.sin(a);
        return [s * x + .013 * radius * Math.cos(a), y + d * Math.cos(tilt), z + offset + d * Math.sin(tilt)];
      }));
      loft(grip, i => i === 0 ? pad : i === 1 ? graphite : rubber, false, [null, rubber]);
    }
    tube(p(.264, .963, .374), p(.257, .921, .427), .022, ink,
      [[0, 1.1], [.67, .96, pad], [1, .62]], 6, [null, ink]);
  }
  // The lower body sinks into the saddle. Offset the front of each vest
  // section to follow the rider's lean and give the belts a diagonal rake.
  const vest = suit([
    [.604, -.372, .105, .094], [.657, -.362, .164, .132], [.723, -.365, .185, .151],
    [.784, -.351, .171, .15], [.816, -.314, .158, .13, -.016],
    [.85, -.283, .151, .119, -.034], [.866, -.282, .162, .134, -.036],
    [.902, -.261, .164, .135, -.04], [.915, -.254, .177, .148, -.041],
    [.954, -.227, .181, .154, -.044], [.961, -.222, .177, .149, -.045],
    [.989, -.198, .183, .155, -.047], [1, -.186, .189, .163, -.048],
    [1.059, -.139, .209, .164, -.048], [1.103, -.1, .213, .161, -.044],
    [1.146, -.064, .205, .146, -.035], [1.189, -.032, .156, .12, -.024],
    [1.21, -.01, .111, .092, -.017],
  ], (i, j) => {
    if (i < 5) return i === 4 ? graphite : ink;
    if (i < 7 || i === 9 || i === 10) return rubber;
    if (j === 4 || j === 5) return ink;
    if (j === 0 || j === 9) return graphite;
    if (i === 13 && (j === 3 || j === 6)) return ivory;
    if (i >= 15 || j === 3 || j === 6) return ember;
    return vestOrange;
  }, 20);
  // The closure follows the angled chest instead of crossing through it.
  // Twin raised edges enclose a recessed zip, with a pull below the collar.
  const zip = vest.slice(6, 17).map(ring => {
    const [, y, z] = ring[0];
    return [[-.011, .009], [-.005, .011], [0, .007], [.005, .011],
      [.011, .009], [.011, -.006], [-.011, -.006]].map(([x, d]) => [x, y, z + d]);
  });
  loft(zip, (i, j) => i === 7 ? steel : j === 1 || j === 2 ? slate : rubber, true, [null, null]);
  // Raised shoulder harness, stern-side buckles and a high neoprene collar.
  tube([0, 1.131, -.051], [0, 1.287, .079], .078, rubber,
    [[0, 1.21], [.376, 1.165, carbon], [.45, 1.18], [.626, 1.04], [1, .872]], 14, [null, null]);
  for (const s of [-1, 1]) {
    // Trace the actual taper of the vest, with a little extra depth at the
    // clasp. Preserve the winding when reflecting across the centreline.
    const webbing = vest.slice(7, 17).map((ring, i) => {
      const [x, y, z] = ring[10 - 2 * s];
      const r = i === 3 || i === 4 ? .022 : .015;
      const f = i === 3 || i === 4 ? .018 : .009;
      const points = [[-r, -.005], [r, -.005], [r, f], [-r, f]].map(([w, d]) =>
        [x + s * (.82 * w + .57 * d), y + .48 * d, z + .57 * w - .82 * d]);
      return s > 0 ? points : points.reverse();
    });
    loft(webbing, i => i === 3 ? pad : i === 2 || i === 4 ? rubber : graphite, true);
    const strap = vest.slice(11, 17).map((ring, i) => {
      const [x, y, z] = ring[s > 0 ? 2 : 18];
      const r = i === 2 ? .024 : .018;
      const points = [[-r, .013], [r, .013], [r, -.006], [-r, -.006]].map(([w, d]) =>
        [x + s * (.88 * w + .48 * d), y, z - .48 * w + .88 * d]);
      return s > 0 ? points : points.reverse();
    });
    loft(strap, i => i === 2 ? slate : i === 1 ? rubber : ink, true, [null, null]);
    const bridge = [
      [.094, 1.162, .065, 1.18], [.107, 1.187, .048, .67],
      [.117, 1.207, -.027, .15], [.109, 1.222, -.089, -.12], [.094, 1.208, -.131, -.96],
    ].map(([x, y, z, pitch]) => {
      const ring = [[-.018, -.014], [.018, -.014], [.018, .008], [-.018, .008]]
        .map(([dx, d]) => [s * (x + dx), y + d * Math.cos(pitch), z + d * Math.sin(pitch)]);
      return s > 0 ? ring.reverse() : ring;
    });
    loft(bridge, ink, true);
    // Harness adjusters protrude from the front webbing.
    const [x, y, z] = vest[13][s > 0 ? 2 : 18];
    for (const dy of [-.011, .01]) {
      tube([x - .022 * s, y + dy, z + .027 + dy], [x + .022 * s, y + dy, z + .003 + dy],
        .006, pad, undefined, 6);
    }
  }
}

function helmet({ suit, tube, shell, loft }) {
  const graphite = 0x222a2e;
  // The chin guard projects beyond the visor, whose lower rim rises at the
  // temples. A slightly extended brow and pinched tail break up the sphere.
  // Continuous blue tint stays in the shader's glass palette up to the brow.
  const visor = [0x0c1c37, 0x113252, 0x206582, 0x1891ac];
  const dome = suit([
    [1.21, .094, .095, .134, -.008], [1.235, .113, .103, .176, -.024],
    [1.271, .109, .112, .187, -.026], [1.29, .103, .119, .182, -.021],
    [1.307, .092, .125, .168, -.016], [1.329, .097, .131, .169, -.013],
    [1.372, .097, .132, .177, -.007], [1.393, .097, .13, .175],
    [1.405, .095, .13, .189, -.001], [1.425, .083, .132, .174, -.009],
    [1.456, .075, .123, .139, -.014], [1.481, .072, .091, .108, -.012],
    [1.497, .077, .052, .068, -.006], [1.501, .081, .024, .035],
  ], (i, sector) => {
    const j = sector >> 1;
    if (i === 0 || i === 1 && j < 2) return rubber;
    if (i === 2 && j < 2) return graphite;
    if (i >= 4 && i <= 7 && j <= 5) {
      if (j === 5 || i === 7) return rubber;
      return [visor[i - 4], visor[i - 3]];
    }
    if (i === 3 && j < 5 || i === 8 && j === 0 || j >= 10 && i < 7) return ink;
    if (i === 3 || i === 8 || j === 1 && i >= 8 || j === 10 && i > 8) return ember;
    if (i === 2 && j >= 4 || j === 11) return carbon;
    return i > 8 || j > 5 && i >= 6 || i === 2 ? pearl : flare;
  }, 48, [rubber, ivory]);
  shell([[.258, .052, 1.226, 1.264], [.292, .041, 1.22, 1.257], [.309, .028, 1.227, 1.251]],
    (w, y, top) => [[0, y], [w * .78, y], [w, top - .01], [0, top]],
    (i, j) => i === 1 && j === 2 ? slate : ink, [null, rubber]);
  for (const s of [-1, 1]) {
    // Twin crown intakes follow the helmet shell and taper into it at the
    // back. The raised brow and dark mouth read separately from the visor.
    const scoop = [12, 11, 10, 9].map((i, k) => {
      const [x, y, z] = dome[i][s > 0 ? 3 : 45];
      const width = [.006, .016, .022, .018][k];
      const rise = [.001, .008, .012, .011][k];
      const ring = [[-1, -.014], [1, -.014], [.89, .63 * rise], [.34, rise], [-.86, .93 * rise]]
        .map(([w, d]) => [x + s * w * width, y + d - w * width * .34, z + d * k * .22]);
      return s > 0 ? ring : ring.reverse();
    });
    loft(scoop, (_, j) => j === 2 ? pearl : graphite, true, [ink, rubber]);
    tube([s * .112, 1.355, .095], [s * .138, 1.355, .095], .029, ink,
      [[0, 1], [.74, 1, slate], [.88, .56], [1, .56]], 14, [null, steel]);
  }
}

export function jetSkiGeometry() {
  const builder = meshBuilder();
  bodywork(builder);
  const riderVertex = builder.vertexCount;
  rider(builder);
  const helmetVertex = builder.vertexCount;
  helmet(builder);
  return { ...builder.mesh(), riderVertex, helmetVertex };
}

// Bake contact at rest. The small helmet correction leaves the seat, shoes
// and overlapping mouldings fixed relative to each other in all views.
// Keep the visor tint intact and limit attenuation on the lacquer.
export function buildJetSki() {
  const mesh = jetSkiGeometry();
  const bytes = atob(contact), c = mesh.colors;
  if (bytes.length !== Math.ceil(c.length / 6)) throw new Error('Rebake the jet ski after changing geometry');
  for (let v = 0, k = 0; k < c.length; v++, k += 3) {
    if (c[k] < .05 && c[k + 2] - c[k + 1] > .023) continue;
    const blocked = (bytes.charCodeAt(v >> 1) >> (4 * (v & 1))) & 15;
    const gain = 1 - blocked * ((c[k] > .33 ? .32 : .52) / 15);
    c[k] *= gain; c[k + 1] *= gain; c[k + 2] *= gain;
  }
  // Paired support points run from transom to bow. The effective displacement
  // volume carries ~390 kg at half immersion in seawater, including the rider.
  const samples = [];
  for (const [z, width] of [[-1.14, .31], [-.38, .35], [.38, .35], [1.14, .24]]) {
    samples.push([-width, 0, z], [width, 0, z]);
  }
  return { mesh, rough: .26, metal: .07, volume: .76, density: 512.5, samples, cellHeight: .48 };
}
