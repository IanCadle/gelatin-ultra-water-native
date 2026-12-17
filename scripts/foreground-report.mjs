// Pair the original and reworked coast with their own integrated 20×
// controls. Copy the original captures byte-for-byte so a later reviewer
// can replace the live build without changing this comparison.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { matchedBaseline } from './review-page.mjs';

const [original, revised] = process.argv.slice(2);
const root = '.vite/water-review';
async function load(id) {
  if (!/^\d{13}-[0-9a-f]{10}$/.test(id)) throw new Error('Supply original and revised matched run IDs');
  const read = file => readFile(join(root, id, file + '.json'), 'utf8').then(JSON.parse);
  const [report, status, captures] = await Promise.all([read('benchmark'), read('status'), read('captures')]);
  if (status.stage !== 'complete' || !report.valid || !report.coastStress?.matched ||
      !report.digest.startsWith(id.slice(14)) || report.digest !== status.digest || captures.digest !== report.digest) {
    throw new Error('Expected a completed --coastMatched review');
  }
  const { trials, config, base } = report.coastStress;
  const arms = ['1x', '20x integrated'].map(label => trials.find(t => t.label === label));
  if (arms.some(a => !a?.valid || !a.native1080pSettings || !a.shots?.length) ||
      arms[0].sourceTriangles !== base.total || arms[1].count <= 0) throw new Error('Missing a geometry control');
  return { id, arms, config, shots: captures.shots, adapter: report.results[0].adapter };
}
const a = await load(original), b = await load(revised);
const pairs = await matchedBaseline(root, original, b.shots, { skipMoved: true });
if (a.adapter !== b.adapter || a.arms[0].sourceTriangles >= b.arms[0].sourceTriangles ||
    ['frames', 'warmup', 'runs'].some(k => a.config[k] !== b.config[k])) throw new Error('Incompatible capture runs');
const arms = [...a.arms, ...b.arms];
const views = [];
const assets = [];
for (const { view, frame } of a.arms[0].shots) {
  // Reject renamed, moved or unmatched views. The two stress reports
  // must also have identical frame numbers on every selected arm.
  if (!b.shots.some(s => s.view === view && pairs.has(s.file))) continue;
  const files = arms.map((arm, i) => {
    const shot = arm.shots.find(s => s.view === view && s.frame === frame);
    if (!/^data:image\/webp;base64,[A-Za-z0-9+/]+=*$/.test(shot?.image ?? '')) throw new Error('Missing ' + view);
    const name = (i < 2 ? original : revised).slice(14) + '-' + (i % 2) + '-' + views.length + '.webp';
    const data = Buffer.from(shot.image.split(',')[1], 'base64');
    if (data.toString('ascii', 8, 12) !== 'WEBP') throw new Error('Unexpected image format');
    assets.push({ name, data });
    return name;
  });
  views.push({ view, frame, files });
}
if (!views.some(s => s.view === 'Shoreline') || !views.some(s => s.view === 'Beach walk')) throw new Error('Missing shoreline views');
const labels = ['Original coast', 'Extra outcrops', 'Reworked coast', 'Reworked + outcrops'];
const variants = arms.map((t, i) => ({
  name: labels[i], source: t.sourceTriangles, count: t.count, build: (i < 2 ? original : revised).slice(14),
}));
const page = await readFile(new URL('foreground-report.html', import.meta.url), 'utf8');
const dest = 'preview/stills/coast';
await mkdir(dest, { recursive: true });
for (const { name, data } of assets) await writeFile(join(dest, name), data);
const json = JSON.stringify({ variants, views, adapter: a.adapter }).replaceAll('<', '\\u003c');
await writeFile('preview/Detail.html', page.replace('/*DATA*/', () => json));
console.log('Published', views.length, 'views with', assets.length, 'original captures');
