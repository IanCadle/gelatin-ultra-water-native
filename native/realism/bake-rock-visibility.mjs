// Run from the project root with Node 22.15+ after changing the native
// crags or valley terrain. The web data and web sources are never written.
import { writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { brotliCompressSync } from 'node:zlib';
import { createSpatialWorld } from '@gelatin/engine/sim';
import { surfaceVisibility } from '../../scripts/surface-visibility.mjs';
import { buildValley } from '../../src/scene/valley.js';
import { transform } from './rocks.mjs';

const id = 'scene/crags.js';
const target = new URL('../../src/' + id, import.meta.url).href;
const hook = registerHooks({
  load(url, context, next) {
    const module = next(url, context);
    if (url === target) module.source = transform(module.source.toString(), id);
    return module;
  },
});
const { buildCrags } = await import(target);
hook.deregister();

// Match scripts/bake-valley-visibility.mjs, including reciprocal occlusion.
const ground = buildValley(), walls = buildCrags(ground.heightAt);
const world = createSpatialWorld();
try {
  for (const { positions, indices } of [ground, walls]) {
    world.addBody({ type: 'static', shape: 'trimesh', positions, indices });
  }
  const visibility = surfaceVisibility(world, { reach: 26, bias: .025 });
  const packed = [ground, walls].map(mesh => Buffer.from(visibility.bake(mesh), 'base64'));
  const payload = brotliCompressSync(Buffer.concat(packed)).toString('base64');
  const output = {
    regenerate: 'node native/realism/bake-rock-visibility.mjs',
    groundVertices: ground.positions.length / 3,
    wallVertices: walls.positions.length / 3,
    rays: visibility.cast,
    packedBrotliBase64: payload.match(/.{1,120}/g),
  };
  await writeFile(new URL('./rock-visibility.json', import.meta.url), JSON.stringify(output, null, 2) + '\n');
  console.log('Baked native valley visibility with', output.rays, 'rays');
} finally {
  world.dispose();
}
