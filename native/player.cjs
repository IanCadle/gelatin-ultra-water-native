// Appended to the packaged scene by bundle.mjs.
const fs = require('node:fs');
const path = require('node:path');
const { crc32, deflateSync } = require('node:zlib');
const { parseArgs } = require('node:util');

function png(width, height, rgba) {
  if (rgba.length !== width * height * 4) throw new Error('Unexpected readback dimensions');
  function chunk(type, data) {
    const result = Buffer.alloc(12 + data.length);
    result.writeUInt32BE(data.length);
    result.write(type, 4);
    data.copy(result, 8);
    result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4);
    return result;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const stride = width * 4, pixels = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) rgba.copy(pixels, y * (stride+1) + 1, y * stride, (y+1) * stride);
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels, {level: 3})), chunk('IEND', Buffer.alloc(0))]);
}

async function main() {
  const flag = { type: 'boolean' }, value = { type: 'string' };
  const { values: args } = parseArgs({options: {
    help: flag, benchmark: flag, capture: flag, review: flag, smoke: flag, tour: flag, full: flag,
    backend: value, view: value, width: value, height: value, frames: value, out: value,
    warmup: value, runs: value,
  }});
  if (args.help) {
    console.log([
      'Ultra Water for Windows x64',
      '  UltraWater.exe [--tour] [--view "Beach walk"]',
      '  UltraWater.exe --capture [--view "Pier dive"] [--frames 60] [--out water.png]',
      '  UltraWater.exe --review [--out captures]  (25 matching web review frames)',
      '  UltraWater.exe --benchmark [--view "Jet ski chase"] [--full] [--out results.json]',
      '  UltraWater.exe --smoke [--frames 60]  (hidden Win32 presentation test)',
      '  Options   --backend dx12|vulkan   --width 1920   --height 1080',
      '  Benchmark defaults   --warmup 30   --frames 180   --runs 1',
      '  Right-click for scenes and water presets. Alt+Enter for fullscreen. Esc to exit.',
    ].join('\n'));
    return;
  }
  const numeric = (key, fallback, min=1, max=100000) => {
    const v = Number(args[key] ?? fallback);
    if (!Number.isSafeInteger(v) || v < min || v > max) throw new Error('Invalid --' + key);
    return v;
  };
  if ([args.benchmark, args.smoke, args.capture, args.review].filter(Boolean).length > 1)
    throw new Error('Choose one run mode');
  const backend = args.backend ?? 'dx12';
  if (backend !== 'dx12' && backend !== 'vulkan') throw new Error('Expected --backend dx12 or vulkan');
  const headless = !!(args.capture || args.benchmark || args.review);
  const width = numeric('width', 1920, 64, 8192), height = numeric('height', 1080, 64, 8192);
  const frames = numeric('frames', args.benchmark ? (args.full ? 2000 : 180) : 60, args.capture ? 0 : 1);
  const query = new URLSearchParams({desktop: '1'});
  if (headless) { query.set('clean','1'); query.set('capture','1'); query.set('fixed','1'); }
  if (args.benchmark) query.set('profile','1');
  if (!headless && args.tour) query.set('tour','1');
  if (!headless && args.view) query.set('view',args.view);
  const addon = require('./ultra.node');
  const host = { width, height, backend, headless, hidden: !!args.smoke, query: '?' + query,
    title: text => addon.title(text),
    progress(pct, text) {
      if (!headless) addon.title('Ultra Water  |  ' + pct + '%  |  ' + text);
      console.log(pct + '%  ' + text);
    }
  };
  const ctx = host.context = installGpu(addon, host);
  // Start at the fitted client size, including on a scaled laptop screen.
  if (!headless) {
    for (const event of addon.events()) {
      if (event.type === 'close') return;
      if (event.type === 'resize' && event.width && event.height) {
        host.width = event.width;
        host.height = event.height;
      }
    }
  }
  const scene = installScene(host);
  ctx.canvas = scene.canvas;
  const adapter = ctx.adapter.info;
  console.log(adapter.description, adapter.driver, backend, host.width + 'x' + host.height);
  const callbacks = new Map();
  let next = 0;
  globalThis.location = window.location;
  globalThis.requestAnimationFrame = window.requestAnimationFrame = cb => {
    callbacks.set(++next, cb);
    return next;
  };
  globalThis.cancelAnimationFrame = window.cancelAnimationFrame = id => callbacks.delete(id);
  let running = true, loaded = false, presented = 0;
  const tick = () => {
    if (!running) return;
    addon.poll();
    if (!headless && loaded) {
      for (const event of addon.events()) {
        if (event.type === 'close') { running = false; return; }
        scene.dispatch(event);
      }
      if (document.hidden) { setTimeout(tick, 60); return; }
      const stamp = performance.now();
      const pending = Array.from(callbacks.values());
      callbacks.clear();
      for (const cb of pending) cb(stamp);
      ctx.present();
      if (args.smoke && ++presented >= frames) {
        running = false;
        console.log('Win32 swapchain frames', presented, window.app.view, window.app.triangles);
        return;
      }
    }
    setImmediate(tick);
  };
  setImmediate(tick);
  await bootWater();
  const app = window.app;
  if (args.view && !Object.hasOwn(app.views, args.view)) throw new Error('Unknown scene. Choose ' + Object.keys(app.views).join(', '));
  if (!headless) {
    ctx.present();
    loaded = true;
    return;
  }
  const write = (ext, data) => {
    const file = path.resolve(args.out || ('UltraWater-' + Date.now() + ext));
    fs.mkdirSync(path.dirname(file), {recursive:true});
    fs.writeFileSync(file, data);
    console.log('Saved', file);
  };
  if (args.benchmark) {
    const options = { frames, warmup: numeric('warmup',args.full ? 300 : 30,0),
      runs: numeric('runs',args.full ? 3 : 1,1,100), continuous: false, displayFrames: 0, samples: false };
    if (args.view) options.views = [args.view];
    const report = await window.runWaterSuite(options);
    report.displaySource = 'offscreen (no display samples)';
    report.host = {name:'Ultra Water Windows x64', backend, adapter, node:process.version};
    write('.json', JSON.stringify(report,null,2));
  } else if (args.review) {
    // Same view order, simulation steps and frame numbers as scripts/review-water.mjs.
    const folder = path.resolve(args.out || ('UltraWater-review-' + Date.now()));
    fs.mkdirSync(folder, {recursive:true});
    const targets = {
      'Jet ski chase': [72, 335, 545], 'Beach walk': [70, 340, 1020],
      'Pier dive': [30, 310, 534], 'Surf run': [95, 405], 'Surf rock': [60, 123, 192, 257],
    };
    const shots = [];
    await app.advance(0);
    for (const view of Object.keys(app.views)) {
      app.setView(view);
      let previous = 0;
      for (const frame of targets[view] ?? [60]) {
        const result = await app.advance(frame - previous);
        const file = view.toLowerCase().replaceAll(' ', '-') + '-' + String(frame).padStart(4,'0') + '.png';
        if (result.view !== view || result.mapFailures) throw new Error('Failed to capture ' + file);
        fs.writeFileSync(path.join(folder, file), png(result.width, result.height, addon.snapshot()));
        shots.push({file, frames: frame - previous, ...result});
        console.log(file, result.triangles);
        previous = frame;
      }
    }
    fs.writeFileSync(path.join(folder, 'captures.json'), JSON.stringify({backend, adapter, shots},null,2));
  } else {
    if (args.view) app.setView(args.view);
    const result = await app.advance(frames);
    await ctx.device.queue.onSubmittedWorkDone();
    write('.png', png(result.width, result.height, addon.snapshot()));
    console.log(JSON.stringify(result));
  }
  addon.poll();
  running = false;
}
main().catch(error => { console.error(error); process.exit(1); });
