// Run with node scripts/probe-meshlet-reduction.mjs [--js].
// Exit 1 when both extremes reproduce the default hierarchy on this mesh.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildMeshletHierarchy } from '@gelatin/engine/meshlet';
import { loadMeshletWasm } from '@gelatin/engine/wasm';
import { buildRockGeometry } from '../src/scene/terrain.js';

const forceJs = process.argv.includes('--js');
if (!forceJs) await loadMeshletWasm();
const { positions, normals, indices } = buildRockGeometry(44, true);

function probe(name, options) {
  const asset = buildMeshletHierarchy({ positions, normals, indices }, { forceJs, ...options });
  assert.equal(asset.backend, forceJs ? 'js' : 'wasm');
  const levels = asset.stats.perLodTriangles;
  assert.equal(levels[0], indices.length / 3);
  assert.equal(levels.reduce((a, b) => a + b), asset.triangleIndices.length / 3);
  const hash = createHash('sha256').update(asset.triangleIndices).digest('hex');
  console.log(name, asset.contentHash, hash.slice(0, 16), levels.join(','));
  return hash + '/' + levels.join(',');
}

console.log(forceJs ? 'js' : 'wasm', 'contentHash indexSHA256-prefix trianglesPerLevel');
const baseline = probe('default', {});
const cuts = [0.25, 0.5, 0.75].map(targetReduction => probe(targetReduction, { targetReduction }));
const control = probe('84-tri', { maxTrisPerMeshlet: 84 });
assert.notEqual(control, baseline, 'Control also unchanged. Check the test mesh and options.');
if (cuts.every(cut => cut === baseline)) {
  console.log('Identical indices and level counts across all three reduction settings.');
  process.exitCode = 1;
}
