import test from 'node:test';
import assert from 'node:assert/strict';
import { OrbitCameraController } from '@gelatin/engine/viewer';
import { mountNavigation } from '../src/scene/navigation.js';
import { JetPilot } from '../src/scene/routes.js';

// Minimal pointer-capture surface, with the real orbit and steering logic.
class Surface extends EventTarget {
  style = {};
  setAttribute() {}
  append(child) { this.child = child; }
  prepend(child) { this.child = child; }
  remove() { this.removed = true; }
  getBoundingClientRect() { return { left: 10, top: 50, width: 100, height: 100 }; }
  setPointerCapture(id) { this.pointer = id; }
  hasPointerCapture(id) { return this.pointer === id; }
  releasePointerCapture() { this.pointer = null; }
}
function emit(target, type, props = {}) {
  const e = Object.assign(new Event(type, { cancelable: true }), props);
  target.dispatchEvent(e);
  return e.defaultPrevented;
}
function scene(t, mobile = false) {
  const win = new Surface(), doc = new Surface(), ui = new Surface(), canvas = new Surface();
  Object.assign(doc, { defaultView: win, createElement: () => new Surface(), getElementById: () => ui });
  canvas.ownerDocument = doc;
  const controls = new OrbitCameraController({ damping: 12 });
  controls.lookAt([0, 2, 10], [0, 2, 0]);
  const state = { pilot: null, disabled: false, tracking: true, touring: true };
  const nav = mountNavigation({
    controls, canvas, mobile,
    getPilot: () => state.tracking ? state.pilot : null,
    disabled: () => state.disabled,
    freeCamera() { state.tracking = state.touring = false; },
    stopTour() { state.touring = false; },
  });
  t.after(() => nav.dispose());
  const frames = (hz, n = hz) => {
    for (let i = 0; i < n; i++) {
      controls.update(1 / hz);
      nav.step(1 / hz);
    }
    return controls.getCameraState(16 / 9).eye.slice();
  };
  return {
    nav, controls, state, frames, win, doc, pad: ui.child,
    press: (code, props) => emit(win, 'keydown', { code, ...props }),
    release: code => emit(win, 'keyup', { code }),
    touch: (type, x = 60, y = 100, id = 7) => emit(ui.child, type,
      { pointerId: id, clientX: x, clientY: y, button: 0 }),
  };
}
const near = (x, y, tolerance = 1e-8) => assert.ok(Math.abs(x - y) < tolerance, x + ' vs ' + y);

test('WASD releases the track, moves at consistent speed across frame rates and normalizes diagonals', t => {
  let straight;
  for (const hz of [30, 60, 240]) {
    const s = scene(t);
    assert.equal(s.pad, undefined);
    assert.ok(s.press('KeyW'));
    assert.equal(s.state.touring || s.state.tracking, false);
    const [x, y, z] = s.frames(hz);
    near(x, 0);
    near(y, 2);
    assert.ok(z < 7);
    straight ??= z;
    near(z, straight);
    s.release('KeyW');
    near(s.frames(hz)[2], 6.4, 1e-6);
    const d = scene(t);
    d.press('KeyW');
    d.press('KeyD');
    const [dx, , dz] = d.frames(hz);
    near(dx, 10 - dz);
    near(Math.hypot(dx, 10 - dz), 10 - straight);
  }
});

test('travel follows heading at constant depth, keeps pending pan and zoom, and supports Shift', t => {
  const { controls, press, frames, nav } = scene(t);
  controls.lookAt([10, -4, 0], [0, -6, 0]);
  controls.pan(.1, .2);
  controls.zoom(.8);
  const gap = () => controls.target.map((v, i) => v - controls.desiredTarget[i]);
  const before = gap(), zoom = controls.desiredDistance, height = controls.target[1];
  press('KeyW', { shiftKey: true });
  nav.step(1 / 60);
  gap().forEach((d, i) => near(d, before[i]));
  near(controls.desiredDistance, zoom);
  near(controls.target[1], height);
  controls.lookAt([10, -4, 0], [0, -6, 0]);
  const [x, y, z] = frames(60);
  assert.ok(x < 1);
  near(y, -4);
  near(z, 0);
});

test('editing, modifiers, blur, scene switches and benchmarks cannot leave the camera moving', t => {
  const s = scene(t);
  s.win.closest = () => true;
  assert.equal(s.press('KeyW'), false);
  s.win.closest = () => false;
  for (const flag of ['ctrlKey', 'metaKey', 'altKey', 'isComposing', 'repeat']) {
    assert.equal(s.press('KeyA', { [flag]: true }), false);
  }
  assert.deepEqual(s.frames(60), [0, 2, 10]);
  for (const cancel of [() => emit(s.win, 'blur'), () => emit(s.doc, 'visibilitychange'),
    () => { s.doc.isContentEditable = true; emit(s.doc, 'focusin'); }, s.nav.reset,
    () => { s.state.disabled = true; }]) {
    s.press('KeyA');
    const pose = s.frames(60, 2);
    cancel();
    assert.deepEqual(s.frames(60), pose);
  }
  assert.equal(s.press('KeyW'), false);
  s.state.disabled = false;
  s.nav.dispose();
  assert.equal(s.press('KeyW'), false);
});

test('touch stick supports fine movement, captures one thumb and releases on interruption', t => {
  const s = scene(t, true);
  assert.equal(s.pad.id, 'moveStick');
  assert.ok(s.touch('pointerdown', 61, 102));
  assert.equal(s.state.tracking, true);
  assert.equal(s.touch('pointerdown', 100, 100, 8), false);
  s.touch('pointermove', 60, 83);
  s.touch('pointermove', 99, 110, 8);
  const [x, , z] = s.frames(60);
  near(x, 0);
  assert.ok(z > 8 && z < 9);
  s.touch('pointercancel');
  assert.equal(s.pad.pointer, null);
  const released = s.frames(60);
  assert.deepEqual(s.frames(60), released);
  s.touch('pointerdown', -500, 100);
  near(s.frames(60)[0], -3.4, 1e-5);
  s.touch('lostpointercapture');
  assert.equal(s.pad.child.style.transform, '');
  s.touch('pointerdown', 300, 100);
  const before = s.frames(60, 2);
  s.nav.reset();
  assert.equal(s.pad.pointer, null);
  assert.deepEqual(s.frames(60), before);
  s.nav.dispose();
  assert.equal(s.pad.removed, true);
});

test('touch without native capture stops on leaving the pad and reduced motion suppresses inertia', t => {
  const s = scene(t, true);
  s.controls.setReducedMotion(true);
  s.pad.setPointerCapture = () => { throw new Error('Pointer no longer active'); };
  s.touch('pointerdown', 60, 150);
  const last = s.frames(60);
  near(last[2], 13.6);
  s.touch('pointerleave');
  assert.deepEqual(s.frames(60), last);
  s.state.disabled = true;
  assert.equal(s.touch('pointerdown', 90, 100), false);
  assert.deepEqual(s.frames(60), last);
});

test('keyboard and touch steer while following a jet ski, releasing follow transfers movement to the camera', t => {
  const s = scene(t, true);
  const pilot = s.state.pilot = new JetPilot({ add: () => ({}) });
  s.press('KeyS');
  assert.equal(s.state.touring, false);
  assert.equal(s.state.tracking, true);
  assert.equal(pilot.manual, true);
  assert.deepEqual(pilot.keys, new Set(['KeyS']));
  assert.deepEqual(s.frames(60), [0, 2, 10]);
  s.release('KeyS');
  s.touch('pointerdown', 89, 73);
  assert.deepEqual(pilot.keys, new Set(['KeyW', 'KeyD']));
  s.touch('pointerup');
  assert.equal(pilot.keys.size, 0);
  s.press('KeyA');
  s.state.tracking = false;
  assert.ok(s.frames(60)[0] < -3);
  assert.equal(pilot.keys.size, 0);
});
