// The valley grid can describe one elevation at each XZ. These cliff faces
// use XY instead, so rock can project above an eroded seam or a deep alcove.
import { valueNoise as noise } from './noise.js';

const saturate = x => Math.max(0, Math.min(1, x));
const mix = (a, b, t) => a + (b - a) * t;
const across = [0, .054, .137, .25, .47, .72, .84, .927, 1];
const up = [0, .05, .121, .205, .38, .61, .78, .88, .947, 1];

// Find where the real triangle mesh crosses this contour, between the rim
// and the pool. Leave the river notch, the splash pool and palm banks alone.
function profile(heightAt, x, y) {
  const r = Math.abs(x);
  const back = -.88 - 3.91 * saturate((r - 7.1) / 1.45);
  const front = 6.48 + 4.9 * saturate((r - 19) / 8) + 1.89 * saturate((y - 12) / 8);
  if (y < .53 || y > heightAt(x, back) - .09 || y < heightAt(x, front) + .12) return null;
  let lo = back, hi = front;
  for (let j = 0; j < 11; j++) {
    const z = (lo + hi) * .5;
    if (heightAt(x, z) >= y) lo = z;
    else hi = z;
  }
  return { back, front, wall: lo };
}

export function buildCrags(heightAt) {
  const positions = [], normals = [], colors = [], indices = [], tiles = [], anchors = [];
  function stream(seed) {
    return (a, b) => mix(a, b, (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  }
  const range = stream(58712), plant = stream(22611);

  // Share vertices on the same plane, but keep the angular cut of fractured
  // edges. Averaging unit normals keeps narrow lips from disappearing.
  function emit(p, nx, ny, nz) {
    for (const f of p.fans) {
      if (nx * f.x + ny * f.y + nz * f.z < .76) continue;
      const j = f.id * 3;
      normals[j] += nx; normals[j + 1] += ny; normals[j + 2] += nz;
      indices.push(f.id);
      return;
    }
    const id = positions.length / 3;
    positions.push(p.x, p.y, p.z);
    normals.push(nx, ny, nz);
    colors.push(p.ao * p.tint, p.ao, p.ao * (2 - p.tint));
    indices.push(id);
    p.fans.push({ x: nx, y: ny, z: nz, id });
  }

  function face(a, b, c, ledges) {
    if (!a || !b || !c || (a.join && b.join && c.join)) return;
    const ax = b.x - a.x, ay = b.y - a.y, az = b.z - a.z;
    const bx = c.x - a.x, by = c.y - a.y, bz = c.z - a.z;
    let x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx;
    const length = Math.hypot(x, y, z);
    if (length < 1e-7) return;
    if (z < 0) { [b, c] = [c, b]; x = -x; y = -y; z = -z; }
    x /= length; y /= length; z /= length;
    emit(a, x, y, z); emit(b, x, y, z); emit(c, x, y, z);
    if (y > .68 && length > .07) {
      const u = (a.x + b.x + c.x) / 3, h = (a.y + b.y + c.y) / 3, v = (a.z + b.z + c.z) / 3;
      if (Math.abs(u) > 5.92 && h > 2.5 && h < 28 && h > heightAt(u, v) + .3) {
        ledges.push({ x: u, y: h, z: v, yaw: Math.atan2(x, z), area: length });
      }
    }
  }

  function slab(side, start, width, bottom, height, column) {
    const cells = [], ledges = [], cols = across.length;
    const strike = range(-.23, .31), dip = range(-.43, .41);
    const cleft = range(.16, .43), shelf = range(.16, .39);
    const cant = range(-.31, .25), tint = range(.91, 1.06);
    const thickness = column * range(.35, 1.22);
    const cap = range(.70, 1.07);
    const chipLeft = range(-.18, .32), chipRight = range(-.22, .37);
    for (const v of up) {
      for (const u of across) {
        // One joint network bends across successive slabs. Vary horizontal
        // partings independently so long ribs break into unequal lengths.
        // Spall the corners of each plate back towards the parent flow.
        const left = Math.max(0, chipLeft - v, -chipLeft - 1 + v);
        const right = Math.max(0, chipRight - 1 + v, -chipRight - v);
        const r = start + width * mix(left, 1 - right, u);
        const h = bottom + height * v;
        const bend = .57 * noise(r * .23, h * .23, 79) + .17 * noise(r * .77, h * 1.26, 82)
          + .93 * Math.sin(.26 * h + .19 * r);
        const x = side * (r + bend * saturate((r - 4.16) / 3.5) + .18 * noise(h, r, 94));
        const y = h + .82 * noise(x * .29, h * .12, 93) + .24 * noise(x * .99, h * .41, 65)
          + .16 * x + strike * (r - start - .5 * width);
        const ground = profile(heightAt, x, y);
        if (!ground) { cells.push(null); continue; }
        const { wall, front, back } = ground;
        const chip = noise(x * 2.6, y * 2.8, 163), weather = noise(x * .93, y * 1.12, 251);
        // Cut inclined planes into the leading corners. The slabs recess at
        // their feet and thin sideways into the adjoining vertical joints.
        const end = Math.min(u, 1 - u) / cleft, lip = Math.min(1 - v, v * .77) / shelf;
        const cut = Math.min(1, .12 + end, .18 + lip, -.13 + .76 * end + .75 * lip);
        const tip = saturate(cut + .15 * chip + .24 * weather);
        const pitch = dip * (u - .5) * width + cant * (v - .43) * height;
        const foot = saturate((y - .8 - 1.55 * noise(x * .35, 0, 213)) * .47);
        const depth = foot * (.62 + .38 * saturate((r - 4.4) / 3)) *
          Math.max(.04, thickness * tip + pitch * tip + .34 * weather + .116 * chip) - .25 * (1 - foot);
        const join = u === 0 || v === 0 || u === 1 || v === 1;
        const ao = cap * (.47 + .48 * tip + .09 * chip + .12 * v);
        cells.push({ x, y, z: Math.max(back, wall + Math.min((front - wall) * .93, depth)), bed: Math.max(back, wall - .17),
          join, ao, tint, fans: [] });
      }
    }
    for (let i = 0; i < cells.length; i++) {
      const p = cells[i];
      if (!p) continue;
      // Bury the whole rim in the supporting triangles, including along
      // the irregular skyline where only part of a slab is exposed.
      if (p.join || !cells[i - 1] || !cells[i + 1] || !cells[i - cols] || !cells[i + cols]) {
        p.join = true;
        p.z = p.bed;
        p.ao = .29;
      }
    }
    // The valley contour can jump between adjacent folds. Limit how far
    // each slab projects from its neighbours in metres, including at the
    // buried rim. Short beds then taper instead of forming thin shelves.
    for (const step of [1, -1]) {
      for (let i = step > 0 ? 0 : cells.length - 1; i >= 0 && i < cells.length; i += step) {
        const p = cells[i];
        if (!p || p.join) continue;
        for (const q of [cells[i - step], cells[i - step * cols]]) {
          // A vertical joint can be steeper than the lip of a ledge.
          const rise = Math.hypot(3.6 * (p.x - q.x), 2.65 * (p.y - q.y));
          p.z = Math.min(p.z, q.z + .08 + rise);
        }
      }
    }
    for (let j = 1; j < up.length; j++) {
      for (let i = 1; i < cols; i++) {
        const k = j * cols + i;
        const a = cells[k - cols - 1], b = cells[k - cols], c = cells[k], d = cells[k - 1];
        if (a && c && (!b || !d || Math.abs(a.z - c.z) < Math.abs(b.z - d.z))) {
          face(a, b, c, ledges); face(a, c, d, ledges);
        } else {
          face(a, b, d, ledges); face(b, c, d, ledges);
        }
      }
    }
    // Use a barycentre on a real upward-facing triangle. Prefer the outer
    // part of a broad ledge over the dark recesses behind an overhang.
    if (ledges.length && plant(0, 1) < .76) {
      const p = ledges.reduce((a, b) => a.z + a.area > b.z + b.area ? a : b);
      const size = Math.min(.96, .24 + Math.sqrt(p.area) * .64) * plant(.74, 1.22);
      anchors.push({ x: p.x, y: p.y, z: p.z, yaw: p.yaw * .56 + plant(-.41, .41),
        size, height: size * plant(.67, 1.15) });
    }
  }

  for (const side of [-1, 1]) {
    let x = 4.34;
    while (x < 28) {
      const firstIndex = indices.length, begin = positions.length;
      for (let j = 0; j < 3 && x < 28; j++) {
        const width = range(.76, 3.2);
        const column = range(.81, 2.72);
        let y = -.62 - .16 * side * x;
        while (y < 44) {
          const height = range(1.4, 7.4) * (range(0, 1) < .22 ? .42 : 1);
          slab(side, x, width, y, height, column);
          y += height;
        }
        x += width;
      }
      if (firstIndex === indices.length) continue;
      const bounds = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
      for (let i = begin; i < positions.length; i += 3) {
        const n = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
        for (let j = 0; j < 3; j++) {
          normals[i + j] /= n;
          bounds[j] = Math.min(bounds[j], positions[i + j]);
          bounds[j + 3] = Math.max(bounds[j + 3], positions[i + j]);
        }
      }
      tiles.push({ firstIndex, indexCount: indices.length - firstIndex, bounds: bounds.map(Math.fround) });
    }
  }
  // Discard pockets directly beneath a low projecting ceiling. Test vertical
  // clearance against the finished triangles from all overlapping columns.
  function headroom(p) {
    for (const { bounds, firstIndex, indexCount } of tiles) {
      if (p.x < bounds[0] || p.x > bounds[3] || p.z < bounds[2] || p.z > bounds[5]) continue;
      for (let i = firstIndex; i < firstIndex + indexCount; i += 3) {
        const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
        if (p.x > Math.max(positions[a], positions[b], positions[c]) ||
            p.x < Math.min(positions[a], positions[b], positions[c])) continue;
        const ux = positions[b] - positions[a], uz = positions[b + 2] - positions[a + 2];
        const vx = positions[c] - positions[a], vz = positions[c + 2] - positions[a + 2];
        const det = ux * vz - uz * vx;
        if (Math.abs(det) < 1e-8) continue;
        const x = p.x - positions[a], z = p.z - positions[a + 2];
        const u = (x * vz - z * vx) / det, v = (ux * z - uz * x) / det;
        if (u < 0 || v < 0 || u + v > 1) continue;
        const above = (1 - u - v) * positions[a + 1] + u * positions[b + 1] + v * positions[c + 1] - p.y;
        if (above > .001 && above < p.height * 1.35) return false;
      }
    }
    return true;
  }
  return { positions: new Float32Array(positions), normals: new Float32Array(normals),
    colors: new Float32Array(colors), indices: new Uint32Array(indices), tiles, anchors: anchors.filter(headroom) };
}
