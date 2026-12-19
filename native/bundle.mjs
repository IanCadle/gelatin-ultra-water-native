import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { build } from 'vite';
import { installScene, scenePlugin } from './scene.mjs';
import { fileURLToPath } from 'node:url';
import {loadStages,realismNames as names,photoNames} from '../scripts/photo-scene.mjs';

// The native variant operates on the in-memory module graph only.
const photo = process.argv.includes('--photo');
const realism = photo || process.argv.includes('--realism');
const subset = process.argv.find(a => a.startsWith('--stages='))?.slice(9).split(',');
if (subset?.some(n => !names.includes(n))) throw new Error('Unknown realism stage');
const testing = process.argv.find(a=>a.startsWith('--photo-test='))?.slice(13).split(',');
if (photo) {
  if (subset || testing?.some(name=>!photoNames.includes(name))) throw Error('Invalid photo stage list');
  const {bake} = await import('./photo/bake.mjs');
  bake();
}
const src = fileURLToPath(new URL('../src/', import.meta.url)).replaceAll('\\','/');
const applyStages=await loadStages({native:true,realism:realism?(subset??names):[],photo:photo?(testing??photoNames):[]});
const nativeRealism = {
  name: 'native-realism', enforce: 'pre',
  transform(code, id) {
    const path = id.replaceAll('\\', '/');
    if (path.startsWith(src)) return {code: applyStages(code, path.slice(src.length)), map: null};
  },
};

const noWorker = {
  name: 'native-shore-bake',
  enforce: 'pre',
  load(id) {
    if (id === '\0vite/preload-helper.js') return 'export const __vitePreload = load => load()';
  },
  transform(source, id) {
    if (!id.endsWith('/src/water/shoreMap.js')) return;
    // Use the project's synchronous fallback, including the same height function.
    const worker = "new Worker(new URL('./shoreMap.worker.js', import.meta.url), { type: 'module' })";
    if (!source.includes(worker)) throw new Error('Update native shoreline worker adapter');
    return source.replace(worker, 'null').replace("typeof Worker === 'undefined' || import.meta.url.startsWith('file:')", 'true');
  },
};

const flags = ['WATER_PROMO','WATER_PASS_DETAILS','WATER_INSPECTION','WATER_REPLAY','WATER_PACING',
  'WATER_TOUR','WATER_HEARTBEAT','MESHLET_VIEWS','GEOMETRY_STRESS','COAST_STRESS','SKI_TRIAL'];
const { output } = await build({
  mode: 'native', base: './', plugins: [realism && nativeRealism, scenePlugin(), noWorker],
  define: Object.fromEntries(flags.map(k => ['import.meta.env.VITE_' + k, JSON.stringify(k === 'SKI_TRIAL' ? '' : '0')])),
  build: {
    target: 'esnext', write: false, minify: false, modulePreload: false,
    cssCodeSplit: false, assetsInlineLimit: 8 * 1024 * 1024,
    rolldownOptions: { input: 'src/main.js', output: { codeSplitting: false } },
  },
});
const chunks = output.filter(f => f.type === 'chunk');
if (chunks.length !== 1 || chunks[0].imports.length || chunks[0].dynamicImports.length ||
    output.some(f => f.type === 'asset' && !f.fileName.endsWith('.md'))) throw new Error('Unexpected native sidecar');
const gpu = await readFile(new URL('webgpu.mjs', import.meta.url), 'utf8');
const player = await readFile(new URL('player.cjs', import.meta.url), 'utf8');
const js = ["'use strict';", gpu.replace('export function installGpu', 'function installGpu'),
  applyStages(installScene.toString(), 'native/scene.mjs'), 'async function bootWater() {',
  chunks[0].code.replaceAll('import.meta.url', "require('node:url').pathToFileURL(__filename).href")
    .replaceAll('import.meta.resolve', 'undefined'),
  '}', applyStages(player, 'native/player.cjs')].join('\n');
new Function(js); // Catch unhandled browser-only syntax before packaging.
await mkdir('.vite/native-build', {recursive: true});
const filename = photo ? (testing ? 'photo-test' : 'photo') : realism ? (subset ? 'experiment' : 'realism') : 'player';
await writeFile('.vite/native-build/' + filename + '.cjs', js);
