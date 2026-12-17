import assert from 'node:assert/strict';
import test from 'node:test';
import { rockReport } from '../scripts/close-rock-report.mjs';

test('close-rock pairs keep frame-specific counts separate from whole-scene timings', () => {
  const id = '1797511478260-4bd32852dc';
  const status = { id, digest: id.slice(14).padEnd(64, '0'), stage: 'complete' };
  const views = ['Beach walk', 'Shoreline', 'Boulder wash', 'Wave impact'];
  const run = { adapter: 'GPU', width: 1920, height: 1080, msaa: 4, frames: 360, warmup: 90, readback: {} };
  // Only the container signature and declared size are read by the generator.
  const image = 'data:image/webp;base64,' + Buffer.from('RIFF\x04\0\0\0WEBP').toString('base64');
  const trials = ['Approved', 'Fixed GPU', 'Adaptive GPU', 'Repeat'].map((label, i) => ({
    label, valid: true,
    shots: views.map(view => ({ view, frame: view === 'Beach walk' ? 1020 : 60, image,
      stats: i === 0 || i === 3 ? null : { instanceCount: 1, virtualTriangles: 100, visibleTriangles: 100 - 10 * i,
        statsScope: 'full', errorThresholdPx: 1, msaa: 4 } })),
    summary: views.map(view => ({ view, runs: 2, minFps: 198, worstGpuP99Ms: 5.1 })),
    results: views.flatMap(view => [198, 211].map((fps, j) => ({ ...run, view, fps, gpuMs: { count: 360, p99: 4.1 + j } }))),
  }));
  const report = { valid: true, native1080pSettings: true, digest: status.digest, results: [run],
    closeRock: { triangles: 100, levels: [100, 50], trials, config: { frames: 360, warmup: 90, runs: 2 } } };
  const read = () => rockReport(id, status, report);
  const { data, assets } = read();
  assert.equal(new Set(assets.map(a => a.name)).size, 16);
  assert.deepEqual(data.views[0].metrics.map(m => m.triangles), [null, 90, 80, null]);
  assert.equal(data.views[0].metrics[2].fps, 198);
  trials[2].shots[0].frame--;
  assert.throws(read, /Missing matching WebP/);
  trials[2].shots[0].frame++;
  trials[2].shots[0].stats.droppedWork = true;
  assert.throws(read, /Invalid rock selection/);
  trials[2].shots[0].stats.droppedWork = false;
  trials[1].summary[0].minFps = 211;
  assert.throws(read, /Incomplete timings/);
});
