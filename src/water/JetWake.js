// A fixed-distance track keeps the diverging waves attached to earlier turns.
// Spray instead needs the nozzle position at a known instant in the past.
const TRACK_STEP = 1.5;
export const TRACK_SEGMENTS = 32;
export const SPRAY_HZ = 16;
export const WAKE_OFFSET = 260;
export const WAKE_FLOATS = 4 * (1 + TRACK_SEGMENTS + 1 + 2 * (SPRAY_HZ + 1));

// Keep samples at fixed intervals. Interpolate across every crossed interval
// (including slow frames), then shift the output by the fractional head step.
class Trail {
  constructor(segments) {
    this.knots = new Float32Array((segments + 1) * 4);
    this.latest = new Float32Array(4);
  }

  seed(x, y, z, w, dx, dz) {
    this.fraction = 0;
    for (let i = 0; i < this.knots.length; i += 4) {
      this.knots[i] = x - dx * (i / 4);
      this.knots[i + 1] = y - dz * (i / 4);
      this.knots[i + 2] = z;
      this.knots[i + 3] = w;
    }
    this.latest.set(this.knots.subarray(0, 4));
  }

  advance(steps, x, y, z, w) {
    const p = this.latest, k = this.knots;
    this.fraction += steps;
    while (this.fraction >= 1) {
      this.fraction -= 1;
      const t = 1 - this.fraction / steps;
      k.copyWithin(4, 0);
      k[0] = p[0] + (x - p[0]) * t;
      k[1] = p[1] + (y - p[1]) * t;
      k[2] = p[2] + (z - p[2]) * t;
      k[3] = p[3] + (w - p[3]) * t;
    }
    p[0] = x; p[1] = y; p[2] = z; p[3] = w;
  }

  write(out, offset) {
    out.set(this.latest, offset);
    const k = this.knots;
    for (let i = 4; i < k.length; i++) {
      out[offset + i] = k[i] + (k[i - 4] - k[i]) * this.fraction;
    }
  }
}

export class JetWake {
  constructor() {
    this.track = new Trail(TRACK_SEGMENTS);
    this.nozzle = new Trail(SPRAY_HZ);
    // Share the nozzle clock. Pitch and bank move a chine by several tens of
    // centimetres, even when the stern is travelling nearly horizontally.
    this.attitude = new Trail(SPRAY_HZ);
    this.clear();
  }

  clear() {
    this.active = false;
    this.spraying = false;
    this.lastMotion = -Infinity;
    this.lastSpray = -Infinity;
  }

  update(time, pos, matrix, speed, contact = 1, throttle = 1) {
    const len = Math.hypot(matrix[8], matrix[10]);
    const moving = speed > 1;
    if (len < 1e-4 || (!moving && (!this.active || time - this.lastMotion > 7))) {
      this.clear();
      return;
    }
    const x = pos[0], z = pos[2], fx = matrix[8] / len, fz = matrix[10] / len;
    const power = Math.max(0, Math.min(1, contact)) * Math.sqrt(Math.max(0, Math.min((speed - 1) / 11, 1)));
    const sprayPower = power * Math.max(0, Math.min(1, throttle * 1.5));
    // Keep a unit direction even while airborne. Excess length stores wet contact.
    const tx = fx * (1 + power), tz = fz * (1 + power);
    // Transform the nozzle centre from jetSkiMesh local coordinates.
    const nx = x + 0.018 * matrix[4] - 1.675 * matrix[8];
    const nz = z + 0.018 * matrix[6] - 1.675 * matrix[10];
    const ny = pos[1] + 0.018 * matrix[5] - 1.675 * matrix[9];
    const dt = time - this.time;
    const ds = Math.hypot(x - this.track.latest[0], z - this.track.latest[1]);
    if (!this.active || dt < 0 || dt > 0.5 || ds > 10) {
      // Start mid-run without connecting teleports or the previous camera shot.
      this.clear();
      if (!moving) return;
      const running = speed >= 4;
      this.track.seed(x, z, running ? tx : fx, running ? tz : fz, fx * TRACK_STEP, fz * TRACK_STEP);
      this.nozzle.seed(nx, nz, ny, running ? sprayPower : 0, fx * speed / SPRAY_HZ, fz * speed / SPRAY_HZ);
      this.attitude.seed(fx, fz, matrix[9], matrix[1], 0, 0);
    } else {
      // Stored points do not rotate with the hull at idle. Fade only their
      // strength (length above one), leaving position and direction intact.
      const keep = Math.exp(-dt * (0.12 + 0.38 * Math.max(0, 1 - speed / 9)));
      const knots = this.track.knots;
      for (let i = 2; i < knots.length; i += 4) {
        const length = Math.sqrt(knots[i] * knots[i] + knots[i + 1] * knots[i + 1]);
        const factor = keep + (1 - keep) / Math.max(length, 1e-6);
        knots[i] *= factor;
        knots[i + 1] *= factor;
      }
      if (moving) this.track.advance(ds / TRACK_STEP, x, z, tx, tz);
      else {
        const p = this.track.latest;
        const factor = keep + (1 - keep) / Math.max(Math.hypot(p[2], p[3]), 1e-6);
        p[2] *= factor;
        p[3] *= factor;
      }
      this.nozzle.advance(dt * SPRAY_HZ, nx, nz, ny, sprayPower);
      this.attitude.advance(dt * SPRAY_HZ, fx, fz, matrix[9], matrix[1]);
    }
    if (moving) this.lastMotion = time;
    if (sprayPower > 0.03) this.lastSpray = time;
    this.spraying = time - this.lastSpray < 1;
    this.active = true;
    this.time = time;
    this.speed = speed;
    if (moving) { this.fx = fx; this.fz = fz; }
  }

  pack(out) {
    out[WAKE_OFFSET] = this.active ? 1 : 0;
    if (!this.active) return;
    out[WAKE_OFFSET + 1] = this.speed;
    out[WAKE_OFFSET + 2] = this.fx;
    out[WAKE_OFFSET + 3] = this.fz;
    this.track.write(out, WAKE_OFFSET + 4);
    const nozzle = WAKE_OFFSET + 4 + this.track.knots.length;
    this.nozzle.write(out, nozzle);
    this.attitude.write(out, nozzle + this.nozzle.knots.length);
  }
}

export const JET_UNIFORMS_WGSL = /* wgsl */`
  jet: vec4f,                   // enabled, speed, forward.xz
  jetTrack: array<vec4f, ${TRACK_SEGMENTS + 1}>,   // world xz, weighted forward
  jetNozzle: array<vec4f, ${SPRAY_HZ + 1}>,  // nozzle xz, height, power
  jetAttitude: array<vec4f, ${SPRAY_HZ + 1}>, // heading xz, forward.y, right.y
`;

export const JET_WAKE_WGSL = /* wgsl */`
const TRACK_LENGTH = ${(TRACK_STEP * TRACK_SEGMENTS).toFixed(1)};

fn trackPoint(s: f32) -> vec4f {
  let p = clamp(s / ${TRACK_STEP}, 0.0, ${TRACK_SEGMENTS}.0);
  let j = min(u32(p), ${TRACK_SEGMENTS - 1}u);
  return mix(u_w.jetTrack[j], u_w.jetTrack[j + 1u], p - f32(j));
}

// Other consumers keep the dynamic uniform test. OceanSurface can
// specialize the same zero-wake result when the packed flag is zero.
override SKIP_WAKE: bool = false;

// Estimate arc length from the chord, then project onto the local tangent.
// Bounded cost, independent of the number of samples. Only evaluated at
// displaced grid vertices and buoyancy probes, never per fragment.
fn wakeCoords(xz: vec2f) -> vec4f {
  if (SKIP_WAKE || u_w.jet.x < 0.5) { return vec4f(0.0); }
  let delta = xz - u_w.jetTrack[0].xy;
  if (dot(delta, delta) > 56.0 * 56.0) { return vec4f(0.0, 64.0, 0.0, 0.0); }
  if (dot(delta, u_w.jet.zw) > 2.5) { return vec4f(0.0, -3.0, 0.0, 0.0); }
  let d = min(length(delta), TRACK_LENGTH);
  let a = trackPoint(d);
  let s = clamp(d - dot(xz - a.xy, normalize(a.zw)), 0.0, TRACK_LENGTH);
  let q = trackPoint(s);
  let fwd = normalize(q.zw);
  let rel = xz - q.xy;
  return vec4f(dot(rel, vec2f(fwd.y, -fwd.x)), s - dot(rel, fwd), q.zw);
}

// Return height, analytic XZ slope and aeration. Two flanking wave trains
// spread away from the chines, with a narrower turbulent streak from the jet.
fn wakeWave(q: vec4f, cell: f32) -> vec4f {
  let s = q.y;
  let arm = 0.51 + 0.33 * s;
  if (SKIP_WAKE || u_w.jet.x < 0.5 || s < -1.1 || s >= TRACK_LENGTH || abs(q.x) > arm + 3.8) {
    return vec4f(0.0);
  }
  let mag = length(q.zw);
  let wet = clamp(mag - 1.0, 0.0, 1.0);
  let energy = wet * smoothstep(-1.1, 0.2, s)
             * (1.0 - smoothstep(29.0, TRACK_LENGTH, s));
  if (energy <= 0.0) { return vec4f(0.0); }
  let fwd = q.zw / mag;
  let side = vec2f(fwd.y, -fwd.x);
  let lateral = sqrt(q.x * q.x + 0.012);
  let width = 0.53 + 0.021 * s;
  let u = (lateral - arm) / width;
  let crest = exp(-u * u);
  let echo = exp(-0.7 * (u + 2.55) * (u + 2.55));
  // Build up the crest behind the hull. The eight buoyancy probes under
  // the seat should respond to the swell rather than their own bow wave.
  let lift = energy * 0.235 * smoothstep(-0.35, 1.6, s) / (1.0 + 0.085 * s)
           * (1.0 - smoothstep(0.55, 1.8, cell / width));
  let h = lift * ((1.0 - 1.45 * u * u) * crest + 0.38 * echo);
  let dh = lift * ((2.9 * u * u - 4.9) * u * crest - 0.532 * (u + 2.55) * echo);
  let slope = (dh / width) * (side * (q.x / lateral) + fwd * (0.33 + 0.021 * u));
  let jetWidth = 0.52 + 0.085 * s;
  let wash = exp(-q.x * q.x / (jetWidth * jetWidth)) * smoothstep(0.8, 2.0, s);
  // Aeration is strongest on the rolling lip. Leave darker water between
  // the arms and the propulsive wash instead of whitening the entire V.
  var foam = energy * min(1.3, (0.84 * crest + 0.50 * sqrt(crest) + 0.24 * echo + 1.48 * wash) / (1.0 + 0.026 * s));
  if (s < 1.6) {
    // White water trapped against the planing chine reaches farther forward
    // than the diverging wave. Keep this strictly in the foam channel so
    // the mesh and all buoyancy probes see the same undisturbed bow height.
    let chine = (lateral - (0.56 + 0.10 * s)) / (0.22 + 0.09 * s);
    let contact = smoothstep(-1.1, -0.44, s) * (1.0 - smoothstep(0.4, 1.6, s));
    foam = max(foam, wet * contact * 1.32 * exp(-chine * chine));
  }
  return vec4f(h, slope, foam);
}
`;
