// node scripts/probe-meshlet-material.mjs
// Offline shader comparison. Exit 1 if forward meshlets drop a field read by regular meshes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { defineMaterial } from '@gelatin/engine/field';

// Both builders are internal to Gelatin. Resolve them beside the installed public module
// so this probe inspects the same build as the demo, including a linked engine checkout.
const base = import.meta.resolve('@gelatin/engine/meshlet');
const { version } = JSON.parse(readFileSync(new URL('../../package.json', base), 'utf8'));
const { buildCustomFieldPbrWgsl } = await import(new URL('../gpu/extra-shaders.mjs', base));
const { buildMeshletFieldRenderWgsl } = await import(new URL('./stats.mjs', base));

// Vary the channels over the surface. A packed material constant cannot preserve these.
const { fieldGraph: graph } = defineMaterial(f => ({
  color: f.vec3(0.2, 0.15, 0.11),
  roughness: 0.61,
  normalSpace: 'world',
  normal: f.normalize(f.add(f.normal, f.vec3(0.15, 0.08, 0))),
  clearcoat: f.smoothstep(-1, 1, f.pos.y),
  clearcoatNormal: f.normalize(f.add(f.normal, f.vec3(0, 0.07, -0.18))),
  clearcoatIor: f.mix(1.333, 1.5, f.smoothstep(-1, 1, f.pos.x)),
  clearcoatRoughness: f.mix(0.1, 0.6, f.smoothstep(-1, 1, f.pos.z)),
}));
assert.equal(graph.normalSpace, 'world');
const mesh = buildCustomFieldPbrWgsl(graph.wgsl, 'mesh', graph);
// Only inspect evalMeshletShade. The omitted common preamble, visualization and entry
// wrappers contain no field reads. This fragment alone is not a standalone GPU module.
const meshlet = buildMeshletFieldRenderWgsl(graph.wgsl, '', '', '');

function reads(shader, entry) {
  const start = shader.indexOf('fn ' + entry + '(');
  assert.ok(start >= 0, 'Missing shader function ' + entry);
  const body = shader.slice(start);
  const result = /\blet\s+(\w+)\s*=\s*g4_eval_material\s*\(/.exec(body);
  assert.ok(result, 'Cannot locate material evaluation in ' + entry);
  const member = new RegExp('\\b' + result[1] + '\\s*\\.\\s*(\\w+)', 'g');
  return new Set(Array.from(body.matchAll(member), m => m[1]));
}

const channels = ['color', 'roughness', 'clearcoat', 'normal', 'clearcoatNormal', 'clearcoatIor', 'clearcoatRoughness'];
const regularReads = reads(mesh, 'evalCfCore');
const meshletReads = reads(meshlet, 'evalMeshletShade');
const writes = new Set(Array.from(graph.wgsl.matchAll(/\boutMat\.(\w+)\s*=/g), m => m[1]));
console.log('@gelatin/engine', version, 'defineMaterial shader data flow');
console.log('field                emitted   mesh read   forward meshlet read');
for (const key of channels) {
  assert.ok(writes.has(key), 'Field compiler did not emit ' + key);
  assert.ok(regularReads.has(key), 'Regular mesh control did not read ' + key);
  console.log(key.padEnd(20), 'yes       yes        ', meshletReads.has(key) ? 'yes' : 'NO');
}
for (const control of ['color', 'roughness', 'clearcoat']) {
  assert.ok(meshletReads.has(control), 'Meshlet control failed for ' + control);
}
const missing = channels.filter(key => !meshletReads.has(key));
if (missing.length) {
  console.log('Unread meshlet outputs:', missing.join(', '));
  console.log(meshlet.slice(meshlet.indexOf('fn evalMeshletShade')).match(/return shadePbrSurface\([^;]*;/)?.[0] ?? '');
  process.exitCode = 1;
}
