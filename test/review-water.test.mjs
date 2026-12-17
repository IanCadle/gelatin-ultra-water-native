import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { claimReviewer, queueSuite, runReview, save, takeSuiteRequest } from '../scripts/review-water.mjs';
import { playbackRows, publishReview, reviewRows } from '../scripts/review-page.mjs';
import { checkCurtain, curtainLuma } from '../scripts/verify-water.mjs';

// Stub the Gelatin launcher at its public boundary. Nothing opens a socket.
const server = { url: 'http://127.0.0.1:5173/' };
const html = '<html>fs_ocean</html>';
const views = ['Jet ski chase', 'Beach walk', 'Pier dive', 'Surf run', 'Golden hour', 'Breakers', 'Lagoon',
  'Surf rock', 'Open ocean', 'Aerial', 'Flotsam', 'Underwater', 'Waterfall', 'River'];
const json = async path => JSON.parse(await readFile(path, 'utf8'));

test('waterfall review samples the same patch on both sides and catches a broad flash', () => {
  // Run the actual serialized browser function, including the 1080p crop.
  function sample(value) {
    const rgba = new Uint8Array(150 * 480 * 4).fill(value);
    class OffscreenCanvas {
      constructor(w, h) { assert.deepEqual([w, h], [150, 480]); }
      getContext() { return this; }
      drawImage(bitmap, x, y) { assert.deepEqual([bitmap, x, y], [1, -830, -300]); }
      getImageData() { return { data: rgba }; }
    }
    return runInNewContext('(' + curtainLuma + ')(1)', { OffscreenCanvas });
  }
  const reference = sample(120), close = sample(122);
  close.fill(190, 0, 60);
  assert.deepEqual(checkCurtain(close, reference), { samples: 8000, changed: 60, fraction: .0075 });
  close.fill(90, 0, 2909);
  assert.throws(() => checkCurtain(close, reference), /opacity jump/);
  assert.throws(() => checkCurtain([], reference), /Missing/);
  reference[8] = NaN;
  assert.throws(() => checkCurtain(close, reference), /Invalid/);
});

test('a transient Windows read lock keeps the previous valid report until replacement', async t => {
  const output = await mkdtemp(join(tmpdir(), 'water-review-rename-'));
  t.after(() => rm(output, { recursive: true, force: true }));
  const path = join(output, 'latest.json');
  await save(path, { stage: 'previous' });
  let calls = 0;
  const { rename } = await import('node:fs/promises');
  await save(path, { stage: 'complete' }, async (from, to) => {
    assert.deepEqual(await json(to), { stage: 'previous' });
    if (++calls === 1) throw Object.assign(new Error('read lock'), { code: 'EPERM' });
    return rename(from, to);
  });
  assert.equal(calls, 2);
  assert.deepEqual(await json(path), { stage: 'complete' });
  await assert.rejects(save(path, {}, async () => { throw new Error('disk full'); }), /disk full/);
});

test('static frame review pairs PNGs with full timings for exactly the same build', async t => {
  const output = await mkdtemp(join(tmpdir(), 'water-frames-'));
  t.after(() => rm(output, { recursive: true, force: true }));
  const preview = join(output, 'preview');
  const digest = createHash('sha256').update(html).digest('hex');
  const view = 'Surf rock', file = 'surf-rock-0060.png';
  async function fixture(time, full) {
    const dir = join(output, time + '-' + digest.slice(0, 10));
    await mkdir(dir);
    await writeFile(join(dir, 'status.json'), JSON.stringify({ stage: 'complete', digest, full, images: full ? 0 : 1 }));
    await writeFile(join(dir, 'benchmark.json'), JSON.stringify({
      sampleBudgetMet: full, native1080pSettings: true, valid: true, digest, logs: ['private diagnostic'],
      config: { frames: full ? 2000 : 180, runs: full ? 3 : 1 },
      summary: [{ view, minFps: full ? 245 : 297, worstGpuP99Ms: 4.25 }],
    }));
    return dir;
  }
  await fixture(1700000000001, true);
  assert.equal(await publishReview(output, preview, html), false);
  const dir = await fixture(1700000000002, false);
  const shot = { file, view, elapsed: 1, adapter: 'test</script>', eye: [1, 2, 3],
    width: 1920, height: 1080, quality: { msaa: 4, resolution: 1 } };
  await writeFile(join(dir, 'captures.json'), JSON.stringify({ digest, shots: [shot] }));
  await writeFile(join(dir, file), 'unaltered PNG bytes');
  assert.equal(await publishReview(output, preview, html + ' '), false);
  assert.equal(await publishReview(output, preview, html), true);
  assert.equal(await readFile(join(preview, 'stills', file), 'utf8'), 'unaltered PNG bytes');
  const page = await readFile(join(preview, 'Review.html'), 'utf8');
  assert.doesNotMatch(page, /private diagnostic|test<\/script>/);
  const data = JSON.parse(page.match(/id="data">(.+?)<\/script>/)[1]);
  assert.deepEqual(data.rows, [[view, 245, 4.25]]);
  assert.equal(data.full, true);
  const legacy = openGallery(page, '');
  assert.match(legacy.sample.textContent, /Full suite.*3 × 2000/);
  assert.deepEqual(legacy.body.rows[0].cells.map(c => c.textContent),
    [view, 'Incomplete', 'Incomplete', '245.0', '4.250', '—', '—', '—', '—', '—']);
  assert.equal(data.adapter, shot.adapter);
  assert.equal(data.baseline, undefined);
  const oldDigest = 'a'.repeat(64);
  const id = '1700000000000-' + oldDigest.slice(0, 10);
  const old = join(output, id);
  await mkdir(old);
  await writeFile(join(old, 'status.json'), JSON.stringify({ stage: 'complete', digest: oldDigest, images: 1 }));
  const setPrior = change => writeFile(join(old, 'captures.json'), JSON.stringify({
    digest: oldDigest, shots: [{ ...shot, ...change }],
  }));
  await writeFile(join(old, file), 'previous PNG bytes');
  await assert.rejects(publishReview(output, preview, html, '../' + id), /capture ID/);
  await setPrior({ eye: [1, 2, 4] });
  await assert.rejects(publishReview(output, preview, html, id), /Mismatched comparison/);
  for (const change of [{ elapsed: 2 }, { eye: [1, 2, '3'] }, { eye: [1, 2] }, { eye: [1, 2, null] },
    { quality: { msaa: 1 } }, { width: 960 }, { height: 540 }, { adapter: 'other GPU' }, { view: 'River' }]) {
    await setPrior(change);
    await assert.rejects(publishReview(output, preview, html, id), /Mismatched comparison/);
    await setPrior({ eye: [4, 5, 6], ...change });
    await assert.rejects(publishReview(output, preview, html, id, { skipMoved: true }), /Mismatched comparison/);
  }
  await setPrior({});
  assert.equal(await publishReview(output, preview, html, id), true);
  const compared = await readFile(join(preview, 'Review.html'), 'utf8');
  const comparison = JSON.parse(compared.match(/id="data">(.+?)<\/script>/)[1]);
  assert.equal(comparison.baseline, oldDigest.slice(0, 10));
  assert.deepEqual(comparison.rows, data.rows);
  assert.deepEqual(comparison.pair, { from: id, to: '1700000000002-' + digest.slice(0, 10) });
  await writeFile(join(preview, 'stills', file), 'another build');
  assert.equal(await readFile(join(preview, 'stills', comparison.pair.from, file), 'utf8'), 'previous PNG bytes');
  assert.equal(await readFile(join(preview, 'stills', comparison.pair.to, file), 'utf8'), 'unaltered PNG bytes');
  assert.equal(openGallery(compared, '?compare').frame.src, 'stills/' + comparison.pair.to + '/' + file);
  // A moved camera must hide the old image even if a previous publication
  // left its PNG on disk. The other scene should retain its comparison.
  const second = { ...shot, view: 'River', file: 'river-0060.png' };
  for (const [folder, hash, eye] of [[dir, digest, shot.eye], [old, oldDigest, [1, 2, 4]]]) {
    await writeFile(join(folder, 'status.json'), JSON.stringify({ stage: 'complete', digest: hash, images: 2 }));
    await writeFile(join(folder, 'captures.json'), JSON.stringify({ digest: hash, shots: [{ ...shot, eye }, second] }));
    await writeFile(join(folder, second.file), 'river PNG');
  }
  assert.equal(await publishReview(output, preview, html, id, { skipMoved: true }), true);
  const ui = openGallery(await readFile(join(preview, 'Review.html'), 'utf8'), '?compare');
  assert.equal(ui.compare.hidden, true);
  assert.equal(ui.before.src, undefined);
  ui.next.onclick();
  assert.equal(ui.compare.hidden, false);
  assert.equal(ui.before.src, 'stills/' + id + '/' + second.file);
  await writeFile(join(dir, 'captures.json'), JSON.stringify({ digest, shots: [{ ...shot, eye: [1, null, 4] }, second] }));
  await assert.rejects(publishReview(output, preview, html, id, { skipMoved: true }), /Mismatched comparison/);
  shot.file = '../secret.png';
  await writeFile(join(dir, 'captures.json'), JSON.stringify({ digest, shots: [shot, second] }));
  await assert.rejects(publishReview(output, preview, html), /Invalid review filename/);
});

test('a second launch cannot start a competing review or block a queued benchmark', async t => {
  const output = await mkdtemp(join(tmpdir(), 'water-review-lock-'));
  t.after(() => rm(output, { recursive: true, force: true }));
  const first = await claimReviewer(output);
  try {
    assert.equal(await claimReviewer(output), null);
    await queueSuite(html, output);
    assert.equal(await takeSuiteRequest(html, output), true);
  } finally { first.release(); }
  const next = await claimReviewer(output);
  assert.ok(next);
  next.release();
});

test('a local suite request is consumed once and cannot time a different build', async t => {
  const output = await mkdtemp(join(tmpdir(), 'water-review-queue-'));
  t.after(() => rm(output, { recursive: true, force: true }));
  assert.equal(await takeSuiteRequest(html, output), false);
  await queueSuite(html, output);
  assert.equal(await takeSuiteRequest(html + ' ', output), false);
  await queueSuite(html, output);
  assert.equal(await takeSuiteRequest(html, output), true);
  assert.equal(await takeSuiteRequest(html, output), false);
});

function memoryReport(profile = 'desktop', peakMB = 248) {
  const presets = ['reef', 'clear', 'tropical', 'jade', 'toxic green', 'purple', 'rust orange', 'murky brown'];
  const liveMB = 224, liveBytes = liveMB * 2 ** 20, peakBytes = peakMB * 2 ** 20;
  return {
    profile, liveMB, peakMB, liveBytes, peakBytes, baselineBytes: liveBytes,
    byLabel: [{ label: 'uw-sky-cube', bytes: 67108848 }, { label: 'other', bytes: liveBytes - 67108848 }],
    checks: [...views, ...views].map(view => ({ view, liveBytes, peakBytes })),
    presets, presetChecks: [...presets, ...presets].map(view => ({ view, liveBytes, peakBytes })),
  };
}

async function review(t, { full = false, launchError, badFrame = false, native = true, vram = memoryReport() } = {}) {
  const output = await mkdtemp(join(tmpdir(), 'water-review-test-'));
  t.after(() => rm(output, { recursive: true, force: true }));
  const pages = [], pictures = [];
  let view, options, elapsed, closes = 0;
  async function launch({ width, height, dpr, lockTimeoutMs, gpuLock }) {
    assert.deepEqual([width, height, dpr], [1920, 1080, 1]);
    assert.notEqual(gpuLock, false, 'reviews must share the Gelatin GPU lock');
    assert.equal(lockTimeoutMs, undefined, 'use the engine wait budget');
    if (launchError) throw new Error(launchError);
    return {
      logs: [], adapters: { WebGPU: 'test device' },
      async goto(url) { pages.push(new URL(url)); },
      async close() { closes++; },
      async screenshot(path) {
        pictures.push(basename(path));
        await writeFile(path, 'current PNG');
        return 'cG5n';
      },
      async evaluate(expr) {
        if (expr.includes('startDetail')) return '';
        if (expr.includes('pGpu')) return 'test device';
        if (expr === 'Object.keys(window.app.views)') return views;
        if (expr.includes('installCounters') || expr === 'window.app.advance(0)') return;
        if (expr.startsWith('window.app.setView(')) {
          view = JSON.parse(expr.slice('window.app.setView('.length, -1));
          elapsed = 0;
          return;
        }
        if (expr.includes('createImageBitmap')) return badFrame ? 0 : 90;
        const advance = expr.match(/window\.app\.advance\((\d+)\)/);
        if (advance) {
          const submit = Number(advance[1]);
          elapsed += submit / 60;
          return { width, height, view, elapsed, counts: { submit }, eye: [0, 1, 2],
            adapter: 'test device', quality: { msaa: 4, resolution: 1 } };
        }
        if (expr.startsWith('window.runWaterSuite(')) {
          options = JSON.parse(expr.slice('window.runWaterSuite('.length, -1));
          this.logs.push({ type: 'warning', text: 'Test diagnostic' });
          return {
            vram: vram ?? undefined,
            native1080pSettings: native, sampleBudgetMet: options.frames >= 2000,
            beachPlayback: { seconds: 20, displayIntervalMs: { count: 1200, p50: 16.67 }, displayLateFrames: 0,
              lateArrivals: 1, arrivalMs: { max: 27.88, p99: 17.6 }, cpuOver5Ms: 0, missed: 0 },
            config: options, summary: views.map(view => ({ view, tiers: {}, minFps: 260, worstGpuP99Ms: 4 })),
          };
        }
        throw new Error('Unexpected evaluation ' + expr.slice(0, 80));
      },
    };
  }
  const ok = await runReview({ server, html, output, full, launch });
  const latest = await json(join(output, 'latest.json'));
  const dir = join(output, latest.id);
  assert.deepEqual(await json(join(dir, 'status.json')), latest);
  assert.equal(latest.digest, createHash('sha256').update(html).digest('hex'));
  assert.equal(closes, launchError ? 0 : 1);
  return { ok, latest, options, pictures, pages, dir, output };
}

test('launch failures persist diagnostic status without any captures or timing', async t => {
  const { ok, latest, dir } = await review(t, { launchError: 'Chrome did not start' });
  assert.equal(ok, false);
  assert.equal(latest.stage, 'failed');
  assert.equal(latest.error, 'Chrome did not start');
  assert.deepEqual(await readdir(dir), ['status.json']);
});

test('a blank render stops the quick review before benchmarking and closes the session', async t => {
  const { ok, latest, pages, options } = await review(t, { badFrame: true });
  assert.equal(ok, false);
  assert.match(latest.error, /failed frame validation/);
  assert.equal(pages.length, 1);
  assert.equal(options, undefined);
});

test('quick review captures selected frames then benchmarks a clean page of the same build', async t => {
  const { ok, latest, options, pictures, pages, dir } = await review(t);
  assert.equal(ok, true, latest.error);
  assert.equal(latest.stage, 'complete');
  assert.equal(latest.images, 24);
  assert.equal(latest.views, 14);
  assert.equal(latest.sampleBudgetMet, false);
  assert.deepEqual(pages.map(p => p.searchParams.has('profile')), [false, true]);
  assert.deepEqual([options.frames, options.warmup, options.runs, options.displayFrames], [180, 30, 1, 0]);
  const captures = await json(join(dir, 'captures.json'));
  const report = await json(join(dir, 'benchmark.json'));
  assert.equal(report.valid, true);
  assert.deepEqual(report.vram, memoryReport());
  assert.equal(latest.liveMB, report.vram.liveMB);
  assert.equal(latest.peakMB, report.vram.peakMB);
  assert.equal(report.digest, latest.digest);
  assert.equal(captures.digest, latest.digest);
  assert.deepEqual(captures.shots.map(s => s.file), pictures);
  assert.deepEqual(captures.shots.slice(0, 3).map(s => s.frames), [72, 263, 210]);
  assert.deepEqual(captures.shots.filter(s => s.view === 'Beach walk').map(s => s.frames), [70, 270, 680]);
  assert.deepEqual(pictures.slice(-2), ['waterfall-0060.png', 'river-0060.png']);
  assert.deepEqual(captures.shots.slice(-2).map(s => s.frames), [60, 60]);
});

// Exercise the published controls without loading a browser or the WebGPU demo.
function openGallery(page, search) {
  const elements = {};
  const element = () => ({
    setAttribute(key, value) { this[key] = String(value); },
    removeAttribute(key) { delete this[key]; },
    append(child) { this.firstChild ??= child; },
    add() {},
    rows: [],
    insertRow() {
      const row = { cells: [], insertCell() {
        const cell = {};
        this.cells.push(cell);
        return cell;
      }, classList: { toggle() {} } };
      this.rows.push(row);
      return row;
    },
  });
  const document = { getElementById: id => elements[id] ??= element(), createElement: element };
  document.getElementById('data').textContent = page.match(/id="data">(.+?)<\/script>/)[1];
  runInNewContext(page.match(/<script type="module">([\s\S]+?)<\/script>/)[1], {
    document, location: { search }, URLSearchParams, Image: class {}, Option: class {},
  });
  return elements;
}

test('the gallery keeps idle gaps separate and never infers punctual callbacks from timestamps', () => {
  const ok = { displayIntervalMs: { count: 120 }, arrivalMs: { count: 120, max: 17 }, displayLateFrames: 0, lateArrivals: 0 };
  const late = { ...ok, arrivalMs: { count: 120, max: 33 }, lateArrivals: 1 };
  const report = { config: { displayFrames: 120 }, results: [ok, late], beachPlayback: ok, tourPlayback: ok, idleControl: late };
  assert.deepEqual(playbackRows(report), [
    ['Short checks', 240, 0, 1, 33], ['Beach walk', 120, 0, 0, 17], ['Tour', 120, 0, 0, 17], ['Idle', 120, 0, 1, 33],
  ]);
  report.results[1] = { ...late, arrivalMs: { count: 119, max: 33 } };
  assert.deepEqual(playbackRows(report)[0], ['Short checks', 240, 0, null, null]);
});

test('gallery separates the 200 floor and 250 goal from spikes and incomplete readbacks', async () => {
  const baseline = { minFps: 250, worstGpuP99Ms: 4, worstGpuMaxMs: 4, gpuOver4Ms: 0, missingGpuFrames: 0, target250: 'pass' };
  const summary = [
    { ...baseline, view: 'Jet ski chase' },
    { ...baseline, view: 'Beach walk', worstGpuMaxMs: 4.145, gpuOver4Ms: 2 },
    { ...baseline, view: 'Pier dive', minFps: 249.99, target250: 'fail' },
    { ...baseline, view: 'Aerial', worstGpuP99Ms: null, missingGpuFrames: 1, target250: 'unknown' },
    { ...baseline, view: 'River', target250: 'unknown' },
    { view: 'Legacy', minFps: 260, worstGpuP99Ms: 3.985 },
    { ...baseline, view: 'Rapids', minFps: 200, worstGpuP99Ms: 5, worstGpuMaxMs: 5.0003,
      gpuOver4Ms: 100, gpuOver5Ms: 2, floor200: 'pass', target250: 'fail' },
    { ...baseline, view: 'Below', minFps: 199.999, worstGpuP99Ms: 5.0001, worstGpuMaxMs: 5.23,
      gpuOver4Ms: 200, gpuOver5Ms: 100, floor200: 'fail', target250: 'fail' },
    { ...baseline, view: 'Partial', floor200: 'pass', gpuOver5Ms: 0 },
  ];
  const results = summary.flatMap(({ view, minFps, worstGpuP99Ms, worstGpuMaxMs }) => [1, 2, 3].map(run => ({
    view, run, fps: minFps, frames: 2000,
    gpuMs: { max: worstGpuMaxMs ?? 4.601, count: view === 'Partial' ? 1999 : 2000, p99: worstGpuP99Ms },
    missingGpuFrames: 0, readback: { missed: view === 'River' ? run : 0, mapFailures: 0 },
  })));
  const rows = reviewRows({ summary, results, config: { runs: 3, frames: 2000 } });
  const template = await readFile(new URL('../scripts/review-page.html', import.meta.url), 'utf8');
  const shots = [{ view: 'Jet ski chase', file: 'jet-ski-chase-0072.png', elapsed: 1.2 }];
  const page = template.replace('/*DATA*/', JSON.stringify({ rows, shots, runs: 3, frames: 2000, full: true }));
  const ui = openGallery(page, '');
  assert.equal(ui.coverage.textContent, '5 of 9 meet 200 FPS (1 with spikes)  ·  2 of 9 meet 250 FPS');
  const values = i => ui.body.rows[i].cells.map(c => c.textContent);
  assert.deepEqual(values(0), ['Jet ski chase', 'Pass', 'Pass', '250.0', '4.000', '4.000', '—', '0', '0', '0']);
  assert.deepEqual(values(1), ['Beach walk', 'Pass', 'Pass with spikes', '250.0', '4.000', '4.145', '—', '2', '0', '0']);
  assert.deepEqual(values(2).slice(1, 4), ['Pass', 'Below', '<250']);
  assert.deepEqual(values(3), ['Aerial', 'Incomplete', 'Incomplete', '250.0', '—', '4.000', '—', '0', '1', '0']);
  assert.deepEqual(values(4), ['River', 'Incomplete', 'Incomplete', '250.0', '4.000', '4.000', '—', '0', '0', '6']);
  assert.deepEqual(values(5), ['Legacy', 'Pass', 'Incomplete', '260.0', '3.985', '4.601', '—', '—', '0', '0']);
  assert.deepEqual(values(6), ['Rapids', 'Pass with spikes', 'Below', '200.0', '5.000', '>5.000', '2', '100', '0', '0']);
  assert.deepEqual(values(7), ['Below', 'Below', 'Below', '<200', '>5.000', '5.230', '100', '200', '0', '0']);
  assert.deepEqual(values(8).slice(1, 3), ['Incomplete', 'Incomplete']);
  const quick = openGallery(page.replace('"full":true', '"full":false'), '');
  assert.match(quick.sample.textContent, /Quick check/);
  assert.match(quick.coverage.textContent, /^Preliminary/);
});

test('new scenes remain viewable beside an older 12-scene baseline and retain the comparison preference', async t => {
  const { dir, output } = await review(t);
  const preview = join(output, 'preview');
  const digest = 'b'.repeat(64), id = '1700000000000-' + digest.slice(0, 10);
  const prior = join(output, id);
  await mkdir(prior);
  const { shots } = await json(join(dir, 'captures.json'));
  const original = shots.filter(s => views.slice(0, 12).includes(s.view));
  await writeFile(join(prior, 'status.json'), JSON.stringify({ stage: 'complete', digest, images: original.length }));
  await writeFile(join(prior, 'captures.json'), JSON.stringify({ digest, shots: original }));
  // A missing PNG, even if its metadata survived, must never show a stale before image.
  for (const { file } of original.slice(0, -1)) await writeFile(join(prior, file), 'baseline PNG');
  assert.equal(await publishReview(output, preview, html, id), true);
  const page = await readFile(join(preview, 'Review.html'), 'utf8');
  const data = JSON.parse(page.match(/id="data">(.+?)<\/script>/)[1]);
  assert.equal(data.rows.length, 14);
  assert.deepEqual(data.shots.filter(s => !s.comparable).map(s => s.view), ['Underwater', 'Waterfall', 'River']);
  assert.equal((await readdir(join(preview, 'stills', id))).length, original.length - 1);
  const ui = openGallery(page, '?compare&view=Waterfall');
  assert.match(ui.sample.textContent, /Quick check.*preliminary.*1 × 180/);
  assert.equal(ui.memory.hidden, false);
  assert.equal(ui.playback.hidden, false);
  assert.equal(ui.clocks.rows[0].cells[0].textContent, 'Beach walk');
  assert.equal(ui.clocks.rows[0].cells[3].textContent, '—');
  assert.match(ui.pace.textContent, /1200 intervals.*Incomplete timing/);
  const timing = rows => openGallery(page.replace(JSON.stringify(data.playback.rows), JSON.stringify(rows)), '').pace;
  const clean = ['Beach walk', 4561, 0, 0, 17];
  assert.match(timing([clean]).textContent, /No late timestamps or callbacks recorded/);
  const late = timing([['Short checks', 120, 1, 0, 20], clean, ['Tour', 6600, 0, 1, 58], ['Idle', 4561, 1, 0, 18]]);
  assert.match(late.textContent, /Late in Short checks, Tour, Idle/);
  assert.equal(late.className, 'late');
  assert.match(ui.arrival.textContent, /60 Hz.*17.60 ms.*27.88 ms/);
  assert.match(ui.allocation.textContent, /224.0 MiB live.*248.0 MiB peak.*512 MiB budget/);
  assert.match(ui.growth.textContent, /28 scene switches/);
  assert.equal(ui.labels.rows.length, 2);
  assert.equal(ui.scene.value, 'Waterfall');
  assert.equal(ui.compare.hidden, true);
  assert.equal(ui.wipe.hidden, true);
  assert.equal(ui.live.href, 'Ultra-Water.html?view=Waterfall');
  ui.next.onclick();
  assert.equal(ui.scene.value, 'River');
  assert.equal(ui.before.src, undefined);
  ui.next.onclick();
  assert.equal(ui.scene.value, 'Jet ski chase');
  assert.equal(ui.compare.hidden, false);
  assert.equal(ui.wipe.hidden, false);
  assert.equal(ui.before.src, 'stills/' + id + '/' + shots[0].file);
  ui.prev.onclick();
  assert.equal(ui.compare.hidden, true);
  assert.equal(ui.wipe.hidden, true);
  assert.equal(ui.before.src, undefined);
  assert.equal(ui.photo.tabIndex, 0);
  assert.ok(!ui.quality.textContent.includes(data.baseline));
  ui.next.onclick();
  assert.equal(ui.wipe.hidden, false);
  ui.compare.onclick();
  ui.prev.onclick();
  ui.next.onclick();
  assert.equal(ui.compare.hidden, false);
  assert.equal(ui.wipe.hidden, true);
  ui.compare.onclick();
  ui.before.onerror();
  assert.equal(ui.wipe.hidden, true);
  assert.equal(ui.compare.hidden, true);
  ui.next.onclick();
  assert.equal(ui.wipe.hidden, false);
  assert.ok(ui.before.src.endsWith(shots[1].file));
});

test('full review uses the complete benchmark budget without capture instrumentation', async t => {
  const { ok, latest, options, pictures, pages, dir } = await review(t, { full: true });
  assert.equal(ok, true, latest.error);
  assert.deepEqual(pictures, []);
  assert.deepEqual(pages.map(p => p.searchParams.has('profile')), [true]);
  assert.deepEqual([options.frames, options.warmup, options.runs, options.displayFrames], [2000, 300, 3, 120]);
  assert.equal(latest.stage, 'complete');
  assert.equal(latest.sampleBudgetMet, true);
  assert.equal(latest.views, views.length);
  assert.equal(latest.liveMB, 224);
  assert.equal(latest.peakMB, 248);
  assert.deepEqual((await readdir(dir)).sort(), ['benchmark.json', 'status.json']);
});

test('a full benchmark at reduced quality fails the native acceptance check', async t => {
  const { ok, latest, dir } = await review(t, { full: true, native: false });
  assert.equal(ok, false);
  assert.equal(latest.stage, 'failed');
  assert.match(latest.error, /native 1080p/);
  assert.equal((await json(join(dir, 'benchmark.json'))).valid, false);
});

const growth = memoryReport();
growth.checks[views.length + 1].liveBytes += 4096;
const truncated = memoryReport();
truncated.checks = truncated.checks.filter(check => check.view !== 'River');
const presetGrowth = memoryReport();
presetGrowth.presets = ['jade'];
presetGrowth.presetChecks = [0, 1].map(delta => ({
  view: 'jade', liveBytes: presetGrowth.liveBytes + delta, peakBytes: presetGrowth.peakBytes,
}));
for (const [reason, vram, full, message] of [
  ['missing memory ledger', null, false, /VRAM ledger/],
  ['desktop peak above 512 MiB', memoryReport('desktop', 513), true, /exceeds 512 MiB/],
  ['mobile peak above 256 MiB', memoryReport('mobile', 257), true, /exceeds 256 MiB/],
  ['live allocation growth during the second scene cycle', growth, true, /growth.*Beach walk/],
  ['incomplete coverage despite two matching cycles', truncated, true, /Incomplete VRAM/],
  ['missing preset measurements', { ...memoryReport(), presets: [], presetChecks: [] }, true, /Incomplete VRAM preset/],
  ['growth after a colour change', presetGrowth, true, /growth.*jade/],
]) {
  test('review retains a failed benchmark for ' + reason, async t => {
    const { ok, latest, dir } = await review(t, { full, vram });
    assert.equal(ok, false);
    assert.equal(latest.stage, 'failed');
    const report = await json(join(dir, 'benchmark.json'));
    assert.equal(report.valid, false);
    assert.equal(report.native1080pSettings, true);
    assert.equal(report.sampleBudgetMet, full);
    assert.equal(report.digest, latest.digest);
    assert.deepEqual(report.vram, vram ?? undefined);
    assert.deepEqual(report.logs, [{ type: 'warning', text: 'Test diagnostic' }]);
    assert.deepEqual(report.adapters, { WebGPU: 'test device' });
    assert.equal(report.summary.length, views.length);
    assert.deepEqual(report.failures, [latest.error]);
    assert.match(latest.error, message);
  });
}
