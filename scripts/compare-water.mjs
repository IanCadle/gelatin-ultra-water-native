// node scripts/compare-water.mjs baseline1.json candidate1.json candidate2.json baseline2.json
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const fields = ['mode', 'view', 'run', 'reset', 'width', 'height', 'msaa', 'resolution', 'reflections',
  'reflectionScale', 'frames', 'warmup', 'simulationStepSeconds', 'adapter', 'driver', 'engineSha', 'timestampSupported'];

// Pair matching repetitions instead of averaging away individual failing runs.
export function compareWater(reports) {
  if (reports.length !== 4) throw new Error('Expected baseline1.json candidate1.json candidate2.json baseline2.json');
  if (reports.some(r => r.valid === false)) throw new Error('Cannot compare a failed validation run');
  const rows = reports.map(report => report.results ?? (Array.isArray(report) ? report : [report]));
  if (!rows[0].length || rows.some(set => set.length !== rows[0].length)) {
    throw new Error('Reports must contain the same nonzero number of measurements');
  }
  return rows[0].map((a1, i) => {
    const [, b1, b2, a2] = rows.map(set => set[i]);
    if (!a1.view || !a1.width || !a1.height || !a1.msaa || !a1.frames) {
      throw new Error(`Missing view, canvas size, MSAA or frame count at row ${i + 1}`);
    }
    for (const other of [b1, b2, a2]) {
      for (const key of fields) {
        if (a1[key] !== other[key]) throw new Error(`${a1.view} has mismatched ${key} at row ${i + 1}`);
      }
    }
    if (a1.waterSha !== a2.waterSha || b1.waterSha !== b2.waterSha) {
      throw new Error(`Revisions changed between repetitions of ${a1.view}`);
    }
    for (const key of ['fftRadix', 'wake', 'coastalMemory', 'profile', 'waterDirty']) {
      if (a1[key] !== a2[key] || b1[key] !== b2[key]) throw new Error(`Inconsistent ${key} between repetitions`);
    }
    const samples = [a1, b1, b2, a2].map(r => r.ms);
    if (!samples.every(ms => Number.isFinite(ms) && ms > 0)) throw new Error(`Invalid timing in ${a1.view}`);
    const baselineMs = (a1.ms + a2.ms) / 2;
    const candidateMs = (b1.ms + b2.ms) / 2;
    const deltaMs = candidateMs - baselineMs;
    const row = {
      view: a1.view, run: a1.run, mode: a1.mode ?? 'rolling',
      width: a1.width, height: a1.height, msaa: a1.msaa, reflectionScale: a1.reflectionScale,
      baselineSha: a1.waterSha, candidateSha: b1.waterSha, engineSha: a1.engineSha,
      baselineRadix: a1.fftRadix, candidateRadix: b1.fftRadix,
      samples, baselineMs, candidateMs, deltaMs, changePercent: 100 * deltaMs / baselineMs,
    };
    if (a1.view === 'Open ocean') row.withinThreePercent = candidateMs <= baselineMs * 1.03;
    if (a1.view === 'Surf rock' && a1.mode === 'batch') row.withinSurfBudget = candidateMs <= baselineMs + .4;
    return row;
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const reports = process.argv.slice(2).map(path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')));
  console.log(JSON.stringify(compareWater(reports), null, 2));
}
