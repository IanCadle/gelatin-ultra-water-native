import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb} from '../scripts/island-web.mjs';

const photo = await loadStages();
const ocean = 'water/OceanSurface.js';
const raw = readFileSync(new URL('../src/'+ocean,import.meta.url),'utf8');

test('wake specialization keeps all three culling variants and resolves textures before optics',()=>{
  const water = islandWeb(photo(raw,ocean),ocean);
  for(const side of ['front','back','none']) {
    assert.ok(water.includes('makeSurface(\''+side+'\', 0, 0)'));
    assert.ok(water.includes('makeSurface(\''+side+'\', 1)'));
  }
  const optics = water.indexOf('let Nrm = normalize(');
  assert.ok(optics>0);
  for (const term of ['jetFilm.', 'jetSwirl.', 'jetOut*']) {
    assert.ok(water.includes(term) && water.lastIndexOf(term)<optics);
  }
  assert.ok(water.includes('fg = filmGradient;'));
});
