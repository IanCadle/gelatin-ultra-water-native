// node scripts/close-rock-report.mjs <completed --coastRock review ID>
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const labels = ['Approved', 'Fixed GPU', 'Adaptive GPU', 'Repeat'];
const cameras = ['Beach walk', 'Shoreline', 'Boulder wash', 'Wave impact'];

export function rockReport(id, status, report) {
  const { digest, closeRock, valid, native1080pSettings } = report;
  if (status.id !== id || status.stage !== 'complete' || status.digest !== digest ||
      !digest?.startsWith(id.slice(14)) || !valid || !native1080pSettings || !closeRock) {
    throw new Error('Expected a completed native --coastRock review');
  }
  const { triangles, levels, trials, config: { frames, runs, warmup } } = closeRock;
  const adapter = report.results[0].adapter;
  const arms = labels.map(name => trials.find(t => t.label === name));
  if (!adapter || !Number.isSafeInteger(triangles) || triangles <= 0 || levels[0] !== triangles ||
      runs !== 2 || !Number.isSafeInteger(frames) || frames < 1 ||
      arms.some(t => !t?.valid || t.shots.length !== cameras.length)) {
    throw new Error('Incomplete rock comparison');
  }
  const assets = [];
  const views = cameras.map((view, index) => {
    const frame = view === 'Beach walk' ? 1020 : 60;
    const files = [];
    const metrics = arms.map((arm, i) => {
      const shot = arm.shots.find(s => s.view === view && s.frame === frame);
      const s = arm.summary.find(s => s.view === view);
      const measured = arm.results.filter(r => r.view === view);
      if (!s || s.runs !== runs || measured.length !== runs || measured.some(r =>
        r.adapter !== adapter || r.width !== 1920 || r.height !== 1080 || r.msaa !== 4 ||
        r.frames !== frames || r.warmup !== warmup || r.gpuMs?.count !== frames ||
        r.missingGpuFrames || r.gpuDroppedSamples || r.readback.missed || r.readback.mapFailures) ||
        !Number.isFinite(s.minFps) || s.minFps !== Math.min(...measured.map(r => r.fps)) ||
        !Number.isFinite(s.worstGpuP99Ms) || s.worstGpuP99Ms !== Math.max(...measured.map(r => r.gpuMs.p99))) {
        throw new Error('Incomplete timings for ' + arm.label + ' / ' + view);
      }
      if (!/^data:image\/webp;base64,[A-Za-z0-9+/]+=*$/.test(shot?.image ?? '')) {
        throw new Error('Missing matching WebP for ' + arm.label + ' / ' + view);
      }
      const stats = shot.stats;
      if (i === 1 || i === 2) {
        if (stats?.instanceCount !== 1 || stats.virtualTriangles !== triangles ||
            !Number.isSafeInteger(stats.visibleTriangles) || stats.visibleTriangles < 1 ||
            stats.droppedWork || stats.statsScope !== 'full' || stats.errorThresholdPx !== 1 ||
            stats.occlusionCulling || stats.msaa !== 4) throw new Error('Invalid rock selection for ' + view);
      } else if (stats != null) throw new Error('Unexpected counters on the indexed path');
      const name = 'rock-' + id + '-' + i + '-' + index + '.webp';
      const data = Buffer.from(shot.image.split(',')[1], 'base64');
      if (data.toString('ascii', 0, 4) !== 'RIFF' || data.toString('ascii', 8, 12) !== 'WEBP' ||
          data.readUInt32LE(4) + 8 !== data.length) throw new Error('Invalid WebP capture');
      files.push(name);
      assets.push({ name, data });
      return { triangles: stats?.visibleTriangles ?? null, fps: s.minFps, p99: s.worstGpuP99Ms };
    });
    return { view, frame, files, metrics };
  });
  const variants = labels.map(name => ({ name, build: id.slice(14) }));
  return { assets, data: { variants, views, adapter, rock: { triangles, frames, runs } } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [id] = process.argv.slice(2);
  if (!/^\d{13}-[0-9a-f]{10}$/.test(id)) throw new Error('Supply one close-rock review ID');
  const load = key => readFile(join('.vite/water-review', id, key + '.json'), 'utf8').then(JSON.parse);
  const { assets, data } = rockReport(id, await load('status'), await load('benchmark'));
  const template = await readFile(new URL('foreground-report.html', import.meta.url), 'utf8');
  const dest = 'preview/stills/coast';
  await mkdir(dest, { recursive: true });
  for (const file of assets) await writeFile(join(dest, file.name), file.data);
  const json = JSON.stringify(data).replaceAll('<', '\\u003c');
  await writeFile('preview/Rock.html', template.replace('/*DATA*/', () => json));
  console.log('Published preview/Rock.html with', assets.length, 'original WebP captures');
}
