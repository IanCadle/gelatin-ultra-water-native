// Opt-in capture page only. Record the same deterministic camera moves twice.
// The first pass measures completed throughput with no encoder attached. The
// second saves every frame, including each frame's submitted triangle count.
import { releaseScenes } from '../src/scene/showcaseTour.js';
import { followOrbit, isTrack } from '../src/scene/routes.js';
import { composeView } from '../src/scene/composition.js';
import { retireFrame } from '../src/engine/gpuTimer.js';

export const rate = 60;
export const shotFrames = 4 * rate;
const preroll = { 'Beach walk': 280, 'Jet ski chase': 21, 'Surf run': 188, 'Pier dive': 323 };
export const lagoonColours = ['jade', 'rust orange', 'purple', 'reef'];

// Exercise the actual menu in both passes. The encoder only sees the
// WebGPU canvas, so save the displayed palette for the matching overlay.
export function colourDemo(app, radios) {
  const palette = Array.from(radios, input => ({
    name: input.value, title: input.title,
    hex: getComputedStyle(input.nextElementSibling).getPropertyValue('--water').trim().slice(1),
  }));
  const changes = [];
  function step(frame) {
    if (frame < 0 || frame % rate) return;
    const name = lagoonColours[frame / rate];
    const index = palette.findIndex(option => option.name === name);
    if (index < 0) throw Error('Missing water colour ' + name);
    radios[index].click();
    if (!radios[index].checked || app.waterPreset !== name) throw Error('Water colour did not change to ' + name);
    changes.push({ frame, index });
  }
  return { step, palette, changes };
}

// Track shots run the existing ski, dive and walking rigs. Other cameras
// physically travel through the scene, with parallax on the foreground.
export function cameraMove(name, controls) {
  if (isTrack(name)) return () => {};
  if (composeView(name)) return t => {
    const { eye, target } = composeView(name, 16 / 9, t);
    followOrbit(controls, eye, target);
  };
  const [arc, travel, rise] = {
    Breakers: [.25, 7, -2.8], Lagoon: [-.20, 9, 2.5],
    Underwater: [-.13, 2.8, -.5], Aerial: [-.29, 84, -66],
    Flotsam: [.31, 5, -2], 'Surf rock': [-.28, 4, -2.3],
    'Open ocean': [.105, 49, -6], 'Golden hour': [-.044, 17, 2.7],
  }[name];
  const { eye, target } = controls.getCameraState(16 / 9);
  const focus = Array.from(target), start = Array.from(eye), pos = start.slice();
  const x = start[0] - focus[0], z = start[2] - focus[2];
  const distance = Math.hypot(x, z);
  return t => {
    const p = t - .5, a = arc * p, scale = 1 - travel * p / distance;
    pos[0] = focus[0] + (x * Math.cos(a) - z * Math.sin(a)) * scale;
    pos[1] = start[1] + rise * p;
    pos[2] = focus[2] + (x * Math.sin(a) + z * Math.cos(a)) * scale;
    followOrbit(controls, pos, focus);
  };
}

async function record(canvas, step, app, timer) {
  const width = canvas.width, height = canvas.height;
  const config = { codec: 'avc1.64002a', width, height, bitrate: 26000000, framerate: rate,
    latencyMode: 'realtime', avc: { format: 'annexb' } };
  if (!(await VideoEncoder.isConfigSupported(config)).supported) throw Error('H.264 encoder unavailable');
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { alpha: false });
  const chunks = [], triangles = [];
  let fault;
  const encoder = new VideoEncoder({
    output(chunk) {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      chunks.push({ timestamp: chunk.timestamp, data });
    },
    error(error) { fault = error; },
  });
  const stamp = i => Math.round(i * 1e6 / rate);
  try {
    encoder.configure(config);
    for (let i = 0; i < shotFrames; i++) {
      const read = step();
      // Preserve the swapchain before the next task can clear it.
      ctx.drawImage(canvas, 0, 0);
      const frame = new VideoFrame(ctx.canvas, { timestamp: stamp(i), duration: stamp(i + 1) - stamp(i) });
      try { encoder.encode(frame, { keyFrame: i % 120 === 0 }); }
      finally { frame.close(); }
      triangles.push(app.triangles);
      await retireFrame(timer.submitted(), read);
      if (fault) throw fault;
      if (encoder.encodeQueueSize > 8) await encoder.flush();
    }
    await encoder.flush();
    if (fault) throw fault;
  } finally { if (encoder.state !== 'closed') encoder.close(); }
  if (chunks.length !== shotFrames || chunks.some((c, i) => c.timestamp !== stamp(i)) ||
      triangles.some(n => !(Number.isSafeInteger(n) && n > 0))) throw Error('Incomplete video or counters');
  const video = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob(chunks.map(c => c.data), { type: 'video/h264' }));
  });
  return { triangles, video };
}

export function installPromoCapture(app, { canvas, controls, timer, query, selectView, renderFrame, adapterName, quality }) {
  const advance = app.advance, clips = new Map();
  let started = false;
  if (canvas.width !== 1920 || canvas.height !== 1080 || quality.msaa !== 4 || !quality.reflections ||
      quality.reflectionScale !== .5 || quality.resolution !== 1) throw Error('Promo requires native desktop settings');

  async function start(name) {
    selectView(name);
    const move = cameraMove(name, controls), warm = preroll[name] ?? 45;
    const demo = name === 'Lagoon' ? colourDemo(app, document.querySelectorAll('#swatches input')) : null;
    let frame = -warm;
    move(0);
    const first = renderFrame(0);
    await retireFrame(timer.submitted(), first);
    const step = () => {
      demo?.step(frame);
      move(Math.max(0, frame++) / (shotFrames - 1));
      return renderFrame(1 / rate);
    };
    return { warm, step, demo };
  }
  async function shoot() {
    const home = app.view;
    for (const name of releaseScenes) {
      const { warm, step, demo } = await start(name);
      const result = await timer.measure(step, shotFrames, warm, () => query);
      if (!Number.isFinite(result.fps) || result.readback.missed || result.readback.mapFailures) {
        throw Error('Invalid completed-FPS measurement in ' + name);
      }
      clips.set(name, { name, warm, rate, frames: shotFrames, fps: result.fps, ms: result.ms, adapterName, quality });
      if (demo) clips.get(name).colours = { palette: demo.palette, changes: demo.changes };
    }
    for (const name of releaseScenes) {
      const { warm, step, demo } = await start(name);
      for (let i = 0; i < warm; i++) {
        const read = step();
        await retireFrame(timer.submitted(), read);
      }
      Object.assign(clips.get(name), await record(canvas, step, app, timer));
      if (demo && JSON.stringify(demo.changes) !== JSON.stringify(clips.get(name).colours.changes)) {
        throw Error('Water colour timing differs between measurement and recording');
      }
    }
    if (query.missed || query.mapFailures) throw Error('Missing water samples during promo');
    selectView(home);
    const reset = renderFrame(0);
    await retireFrame(timer.submitted(), reset);
  }
  // The standard reviewer calls advance(0) before installing draw counters.
  // Return each clip with its own first still, never in a timed benchmark.
  app.advance = async frames => {
    if (frames === 0 && !started) {
      started = true;
      await shoot();
    }
    const shot = await advance(frames);
    if (frames > 0 && clips.has(shot.view)) {
      shot.promo = clips.get(shot.view);
      clips.delete(shot.view);
    }
    return shot;
  };
}

