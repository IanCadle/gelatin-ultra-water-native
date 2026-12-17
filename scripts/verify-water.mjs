// Headless integration test for the actual swapchain, including Gelatin custom passes.
// Invoke via npm run verify:gpu, or npm run bench:gpu to time a fresh page without captures.
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { flag, openChrome, option, serve } from '@gelatin/engine/testing';
import { suiteOptions } from '../src/engine/benchmark.js';
import { assertWaterVram } from '../src/engine/waterVram.js';

const timing = flag('--suite');
const cpu = flag('--cpu');
if (timing && cpu) throw new Error('CPU rendering is for visual smoke tests only.');
const out = resolve(option('--out', '.vite/water-' + Date.now()));
const params = new URLSearchParams({ capture: '1', clean: '1', [flag('--mobile') ? 'mobile' : 'desktop']: '1' });
for (const name of ['speed', 'radix2', 'noContact', 'noWake', 'noGpuTimer', 'passDetails']) {
  if (flag('--' + name)) params.set(name, '1');
}
if (timing) params.set('profile', '1');
if (option('--driver')) params.set('driver', option('--driver'));
const selected = option('--view');
if (selected) params.set('view', selected);

const takes = {
  'Jet ski chase': [60, 345, 488, 514, 612, 764],
  'Pier dive': [24, 184, 318, 454, 518, 668, 749, 949],
  'Beach walk': [32, 185, 381, 569],
  'Surf run': [60, 201, 353, 495, 582],
};

// Runs in the capture page only. Track submissions per frame and steady-state
// GPU resource churn separately from boot allocations and first-use setup.
function installCounters() {
  const device = window.app.renderer.device;
  const counts = window.waterCounts = {};
  for (const key of ['submit', 'createBuffer', 'createTexture', 'createSampler', 'createBindGroup',
    'createRenderPipeline', 'createComputePipeline', 'createRenderBundleEncoder']) {
    const owner = key === 'submit' ? device.queue : device;
    const original = owner[key].bind(owner);
    counts[key] = 0;
    owner[key] = (...args) => {
      counts[key]++;
      return original(...args);
    };
  }
}

// The two 1080p inspection frames differ by 2 mm of eye travel. Use the
// rendered curtain, not a whole-frame average diluted by the still banks.
// This function also runs in the capture page against the full-size PNG.
export function curtainLuma(bitmap) {
  const ctx = new OffscreenCanvas(150, 480).getContext('2d');
  ctx.drawImage(bitmap, -830, -300);
  const rgba = ctx.getImageData(0, 0, 150, 480).data;
  const samples = [];
  for (let y = 0; y < 480; y += 3) {
    for (let x = 0; x < 150; x += 3) {
      const i = 4 * (150 * y + x);
      samples.push(.2126 * rgba[i] + .7152 * rgba[i + 1] + .0722 * rgba[i + 2]);
    }
  }
  return samples;
}

export function checkCurtain(sweep, reference) {
  if (sweep?.length !== 8000 || reference?.length !== 8000) throw new Error('Missing waterfall crossing samples');
  let changed = 0;
  for (let i = 0; i < sweep.length; i++) {
    const difference = Math.abs(sweep[i] - reference[i]);
    if (!Number.isFinite(difference)) throw new Error('Invalid waterfall luminance');
    if (difference >= 20) changed++;
  }
  // Allow small shifts on bright flecks and rock silhouettes. Reversing
  // the three layers changed 36% of the samples at this exact crossing.
  const fraction = changed / sweep.length;
  if (fraction > .05) throw new Error('Waterfall opacity jump at the lip (' + (100 * fraction).toFixed(2) + '% of samples)');
  return { samples: sweep.length, changed, fraction };
}

export async function capture(browser, { directory = out, targetsByView = takes, quick = flag('--quick') } = {}) {
  const views = await browser.evaluate('Object.keys(window.app.views)');
  if (selected && !views.includes(selected)) throw new Error('Unknown view ' + selected);
  await browser.evaluate('window.app.advance(0)');
  await browser.evaluate('(' + installCounters + ')()');
  const shots = [];
  const crossing = new Map();
  for (const name of selected ? [selected] : views) {
    await browser.evaluate('window.app.setView(' + JSON.stringify(name) + ')');
    const targets = quick ? [12] : targetsByView[name] ?? [60];
    let previous = 0;
    for (const frame of targets) {
      const n = frame - previous;
      const shot = await browser.evaluate(`(async () => {
        const counts = window.waterCounts;
        for (const key of Object.keys(counts)) counts[key] = 0;
        const state = await window.app.advance(${n});
        await new Promise(ready => requestAnimationFrame(() => requestAnimationFrame(ready)));
        return { ...state, counts };
      })()`);
      const file = name.toLowerCase().replaceAll(' ', '-') + '-' + String(frame).padStart(4, '0') + '.png';
      const png = await browser.screenshot(join(directory, file));
      // Decode a tiny version of the final composite in the test page. A
      // browser with a working GPU can still present a blank swapchain.
      const atLip = frame === 60 && (name === 'Falls sweep' || name === 'Falls reference');
      const pixelsRead = await browser.evaluate(`(async () => {
        const bytes = Uint8Array.from(atob('${png}'), c => c.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], {type:'image/png'}));
        const ctx = new OffscreenCanvas(64, 36).getContext('2d');
        ctx.drawImage(bitmap, 0, 0, 64, 36);
        const curtain = ${atLip ? '(' + curtainLuma + ')(bitmap)' : 'null'};
        bitmap.close();
        const pixels = ctx.getImageData(0, 0, 64, 36).data;
        let lo = 255, hi = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const y = .2126 * pixels[i] + .7152 * pixels[i+1] + .0722 * pixels[i+2];
          lo = Math.min(lo, y);
          hi = Math.max(hi, y);
        }
        return curtain ? { range: hi - lo, curtain } : hi - lo;
      })()`);
      shot.lumaRange = atLip ? pixelsRead.range : pixelsRead;
      if (atLip) crossing.set(name, pixelsRead.curtain);
      if (shot.counts.submit !== n || shot.view !== name || shot.mapFailures || shot.missed ||
          shot.width !== 1920 || shot.height !== 1080 || shot.lumaRange < 2) {
        throw new Error(file + ' failed frame validation ' + JSON.stringify(shot));
      }
      shots.push({ file, frames: n, includesFirstUse: previous === 0, ...shot });
      console.log(file, shot.width, shot.height, shot.counts.submit, 'submissions');
      previous = frame;
    }
  }
  const curtain = !selected && !quick && (views.includes('Falls sweep') || views.includes('Falls reference'))
    ? checkCurtain(crossing.get('Falls sweep'), crossing.get('Falls reference')) : undefined;
  return { adapters: browser.adapters, cpu, shots, curtain };
}

export async function benchmark(browser, quick = flag('--quick')) {
  const settings = new URLSearchParams({ suite: selected || 'all' });
  if (quick) {
    for (const [k, v] of Object.entries({ frames: 180, runs: 1, warmup: 30, displayFrames: 0 })) settings.set(k, v);
  }
  if (flag('--continuous')) settings.set('continuous', '1');
  const opts = { ...suiteOptions(settings), samples: flag('--samples') };
  const report = await browser.evaluate('window.runWaterSuite(' + JSON.stringify(opts) + ')');
  console.table(report.summary.map(row => ({ ...row, ...row.tiers, tiers: undefined })));
  return report;
}

export async function loadDemo(browser, url, profile = timing) {
  const query = new URLSearchParams(params);
  if (profile) query.set('profile', '1');
  else query.delete('profile');
  await browser.goto(url + 'index.html?' + query,
    'window.app?.advance || document.getElementById("startDetail")?.textContent', 90000);
  const failure = await browser.evaluate('document.getElementById("startDetail")?.textContent || ""');
  if (failure) throw new Error(failure);
  if (profile && /swiftshader|warp|llvmpipe|basic render/i.test(await browser.evaluate('document.getElementById("pGpu").textContent'))) {
    throw new Error('This run requires a hardware WebGPU adapter.');
  }
}

export function validationErrors(logs) {
  return logs.filter(e => !/favicon\.ico/.test(e.text) &&
    (e.type !== 'warning' || /validation error|device lost|uncaptured|invalid (texture|buffer|pipeline)/i.test(e.text)));
}

// Keep the acceptance set independent of the report. An old build can
// otherwise pass by returning a consistent but incomplete set of presets.
export async function verifyWaterMemory(browser, report) {
  const { vram } = report;
  assertWaterVram(vram, await browser.evaluate('Object.keys(window.app.views)'));
  const required = ['reef', 'clear', 'tropical', 'jade', 'toxic green', 'purple', 'rust orange', 'murky brown'];
  if (!required.every(preset => vram.presets?.includes(preset))) throw new Error('Incomplete VRAM preset coverage');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await mkdir(out, { recursive: true });
  const server = await serve({ folders: { '/': resolve('dist') }, coopCoep: true });
  let browser;
  try {
    browser = await openChrome({ width: 1920, height: 1080, dpr: 1, cpu, developerFeatures: timing });
    await loadDemo(browser, server.url);
    const report = await (timing ? benchmark : capture)(browser);
    const file = join(out, timing ? 'benchmark.json' : 'captures.json');
    const errors = validationErrors(browser.logs);
    const failures = [];
    if (errors.length) failures.push('Browser validation failed. Check the report.');
    if (timing) {
      try { await verifyWaterMemory(browser, report); }
      catch (error) { failures.push(error.message); }
    }
    await writeFile(file, JSON.stringify({ ...report, adapters: browser.adapters, logs: browser.logs, valid: !failures.length, failures }, null, 2));
    console.log(file);
    if (failures.length) throw new Error(failures.join('\n'));
  } catch (error) {
    if (browser?.logs.length) console.error(browser.logs.slice(0, 8));
    throw error;
  } finally {
    try { await browser?.close(); } finally { server.close(); }
  }
}
