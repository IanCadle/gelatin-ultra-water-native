// node scripts/compare-replay.mjs <approved-id> <candidate-id>
import { readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isTrack } from '../src/scene/routes.js';
import { matchedBaseline } from './review-page.mjs';
import { replaySample } from './replay-sample.mjs';
import { expectedTour } from './verify-pacing.mjs';

const digest = /^[a-f0-9]{64}$/;
const loops = new Map([
  ['Falls sweep', { at: 60, length: 300, label: 'waterfall pan' }],
  ['Pier dive', { at: 30, length: 1080, label: 'Pier dive loop' }],
]);

function checkFrames(shot, previous) {
  const { view, file, elapsed, frames, replay, forward } = shot;
  const end = Math.round(elapsed * 60);
  if (!Number.isFinite(elapsed) || Math.abs(elapsed * 60 - end) > 1e-5 ||
      !Number.isSafeInteger(frames) || frames <= 0 || end - frames !== previous ||
      !/^[a-z0-9-]+-\d{4}\.png$/.test(file) ||
      file !== view.toLowerCase().replaceAll(' ', '-') + '-' + String(end).padStart(4, '0') + '.png') {
    throw new Error('Invalid shot name or discontinuous frame range at ' + file);
  }
  if (!Array.isArray(forward) || forward.length !== 3 || !forward.every(Number.isFinite) ||
      Math.abs(Math.hypot(...forward) - 1) > 1e-4 || !shot.adapter || !shot.quality?.resolution ||
      !shot.width || !shot.height || shot.mapFailures || shot.missed || shot.lumaRange < 2 ||
      (shot.counts && shot.counts.submit !== frames)) throw new Error('Invalid capture metadata at ' + file);
  if (!Array.isArray(replay) || !replay.length) throw new Error('Missing replay at ' + file);
  let index = 0;
  for (let frame = previous + 1; frame <= end; frame++) {
    if (frame !== end && !replaySample(view, frame)) continue;
    const sample = replay[index++];
    if (sample?.frame !== frame || typeof sample.sha256 !== 'string' || !digest.test(sample.sha256)) {
      throw new Error(`Missing or invalid replay sample for ${view} frame ${frame}`);
    }
  }
  if (index !== replay.length) throw new Error('Unexpected replay samples at ' + file);
  const loop = loops.get(view);
  if (loop && end === loop.at) {
    let i = 0;
    if (!Array.isArray(shot.loopReplay)) throw new Error('Missing full ' + loop.label);
    const halves = [new Set(), new Set()];
    for (let frame = 1; frame <= loop.length; frame++) {
      if (frame !== loop.length && !replaySample(view, frame)) continue;
      const sample = shot.loopReplay[i++];
      if (sample?.frame !== frame || typeof sample.sha256 !== 'string' || !digest.test(sample.sha256)) {
        throw new Error(`Invalid ${loop.label} frame ${frame}`);
      }
      halves[frame <= loop.length / 2 ? 0 : 1].add(sample.sha256);
    }
    if (i !== shot.loopReplay.length || halves.some(hashes => hashes.size < 2)) {
      throw new Error('Unexpected or frozen ' + loop.label);
    }
  } else if (Object.hasOwn(shot, 'loopReplay')) {
    throw new Error('Unexpected loop replay at ' + file);
  }
  return end;
}

export async function readReplay(root, id) {
  if (!/^\d{13}-[0-9a-f]{10}$/.test(id)) throw new Error('Expected a review capture ID');
  const read = name => readFile(join(root, id, name + '.json'), 'utf8').then(JSON.parse);
  const [status, capture, report] = await Promise.all(['status', 'captures', 'benchmark'].map(read));
  const { shots } = capture;
  if (status.id !== id || status.stage !== 'complete' || !digest.test(status.digest) ||
      !status.digest.startsWith(id.slice(14)) || status.digest !== capture.digest || status.digest !== report.digest ||
      !Array.isArray(shots) || !shots.length || status.images !== shots.length || capture.valid === false ||
      report.valid !== true || report.failures?.length || report.native1080pSettings !== true ||
      !Array.isArray(report.summary) || !report.summary.length || status.views !== report.summary.length) {
    throw new Error('Incomplete or invalid review ' + id);
  }
  const last = new Map();
  for (const shot of shots.toSorted((a, b) => a.elapsed - b.elapsed)) {
    const prior = last.get(shot.view);
    const end = checkFrames(shot, prior?.end ?? 0);
    const { view, replay } = shot;
    if ((isTrack(view) || view === 'Surf rock') &&
        (replay.length > 1 || prior?.lastHash === replay[0].sha256) &&
        replay.every(s => s.sha256 === replay[0].sha256)) throw new Error('Frozen replay at ' + shot.file);
    last.set(view, { end, lastHash: replay.at(-1).sha256 });
    const image = await stat(join(root, id, shot.file));
    if (!image.isFile() || !image.size) throw new Error('Missing image ' + shot.file);
  }
  const views = new Set(report.summary.map(row => row.view));
  // Older replays predate the cut test. Require all staged cuts in new
  // tour builds, and check both passes against the independent route.
  const staged = shots.filter(s => Object.hasOwn(s, 'tourCuts'));
  const tourScenes = report.pacingCheck?.tourScenes;
  if (staged.length || tourScenes !== undefined) {
    const cuts = staged[0]?.tourCuts, timed = report.tourPlayback?.cuts, route = expectedTour(report);
    if (staged.length !== 1 || !Array.isArray(cuts) || cuts.length !== route.length - 1 ||
        (tourScenes !== undefined && tourScenes !== cuts.length) ||
        !Array.isArray(timed) || timed.length !== route.length || route.some((view, i) => timed[i]?.view !== view) ||
        cuts.some((c, i) => !c?.view || c.view !== timed[i + 1]?.view ||
          !Number.isSafeInteger(c.frames) || c.frames < 1)) {
      throw new Error('Incomplete tour cut comparison in ' + id);
    }
    for (const cut of cuts) {
      if (cut.changed !== 0 || cut.peak !== 0) {
        throw new Error('Tour cut differs from direct reset at ' + cut.view + ' in ' + id +
          ' (' + cut.changed + ' pixels, peak ' + cut.peak + ')');
      }
    }
  }
  for (const [view, loop] of loops) {
    if (views.has(view) && !shots.some(s => s.view === view && s.loopReplay)) {
      throw new Error('Missing full ' + loop.label);
    }
  }
  if (views.size !== status.views || views.size !== last.size || [...views].some(view => !last.has(view))) {
    throw new Error('Incomplete capture view coverage in ' + id);
  }
  return { shots, report };
}

function timing({ summary, results = [], sampleBudgetMet, beachPlayback, tourPlayback, idleControl }) {
  const slow = summary.reduce((a, b) => a.minFps < b.minFps ? a : b);
  const worst = summary.reduce((a, b) => a.worstGpuP99Ms > b.worstGpuP99Ms ? a : b);
  const longest = results.reduce((a, r) => Number.isFinite(r.gpuMs?.max) &&
    (!a || r.gpuMs.max > a.gpuMs.max) ? r : a, null);
  const sum = values => values.length && values.every(Number.isFinite) ? values.reduce((a, b) => a + b) : 'n/a';
  const short = results.filter(r => r.displayIntervalMs);
  const playback = [['Beach walk', beachPlayback], ['Tour', tourPlayback], ['Idle', idleControl]];
  return [
    sampleBudgetMet ? 'full' : 'quick',
    `slowest ${slow.view} ${slow.minFps?.toFixed(2) ?? 'n/a'} FPS`,
    `worst GPU p99 ${worst.view} ${worst.worstGpuP99Ms?.toFixed(3) ?? 'n/a'} ms`,
    ...(longest ? [`longest GPU frame ${longest.view} ${longest.gpuMs.max.toFixed(3)} ms`] : []),
    `GPU >5 ms ${sum(summary.map(r => r.gpuOver5Ms))}`,
    `missing GPU samples ${sum(summary.map(r => r.missingGpuFrames))}`,
    `missed water reads ${sum(results.map(r => r.readback?.missed))}`,
    `late display frames ${sum(short.map(r => r.displayLateFrames))}, late arrivals ${sum(short.map(r => r.lateArrivals))}`,
    ...playback.filter(([, p]) => p).map(([name, p]) =>
      `${name} late frames ${p.displayLateFrames ?? 'n/a'}, late arrivals ${p.lateArrivals ?? 'n/a'}, missed reads ${p.missed ?? 'n/a'}`),
  ].join(' | ');
}

export async function compareReplay(root, approvedId, candidateId) {
  if (approvedId === candidateId) throw new Error('Use two distinct review capture IDs');
  const [a, b] = await Promise.all([readReplay(root, approvedId), readReplay(root, candidateId)]);
  const matched = await matchedBaseline(root, approvedId, b.shots);
  if (matched.size !== a.shots.length || matched.size !== b.shots.length) {
    const missing = [...a.shots, ...b.shots].find(s => !matched.has(s.file));
    throw new Error('Unmatched replay shot ' + missing.file);
  }
  const baseline = new Map(a.shots.map(s => [s.file, s]));
  let samples = 0, changed = 0;
  const first = [];
  for (const shot of b.shots) {
    const prior = baseline.get(shot.file);
    if (shot.frames !== prior.frames || shot.forward.some((v, i) => Math.abs(v - prior.forward[i]) >= 1e-6)) {
      throw new Error('Mismatched frame range or camera direction at ' + shot.file);
    }
    const baselineFrames = prior.replay.concat(prior.loopReplay ?? []);
    for (const [i, sample] of shot.replay.concat(shot.loopReplay ?? []).entries()) {
      samples++;
      if (sample.sha256 !== baselineFrames[i]?.sha256) {
        if (changed++ < 3) first.push(`${shot.view} frame ${sample.frame}`);
      }
    }
  }
  return { shots: matched.size, samples, changed, first, approved: timing(a.report), candidate: timing(b.report) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 4) throw new Error('Usage: node scripts/compare-replay.mjs <approved-id> <candidate-id>');
    const result = await compareReplay(resolve('.vite/water-review'), ...process.argv.slice(2));
    console.log('Approved', result.approved);
    console.log('Candidate', result.candidate);
    if (result.changed) throw new Error(`${result.changed} of ${result.samples} sampled frames changed. First differences: ${result.first.join(', ')}`);
    console.log(`All ${result.samples} sampled frames matched across ${result.shots} shots.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
