import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildPolarGrid, ANGULAR } from '../src/water/OceanSurface.js';
import { transform } from '../scripts/island/speed.mjs';
import { transform as submerged } from '../scripts/island/submerged.mjs';
import { realismNames, photoNames } from '../scripts/photo-scene.mjs';

const layers = await Promise.all([
  ...realismNames.filter(n => n !== 'details').map(n => import('../native/realism/' + n + '.mjs')),
  ...photoNames.map(n => import('../native/photo/' + n + '.mjs')),
]);
function before(id) {
  const source = readFileSync(new URL('../src/' + id, import.meta.url), 'utf8');
  return layers.reduce((s, layer) => layer.transform(s, id), source);
}
const terrain = transform(before('scene/terrain.js'),'scene/terrain.js');
function method(name, text = terrain) {
  const start = text.indexOf('  ' + name + '(');
  assert.ok(start >= 0);
  const end = text.indexOf('\n  }', start);
  return Function('return ({' + text.slice(start,end + 4) + '})')()[name];
}

test('pipeline cache never aliases coastal, reflection, valley or MSAA variants', () => {
  const terrain = { _pipes: new Map(), device: { createRenderPipeline: desc => desc }, getPipeline: method('getPipeline') };
  const unique = new Set();
  for (const samples of [1,4]) {
    for (const mode of [0,1,2,3,4,5,6,7,255]) {
      for (const [main,mirror] of [[true,false],[false,true],[false,false]]) {
        const args = [samples,mode === 3,mode,main,mirror];
        const p = terrain.getPipeline(...args);
        assert.equal(p,terrain.getPipeline(...args));
        assert.deepEqual(p.vertex.constants,{SURFACE:mode,COAST_MAIN:+main,COAST_MIRROR:+mirror});
        assert.deepEqual(p.vertex.constants,p.fragment.constants);
        unique.add(p);
      }
    }
  }
  assert.equal(unique.size,54);
});

test('switches material once per homogeneous group while retaining draw ranges and camera', () => {
  const modes = [], bindings = [], draws = [];
  const pass = {
    setPipeline:p => modes.push(p),
    setBindGroup:(i,g) => bindings.push([i,g]),
    setVertexBuffer(){}, draw:(...args) => draws.push(args),
  };
  const _floaterGroups = [2,2,6,2].map((mode,start) => ({mode,start,count:1,draw:{bg:start},vertexCount:123}));
  method('_drawProps').call({_floaterGroups,getPipeline:(msaa,twoSided,mode) => mode},pass,4,'camera',null);
  assert.deepEqual(modes,[2,6,2]);
  assert.deepEqual(bindings,[[0,'camera'],[1,0],[1,1],[1,2],[1,3]]);
  assert.deepEqual(draws,_floaterGroups.map(g => [123,1,0,g.start]));
});

test('all 256 impact combinations preserve source slots, order and inland sentinels', () => {
  const main = transform(before('main.js'),'main.js');
  const writer = main.slice(main.indexOf('let hasImpacts = 0;'),main.indexOf('frameHasImpacts = hasImpacts > 0;'));
  const write = Function('f','floaters','terrain',writer);
  const shared = transform(before('water/waterWgsl.js'),'water/waterWgsl.js');
  assert.match(shared,/let end = min\(u32\(u_w.rockParams.w\), 8u\);\s+for \(var i = 0u; i < end;/);
  const f = new Float32Array(300);
  for (let mask = 0; mask < 256; mask++) {
    const impacts = Array.from({length:8},(_,i) => ({t:(mask >> i) & 1 ? 49 : 0,amp:i+1,size:i+.5}));
    write(f,{impacts,time:50},{inland:false});
    const slots = [];
    for (let i = 0; i < f[203]; i++) if (f[223 + i * 4] > 0) slots.push(i);
    const old = impacts.map((e,i) => i).filter(i => 50 - impacts[i].t < 30);
    assert.deepEqual(slots,old);
    assert.equal(f[203],(old.at(-1) ?? -1)+1);
    write(f,{impacts,time:50},{inland:true});
    assert.equal(f[203],-1);
  }
});

test('slope moments move unchanged, ahead of the analytic waves', () => {
  const source = before('water/OceanSurface.js');
  const after = transform(source,'water/OceanSurface.js');
  for (const expr of [/let variance = max\(s0\.zw[^;]+;/,/let jac = mix\(1\.0, t0,[^;]+;/]) {
    const original = source.replaceAll('\r','').match(expr)[0];
    const pos = after.indexOf(original);
    assert.ok(pos > after.indexOf('let spectrumSlope =') && pos < after.indexOf('let shore = shoreWavesFrag('));
    assert.equal(pos,after.lastIndexOf(original));
  }
});

test('16-bit polar draws preserve every indexed vertex, seam and near-guard prefix', () => {
  const source = transform(before('water/OceanSurface.js'),'water/OceanSurface.js');
  const start = source.indexOf('function packPolarGrid(');
  const end = source.indexOf('export function buildPolarGrid(', start);
  const pack = Function(source.slice(start,end) + 'return packPolarGrid;')();
  for (const angular of [ANGULAR, ANGULAR / 2]) {
    const grid = buildPolarGrid(angular);
    const packed = pack({...grid,angular});
    assert.equal(packed.indices.byteLength * 2,grid.indices.byteLength);
    assert.ok(packed.verts.byteLength + packed.indices.byteLength < grid.verts.byteLength + grid.indices.byteLength);
    assert.equal(packed.coreCount,grid.coreCount);
    assert.deepEqual(packed.sectors.map(({baseVertex,...s}) => s),grid.sectors);
    const xy = new Uint32Array(grid.verts.buffer);
    const output = new Uint32Array(packed.verts.buffer);
    const draws = [{firstIndex:0,count:grid.coreCount,baseVertex:0},...packed.sectors];
    for (const {firstIndex,count,baseVertex} of draws) {
      for (let i = firstIndex; i < firstIndex + count; i++) {
        const src = grid.indices[i] * 2;
        const dst = (packed.indices[i] + baseVertex) * 2;
        if (xy[src] !== output[dst] || xy[src+1] !== output[dst+1]) assert.fail('Polar vertex mismatch at index ' + i);
      }
    }
  }
});

test('submerged variant has an independent fragment pipeline and identical vertex constants', () => {
  const source = submerged(terrain,'scene/terrain.js');
  const renderer = { _pipes:new Map(), device:{createRenderPipeline:d => d}, getPipeline:method('getPipeline',source) };
  const sand = renderer.getPipeline(4,false,0,true);
  const bed = renderer.getPipeline(4,false,0,true,false,true);
  assert.notEqual(sand,bed);
  assert.equal(sand.fragment.constants.COAST_BED,0);
  assert.equal(bed.fragment.constants.COAST_BED,1);
  assert.deepEqual(sand.vertex.constants,bed.vertex.constants);
  assert.equal(renderer.getPipeline(4,false,0,true,false,true),bed);
});

test('submerged ranges retain draw order, shallow transition and all reflection ranges', () => {
  const source = submerged(terrain,'scene/terrain.js');
  const start = source.indexOf('function drawCoastRanges(');
  const end = source.indexOf('\n}',start);
  const draw = Function('visible',source.slice(start,end+2) + 'return drawCoastRanges;')((_,b) => b[0]);
  const heights = [-2,-1.31,-1.3,-1,-0.8,-0.2,0.4,-1.9,-2.1,-1.4,-1.4,-1.1];
  const ranges = heights.map((y,i) => ({bounds:[i !== 8,0,0,0,y], first:i*3, end:(i+1)*3}));
  for (const bed of ['bed',null]) {
    let pipeline = 'sand';
    const calls = [];
    const pass = {
      setPipeline(p) {pipeline = p;},
      drawIndexed(count, n, first) {calls.push([pipeline,first,count]);},
    };
    draw(pass,[{ranges}],[true],null,'sand',bed);
    if (bed) assert.deepEqual(calls,[['bed',0,6],['sand',6,15],['bed',21,3],['bed',27,6],['sand',33,3]]);
    else assert.deepEqual(calls,[['sand',0,24],['sand',27,9]]);
  }
});
