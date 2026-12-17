import test from 'node:test';
import assert from 'node:assert/strict';
import { assertWaterVram, measureWaterVram } from '../src/engine/waterVram.js';

const views = ['Lagoon', 'Waterfall', 'River'];
const MiB = 1024 ** 2;
function harness(profile = 'desktop') {
  const visits = [], warmed = new Set();
  let live = 168 * MiB, peak = 203 * MiB;
  const run = {
    profile, views, restore: 'Lagoon',
    viewer: { getTelemetry() {
      return { vramLedger: {
        liveBytes: live, liveMB: live / MiB, peakBytes: peak, peakMB: peak / MiB,
        byLabel: [{ label: 'sky', bytes: 64 * MiB }],
      } };
    } },
    async render(view) {
      if (!warmed.has(view)) live += MiB;
      if (run.leak && visits.length === views.length + 1) live += 1;
      if (run.spike && visits.length === 1) peak = run.spike;
      if (run.failure && visits.length === views.length) {
        run.failure = false;
        throw new Error('renderer failed');
      }
      visits.push(view);
      warmed.add(view);
    },
  };
  return { visits, run };
}

test('allow first-use resources, then compare exact byte counts for every switch and restoration', async () => {
  const { visits, run } = harness();
  const report = await measureWaterVram(run);
  assert.deepEqual(visits, [...views, ...views, ...views, 'Lagoon']);
  assert.equal(report.baselineBytes, 171 * MiB);
  assert.equal(report.liveMB, 171);
  assertWaterVram(report, views);
  assert.throws(() => assertWaterVram(report, views.slice().reverse()), /switch/);
  const h = harness();
  h.run.leak = true;
  const leaked = await measureWaterVram(h.run);
  assert.throws(() => assertWaterVram(leaked, views), /Waterfall.*1 bytes/);
});

test('both budgets include peaks during warmup and fail even one byte over the limit', async () => {
  for (const [profile, mb] of [['mobile', 256], ['desktop', 512]]) {
    const { run } = harness(profile);
    run.spike = mb * MiB;
    const report = await measureWaterVram(run);
    assertWaterVram(report, views);
    const spike = harness(profile).run;
    spike.spike = run.spike + 1;
    const excess = await measureWaterVram(spike);
    assert.throws(() => assertWaterVram(excess, views), /exceeds/);
  }
});

test('restore the previous scene after a measurement failure or unavailable telemetry', async () => {
  const { run, visits } = harness();
  run.failure = true;
  await assert.rejects(measureWaterVram(run), /renderer failed/);
  assert.equal(visits.at(-1), run.restore);
  run.viewer.getTelemetry = () => ({});
  await assert.rejects(measureWaterVram(run), /Missing Gelatin VRAM ledger/);
  assert.equal(visits.at(-1), run.restore);
});

test('catch a one-byte rise on a preset switch even if the next preset releases it', async () => {
  const { run } = harness();
  run.presets = ['clear', 'jade'];
  const report = await measureWaterVram(run);
  assert.deepEqual(report.presetChecks.map(s => s.view), [...run.presets, ...run.presets]);
  assertWaterVram(report, views);
  report.presetChecks[3].liveBytes++;
  assert.throws(() => assertWaterVram(report, views), /jade/);
  report.presetChecks.pop();
  assert.throws(() => assertWaterVram(report, views), /Incomplete VRAM preset/);
});
