import { covePiles, coveRocks } from './cove.js';

const TAU = Math.PI * 2;
const RUN_LENGTH = 17;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
function ramp(t, a, b) {
  const u = clamp((t - a) / (b - a), 0, 1);
  return u * u * (3 - 2 * u);
}
const obstacles = [...covePiles, ...coveRocks];

export const tracks = ['Jet ski chase', 'Beach walk', 'Pier dive', 'Surf run', 'Falls sweep'];
export const BEACH_WALK_SECONDS = 76;
export const isTrack = name => tracks.includes(name);

// Only used for our generated tracks. This controller is polled every frame,
// with no onChange callback. Update both ends of the orbit so releasing the
// camera never damps back towards an old target. Use lookAt for clamping,
// nonstandard orientation and distance changes outside the current limits.
export function followOrbit(controls, eye, target) {
  const dx = eye[0] - target[0], dy = eye[1] - target[1], dz = eye[2] - target[2];
  const distance = Math.hypot(dx, dy, dz);
  const pitch = Math.atan2(dy, Math.hypot(dx, dz));
  if (!(distance >= controls.minDistance && distance <= controls.maxDistance && Math.abs(pitch) < 1.56) ||
      controls.up[0] !== 0 || controls.up[1] !== 1 || controls.up[2] !== 0 ||
      controls.roll !== controls.desiredRoll ||
      controls.principalOffset[0] !== controls.desiredPrincipalOffset[0] ||
      controls.principalOffset[1] !== controls.desiredPrincipalOffset[1]) {
    return controls.lookAt(eye, target);
  }
  for (let i = 0; i < 3; i++) controls.target[i] = controls.desiredTarget[i] = target[i];
  controls.distance = controls.desiredDistance = distance;
  controls.pitch = controls.desiredPitch = pitch;
  controls.yaw = controls.desiredYaw = Math.atan2(dx, dz);
}

export function surfRockEye(rock) {
  const length = Math.hypot(rock.x, rock.z) || 1;
  const x = rock.x / length, z = rock.z / length;
  return [rock.x + x * 13 - z * 23, 7.3, rock.z + z * 13 + x * 23];
}

export function coveProps(floaters) {
  const spots = [[2, 148], [5, 154], [10, 150], [-3, 155], [8, 159],
    [-6, 152], [4, 151], [12, 157], [1, 158], [-8, 160]];
  for (let i = 0; i < spots.length; i++) {
    const [x, z] = spots[i];
    floaters.add(i < 5 ? 'crate' : i < 8 ? 'barrel' : 'buoy', [x, .2, z]);
  }
}

// The scripted rudder follows a closed run. At the throttle cut the hull
// coasts to rest independently of the decaying wake, then powers out again.
export class JetPilot {
  constructor(floaters, surf = false) {
    this.surf = surf;
    this.heightAt = floaters.heightAt;
    this.radius = surf ? 27 : 49;
    this.cruise = surf ? 8.5 : 14.8;
    this.speed = this.cruise;
    this.throttle = this.contact = 1;
    this.time = this.vy = this.pitch = this.roll = this.heave = this.waterSpeed = 0;
    this.manual = false;
    this.keys = new Set();
    this.angle = surf ? -1.1 : -.13;
    this.yaw = Math.PI / 2 - this.angle;
    this.body = floaters.add('jetski', [
      this.radius * Math.sin(this.angle), 0, this.centerZ - this.radius * Math.cos(this.angle),
    ], this.yaw);
    this.body.pilot = this;
  }

  get centerZ() { return this.surf ? 197 : 440; }

  steer(key, down) {
    if (down) {
      if (!this.manual) this.manualSince = this.time;
      this.manual = true;
      this.keys.add(key);
    } else this.keys.delete(key);
  }

  blocked(x, z) {
    if (this.heightAt(x, z) > -.85) return true;
    for (const o of obstacles) {
      if ((o.x - x) ** 2 + (o.z - z) ** 2 < (o.r + 2) ** 2) return true;
    }
    return false;
  }

  blockedAhead(x, z) {
    const dx = Math.sin(this.yaw), dz = Math.cos(this.yaw);
    // Probe at intervals shorter than the hull clearance diameter. Keep
    // looking the same distance ahead while braking to avoid stop/start turns.
    for (let d = 2; d <= 10; d += 2) {
      if (this.blocked(x + dx * d, z + dz * d)) return true;
    }
    return false;
  }

  advance(body, dt) {
    this.time += dt;
    const t = this.time % RUN_LENGTH;
    const { pos, water, quat, vel } = body;
    const cut = t >= 8.2 && t < 12.4;
    let steering = 0, avoiding = false;
    if (this.manual) {
      const power = Number(this.keys.has('KeyW')) - Number(this.keys.has('KeyS'));
      this.throttle = clamp(this.throttle + dt * power * .85, 0, 1);
      steering = Number(this.keys.has('KeyA')) - Number(this.keys.has('KeyD'));
      avoiding = this.throttle > 0 && this.blockedAhead(pos[0], pos[2]);
    } else this.throttle = cut ? 0 : 1;
    const target = Math.min(this.cruise * this.throttle, avoiding ? 2.5 : this.cruise);
    const prevSpeed = this.speed;
    this.speed += clamp(target - this.speed, -(avoiding ? 10 : 5.2) * dt, 5.8 * dt);
    const averageSpeed = .5 * (this.speed + prevSpeed);
    const distance = dt * averageSpeed;
    // Brake and steer onto a safe tangent. Bound angular speed for the hull
    // and follow camera, even when a rock is directly in front of the bow.
    const yawRate = avoiding ? (steering || 1) * 1.2
      : (this.manual ? steering / 32 : -1 / this.radius) * averageSpeed;
    const lastX = pos[0], lastZ = pos[2];
    if (this.manual) {
      this.yaw += yawRate * dt;
      const x = lastX + Math.sin(this.yaw) * distance, z = lastZ + Math.cos(this.yaw) * distance;
      if (this.blocked(x, z)) this.speed = 0;
      else { pos[0] = x; pos[2] = z; }
    } else {
      this.angle += distance / this.radius;
      this.yaw = Math.PI / 2 - this.angle;
      pos[0] = this.radius * Math.sin(this.angle);
      pos[2] = this.centerZ - this.radius * Math.cos(this.angle);
    }

    // Least-squares water plane at the eight paired hull probes. Only the
    // planing response is constrained. Gravity carries the hull off a crest.
    let height = 0, along = 0, across = 0, current = 0, zz = 0, xx = 0;
    const dx = Math.sin(this.yaw), dz = Math.cos(this.yaw);
    for (let i = 0; i < body.world.length; i++) {
      const [x, , z] = body.desc.samples[i], h = water[i * 4];
      height += h;
      along += z * h; across += x * h; zz += z * z; xx += x * x;
      current += dx * water[i * 4 + 1] + dz * water[i * 4 + 3];
    }
    height /= body.world.length;
    this.waterSpeed = Math.max(0, this.speed - current / body.world.length);
    const plane = ramp(this.waterSpeed, 0, 11);
    const lift = height + .045 * plane;
    const n = Math.max(1, Math.ceil(dt * 180)), step = dt / n;
    for (let i = 0; i < n; i++) {
      const gap = lift - pos[1];
      const acceleration = clamp(390 * gap - 26 * this.vy, -9.81, 48);
      this.vy += step * acceleration;
      pos[1] = Math.max(lift - .13, pos[1] + step * this.vy);
    }
    this.contact = 1 - ramp(pos[1] - lift, .06, .29);
    this.heave += (height - this.heave) * (1 - Math.exp(-dt * 3.8));
    const trim = plane * (.075 + .055 * this.throttle);
    const bank = Math.atan(yawRate * this.speed / 9.81);
    this.pitch += (clamp(-Math.atan(along / zz) - trim, -.46, .28) - this.pitch) * (1 - Math.exp(-dt * 13));
    this.roll += (clamp(Math.atan(across / xx) * .53 - bank, -.62, .62) - this.roll) * (1 - Math.exp(-dt * 9));
    const sy = Math.sin(this.yaw / 2), cy = Math.cos(this.yaw / 2);
    const sp = Math.sin(this.pitch / 2), cp = Math.cos(this.pitch / 2);
    const sr = Math.sin(this.roll / 2), cr = Math.cos(this.roll / 2);
    quat[0] = cy * sp * cr + sy * cp * sr;
    quat[1] = sy * cp * cr - cy * sp * sr;
    quat[2] = cy * cp * sr - sy * sp * cr;
    quat[3] = cy * cp * cr + sy * sp * sr;
    vel[0] = dx * this.speed; vel[1] = this.vy; vel[2] = dz * this.speed;
  }
}

// Horizontal camera envelope for a complete scripted shot. Include the
// wider chase rig on portrait screens. Steering leaves the circular path.
export function trackBounds(name, pilot, aspect = 16 / 9) {
  if (name === 'Beach walk') return [-38, 129.55, 6, 129.75];
  if (name === 'Pier dive') return [9.5, 167, 18.5, 171];
  if (!pilot || pilot.manual) return null;
  const rig = (pilot.surf ? 9.2 : 7.85) * Math.max(1, 1.08 / aspect);
  const r = pilot.radius + rig;
  return [-r, pilot.centerZ - r, r, pilot.centerZ + r];
}

function writePose(out, x, y, z, tx, ty, tz) {
  out.eye[0] = x; out.eye[1] = y; out.eye[2] = z;
  out.target[0] = tx; out.target[1] = ty; out.target[2] = tz;
  return out;
}

// The live camera reuses two vectors. Callers taking snapshots still
// receive independent coordinates when they omit the output argument.
export function trackPose(name, time, pilot, aspect = 16 / 9, out = { eye: [], target: [] }) {
  if (name === 'Falls sweep') {
    // Cross the lip twice per orbit. At frame 60 the eye is 2 mm
    // upstream of the matching inspection camera at the same water time.
    const z = 1.85 * Math.sin((time - 1) * TAU / 5) - .001;
    return writePose(out, 4.4, 27.4, z, 0, 15, .6);
  }
  if (name === 'Beach walk') {
    // Walk the 44 m strand at up to 1.3 m/s. A rounded triangle wave
    // keeps a steady pace beside the rocks and eases through both turns.
    const rate = TAU / BEACH_WALK_SECONDS;
    const phase = (time + 2) * rate;
    const x = -16 - 22 * Math.asin(.98 * Math.cos(phase)) / Math.asin(.98);
    const z = 129.65 - .1 * Math.sin(phase);
    // Let the gaze linger over the breaking wave as we pass the boulder.
    // Keep the pan on the same period so the framing repeats every lap.
    const glance = Math.sin((time - 2) * rate);
    const yaw = (25 + 35 * glance * glance + 7 * glance) * Math.PI / 180;
    return writePose(out, x, 1.99, z, x + 15 * Math.cos(yaw), .67, z + 15 * Math.sin(yaw));
  }
  if (name === 'Pier dive') {
    // The two crossings have different velocities. The eye clears the end
    // of the curved jetty and passes from the shallow sand to the shelf.
    const t = time % 18;
    const dive = ramp(t, 1, 5) - ramp(t, 6.5, 8.4) + ramp(t, 10, 11.4) - ramp(t, 13.1, 17.6);
    const a = t * TAU / 18;
    // Keep the shoal in frame at the waterline, then tilt up to the landing.
    const landing = ramp(1 - dive, .42, 1);
    return writePose(out, 14 - 4.5 * Math.cos(a), 2.28 - dive * 3.8, 169 + 2 * Math.sin(a),
      19.7 + 1.8 * Math.sin(a), .45 - dive * .9 + 1.12 * landing, 161);
  }
  const { body, heave, yaw, surf } = pilot;
  const [x, , z] = body.pos;
  // Start the offshore run alongside the rider. Move ahead before the ski
  // crests so the previous spray stays in view during the airborne interval.
  // The surf run still begins astern. Both open out to show the whole wake.
  const t = (pilot.manual ? pilot.manualSince : pilot.time) % RUN_LENGTH;
  const settle = ramp(t, 9.6, 16.7);
  const reveal = ramp(t, .45, 4.8) - settle;
  // Picking up the controls mid-shot should ease back to a fixed chase rig.
  const guided = pilot.manual ? 1 - ramp(pilot.time - pilot.manualSince, 0, 3) : 1;
  const orbit = reveal * guided;
  const flank = surf ? 0 : (1 - reveal) * guided;
  const angle = yaw + (surf ? .35 + 3.56 * orbit : .69 + 3.03 * orbit + flank * (.92 + ramp(t, 0, 1.45) - settle));
  const distance = (surf ? 9.2 : 5.4 + 2.45 * orbit) * Math.max(1, 1.08 / aspect);
  const height = surf ? 3.68 + .3 * orbit : 1.49 + 2.15 * orbit;
  const lead = .55 - 2.68 * orbit - 1.25 * flank;
  return writePose(out, x - distance * Math.sin(angle), heave + height, z - distance * Math.cos(angle),
    x + lead * Math.sin(yaw), heave + .5, z + lead * Math.cos(yaw));
}

export function waterlineState(previous, delta, dt, out = {}) {
  const submerged = previous.submerged ? delta < .18 : delta < -.28;
  const droplets = submerged ? 0 : previous.submerged ? 1 : Math.max(0, previous.droplets - dt / 5);
  out.submerged = submerged;
  out.droplets = droplets;
  return out;
}
