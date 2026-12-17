import test from 'node:test';
import assert from 'node:assert/strict';
import { OrbitCameraController } from '@gelatin/engine/viewer';
import { covePiles, coveRocks } from '../src/scene/cove.js';
import { Floaters } from '../src/scene/floaters.js';
import { buildTerrain } from '../src/scene/terrainGeometry.js';
import { JetPilot, coveProps, followOrbit, trackPose, waterlineState } from '../src/scene/routes.js';
import { JetWake, WAKE_OFFSET, WAKE_FLOATS } from '../src/water/JetWake.js';

const obstacles = [...covePiles, ...coveRocks];
const { heightAt } = buildTerrain();
const world = () => new Floaters({ heightAt });
const insideTile = ([x, , z]) => Math.max(Math.abs(x), Math.abs(z - 144)) < 32;

test('generated tracks match lookAt, including handoff to free orbit and unusual poses', () => {
  const settings = { minDistance: .5, maxDistance: 6000, damping: 12 };
  const direct = new OrbitCameraController(settings), tracked = new OrbitCameraController(settings);
  const compare = () => {
    for (const aspect of [16 / 9, 9 / 16]) {
      assert.deepEqual(tracked.getCameraState(aspect, true), direct.getCameraState(aspect, true));
    }
    assert.equal(tracked.maxDistance, direct.maxDistance);
    assert.equal(tracked.minDistance, direct.minDistance);
  };
  const poses = ['Beach walk', 'Pier dive', 'Falls sweep'].flatMap(name =>
    [0, 3.5, 12.066, 15].map(t => trackPose(name, t)));
  for (const { eye, target } of [...poses, { eye: [0, .1, 0], target: [0, 0, 0] },
    { eye: [0, 0, 9000], target: [0, 0, 0] }]) {
    direct.lookAt(eye, target);
    followOrbit(tracked, eye, target);
    compare();
    direct.orbit(.4, .1);
    tracked.orbit(.4, .1);
    for (let i = 0; i < 4; i++) {
      direct.update(1 / 60);
      tracked.update(1 / 60);
      compare();
    }
  }
});

function clearOfObstacles([x, , z], margin) {
  return obstacles.every(o => Math.hypot(o.x - x, o.z - z) > o.r + margin);
}
function checkCamera({ eye, target }) {
  assert.ok(eye.every(Number.isFinite) && target.every(Number.isFinite));
  const [x, y, z] = eye;
  assert.ok(y >= heightAt(x, z) + .8, 'path should not require the floor clamp');
  // Posts terminate at 2.66 m. A portrait follow camera can pass above them.
  if (y < 2.8) assert.ok(clearOfObstacles(eye, .12));
  assert.ok(Math.hypot(x - target[0], z - target[2]) > 1);
}

test('live camera vectors and waterline state can be reused without aliasing snapshots', () => {
  const eye = [], target = [], out = { eye, target };
  for (const view of ['Jet ski chase', 'Surf run', 'Beach walk', 'Pier dive', 'Falls sweep']) {
    const f = world(), pilot = new JetPilot(f, view === 'Surf run');
    const initial = trackPose(view, 0, pilot);
    for (const at of [0, .015, 4, 7.35, 12.066395, 15.5]) {
      f.step(1 / 60);
      const copy = trackPose(view, at, pilot);
      assert.equal(trackPose(view, at, pilot, 16 / 9, out), out);
      assert.equal(out.eye, eye);
      assert.equal(out.target, target);
      assert.deepEqual(out, copy);
    }
    assert.notEqual(initial.eye, eye);
    assert.notEqual(initial.target, target);
  }
  const live = { submerged: false, droplets: 0 };
  let snapshot = { ...live };
  for (const delta of [-.2, -.34, -.03, .1, .24, .32, .05, -.3]) {
    snapshot = waterlineState(snapshot, delta, 1 / 60);
    assert.equal(waterlineState(live, delta, 1 / 60, live), live);
    assert.deepEqual(live, snapshot);
  }
});

test('cove prop resets reproduce seeded poses, discard impacts and reject previous shot samples', () => {
  const f = world();
  const reset = seed => {
    f.clear(seed);
    coveProps(f);
    return f.bodies.map(b => [...b.matrix]);
  };
  const initial = reset(17);
  assert.equal(f.bodies.length, 10);
  for (const b of f.bodies) {
    assert.ok(insideTile(b.pos) && clearOfObstacles(b.pos, b.radius));
    assert.ok(heightAt(b.pos[0], b.pos[2]) < -.5);
  }
  f.collectPoints([[0, 0, 0]]);
  const query = { resultCount: f.count, result: new Float32Array(f.count * 4).fill(2),
    resultTag: f.layout, resultTime: .1 };
  f.ingest(query, 1);
  f.step(.01);
  f.impacts.push({ t: f.time });
  assert.deepEqual(reset(17), initial);
  assert.equal(f.time, 0);
  assert.equal(f.impacts.length, 0);
  f.ingest(query, 1);
  assert.ok(f.bodies.every(b => b.water.every(v => v === 0)));
  f.ingest({ ...query, resultTag: f.layout }, 1);
  assert.equal(f.bodies[0].water[0], 2, 'new shot may reuse the same simulation time');
  assert.notDeepEqual(reset(18), initial);
});

test('automatic chase and surf runs coast to rest, leave foam, restart and replay deterministically', () => {
  for (const name of ['Jet ski chase', 'Surf run']) {
    const f = world();
    const wake = new JetWake();
    const surf = name === 'Surf run';
    function run() {
      f.clear();
      wake.clear();
      const pilot = new JetPilot(f, surf);
      const b = pilot.body;
      const poses = [];
      let entered = false, exited = false;
      for (let frame = 1; frame <= 35 * 30; frame++) {
        const time = frame / 30;
        f.step(1 / 30);
        wake.update(time, b.pos, b.matrix, pilot.waterSpeed, pilot.contact, pilot.throttle);
        assert.ok(clearOfObstacles(b.pos, b.radius));
        assert.ok(heightAt(b.pos[0], b.pos[2]) < -.85);
        assert.ok(Math.abs(Math.hypot(...b.quat) - 1) < 1e-6);
        if (insideTile(b.pos)) entered = true;
        else if (entered) exited = true;
        for (const aspect of [16 / 9, 9 / 16]) checkCamera(trackPose(name, time, pilot, aspect));
        if (time === 9.4) {
          assert.equal(pilot.throttle, 0);
          assert.ok(pilot.speed > 0 && pilot.speed < pilot.cruise);
          assert.ok(!wake.spraying && wake.active);
        }
        if (time === 12) assert.equal(pilot.speed, 0);
        if (time === 16) assert.ok(pilot.speed === pilot.cruise && wake.spraying);
        if (frame % 30 === 0) poses.push([...b.matrix]);
      }
      assert.equal(entered, surf);
      assert.equal(exited, surf);
      return poses;
    }
    assert.deepEqual(run(), run());
  }
});

test('Gelatin frames the rider, horizon and both powered wake arms at square and widescreen sizes', () => {
  const controls = new OrbitCameraController({ fovY: 50 * Math.PI / 180, near: .12, far: 80000 });
  const packed = new Float32Array(WAKE_OFFSET + WAKE_FLOATS);
  for (const name of ['Jet ski chase', 'Surf run']) {
    const f = world(), wake = new JetWake(), pilot = new JetPilot(f, name === 'Surf run');
    const { pos, matrix } = pilot.body;
    for (let i = 1; i <= 8 * 30; i++) {
      f.step(1 / 30);
      wake.update(pilot.time, pos, matrix, pilot.waterSpeed, pilot.contact, pilot.throttle);
      if (i !== 1 && i % 3) continue;
      wake.pack(packed);
      for (const aspect of [1, 16 / 9]) {
        controls.setPose(trackPose(name, pilot.time, pilot, aspect), { immediate: true });
        const { viewProjReversedZ: m, forward, fovY } = controls.getCameraState(aspect);
        const label = `${name}, aspect ${aspect} at ${i / 30}s`;
        function inFrame(x, y, z) {
          const w = m[3] * x + m[7] * y + m[11] * z + m[15];
          const u = (m[0] * x + m[4] * y + m[8] * z + m[12]) / w;
          const v = (m[1] * x + m[5] * y + m[9] * z + m[13]) / w;
          assert.ok(w > 0 && Math.max(Math.abs(u), Math.abs(v)) < .95, label);
          return v;
        }
        const helmet = inFrame(pos[0] + 1.5 * matrix[4], pos[1] + 1.5 * matrix[5], pos[2] + 1.5 * matrix[6]);
        const hull = inFrame(...pos);
        if (i === 1) {
          const horizon = -forward[1] / (Math.hypot(forward[0], forward[2]) * Math.tan(fovY / 2));
          assert.ok(horizon > .25 && horizon < .75 && helmet - hull > .26, label);
        }
        if (i < 4 * 30) continue;
        assert.equal(pilot.throttle, 1);
        // Use the same interpolated knots and lateral spread as wakeWave.
        const length = i < 4.5 * 30 ? 27 : 36;
        for (let s = 3; s <= length; s += 1.5) {
          const j = WAKE_OFFSET + 4 + 4 * (s / 1.5);
          const dx = packed[j + 2], dz = packed[j + 3];
          const r = (.51 + .33 * s) / Math.hypot(dx, dz);
          inFrame(packed[j] + r * dz, 0, packed[j + 1] - r * dx);
          inFrame(packed[j] - r * dz, 0, packed[j + 1] + r * dx);
        }
      }
    }
  }
});

test('the opening chase frames the last wet wake while the ski clears the crest', () => {
  // Approximate 10 Hz mean hull heights from the opening swell, in metres.
  // Replay the previous frame's sample as in the readback loop.
  const heights = [0, -.12, .03, .24, .11, .20, .54, .42, .01, -.21, -.65, -.95, -1];
  const f = world(), pilot = new JetPilot(f), wake = new JetWake();
  const b = pilot.body;
  for (let frame = 0; frame < 72; frame++) {
    const j = Math.floor(frame / 6), s = frame / 6 - j;
    const height = heights[j] * (1 - s) + heights[j + 1] * s;
    for (let i = 0; i < b.water.length; i += 4) b.water[i] = height;
    f.step(1 / 60);
    wake.update(pilot.time, b.pos, b.matrix, pilot.waterSpeed, pilot.contact, pilot.throttle);
  }
  assert.equal(pilot.contact, 0);
  assert.ok(pilot.vy < 0 && wake.spraying);
  const packed = new Float32Array(WAKE_OFFSET + WAKE_FLOATS);
  wake.pack(packed);
  const controls = new OrbitCameraController({ fovY: 50 * Math.PI / 180, near: .12, far: 80000 });
  for (const aspect of [1, 16 / 9]) {
    controls.setPose(trackPose('Jet ski chase', pilot.time, pilot, aspect), { immediate: true });
    const { viewProjReversedZ: m } = controls.getCameraState(aspect);
    for (const knot of [6, 8]) {
      const j = WAKE_OFFSET + 4 + knot * 4;
      const [x, z, fx, fz] = packed.subarray(j, j + 4);
      assert.ok(Math.hypot(fx, fz) > 1.2, 'prior wet trail persists through the flight');
      const w = m[3] * x + m[11] * z + m[15];
      const u = m[0] * x + m[8] * z + m[12];
      const v = m[1] * x + m[9] * z + m[13];
      assert.ok(Math.max(Math.abs(u), Math.abs(v)) < .95 * w, 'wake remains inside the shot');
    }
  }
});

test('taking the controls during a wake shot eases back to a stable chase camera', () => {
  for (const name of ['Jet ski chase', 'Surf run']) {
    const f = world(), pilot = new JetPilot(f, name === 'Surf run');
    const pose = () => trackPose(name, pilot.time, pilot);
    for (let i = 0; i < 5 * 60; i++) f.step(1 / 60);
    const before = pose();
    pilot.steer('KeyW', true);
    assert.deepEqual(pose(), before);
    let previous = before.eye;
    for (let i = 0; i < 4 * 60; i++) {
      f.step(1 / 60);
      const { eye } = pose();
      assert.ok(Math.hypot(...eye.map((p, j) => p - previous[j])) < 32 / 60);
      previous = eye;
    }
    const [x, , z] = pilot.body.pos;
    assert.ok((x - previous[0]) * Math.sin(pilot.yaw) + (z - previous[2]) * Math.cos(pilot.yaw) > 3);
  }
});

test('pilot, props and camera share elapsed time even on frames longer than 50 ms', () => {
  for (const fps of [10, 15, 60, 120]) {
    const f = world();
    const pilot = new JetPilot(f);
    const buoy = f.add('buoy', [0, .2, 500]);
    for (let i = 1; i <= 17 * fps; i++) {
      f.step(1 / fps);
      if (i === 9 * fps) assert.equal(pilot.throttle, 0);
      if (i === 12 * fps) assert.equal(pilot.speed, 0);
      if (i === 16 * fps) assert.equal(pilot.speed, pilot.cruise);
    }
    assert.ok(Math.abs(f.time - 17) < 1e-9);
    assert.ok(Math.abs(pilot.time - 17) < 1e-9);
    assert.ok(buoy.matrix.every(Number.isFinite));
  }
});

test('manual turns bank inward and throttle clamps', () => {
  const f = world();
  const pilot = new JetPilot(f);
  const hold = (key, frames) => {
    pilot.steer(key, true);
    for (let i = 0; i < frames; i++) f.step(1 / 60);
    pilot.steer(key, false);
  };
  const start = pilot.yaw;
  hold('KeyA', 60);
  const left = pilot.yaw;
  assert.ok(left > start && pilot.roll < 0);
  hold('KeyD', 60);
  assert.ok(pilot.yaw < left && pilot.roll > 0);
  hold('KeyS', 240);
  assert.equal(pilot.throttle, 0);
  assert.equal(pilot.speed, 0);
  hold('KeyW', 240);
  assert.equal(pilot.throttle, 1);
  assert.equal(pilot.speed, pilot.cruise);
});

test('an unsteered run towards the cove rocks brakes and turns without flipping the camera', () => {
  for (const fps of [10, 60, 200]) {
    const f = world();
    const surf = new JetPilot(f, true);
    const start = surf.yaw;
    let eye = trackPose('Surf run', 0, surf).eye, slowest = surf.speed;
    surf.steer('KeyW', true);
    for (let i = 1; i <= 8 * fps; i++) {
      const yaw = surf.yaw;
      f.step(1 / fps);
      const pos = surf.body.pos;
      assert.ok(clearOfObstacles(pos, 1.67));
      assert.ok(heightAt(pos[0], pos[2]) <= -.85);
      assert.ok(Math.abs(surf.yaw - yaw) < 1.5 / fps);
      slowest = Math.min(slowest, surf.speed);
      const next = trackPose('Surf run', i / fps, surf).eye;
      // The rig has a 9.2 m arm. At 1.5 rad/s plus 8.5 m/s of travel
      // and the animated pan its displacement must stay under 25 m/s.
      assert.ok(Math.hypot(next[0] - eye[0], next[1] - eye[1], next[2] - eye[2]) < 25 / fps);
      eye = next;
    }
    assert.ok(Math.abs(surf.yaw - start) > 1);
    assert.ok(slowest < surf.cruise * .6 && surf.speed > surf.cruise * .85);
  }
});

test('paired hull probes follow a sloped swell and use speed relative to the current', () => {
  const f = world();
  const pilot = new JetPilot(f);
  pilot.steer('KeyW', true);
  const { body } = pilot;
  body.desc.samples.forEach(([x, , z], i) => {
    body.water.set([.3 + .15 * z + .05 * x, 2 * Math.sin(pilot.yaw), 0, 2 * Math.cos(pilot.yaw)], i * 4);
  });
  for (let i = 0; i < 90; i++) f.step(1 / 60);
  assert.ok(Math.abs(pilot.waterSpeed - (pilot.speed - 2)) < 1e-5);
  assert.ok(body.matrix[9] > .15 && body.matrix[1] > 0, 'bow and port side rise');
  assert.ok(body.pos[1] > .3 && body.pos[1] < .4);
  body.water.fill(0);
  f.step(1 / 60);
  assert.equal(pilot.contact, 0, 'airborne at crest departure');
  for (let i = 0; i < 60; i++) f.step(1 / 60);
  assert.equal(pilot.contact, 1);
  assert.ok(Math.abs(body.pos[1]) < .1);
});

test('Beach walk holds the boulder in frame and limits its motion at 1080p60 on both passes', () => {
  const controls = new OrbitCameraController({ fovY: 50 * Math.PI / 180, near: .12, far: 80000 });
  const rock = coveRocks[0];
  // The centre and twelve points on the boulder footprint at swash height.
  const points = [[rock.x, rock.z]];
  for (let k = 0; k < 12; k++) {
    const angle = k * Math.PI / 6;
    points.push([rock.x + rock.r * Math.cos(angle), rock.z + rock.r * Math.sin(angle)]);
  }
  let previous, lastEye, maxMotion = 0;
  for (let frame = 0; frame <= 76 * 60; frame++) {
    const pose = trackPose('Beach walk', frame / 60);
    checkCamera(pose);
    if (lastEye) assert.ok(Math.hypot(pose.eye[0] - lastEye[0], pose.eye[2] - lastEye[2]) < 1.4 / 60);
    lastEye = pose.eye;
    controls.setPose(pose, { immediate: true });
    const { viewProjReversedZ: m } = controls.getCameraState(16 / 9);
    const pixels = points.map(([x, z]) => {
      const w = m[3] * x + m[7] * .68 + m[11] * z + m[15];
      const u = (m[0] * x + m[4] * .68 + m[8] * z + m[12]) / w;
      const v = (m[1] * x + m[5] * .68 + m[9] * z + m[13]) / w;
      return w > 0 && Math.max(Math.abs(u), Math.abs(v)) <= 1 ? [960 * u, 540 * v] : null;
    });
    if (frame < 20 * 60) assert.ok(pixels[0], 'keep the rock in view during the approach');
    if (previous) pixels.forEach((p, k) => {
      const q = previous[k];
      if (p && q) maxMotion = Math.max(maxMotion, Math.hypot(p[0] - q[0], p[1] - q[1]));
    });
    previous = pixels;
  }
  assert.ok(maxMotion < 10, 'boulder motion peaked at ' + maxMotion + ' px/frame');
  for (const key of ['eye', 'target']) {
    const start = trackPose('Beach walk', 0)[key], end = trackPose('Beach walk', 76)[key];
    assert.ok(start.every((v, i) => Math.abs(v - end[i]) < 1e-9));
  }
});

test('beach track spans a tile edge and the pier dive clears the seabed through both crossings', () => {
  const regions = new Set();
  const transitions = [];
  let state = { submerged: false, droplets: 0 };
  for (let i = 0; i < 20 * 60; i++) {
    const beach = trackPose('Beach walk', i / 60);
    checkCamera(beach);
    regions.add(insideTile(beach.eye));
    assert.ok(beach.eye[1] >= 1.6 && beach.eye[1] <= 2);
    const dive = trackPose('Pier dive', i / 60);
    checkCamera(dive);
    const next = waterlineState(state, dive.eye[1], 1 / 60);
    if (next.submerged !== state.submerged) transitions.push(next.droplets);
    state = next;
  }
  assert.equal(regions.size, 2);
  assert.deepEqual(transitions, [0, 1, 0, 1]);
});

test('waterline chatter does not retrigger droplets and the lens dries over five seconds', () => {
  for (const fps of [30, 60, 200]) {
    const dt = 1 / fps;
    let state = waterlineState({ submerged: false, droplets: 0 }, -.4, dt);
    for (const delta of [-.04, .05, -.1, .1]) {
      state = waterlineState(state, delta, dt);
      assert.deepEqual(state, { submerged: true, droplets: 0 });
    }
    state = waterlineState(state, .3, dt);
    assert.deepEqual(state, { submerged: false, droplets: 1 });
    for (let i = 1; i <= 6 * fps; i++) {
      state = waterlineState(state, i % 2 ? -.1 : .1, dt);
      assert.equal(state.submerged, false);
      assert.ok(Math.abs(state.droplets - Math.max(0, 1 - i / (5 * fps))) < 1e-10);
    }
  }
});
