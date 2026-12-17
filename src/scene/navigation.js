// Horizontal travel keeps the waterline and diving depth under the user's
// control. Gelatin still owns orbit, pan, zoom, and multi-pointer gestures.
const editable = target => target?.isContentEditable ||
  target?.closest?.('input, select, textarea, [role="textbox"], [role="slider"], #tuning');

function makeStick(doc, listen, disabled, move) {
  const pad = doc.createElement('div');
  pad.id = 'moveStick';
  pad.setAttribute('role', 'group');
  pad.setAttribute('aria-label', 'Move camera or steer jet ski');
  pad.style.cssText = `
    position: fixed; z-index: 0; pointer-events: auto; touch-action: none; user-select: none;
    left: calc(18px + env(safe-area-inset-left)); bottom: calc(18px + env(safe-area-inset-bottom));
    width: clamp(90px, 25vmin, 112px); aspect-ratio: 1; border-radius: 50%;
    display: grid; place-items: center; border: 1px solid #efffff65;
    background: #03192654; box-shadow: 0 2px 12px #03192622; -webkit-touch-callout: none;`;
  pad.innerHTML = `<svg aria-hidden="true" viewBox="0 0 100 100"
    style="position:absolute;width:100%;height:100%;pointer-events:none;stroke:#fff9;fill:none;stroke-width:2;stroke-linecap:round">
    <path d="M45 13 50 8 55 13 M87 45 92 50 87 55 M45 87 50 92 55 87 M13 45 8 50 13 55"/>
  </svg>`;
  const knob = doc.createElement('span');
  knob.style.cssText = `
    width: 36%; aspect-ratio: 1; border-radius: 50%; pointer-events: none;
    background: #edffffaa; border: 1px solid #fff9; box-shadow: 0 2px 8px #03192655;`;
  pad.append(knob);
  doc.getElementById('showcase').prepend(pad);

  let pointer = null, cx, cy, radius;
  function sample(e) {
    if (pointer !== e.pointerId) return;
    const dx = e.clientX - cx, dy = e.clientY - cy;
    const distance = Math.hypot(dx, dy);
    const scale = distance > radius ? radius / distance : 1;
    knob.style.transform = 'translate(' + dx * scale + 'px,' + dy * scale + 'px)';
    // Ignore small thumb tremors, then cover the full range up to the rim.
    const strength = Math.max(0, Math.min(1, distance / radius) - .14) / .86;
    const gain = distance ? strength / distance : 0;
    move(dx * gain, -dy * gain);
  }
  function clear() {
    if (pointer === null) return;
    const id = pointer;
    pointer = null;
    if (pad.hasPointerCapture(id)) pad.releasePointerCapture(id);
    knob.style.transform = '';
  }
  function end(e) {
    if (e.pointerId !== pointer) return;
    clear();
    move(0, 0);
  }
  listen(pad, 'pointerdown', e => {
    if (pointer !== null || disabled() || e.button !== 0) return;
    e.preventDefault();
    // Some devices lose capture during orientation changes. Treat leaving
    // the pad as a release when the browser cannot capture the pointer.
    try { pad.setPointerCapture(e.pointerId); } catch { /* pointerleave below */ }
    pointer = e.pointerId;
    const rect = pad.getBoundingClientRect();
    cx = rect.left + rect.width / 2;
    cy = rect.top + rect.height / 2;
    radius = rect.width * .31;
    sample(e);
  });
  listen(pad, 'pointermove', sample);
  listen(pad, 'pointerleave', e => { if (!pad.hasPointerCapture(e.pointerId)) end(e); });
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) listen(pad, event, end);
  return { clear, remove: () => pad.remove() };
}

export function mountNavigation({ controls, canvas, mobile, freeCamera, disabled, getPilot, stopTour }) {
  const doc = canvas.ownerDocument, win = doc.defaultView;
  const events = new AbortController();
  const listen = (target, type, handler) => target.addEventListener(type, handler, { signal: events.signal });
  const keys = new Set();
  let stickX = 0, stickY = 0, right = 0, forward = 0, boost = false;
  let vx = 0, vz = 0, driver = null;

  function releaseDriver() {
    if (!driver) return;
    driver.keys.clear();
    driver = null;
  }

  function input() {
    const x = Number(keys.has('KeyD')) - Number(keys.has('KeyA')) + stickX;
    const y = Number(keys.has('KeyW')) - Number(keys.has('KeyS')) + stickY;
    const length = Math.max(1, Math.hypot(x, y));
    right = x / length;
    forward = y / length;
    const pilot = right || forward ? getPilot() : null;
    if (driver !== pilot) releaseDriver();
    if (pilot) {
      const start = !driver;
      driver = pilot;
      // JetPilot accepts buttons. Reserve diagonals for intentional
      // combined steering and throttle, even at partial stick travel.
      const threshold = .35 * Math.max(Math.abs(right), Math.abs(forward));
      pilot.steer('KeyW', forward > threshold);
      pilot.steer('KeyS', forward < -threshold);
      pilot.steer('KeyA', right < -threshold);
      pilot.steer('KeyD', right > threshold);
      if (start) stopTour(); // Recompute track bounds after engaging manual steering.
    } else if (right || forward) freeCamera();
  }

  const stick = mobile && makeStick(doc, listen, disabled, (x, y) => {
    stickX = x;
    stickY = y;
    input();
  });
  function reset() {
    keys.clear();
    releaseDriver();
    if (stick) stick.clear();
    right = forward = stickX = stickY = vx = vz = 0;
    boost = false;
  }
  listen(win, 'keydown', e => {
    if (disabled() || e.defaultPrevented || e.repeat || e.isComposing || e.ctrlKey || e.altKey || e.metaKey ||
        editable(e.target)) return;
    boost = e.shiftKey;
    if (!/^Key[WASD]$/.test(e.code)) return;
    e.preventDefault();
    keys.add(e.code);
    input();
  });
  listen(win, 'keyup', e => {
    boost = e.shiftKey;
    if (keys.delete(e.code)) input();
  });
  listen(win, 'blur', reset);
  listen(doc, 'visibilitychange', reset);
  listen(doc, 'focusin', e => { if (editable(e.target)) reset(); });
  listen(win, 'resize', () => { if (stick) reset(); });

  function step(dt) {
    if (!(right || forward || vx || vz)) return;
    if (disabled()) return reset();
    if (driver) {
      if (driver === getPilot()) return;
      input(); // The other hand released follow by dragging on the canvas.
      if (driver) return;
    }
    if (!(dt > 0)) return;
    const { target, desiredTarget, yaw, pitch, distance } = controls;
    const height = target[1] + Math.sin(pitch) * distance;
    const speed = Math.min(75, Math.max(3.6, height * .25)) * (boost ? 3 : 1);
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    const x = speed * (right * cos - forward * sin);
    const z = speed * (-forward * cos - right * sin);
    // Integrate the velocity change analytically so moving at 30 and 240 Hz
    // covers the same distance. Keep any in-flight pan/zoom offsets intact.
    const snap = controls.reducedMotion;
    const response = 18;
    const mix = snap ? 1 : -Math.expm1(-response * dt);
    const lag = snap ? 0 : mix / response;
    const dx = x * dt + (vx - x) * lag;
    const dz = z * dt + (vz - z) * lag;
    vx += (x - vx) * mix;
    vz += (z - vz) * mix;
    if (!right && !forward && Math.abs(vx) + Math.abs(vz) < .00001) vx = vz = 0;
    target[0] += dx;
    target[2] += dz;
    desiredTarget[0] += dx;
    desiredTarget[2] += dz;
  }
  return {
    step, reset,
    dispose() { reset(); events.abort(); if (stick) stick.remove(); },
  };
}
