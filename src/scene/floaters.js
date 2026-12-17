// Pure-native rigid-body buoyancy physics on the GPU ocean (zero Three.js):
// Uses 240 Hz substeps, Archimedes sub-cell buoyancy, water orbital velocity drag,
// seabed spring contact, and Cauchy-Poisson splash impact ring tracking.
import { getFloaterTemplate } from './floaterMeshes.js';

const RHO = 1025, G = 9.81;
const SUBSTEP = 1 / 240;
const MAX_BODIES = 28;
const BED_MARGIN = 1;

function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

function quatToRotMat3(q, out) {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  // Column-major 3x3
  out[0] = 1 - (yy + zz); out[1] = xy + wz;       out[2] = xz - wy;
  out[3] = xy - wz;       out[4] = 1 - (xx + zz); out[5] = yz + wx;
  out[6] = xz + wy;       out[7] = yz - wx;       out[8] = 1 - (xx + yy);
}

function quatRotateVec(q, v, out) {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  const vx = v[0], vy = v[1], vz = v[2];
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  out[0] = vx + qw * tx + (qy * tz - qz * ty);
  out[1] = vy + qw * ty + (qz * tx - qx * tz);
  out[2] = vz + qw * tz + (qx * ty - qy * tx);
}

function writeTransformMat4(pos, quat, out) {
  const x = quat[0], y = quat[1], z = quat[2], w = quat[3];
  const x2 = x + x, y2 = y + y, z2 = z + z;
  const xx = x * x2, xy = x * y2, xz = x * z2;
  const yy = y * y2, yz = y * z2, zz = z * z2;
  const wx = w * x2, wy = w * y2, wz = w * z2;
  out[0] = 1 - (yy + zz); out[1] = xy + wz;       out[2] = xz - wy;       out[3] = 0;
  out[4] = xy - wz;       out[5] = 1 - (xx + zz); out[6] = yz + wx;       out[7] = 0;
  out[8] = xz + wy;       out[9] = yz - wx;       out[10] = 1 - (xx + yy); out[11] = 0;
  out[12] = pos[0];       out[13] = pos[1];       out[14] = pos[2];       out[15] = 1;
}

class FloaterBody {
  constructor(desc) {
    this.kind = desc.kind;
    this.desc = desc;
    this.mass = desc.density * desc.volume;
    const [sx, sy, sz] = desc.size, m = this.mass;
    this.invInertia = [
      12 / (m * (sy * sy + sz * sz)),
      12 / (m * (sx * sx + sz * sz)),
      12 / (m * (sx * sx + sy * sy)),
    ];
    this.pos = [0, 0, 0];
    this.vel = [0, 0, 0];
    this.quat = [0, 0, 0, 1];
    this.angVel = [0, 0, 0];
    this.radius = Math.hypot(sx, sy, sz) * 0.5;
    // Bound the actual probes about the body origin, including any offset.
    this.probeRadius = 1e-6 + Math.max(...desc.samples.map(p => Math.hypot(...p)));
    this.bedX = this.bedZ = this.bedTop = Infinity;
    this.wet = false;
    const n = desc.samples.length;
    this.cellVolume = desc.volume / n;
    this.cellMass = m / n;
    this.world = desc.samples.map(() => [0, 0, 0]);
    this.water = new Float32Array(n * 4);
    this.lastDisp = new Float32Array(n * 3).fill(NaN);
    this.matrix = new Float32Array(16);
  }

  place(pos, yaw) {
    this.pos[0] = pos[0]; this.pos[1] = pos[1]; this.pos[2] = pos[2];
    this.vel[0] = 0; this.vel[1] = 0; this.vel[2] = 0;
    this.angVel[0] = 0; this.angVel[1] = 0; this.angVel[2] = 0;
    const hy = yaw * 0.5;
    this.quat[0] = 0; this.quat[1] = Math.sin(hy); this.quat[2] = 0; this.quat[3] = Math.cos(hy);
    this.water.fill(0);
    this.lastDisp.fill(NaN);
    this.updateWorld();
    writeTransformMat4(this.pos, this.quat, this.matrix);
  }

  updateWorld() {
    for (let i = 0; i < this.world.length; i++) {
      const w = this.world[i];
      quatRotateVec(this.quat, this.desc.samples[i], w);
      w[0] += this.pos[0]; w[1] += this.pos[1]; w[2] += this.pos[2];
    }
  }
}

const _rot = new Float32Array(9);

export class Floaters {
  constructor({ heightAt }) {
    this.heightAt = heightAt;
    this.bodies = [];
    this.layout = 0;
    this.points = new Float32Array(1024);
    this.count = 0;
    this.params = { drag: 1.6, angularDrag: 0.8, buoyancy: 1 };
    this.time = 0;
    this.impacts = [];
    this.seed = 1;
    this.lastResultTime = undefined;
  }

  random() {
    this.seed = (Math.imul(1664525, this.seed) + 1013904223) >>> 0;
    return this.seed / 4294967296;
  }

  add(kind, pos, yaw = this.random() * Math.PI * 2) {
    if (this.bodies.length >= MAX_BODIES) this.bodies.splice(this.bodies[0].pilot ? 1 : 0, 1);
    const b = new FloaterBody(getFloaterTemplate(kind));
    b.place(pos, yaw);
    this.bodies.push(b);
    this.layout++;
    return b;
  }

  clear(seed = 1592606784) {
    this.bodies.length = 0;
    this.time = 0;
    this.impacts.length = 0;
    this.lastResultTime = undefined;
    this.seed = seed;
    this.layout++;
  }

  spawn(center, forward) {
    this.clear();
    const fl = Math.hypot(forward[0], forward[2]) || 1;
    const fx = forward[0] / fl, fz = forward[2] / fl;
    const sx = -fz, sz = fx;
    const at = (ahead, across) => [center[0] + fx * ahead + sx * across, 0.2, center[2] + fz * ahead + sz * across];
    this.add('jetski', at(22, -4), Math.atan2(fx, fz) + 1.2);
    this.add('buoy', at(38, 9));
    [[12, 3], [16, -9], [27, 6], [31, -1], [19, 12]].forEach(([a, c]) => this.add('crate', at(a, c)));
    [[14, -2], [24, 14], [34, -8]].forEach(([a, c]) => this.add('barrel', at(a, c)));
  }

  collectPoints(extra) {
    let k = 0;
    for (const e of extra) { this.points[k++] = e[0]; this.points[k++] = e[2]; }
    for (const b of this.bodies) for (const p of b.world) { this.points[k++] = p[0]; this.points[k++] = p[2]; }
    this.count = k / 2;
    return this.points;
  }

  ingest(query, offset) {
    if (query.resultTag !== this.layout || query.resultTime === this.lastResultTime) return;
    const dtR = this.lastResultTime === undefined ? 0 : query.resultTime - this.lastResultTime;
    this.lastResultTime = query.resultTime;
    const r = query.result;
    let k = offset;
    for (const b of this.bodies) {
      for (let i = 0; i < b.world.length; i++, k++) {
        if (k >= query.resultCount) return;
        const h = r[k * 4], dx = r[k * 4 + 1], dz = r[k * 4 + 2];
        const w = b.water, ld = b.lastDisp;
        w[i * 4] = h;
        if (dtR > 1e-4 && !Number.isNaN(ld[i * 3])) {
          w[i * 4 + 1] = clamp((dx - ld[i * 3]) / dtR, -3, 3);
          w[i * 4 + 2] = clamp((h - ld[i * 3 + 1]) / dtR, -1.2, 1.2);
          w[i * 4 + 3] = clamp((dz - ld[i * 3 + 2]) / dtR, -3, 3);
        }
        ld[i * 3] = dx; ld[i * 3 + 1] = h; ld[i * 3 + 2] = dz;
      }
    }
  }

  step(dt) {
    // The render loop already bounds dt. Use its entire interval so a slow
    // frame advances the craft, buoyancy, water and camera by the same time.
    this.time += dt;
    const steps = Math.max(1, Math.ceil(dt / SUBSTEP)), h = dt / steps;
    for (const b of this.bodies) {
      if (b.pilot) b.pilot.advance(b, dt);
      else for (let s = 0; s < steps; s++) this._integrate(b, h);
      writeTransformMat4(b.pos, b.quat, b.matrix);
      b.updateWorld();
    }
  }

  _integrate(b, h) {
    const P = this.params;
    let fx = 0, fy = -b.mass * G, fz = 0;
    let tx = 0, ty = 0, tz = 0;
    const cell = b.desc.cellHeight;
    // Heave moves the displaced water. Scaling that damping by dry mass
    // instead lets light floats build up large oscillations on successive crests.
    const waterMass = RHO * b.cellVolume;
    const lift = waterMass * G * P.buoyancy;
    const heaveDrag = 5 * P.drag * waterMass;
    const driftDrag = P.drag * b.cellMass;
    let wet = false;
    b.updateWorld();

    // The static bed under an open-water hull cannot exert any force. Cache
    // a conservative ceiling for a metre of horizontal drift and recheck
    // vertical clearance every substep. In the shallows use the exact probes.
    if (this.heightAt.upperBound &&
        (Math.abs(b.pos[0] - b.bedX) > BED_MARGIN || Math.abs(b.pos[2] - b.bedZ) > BED_MARGIN)) {
      b.bedX = b.pos[0]; b.bedZ = b.pos[2];
      b.bedTop = this.heightAt.upperBound(b.bedX, b.bedZ, b.probeRadius + BED_MARGIN);
    }
    const nearBed = b.pos[1] - b.probeRadius <= b.bedTop;
    for (let i = 0; i < b.world.length; i++) {
      const p = b.world[i], w = b.water;
      const rx = p[0] - b.pos[0], ry = p[1] - b.pos[1], rz = p[2] - b.pos[2];
      // vp = angVel x r + vel
      const vpx = b.angVel[1] * rz - b.angVel[2] * ry + b.vel[0];
      const vpy = b.angVel[2] * rx - b.angVel[0] * rz + b.vel[1];
      const vpz = b.angVel[0] * ry - b.angVel[1] * rx + b.vel[2];
      const sub = clamp((w[i * 4] - p[1]) / cell + 0.5, 0, 1);
      if (sub > 0) {
        wet = true;
        const k = driftDrag * sub;
        const vx = -(vpx - w[i * 4 + 1]) * k;
        const vy = (lift - (vpy - w[i * 4 + 2]) * heaveDrag) * sub;
        const vz = -(vpz - w[i * 4 + 3]) * k;
        fx += vx; fy += vy; fz += vz;
        tx += ry * vz - rz * vy;
        ty += rz * vx - rx * vz;
        tz += rx * vy - ry * vx;
      }
      if (!nearBed) continue;
      const pen = this.heightAt(p[0], p[2]) - p[1];
      if (pen > 0) {
        const kN = b.cellMass * 900;
        const vx = -vpx * b.cellMass * 6;
        const vy = pen * kN - vpy * b.cellMass * 40;
        const vz = -vpz * b.cellMass * 6;
        fx += vx; fy += vy; fz += vz;
        tx += ry * vz - rz * vy;
        ty += rz * vx - rx * vz;
        tz += rx * vy - ry * vx;
      }
    }

    if (wet && !b.wet && b.vel[1] < -1.5) {
      const s = b.desc.size;
      this.impacts.push({ x: b.pos[0], z: b.pos[2], t: this.time, amp: Math.min(0.35, 0.03 * -b.vel[1] * Math.min(s[0], s[2])), size: Math.max(s[0], s[2]) * 0.5 });
      if (this.impacts.length > 8) this.impacts.shift();
    }
    b.wet = wet;
    const invM = h / b.mass;
    b.vel[0] += fx * invM; b.vel[1] += fy * invM; b.vel[2] += fz * invM;
    b.pos[0] += b.vel[0] * h; b.pos[1] += b.vel[1] * h; b.pos[2] += b.vel[2] * h;

    // world inverse inertia = R diag(I^-1) R^T * torque
    quatToRotMat3(b.quat, _rot);
    // localT = R^T * torque
    const ltx = (_rot[0] * tx + _rot[1] * ty + _rot[2] * tz) * b.invInertia[0];
    const lty = (_rot[3] * tx + _rot[4] * ty + _rot[5] * tz) * b.invInertia[1];
    const ltz = (_rot[6] * tx + _rot[7] * ty + _rot[8] * tz) * b.invInertia[2];
    // worldDw = R * localT
    const dwx = _rot[0] * ltx + _rot[3] * lty + _rot[6] * ltz;
    const dwy = _rot[1] * ltx + _rot[4] * lty + _rot[7] * ltz;
    const dwz = _rot[2] * ltx + _rot[5] * lty + _rot[8] * ltz;

    const damp = Math.exp(-P.angularDrag * h);
    b.angVel[0] = (b.angVel[0] + dwx * h) * damp;
    b.angVel[1] = (b.angVel[1] + dwy * h) * damp;
    b.angVel[2] = (b.angVel[2] + dwz * h) * damp;

    const a = Math.hypot(b.angVel[0], b.angVel[1], b.angVel[2]);
    if (a > 1e-6) {
      const ha = a * h * 0.5, sa = Math.sin(ha) / a, ca = Math.cos(ha);
      const qx = b.angVel[0] * sa, qy = b.angVel[1] * sa, qz = b.angVel[2] * sa, qw = ca;
      const bx = b.quat[0], by = b.quat[1], bz = b.quat[2], bw = b.quat[3];
      // premultiply: q * b.quat
      const nx = qw * bx + qx * bw + qy * bz - qz * by;
      const ny = qw * by - qx * bz + qy * bw + qz * bx;
      const nz = qw * bz + qx * by - qy * bx + qz * bw;
      const nw = qw * bw - qx * bx - qy * by - qz * bz;
      const invL = 1 / (Math.hypot(nx, ny, nz, nw) || 1);
      b.quat[0] = nx * invL; b.quat[1] = ny * invL; b.quat[2] = nz * invL; b.quat[3] = nw * invL;
    }
  }
}
