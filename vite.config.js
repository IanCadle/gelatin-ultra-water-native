import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { defineConfig } from 'vite';

function git(dir, ...args) {
  try { return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
  catch { return null; }
}

// builds ship the licences of bundled npm packages (licenses.md) and of adapted code (THIRD_PARTY_NOTICES.md)
export default defineConfig({
  define: {
    __WATER_SHA__: JSON.stringify(git('.', 'rev-parse', 'HEAD')),
    __WATER_DIRTY__: JSON.stringify(Boolean(git('.', 'status', '--porcelain', '--', 'src', 'index.html', 'vite.config.js'))),
    __ENGINE_SHA__: JSON.stringify(git('node_modules/@gelatin/engine', 'rev-parse', 'HEAD')),
  },
  build: { license: { fileName: 'licenses.md' } },
  plugins: [{
    name: 'third-party-notices',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'THIRD_PARTY_NOTICES.md', source: readFileSync('THIRD_PARTY_NOTICES.md', 'utf8') });
    },
  }],
});
