import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb} from '../scripts/island-web.mjs';

test('upper cloud uses the same volume on light and camera rays and leaves sky playback intact',async()=>{
  const id='scene/sky.js';
  const original=readFileSync(new URL('../src/'+id,import.meta.url),'utf8');
  const base=(await loadStages())(original,id).replaceAll('\r\n','\n');
  const web=islandWeb(base,id);
  assert.ok(web.includes('smoothstep(.524,.701,d.y)'));
  assert.ok(web.includes('let bank=channelCumulus(d);'));
  assert.ok(web.includes('cloudShape(p, h, threshold, bank)'));
  assert.ok(web.includes('cloudShape(q, h, threshold, bank)'));
  assert.ok(web.includes('cloudShadow(p, sunDir, threshold, bank)'));
  assert.deepEqual(web.match(/@binding\(.*/g),base.match(/@binding\(.*/g));
  const afterBake=src=>src.slice(src.indexOf('fn cs_bake_sky_cube'));
  assert.ok(afterBake(base).includes('fn fs_sky_bg'));
  // The watershed moves the scratch allocation after frame zero. The
  // sky compiler, packing and playback body must otherwise be identical.
  assert.equal(afterBake(web)
    .replace('if (stageTour) this.stageTourImage=()=>{\n      this.stageTourImage=null;','if (stageTour) {')
    .replace('    };\n\n    this.bgBgl =','    }\n\n    this.bgBgl ='),afterBake(base));
});
