// A local render check for the packaged demo. Only the HTML is watched.
// No shell commands, user browser profile, screen capture or inbound control API.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';
import { acquireGpuLock, flag, openChrome, serve, sleep } from '@gelatin/engine/testing';
import { capture, benchmark, loadDemo, validationErrors, verifyWaterMemory } from './verify-water.mjs';
import { publishReview } from './review-page.mjs';

const preview = resolve('preview/Ultra-Water.html');
const root = resolve('.vite/water-review');
const shots = {
  'Jet ski chase': [72, 335, 545],
  'Beach walk': [70, 340, 1020],
  'Pier dive': [30, 310, 534],
  'Surf run': [95, 405],
  'Surf rock': [60, 123, 192, 257],
};

// Windows can hold a read handle briefly while another process inspects the
// status. Keep the replacement atomic so the reader never sees partial JSON.
export async function save(path, data, replace = rename) {
  await writeFile(path + '.tmp', JSON.stringify(data, null, 2));
  for (let i = 0; ; i++) {
    try { return await replace(path + '.tmp', path); }
    catch (error) {
      if (i >= 8 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
      await sleep(Math.min(30 * 2 ** i, 500));
    }
  }
}

// Keep one immutable page for both captures and timings, even if rebuilt mid-run.
export async function runReview({ server, html, output = root, full = false, launch = openChrome }) {
  const digest = createHash('sha256').update(html).digest('hex');
  const id = Date.now() + '-' + digest.slice(0, 10);
  const directory = join(output, id);
  await mkdir(directory, { recursive: true });
  const info = { id, digest, url: server.url, full, started: new Date().toISOString() };
  async function status(stage, details = {}) {
    Object.assign(info, details, { stage, updated: new Date().toISOString() });
    await save(join(directory, 'status.json'), info);
    // The immutable run folder is authoritative. A locked convenience
    // pointer must never terminate the watcher or discard a valid run.
    try { await save(join(output, 'latest.json'), info); }
    catch (error) { console.warn('Cannot update latest.json', error.message); }
    console.log(stage, id);
  }
  let browser;
  try {
    await status('starting');
    // Use Gelatin's shared wait budget. A run of short engine tests
    // can keep reacquiring the GPU for longer than two minutes.
    browser = await launch({ width: 1920, height: 1080, dpr: 1, developerFeatures: true,
      lockLabel: 'Ultra Water review' });
    if (!full) {
      await status('capturing');
      await loadDemo(browser, server.url, false);
      const result = await capture(browser, { directory, targetsByView: shots });
      await save(join(directory, 'captures.json'), { ...result, digest, logs: browser.logs });
      if (validationErrors(browser.logs).length) throw new Error('WebGPU validation failed during capture');
      await status('captured', { images: result.shots.length });
    }
    // Fresh page removes all capture instrumentation before measuring.
    await status(full ? 'full suite' : 'quick check');
    await loadDemo(browser, server.url, true);
    const report = await benchmark(browser, !full);
    // Save the full measurements even on failure. The gallery must never
    // present a failed memory or quality check as a valid benchmark.
    const failures = [];
    if (validationErrors(browser.logs).length) failures.push('WebGPU validation failed during benchmarking');
    if (!report.native1080pSettings) failures.push('Expected native 1080p, 4x MSAA and half-resolution reflections');
    // Memory coverage includes all scenes even if --view timed a subset.
    try { await verifyWaterMemory(browser, report); }
    catch (error) { failures.push(String(error.message ?? error)); }
    await save(join(directory, 'benchmark.json'), {
      ...report, digest, adapters: browser.adapters, logs: browser.logs, valid: failures.length === 0, failures,
    });
    if (failures.length) throw new Error(failures.join('\n'));
    const { liveMB, peakMB } = report.vram;
    await status('complete', { views: report.summary.length, sampleBudgetMet: report.sampleBudgetMet, liveMB, peakMB });
    return true;
  } catch (error) {
    await status('failed', { error: String(error.message).slice(0, 1600), logs: browser?.logs.slice(-10) ?? [] });
    console.error(info.error);
    return false;
  } finally {
    await browser?.close();
  }
}

export async function readBuild(path = preview) {
  const html = await readFile(path, 'utf8');
  if (!html.trimEnd().endsWith('</html>') || !html.includes('fs_ocean')) throw new Error('Incomplete Ultra Water preview');
  return html;
}

// One fixed, local action for the already-running watcher. Bind it to the
// packaged page so edits never silently change the build under test.
export async function queueSuite(html, output = root) {
  await mkdir(output, { recursive: true });
  const digest = createHash('sha256').update(html).digest('hex');
  await save(join(output, 'suite-request.json'), { digest });
  return digest;
}

export async function takeSuiteRequest(html, output = root) {
  const path = join(output, 'suite-request.json');
  const claimed = join(output, 'last-suite-request.json');
  try { await rename(path, claimed); }
  catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
  const request = await readFile(claimed, 'utf8');
  const digest = createHash('sha256').update(html).digest('hex');
  if (request !== JSON.stringify({ digest }, null, 2)) {
    console.warn('Skipped a stale or invalid benchmark request.');
    return false;
  }
  return true;
}

async function servePreview(pages) {
  const settings = { pages, folders: { '/': resolve('preview') }, coopCoep: true };
  try { return await serve({ ...settings, port: 5173 }); }
  catch (e) {
    if (e.code !== 'EADDRINUSE') throw e;
    console.warn('Port 5173 is in use. Using a free local port.');
    return serve(settings);
  }
}

// This is a project-local instance lock. The engine's shared GPU lock is
// independent and is only held while a browser is actually measuring.
export async function claimReviewer(output = root) {
  try {
    return await acquireGpuLock({
      lockPath: join(output, 'reviewer.lock'), label: 'Ultra Water reviewer',
      timeoutMs: 0, staleMs: Infinity, // keep an idle but live watcher overnight
    });
  } catch (error) {
    if (!error.message.startsWith('Timed out after 0 ms waiting for GPU lock')) throw error;
    return null;
  }
}

async function start() {
  if (flag('--page')) {
    const baseline = process.argv.find(arg => arg.startsWith('--compare='))?.slice('--compare='.length);
    if (!await publishReview(root, resolve('preview'), await readBuild(), baseline, { skipMoved: flag('--skip-moved') })) {
      throw new Error('Finish a quick review of this build first.');
    }
    console.log('Updated preview/Review.html');
    return;
  }
  if (flag('--queue-suite')) {
    const digest = await queueSuite(await readBuild());
    console.log('Requested the full benchmark from the local review watcher for', digest);
    return;
  }
  const lock = await claimReviewer();
  if (!lock) {
    const info = await readFile(join(root, 'latest.json'), 'utf8').then(JSON.parse).catch(() => null);
    console.warn('Ultra Water review is already running. Use the original console.');
    if (info?.url) console.warn('Last preview address', info.url);
    if (flag('--suite')) console.warn('Use --queue-suite to request a benchmark from the watcher.');
    process.exitCode = 2;
    return;
  }
  try { await reviewLoop(); }
  finally { lock.release(); }
}

async function reviewLoop() {
  const once = flag('--once') || flag('--suite');
  const pages = Object.create(null);
  let html;
  try { html = await readBuild(); }
  catch (e) {
    if (e.code !== 'ENOENT') throw e;
    const { buildStandalone } = await import('./standalone.mjs');
    html = await buildStandalone();
    await mkdir('preview', { recursive: true });
    await writeFile(preview, html);
  }
  pages['/'] = pages['/index.html'] = html;
  const server = await servePreview(pages);
  console.log('Local preview', server.url, '\nRender files', root);
  let rerun = true, full = flag('--suite'), quit = false, stamp;
  const input = once ? null : createInterface({ input: process.stdin, output: process.stdout });
  if (input) {
    console.log('Watching preview/Ultra-Water.html. Enter R to repeat, B for a full benchmark, Q to stop.');
    input.on('line', line => {
      const key = line.trim().toUpperCase();
      if (key === 'Q') quit = true;
      if (key === 'B') full = true;
      if (key === 'R') rerun = true;
    });
  }
  try {
    do {
      const current = await stat(preview).catch(() => null);
      const queued = !once && await stat(join(root, 'suite-request.json')).catch(() => null);
      if (current && (current.mtimeMs !== stamp || rerun || full || queued)) {
        const updated = await readBuild().catch(() => null);
        if (updated && queued && await takeSuiteRequest(updated)) full = true;
        if (updated && (updated !== html || rerun || full)) {
          html = pages['/'] = pages['/index.html'] = updated;
          const measure = full;
          rerun = full = false;
          const ok = await runReview({ server, html, full: measure }).catch(error => {
            console.error('Unable to save review', error.message);
            return false;
          });
          if (ok) {
            try {
              if (await publishReview(root, resolve('preview'), html)) console.log('Frame review', server.url + 'Review.html');
            } catch (error) {
              console.warn('Unable to publish the local frame review.', error.message);
            }
          }
          if (once && !ok) process.exitCode = 1;
          if (!once && !quit) console.log('Listening for the next build. R / B / Q and Enter.');
        }
        if (updated) stamp = current.mtimeMs;
      }
      if (!once && !quit) await sleep(850);
    } while (!once && !quit);
  } finally {
    input?.close();
    server.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await start();
}
