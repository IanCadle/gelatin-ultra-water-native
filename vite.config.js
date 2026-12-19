import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

function git(dir, ...args) {
  try { return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { return null; }
}

// builds ship the licences of bundled npm packages (licenses.md) and of adapted code (THIRD_PARTY_NOTICES.md)
export default defineConfig(async ({ mode }) => {
  // Load the scene stages as original ES modules. The generators embed
  // functions by name, which bundling this config could otherwise rename.
  const url = pathToFileURL(resolve('scripts/photo-web.mjs')).href;
  const scene = mode === 'native' || mode === 'classic' ? null : await (await import(url)).photoWebPlugin();
  return {
    define: {
      __WATER_SHA__: JSON.stringify(git('.', 'rev-parse', 'HEAD')),
      __WATER_DIRTY__: JSON.stringify(Boolean(git('.', 'status', '--porcelain', '--', 'src', 'index.html', 'vite.config.js',
        'scripts/photo-*.mjs', 'scripts/island-web.mjs', 'scripts/island/*.mjs', 'native/photo', 'native/realism'))),
      __ENGINE_SHA__: JSON.stringify(git('node_modules/@gelatin/engine', 'rev-parse', 'HEAD')),
    },
    build: { license: { fileName: 'licenses.md' } },
    // Vite bundles the shoreline worker in a separate plugin graph. It
    // must see the same island height field as the main scene and WASM.
    worker: scene ? {
      plugins: () => [{ name: 'water-worker-scene', enforce: 'pre', transform: scene.transform }],
    } : {},
    plugins: [scene, {
      name: 'third-party-notices',
      generateBundle() {
        // Keep the embedded notices byte-identical across Git checkout line endings.
        const source = readFileSync('THIRD_PARTY_NOTICES.md', 'utf8').replaceAll('\r\n', '\n');
        this.emitFile({ type: 'asset', fileName: 'THIRD_PARTY_NOTICES.md', source });
      },
    }],
  };
});
