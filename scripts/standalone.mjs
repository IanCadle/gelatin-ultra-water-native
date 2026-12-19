// A self-contained file: preview. Vite's normal build emits the shoreline
// worker separately, even with code splitting off and a large inline limit.
import { copyFile, mkdir, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';

const inlineShoreWorker = {
  name: 'water-inline-shore-worker',
  enforce: 'pre',
  transform(source, id) {
    if (!id.endsWith('/src/water/shoreMap.js')) return;
    // Use Vite's Blob worker in the standalone build only. It has no file
    // imports and the shore baker still handles worker errors synchronously.
    const guard = " || import.meta.url.startsWith('file:')";
    const call = "new Worker(new URL('./shoreMap.worker.js', import.meta.url), { type: 'module' })";
    if (!source.includes(guard) || !source.includes(call)) {
      throw new Error('Update the standalone worker import to match shoreMap.js');
    }
    return "import ShoreWorker from './shoreMap.worker.js?worker&inline';\n" +
      source.replace(guard, '').replace(call, 'new ShoreWorker()');
  },
};

export async function buildStandalone({ passDetails = false, inspect = false, replay = false, meshletViews = false, geometryStress = false, coastStress = false, skiTrial = '',
  pacing = false, pacingTour = false, heartbeat = false, promo = false } = {}) {
  if (promo && (replay || inspect || passDetails || pacing || pacingTour || meshletViews || geometryStress || coastStress || skiTrial || heartbeat)) {
    throw new Error('Use --promo on its own for a clean 15-scene capture');
  }
  if (!['', 'medium', 'dense'].includes(skiTrial)) throw new Error('Expected --skiTrial=medium or --skiTrial=dense');
  const { output } = await build({
    base: './',
    define: {
      'import.meta.env.VITE_WATER_PROMO': JSON.stringify(promo ? '1' : '0'),
      'import.meta.env.VITE_WATER_PASS_DETAILS': JSON.stringify(passDetails ? '1' : '0'),
      'import.meta.env.VITE_WATER_INSPECTION': JSON.stringify(inspect || replay ? '1' : '0'),
      'import.meta.env.VITE_WATER_REPLAY': JSON.stringify(replay ? '1' : '0'),
      'import.meta.env.VITE_WATER_PACING': JSON.stringify(pacing || pacingTour || heartbeat ? '1' : '0'),
      'import.meta.env.VITE_WATER_TOUR': JSON.stringify(pacingTour ? '1' : '0'),
      'import.meta.env.VITE_WATER_HEARTBEAT': JSON.stringify(heartbeat ? '1' : '0'),
      'import.meta.env.VITE_MESHLET_VIEWS': JSON.stringify(meshletViews ? '1' : '0'),
      'import.meta.env.VITE_GEOMETRY_STRESS': JSON.stringify(geometryStress || skiTrial ? '1' : '0'),
      'import.meta.env.VITE_SKI_TRIAL': JSON.stringify(skiTrial),
      'import.meta.env.VITE_COAST_STRESS': JSON.stringify(coastStress === true ? '1' : coastStress || '0'),
    },
    plugins: [inlineShoreWorker],
    build: {
      target: 'chrome130', write: false, modulePreload: false,
      cssCodeSplit: false, assetsInlineLimit: 8 * 1024 * 1024,
      rolldownOptions: { output: { codeSplitting: false } },
    },
  });
  const chunks = output.filter(f => f.type === 'chunk');
  if (chunks.length !== 1 || chunks[0].imports.length || chunks[0].dynamicImports.length) {
    throw new Error('Expected one self-contained script');
  }
  // Catch new sidecar assets before a standalone file ships without them.
  for (const file of output) {
    if (file.type === 'asset' && !/^(?:index\.html|.*\.css|.*\.md)$/.test(file.fileName)) {
      throw new Error('Unembedded preview asset ' + file.fileName);
    }
  }
  const js = chunks[0].code.replace(/<\/script/gi, '<\\/script');
  const css = output.find(f => f.fileName.endsWith('.css'))?.source;
  const notices = ['licenses.md', 'THIRD_PARTY_NOTICES.md'].map(name => {
    const file = output.find(f => f.fileName === name);
    if (!file?.source) throw new Error('Missing ' + name);
    return file.source;
  }).join('\n').replace(/<\/script/gi, '<\\/script');
  const html = output.find(f => f.fileName === 'index.html').source
    .replace(/<link [^>]*href="[^"]+\.css"[^>]*>/, () => '<style>' + css + '</style>')
    .replace('</body>', () => '<script type="text/plain" id="licenses">' + notices + '</script></body>')
    .replace(/<script [^>]*src="[^"]+"[^>]*><\/script>/, () => '<script type="module">' + js + '</script>');
  if (!css || !html.includes(js) || !html.includes(css) || !html.includes(notices)) {
    throw new Error('Incomplete preview');
  }
  return html;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const html = await buildStandalone({
    promo: process.argv.includes('--promo'),
    passDetails: process.argv.includes('--passDetails'),
    inspect: process.argv.includes('--inspect'),
    replay: process.argv.includes('--replay'),
    pacing: process.argv.includes('--pacing'),
    pacingTour: process.argv.includes('--pacing-tour'),
    heartbeat: process.argv.includes('--heartbeat'),
    meshletViews: process.argv.includes('--meshletViews'),
    geometryStress: process.argv.includes('--geometryStress'),
    skiTrial: process.argv.find(s => s.startsWith('--skiTrial='))?.slice('--skiTrial='.length),
    coastStress: process.argv.includes('--coastRock') ? 'rock' : process.argv.includes('--coastMatched') ? 'matched' :
      process.argv.includes('--coastHiZ') ? 'hiz' :
      process.argv.includes('--coastGraded') ? 'graded' : process.argv.includes('--coastStress'),
  });
  // A subsequent production build empties dist/. Keep the desktop copy.
  for (const dir of ['preview', 'dist']) {
    await mkdir(dir, { recursive: true });
    await writeFile(dir + '/Ultra-Water.html', html);
  }
  if (process.argv.includes('--inspect')) {
    const dir = 'preview/WaterReview';
    await mkdir(dir, { recursive: true });
    const live = await readFile(new URL('./island/live.html', import.meta.url), 'utf8');
    const link = '<a href="Review.html">Review</a>';
    await writeFile(dir + '/Live.html', existsSync(dir + '/Review.html') ? live : live.replace(link, ''));
    await copyFile(new URL('./island/films.html', import.meta.url), dir + '/Films.html');
    await copyFile(new URL('../docs/Island.webp', import.meta.url), dir + '/Island-poster.webp');
  }
  console.log('Open preview/Ultra-Water.html in Chrome or Edge.');
}
