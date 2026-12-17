import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareReplay } from '../scripts/compare-replay.mjs';
import { presets } from '../scripts/verify-pacing.mjs';
import { compareTourCuts, replaySample } from '../scripts/replay-sample.mjs';

test('tour comparison reads the cut before yielding, includes the wrap, and detects a failed staged bake', async t => {
  let pixels;
  globalThis.OffscreenCanvas = class {
    getContext() {
      return { drawImage() {}, getImageData: () => ({ data: pixels.slice() }) };
    }
  };
  t.after(() => { delete globalThis.OffscreenCanvas; });
  const tour = [['Beach walk', 1], ['River', 1]];
  async function run({ skip = false, synced = true } = {}) {
    let shot = 0, frames = 0, copies = 0;
    return compareTourCuts({ width: 2, height: 1 }, tour, {
      view: () => tour[shot][0], copies: () => copies, synchronized: () => synced,
      fence() {}, restart(name) { assert.equal(name, tour[shot][0]); },
      async renderFrame(dt) {
        if (dt && ++frames === 24) {
          frames = 0;
          shot = 1 - shot;
          if (!skip) copies++;
        }
        pixels = [0, 1, 2, 255, 7, 8, 9 + (dt ? shot : 0), 255];
        await Promise.resolve();
        pixels = [];
      },
    });
  }
  assert.deepEqual(await run(), [
    { view: 'River', frames: 24, changed: 1, peak: 1 },
    { view: 'Beach walk', frames: 24, changed: 0, peak: 0 },
  ]);
  await assert.rejects(run({ skip: true }), /Incomplete/);
  await assert.rejects(run({ synced: false }), /desynchronised/);
});

const approved = '1797521000000-aaaaaaaaaa', candidate = '1797522000000-bbbbbbbbbb';
const hash = n => n.toString(16).padStart(64, '0');
function shot(view, frames, samples) {
  const end = samples.at(-1);
  return {
    file: view.toLowerCase().replaceAll(' ', '-') + '-' + String(end).padStart(4, '0') + '.png',
    view, elapsed: end / 60, frames, width: 1920, height: 1080, eye: [0, 1, 2], forward: [0, 0, -1],
    quality: { resolution: 1, msaa: 4 }, adapter: 'test GPU', missed: 0, mapFailures: 0, lumaRange: 180,
    replay: samples.map(frame => ({ frame, sha256: hash(frame) })),
  };
}

async function fixture(t, { sweep = false, dive = false } = {}) {
  const cwd = await mkdtemp(join(tmpdir(), 'water-replay-'));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const root = join(cwd, '.vite/water-review');
  async function save(id, edit = () => {}) {
    const dir = join(root, id), digest = id.slice(14).repeat(7).slice(0, 64);
    const shots = [shot('Beach walk', 25, [12, 24, 25]), shot('Beach walk', 23, [36, 48]), shot('River', 60, [30, 60])];
    const status = { id, digest, stage: 'complete', images: shots.length, views: 2 };
    const benchmark = { digest, valid: true, native1080pSettings: true, sampleBudgetMet: false,
      summary: ['Beach walk', 'River'].map(view => ({ view, minFps: 230, worstGpuP99Ms: 4, gpuOver5Ms: 0, missingGpuFrames: 0 })),
      results: [{ readback: { missed: 0 } }, { readback: { missed: 0 } }] };
    if (sweep) {
      const frames = Array.from({ length: 300 }, (_, i) => i + 1)
        .filter(f => f % 5 === 0 || Math.abs(f - 60) <= 4 || Math.abs(f - 210) <= 4);
      shots[2] = shot('Falls sweep', 60, frames.filter(f => f <= 60));
      shots[2].loopReplay = frames.map(frame => ({ frame, sha256: hash(frame) }));
      benchmark.summary[1].view = 'Falls sweep';
    }
    if (dive) {
      shots[2] = shot('Pier dive', 30, [12, 24, 30]);
      shots[2].loopReplay = Array.from({ length: 1080 }, (_, i) => i + 1)
        .filter(f => replaySample('Pier dive', f)).map(frame => ({ frame, sha256: hash(frame) }));
      benchmark.summary[1].view = 'Pier dive';
    }
    edit(shots, status, benchmark);
    await mkdir(dir, { recursive: true });
    for (const [name, data] of Object.entries({ status, captures: { digest, shots }, benchmark })) {
      await writeFile(join(dir, name + '.json'), JSON.stringify(data));
    }
    for (const s of shots) await writeFile(join(dir, s.file), 'still');
  }
  await save(approved);
  const compare = () => compareReplay(root, approved, candidate);
  return { cwd, root, compare, save: edit => save(candidate, edit) };
}

test('strict replay rejects a changed pixel, missing cut or wrong order in staged tour comparisons', async t => {
  const { save, compare } = await fixture(t);
  const stage = edit => save((shots, status, report) => {
    const timed = [...presets, presets[0]].map(view => ({ view }));
    report.pacingCheck = { tour: true, tourScenes: 15 };
    report.tourPlayback = { cuts: timed };
    const cuts = timed.slice(1).map(({ view }) => ({ view, frames: 160, changed: 0, peak: 0 }));
    shots[0].tourCuts = cuts;
    edit(cuts, timed, shots[0]);
  });
  await stage(() => {});
  assert.equal((await compare()).changed, 0);
  await stage(c => { c[2].changed = c[2].peak = 1; });
  await assert.rejects(compare, /Tour cut differs/);
  await stage(c => c.pop());
  await assert.rejects(compare, /Incomplete tour/);
  await stage(c => c.reverse());
  await assert.rejects(compare, /Incomplete tour/);
  await stage((cuts, timed) => { cuts[2].view = timed[3].view = 'Waterfall'; });
  await assert.rejects(compare, /Incomplete tour/);
  await stage((cuts, timed, shot) => { delete shot.tourCuts; });
  await assert.rejects(compare, /Incomplete tour/);
});

test('archived ten-cut comparisons retain their original route', async t => {
  const { save, compare } = await fixture(t);
  await save((shots, status, report) => {
    report.config = { views: ['Jet ski chase', 'Beach walk', 'Pier dive', 'Surf run', 'Golden hour', 'Breakers',
      'Lagoon', 'Surf rock', 'Open ocean', 'Aerial', 'Flotsam', 'Underwater', 'Waterfall', 'River', 'Headwaters'] };
    const cuts = ['Jet ski chase', 'Beach walk', 'Pier dive', 'Underwater', 'Waterfall', 'Headwaters',
      'River', 'Surf run', 'Aerial', 'Golden hour', 'Jet ski chase'].map(view => ({ view }));
    report.tourPlayback = { cuts };
    shots[0].tourCuts = cuts.slice(1).map(({ view }) => ({ view, frames: 160, changed: 0, peak: 0 }));
  });
  assert.equal((await compare()).changed, 0);
});

test('the 300-frame waterfall loop catches a changed return crossing after the frame 60 still', async t => {
  const { save, compare } = await fixture(t, { sweep: true });
  await save();
  const baseline = await compare();
  assert.equal(baseline.samples, 5 + 16 + 76);
  assert.equal(baseline.changed, 0);
  await save(s => { s[2].loopReplay.find(r => r.frame === 211).sha256 = hash(999); });
  const result = await compare();
  assert.equal(result.changed, 1);
  assert.deepEqual(result.first, ['Falls sweep frame 211']);
});

test('the waterfall loop must be complete, moving and attached to Falls sweep frame 60', async t => {
  const { save, compare } = await fixture(t, { sweep: true });
  for (const change of [
    s => { delete s[2].loopReplay; },
    s => { s[0].loopReplay = []; },
    (s, status) => { s.push({ ...shot('Falls sweep', 1, [61]), loopReplay: s[2].loopReplay }); status.images++; },
    s => { s[2].loopReplay[0].sha256 = [hash(5)]; },
    s => { s[2].loopReplay[0].sha256 = 'F'.repeat(64); },
    s => s[2].loopReplay.pop(),
    s => s[2].loopReplay.push({ frame: 305, sha256: hash(305) }),
    s => s[2].loopReplay.splice(40, 1),
    s => s[2].loopReplay.forEach(r => { if (r.frame > 150) r.sha256 = hash(1); }),
  ]) {
    await save(change);
    await assert.rejects(compare, /waterfall pan|unexpected loop replay/i);
  }
});

test('Pier dive frame 30 includes both dives and identifies changes through the second resurfacing', async t => {
  const { save, compare } = await fixture(t, { dive: true });
  await save();
  const baseline = await compare();
  assert.equal(baseline.samples, 5 + 3 + 206);
  assert.equal(baseline.changed, 0);
  for (const frame of [252, 432, 444, 456, 645, 939, 1080]) {
    await save(s => { s[2].loopReplay.find(r => r.frame === frame).sha256 = hash(9999); });
    const result = await compare();
    assert.equal(result.changed, 1);
    assert.deepEqual(result.first, ['Pier dive frame ' + frame]);
  }
});

test('Pier dive requires exactly the scheduled 1080-frame loop at the frame 30 still', async t => {
  const { save, compare } = await fixture(t, { dive: true });
  for (const change of [
    s => { delete s[2].loopReplay; },
    s => { s[2] = shot('Pier dive', 36, [12, 24, 36]); },
    s => { s[2] = { ...shot('Pier dive', 36, [12, 24, 36]), loopReplay: s[2].loopReplay }; },
    s => { s[2].loopReplay = s[2].loopReplay.filter(r => r.frame !== 443); },
    s => { s[2].loopReplay.find(r => r.frame === 939).frame++; },
    s => s[2].loopReplay.pop(),
    s => s[2].loopReplay.push({ frame: 1092, sha256: hash(1092) }),
    s => s[2].loopReplay.forEach(r => { if (r.frame > 540) r.sha256 = hash(1); }),
  ]) {
    await save(change);
    await assert.rejects(compare, /Pier dive loop|unexpected loop replay/i);
  }
});

test('absolute replay samples include off-cycle endpoints and compare independently of timing variability', async t => {
  const { save, compare } = await fixture(t);
  await save((shots, status, report) => {
    shots.reverse();
    report.sampleBudgetMet = true;
    Object.assign(report.summary[1], { minFps: 177, worstGpuP99Ms: 6, gpuOver5Ms: 14 });
    report.results[1] = { view: 'River', gpuMs: { max: 7.1 }, readback: { missed: 2 }, displayIntervalMs: {}, displayLateFrames: 3 };
  });
  const result = await compare();
  assert.equal(result.shots, 3);
  assert.equal(result.samples, 7);
  assert.equal(result.changed, 0);
  assert.match(result.approved, /quick.*late display frames n\/a/);
  assert.match(result.candidate, /longest GPU frame River 7\.100 ms/);
  assert.match(result.candidate, /full.*River 177.*River 6\.000.*>5 ms 14.*missed water reads 2.*late display frames 3/);
});

test('timing lists late tour and idle intervals even after a clean Beach walk', async t => {
  const { save, compare } = await fixture(t);
  await save((shots, status, report) => {
    report.beachPlayback = { displayLateFrames: 0, lateArrivals: 0, missed: 0 };
    report.tourPlayback = { displayLateFrames: 2, lateArrivals: 1, missed: 0 };
    report.idleControl = { displayLateFrames: 0, lateArrivals: 1, missed: 0 };
  });
  assert.match((await compare()).candidate, /Beach walk late frames 0.*Tour late frames 2, late arrivals 1.*Idle late frames 0, late arrivals 1/);
});

test('CLI flags a changed intermediate frame even when all named stills match', async t => {
  const { cwd, save } = await fixture(t);
  await save(shots => { shots[1].replay[0].sha256 = hash(999); });
  const cli = fileURLToPath(new URL('../scripts/compare-replay.mjs', import.meta.url));
  const { status, stderr, stdout } = spawnSync(process.execPath, [cli, approved, candidate], { cwd, encoding: 'utf8' });
  assert.equal(status, 1);
  assert.match(stderr, /1 of 7.*Beach walk frame 36/);
  assert.match(stdout, /Approved quick[\s\S]*Candidate quick/);
});

test('missing, shifted, duplicate, malformed, extra and frozen samples cannot pass', async t => {
  const { save, compare } = await fixture(t);
  for (const change of [
    r => r.splice(0), r => r.pop(), r => r.shift(), r => r.reverse(), r => r.push(r[0]),
    r => { r[1] = r[0]; }, r => { r[0].sha256 = 'A'.repeat(64); }, r => r.fill({ frame: 12, sha256: hash(12) }),
    r => r.forEach(s => { s.sha256 = hash(1); }),
  ]) {
    await save(shots => change(shots[0].replay));
    await assert.rejects(compare, /replay/i);
  }
});

test('rejects incomplete sets, wrong digests, missing PNGs and camera or quality drift', async t => {
  const { save, compare, root } = await fixture(t);
  for (const change of [
    (s, status) => { status.stage = 'capturing'; }, (s, status, b) => { b.valid = false; },
    (s, status, b) => { b.digest = hash(2); }, (s, status) => { s.splice(1, 1); status.images--; },
    s => { s[1].frames--; }, s => { s[1].eye[1]++; }, s => { s[1].forward = [1, 0, 0]; },
    s => { s[1].width--; }, s => { s[1].adapter = 'other'; }, s => { s[1].quality.msaa = 1; },
  ]) {
    await save(change);
    await assert.rejects(compare, /invalid|mismatch|unmatched|discontinuous/i);
  }
  await save();
  await rm(join(root, approved, 'river-0060.png'));
  await assert.rejects(compare, /river-0060/);
  await assert.rejects(compareReplay(root, '../escape', candidate), /capture ID/);
  await assert.rejects(compareReplay(root, candidate, candidate), /distinct/);
});
