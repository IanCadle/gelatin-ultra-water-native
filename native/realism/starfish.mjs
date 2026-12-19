// X, Z, reach in metres, rotation, pigment, seed. Each ray has a length,
// taper, terminal bend, intermediate curve and lift. The native mesh and
// the contact strip use the same triangles.
const sites = [
  [-32.44, 131.10, .197, -.81, [.80, .116, .023], 272, [
    [.965, .76, -.167, .057, .015], [.917, .73, -.127, -.069, .006],
    [1.07, .65, -.102, .019, .006], [1.003, .70, -.165, -.005, .014],
    [1.068, .66, -.061, -.031, .008],
  ]],
  [-13.04, 134.125, .163, .38, [.62, .058, .027], 836, [
    [1.013, .59, -.10, .027, .011], [1.011, .65, -.163, .111, .012],
    [1.047, .63, .086, -.061, .013], [1.065, .69, .111, .048, .035],
    [.963, .67, .026, -.080, .021],
  ]],
];

// Inserted in the coastal wrack builder, which already has wet shading,
// height queries, a sand contact atlas and per-patch visibility bounds.
function seaStars(points, rgb, faces, tiles, heightAt, shore, shoreContact, sites) {
  const turns = Math.PI * 2 / 5, cols = 16, rows = 26, rings = 6;
  const neck = .265, base = neck * Math.tan(turns / 2);
  // Retain room between the two outer samples at the smallest rounded
  // tips after conversion to single-precision world coordinates.
  const across = j => .84 * Math.sin(Math.PI * (j / cols - .5)) + .16 * (2 * j / cols - 1);
  for (const [cx, cz, radius, angle, flesh, seed, rays] of sites) {
    let bits = seed;
    const random = () => (bits = (Math.imul(bits, 1664525) + 1013904223) >>> 0) / 4294967296;
    const vary = x => (random() * 2 - 1) * x;
    const mix = (a, b, t) => a.map((v, j) => v + (b[j] - v) * t);
    const scale = (a, k) => a.map(v => Math.min(1, v * k));
    const tile = { firstIndex: faces.length, indexCount: 0, bounds: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity] };
    const bumps = new Map();
    const ivory = [.93, .66, .36], ochre = [.97, .34, .051], claret = [.32, .021, .009];
    const under = scale(flesh, .19);
    function vertex(x, z, high, colour, bump = 0) {
      const px = Math.fround(cx + radius * x), pz = Math.fround(cz + radius * z);
      const index = points.length / 3;
      points.push(px, Math.fround(heightAt(px, pz) + high * radius), pz);
      rgb.push(...colour);
      if (bump) bumps.set(index, {
        size: radius * bump, sides: new Map(), colour,
        tip: mix(ochre, ivory, random() ** .65),
      });
      return index;
    }

    // Subdivide the fan around selected skin vertices into a dark socket,
    // a raised shoulder and a pale rounded crown. Neighbouring faces share
    // the same two new edge vertices, so the knobs are part of the skin.
    function nodule(a, b, c) {
      const knob = bumps.get(a);
      function edge(j) {
        if (knob.sides.has(j)) return knob.sides.get(j);
        const i = a * 3, k = j * 3;
        const x = points[k] - points[i], y = points[k + 1] - points[i + 1], z = points[k + 2] - points[i + 2];
        const t = Math.min(.76, knob.size * (1.12 + vary(.13)) / Math.hypot(x, y, z));
        const first = points.length / 3;
        for (const d of [1, .55]) {
          const h = d === 1 ? 0 : knob.size * .62;
          points.push(points[i] + x * t * d, points[i + 1] + y * t * d + h, points[i + 2] + z * t * d);
          rgb.push(...(d === 1 ? mix(knob.colour, claret, .42) : mix(knob.colour, knob.tip, .70)));
        }
        knob.sides.set(j, first);
        return first;
      }
      const u = edge(b), v = edge(c);
      faces.push(u, b, c, u, c, v, u + 1, u, v, u + 1, v, v + 1, a, u + 1, v + 1);
    }
    function triangle(a, b, c) {
      if (bumps.has(a)) nodule(a, b, c);
      else if (bumps.has(b)) nodule(b, c, a);
      else if (bumps.has(c)) nodule(c, a, b);
      else faces.push(a, b, c);
    }
    function connect(prev, next) {
      for (let j = 0; j < cols; j++) {
        triangle(prev[j], prev[j + 1], next[j]);
        triangle(next[j], prev[j + 1], next[j + 1]);
      }
    }
    function contact(x, z, r, width, cos, sin) {
      if (shore) shoreContact(shore, { x: cx + radius * x, z: cz + radius * z,
        r: radius * r, width: radius * width, cos, sin });
    }

    // Share the central disc and the webs between rays. Continue its five
    // ridges along independently curved arms with rolled, tapering ends.
    const centre = vertex(0, 0, .224, mix(flesh, ochre, .27));
    const bottom = vertex(0, 0, -.018, under);
    contact(0, 0, .28, .28, 1, 0);
    const corners = [], feet = [];
    for (let arm = 0; arm < 5; arm++) {
      const a = angle + turns * (arm - .5);
      const x = neck * Math.cos(a) / Math.cos(turns / 2), z = neck * Math.sin(a) / Math.cos(turns / 2);
      corners.push([centre]);
      for (let i = 1; i <= rings; i++) {
        const s = i / rings;
        corners[arm].push(vertex(x * s, z * s, .224 - .011 * s * s - .177 * s ** 7,
          scale(flesh, 1 - .25 * s ** 3)));
      }
      feet.push(vertex(x * .97, z * .97, -.014, under));
    }
    for (let arm = 0; arm < 5; arm++) {
      const a = angle + turns * arm, cos = Math.cos(a), sin = Math.sin(a);
      const other = (arm + 1) % 5;
      const [reach, taper, bend, turn, lift] = rays[arm];
      const armTint = mix(flesh, ochre, .04 + vary(.04));
      const path = (x, z) => [cos * x - sin * z, sin * x + cos * z];
      let prev;
      for (let i = 1; i <= rings; i++) {
        const s = i / rings, row = [corners[arm][i]];
        for (let j = 1; j < cols; j++) {
          // A finite cross-slope in the disc keeps the sectors tangent
          // where they meet, blending into the rounder arms at the edge.
          const u = across(j), arch = (1 - u * u) * (1 + .36 * u * u);
          const h = .224 - .011 * s * s - s ** 7 * (.177 - .16 * arch - .017 * arch ** 24);
          const colour = mix(armTint, ochre, .25 * arch ** 6 + vary(.11));
          const size = i === 4 && j === 8 ? .026 : i === 5 && (j === 4 || j === 12) ? .013
            : i === 2 && j === 8 ? .015 : 0;
          row.push(vertex(...path(neck * s, base * u * s), h + vary(.0028) * arch * s, colour, size));
        }
        row.push(corners[other][i]);
        if (prev) connect(prev, row);
        else for (let j = 0; j < cols; j++) triangle(centre, row[j + 1], row[j]);
        prev = row;
      }
      let left = feet[arm], right = feet[other];
      faces.push(bottom, left, right);
      for (let i = 1; i < rows; i++) {
        const t = .5 - .5 * Math.cos(Math.PI * i / rows);
        const x = neck + (reach - neck) * t;
        const z = t * t * (bend + turn * Math.sin(Math.PI * t));
        const tip = Math.sqrt(1 - t ** 13);
        const width = (.148 * (1 - taper * t) + (base - .148) * Math.exp(-20 * t)) * tip;
        const row = [], crest = (.16 - .104 * t) * tip;
        if (i % 4 === 2) contact(...path(x, z), .13, .85 * width, cos, sin);
        for (let j = 0; j <= cols; j++) {
          const u = across(j), v = Math.abs(u);
          const round = Math.sqrt(1 - u * u), web = (1 - u * u) * (1 + .36 * u * u);
          const arch = web + (round - web) * Math.min(1, t * 9), spine = arch ** 24;
          const ridge = Math.exp(-((v - .79) ** 2) * 135);
          const high = lift * t ** 5 + (.036 - .018 * t) * tip +
            crest * (arch + .106 * spine + .06 * ridge + vary(.021) * arch);
          const band = .5 + .5 * Math.sin(i * 1.74 + j * .48 + arm * 3);
          const colour = mix(mix(armTint, claret, .36 * band + vary(.11)), ochre,
            Math.min(1, .36 * spine + .41 * ridge + .37 * t ** 4));
          const skin = scale(mix(colour, ivory, .46 * v ** 18), .52 + .53 * arch ** .5);
          let size = 0;
          if (i >= 4 && i <= 22) {
            if (j === 8 && i % 3 === 1) size = .024;
            else if ((j === 5 || j === 11) && (i + j + arm) % 3 === 1) size = .015;
            else if ((j === 3 || j === 13) && i % 2 && random() > .16) size = .011;
          }
          row.push(vertex(...path(x, z + width * u), high, skin,
            size * (1 + vary(.17)) * (1 - t * .65)));
        }
        connect(prev, row);
        const l = vertex(...path(x * .97, z - width * .97), -.014, under);
        const r = vertex(...path(x * .97, z + width * .97), -.014, under);
        faces.push(prev[0], row[0], left, left, row[0], l,
          prev[cols], right, row[cols], right, r, row[cols],
          left, l, right, right, l, r);
        prev = row;
        left = l;
        right = r;
      }
      const end = vertex(...path(reach, bend), lift, mix(armTint, ochre, .54));
      for (let j = 0; j < cols; j++) triangle(prev[j], prev[j + 1], end);
      const sole = vertex(...path(.97 * reach, bend), -.014, under);
      faces.push(prev[0], end, left, left, end, sole,
        prev[cols], right, end, right, sole, end, left, sole, right);
    }
    for (const [i, knob] of bumps) {
      points[3 * i + 1] += .86 * knob.size;
      rgb[3 * i] = knob.tip[0];
      rgb[3 * i + 1] = knob.tip[1];
      rgb[3 * i + 2] = knob.tip[2];
    }
    for (let i = centre * 3; i < points.length; i++) {
      const d = i % 3, p = Math.fround(points[i]);
      tile.bounds[d] = Math.min(tile.bounds[d], p);
      tile.bounds[d + 3] = Math.max(tile.bounds[d + 3], p);
    }
    tile.indexCount = faces.length - tile.firstIndex;
    tiles.push(tile);
  }
}

export function transform(code, id) {
  if (id !== 'scene/wrack.js') return code;
  const marker = '  const positions = new Float32Array(points), indices = new Uint32Array(faces);';
  if (code.split(marker).length !== 2 || !code.includes('  const points = [], rgb = [], faces = [], tiles = [];') ||
      !code.includes('  const shore = rockField?.') || code.includes('function seaStars('))
    throw new Error('Check the native starfish insertion in scene/wrack.js');
  const call = `  seaStars(points, rgb, faces, tiles, heightAt, shore, shoreContact, ${JSON.stringify(sites)});`;
  return code.replace(marker, call + '\n' + marker)
    + '\n' + seaStars.toString() + '\n';
}
