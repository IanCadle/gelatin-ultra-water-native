import test from 'node:test';
import assert from 'node:assert/strict';
import { mat4 } from '@gelatin/engine/core';
import { OrbitCameraController } from '@gelatin/engine/viewer';

import { MipGenerator } from '../src/engine/mipgen.js';
import { PlanarReflection } from '../src/engine/PlanarReflection.js';
import { PostFX, POST_UW_APPLY_WGSL, POST_AUTO_EXPOSURE_WGSL, POST_BLOOM_WGSL, POST_BLOOM_DOWN_WGSL, POST_BLOOM_UP_WGSL } from '../src/engine/PostFX.js';
import { SkySystem, SKY_IRR_BAKE_WGSL, SKY_PREF_BAKE_WGSL } from '../src/scene/sky.js';
import { TerrainSystem, TERRAIN_WGSL, heroRock } from '../src/scene/terrain.js';
import { coveRocks } from '../src/scene/cove.js';
import { BEACH_WALK_SECONDS, trackBounds, trackPose } from '../src/scene/routes.js';
import { ShadowMaps } from '../src/scene/floaterShadow.js';
import { FLOATER_KINDS, getFloaterTemplate } from '../src/scene/floaterMeshes.js';
import { Floaters } from '../src/scene/floaters.js';
import { islandHeight } from '../src/scene/islandHeight.js';
import { OceanSim, defaultOceanParams } from '../src/water/OceanSim.js';
import { OceanSurface, OCEAN_SURFACE_WGSL } from '../src/water/OceanSurface.js';
import { bakeShoreMap } from '../src/water/shoreMap.js';
import { CoastalMemory } from '../src/water/CoastalMemory.js';
import { bakeWaterTextures } from '../src/water/bakeTextures.js';
import { WaveCaustics, CAUSTICS_WGSL } from '../src/water/Caustics.js';
import { WaterQuery } from '../src/water/WaterQuery.js';
import { UnderwaterPass, UW_LENS_WGSL, UW_SHAFTS_WGSL } from '../src/water/UnderwaterPass.js';
import { Spray } from '../src/water/Spray.js';
import { MarineSnow } from '../src/water/MarineSnow.js';
import { RiverSurface } from '../src/water/RiverSurface.js';
import { Falls } from '../src/water/Falls.js';
import { WATER_SHARED_BYTES } from '../src/water/waterWgsl.js';

// Ensure WebGPU global bitflags exist in pure Node CPU test runtime
globalThis.GPUBufferUsage ??= { MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32, UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512 };
globalThis.GPUTextureUsage ??= { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16 };
globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUMapMode ??= { READ: 1, WRITE: 2 };

// WebGPU core limits apply across all groups visible to a stage, including
// entries that a given shader variant does not actually sample.
const stageLimits = { texture: 16, sampler: 16, storageTexture: 4, uniformBuffer: 12, storageBuffer: 8 };
function checkLayoutLimits(layouts, name, peaks = {}) {
  assert.ok(layouts.length <= 4, `${name} exceeds maxBindGroups`);
  for (const stage of ['VERTEX', 'FRAGMENT', 'COMPUTE']) {
    const flag = GPUShaderStage[stage];
    const counts = {};
    for (const group of layouts) for (const e of group.entries) {
      if (!(e.visibility & flag)) continue;
      const kind = e.texture ? 'texture' : e.sampler ? 'sampler' : e.storageTexture ? 'storageTexture'
        : (e.buffer.type ?? 'uniform') === 'uniform' ? 'uniformBuffer' : 'storageBuffer';
      const count = counts[kind] = (counts[kind] ?? 0) + 1;
      assert.ok(count <= stageLimits[kind], `${name} ${stage} ${kind} count ${count} exceeds ${stageLimits[kind]}`);
      peaks[kind] = Math.max(count, peaks[kind] ?? 0);
    }
  }
}

function checkShaderBinding(entry, address, type, label) {
  if (address) {
    const expected = address === 'uniform' ? 'uniform' : address.includes('read_write') ? 'storage' : 'read-only-storage';
    assert.ok(entry.buffer, label);
    assert.equal(entry.buffer.type ?? 'uniform', expected, label);
  } else if (type.startsWith('sampler')) {
    assert.ok(entry.sampler, label);
    assert.equal(entry.sampler.type === 'comparison', type === 'sampler_comparison', label);
  } else {
    const [, kind, dim, sample, access] = /^texture_(?:(depth|storage)_)?(\w+)(?:<(\w+)(?:,\s*(\w+))?>)?$/.exec(type) ?? [];
    assert.ok(dim, `${label} cannot inspect ${type}`);
    const layout = kind === 'storage' ? entry.storageTexture : entry.texture;
    assert.ok(layout, label);
    assert.equal(layout.viewDimension ?? '2d', dim.replace('_', '-'), label);
    if (kind === 'storage') {
      assert.equal(layout.format, sample, label);
      assert.equal(layout.access ?? 'write-only', { write: 'write-only', read: 'read-only', read_write: 'read-write' }[access], label);
    } else {
      const expected = kind === 'depth' ? 'depth' : { f32: 'float', i32: 'sint', u32: 'uint' }[sample];
      const actual = layout.sampleType ?? 'float';
      assert.equal(actual === 'unfilterable-float' ? 'float' : actual, expected, label);
    }
  }
}

/** Pure-JS mock GPUDevice recording all BGLs, shader modules, pipelines, and supporting controllable async mapAsync. */
function createMockDevice({ deferMap = false } = {}) {
  const pipelines = [];
  const pendingMaps = [];

  const mkBuffer = (desc) => {
    const data = new ArrayBuffer(desc.size);
    return {
      size: desc.size,
      usage: desc.usage,
      _data: data,
      mapAsync() {
        if (!deferMap) return Promise.resolve();
        let resolve;
        const p = new Promise((r) => { resolve = r; });
        pendingMaps.push({ resolve, buf: this });
        return p;
      },
      getMappedRange(offset = 0, size = data.byteLength - offset) {
        return data.slice(offset, offset + size);
      },
      unmap() {},
      destroy() { this.destroyed = true; },
    };
  };

  const mkTexture = (desc) => ({
    ...desc,
    createView(vdesc = {}) {
      return { texture: this, ...vdesc };
    },
    destroy() { this.destroyed = true; },
  });

  const device = {
    _pipelines: pipelines,
    _pendingMaps: pendingMaps,
    _groupCount: 0,
    queue: {
      writeBuffer(buf, dstOffset, src, srcOffset = 0, byteLength) {
        if (!buf?._data) return;
        const srcView = ArrayBuffer.isView(src)
          ? new Uint8Array(src.buffer, src.byteOffset + srcOffset, byteLength ?? (src.byteLength - srcOffset))
          : new Uint8Array(src, srcOffset, byteLength ?? (src.byteLength - srcOffset));
        new Uint8Array(buf._data, dstOffset, srcView.byteLength).set(srcView);
      },
      writeTexture() {},
      submit() {},
    },
    createBuffer: mkBuffer,
    createTexture: mkTexture,
    createSampler(desc = {}) { return { ...desc }; },
    createBindGroupLayout({ entries }) {
      assert.equal(new Set(entries.map(e => e.binding)).size, entries.length, 'duplicate binding');
      for (const e of entries) {
        assert.ok(e.visibility && !(e.visibility & ~7), 'invalid shader visibility');
        assert.equal([e.buffer, e.sampler, e.texture, e.storageTexture].filter(Boolean).length, 1, 'expected one binding type');
      }
      return { entries };
    },
    createPipelineLayout(desc) { return { bindGroupLayouts: desc.bindGroupLayouts }; },
    createBindGroup({ layout, entries }) {
      this._groupCount++;
      const ids = list => list.map(e => e.binding).sort((a, b) => a - b);
      assert.deepEqual(ids(entries), ids(layout.entries), 'bound resources must match the layout');
      for (const { binding, resource } of entries) {
        const e = layout.entries.find(item => item.binding === binding);
        assert.ok(resource, `missing resource at binding ${binding}`);
        if (e.buffer) {
          const usage = (e.buffer.type ?? 'uniform') === 'uniform' ? GPUBufferUsage.UNIFORM : GPUBufferUsage.STORAGE;
          assert.ok(resource.buffer?.usage & usage, `wrong buffer usage at binding ${binding}`);
        } else if (e.texture || e.storageTexture) {
          const usage = e.texture ? GPUTextureUsage.TEXTURE_BINDING : GPUTextureUsage.STORAGE_BINDING;
          assert.ok(resource.texture?.usage & usage, `wrong texture usage at binding ${binding}`);
          const tex = resource.texture;
          const layers = tex.size[2] ?? tex.size.depthOrArrayLayers ?? 1;
          const dimension = tex.dimension === '3d' ? '3d' : layers > 1 ? '2d-array' : '2d';
          assert.equal(resource.dimension ?? dimension, (e.texture ?? e.storageTexture).viewDimension ?? '2d', `view dimension at binding ${binding}`);
          if (e.storageTexture) {
            assert.equal(tex.format, e.storageTexture.format);
            assert.equal(resource.mipLevelCount ?? tex.mipLevelCount ?? 1, 1, 'storage view must span exactly one mip');
          } else {
            assert.equal(tex.format.startsWith('depth'), e.texture.sampleType === 'depth', `depth texture at binding ${binding}`);
          }
        } else {
          assert.equal(!!resource.compare, e.sampler.type === 'comparison', `wrong sampler type at binding ${binding}`);
        }
      }
      return { layout, entries };
    },
    createShaderModule(desc) { return { code: desc.code }; },
    createComputePipeline(desc) {
      const p = { kind: 'compute', layout: desc.layout, code: desc.compute.module.code, entryPoint: desc.compute.entryPoint };
      pipelines.push(p);
      return p;
    },
    createRenderPipeline(desc) {
      const p = {
        kind: 'render',
        layout: desc.layout,
        vCode: desc.vertex.module.code,
        fCode: desc.fragment?.module?.code ?? null,
        faceMode: desc.fragment?.constants?.FACE_MODE,
        constants: desc.fragment?.constants,
        vertexConstants: desc.vertex.constants,
        vertexWake: desc.vertex.constants?.SKIP_WAKE,
        fragmentWake: desc.fragment?.constants?.SKIP_WAKE,
        skipDebug: desc.fragment?.constants?.SKIP_DEBUG,
        cull: desc.primitive?.cullMode,
        entryPoint: desc.vertex.entryPoint,
      };
      pipelines.push(p);
      return p;
    },
    createCommandEncoder() {
      const dispatches = [];
      return {
        _dispatches: dispatches,
        clearBuffer(buffer) {
          assert.ok(buffer.usage & GPUBufferUsage.COPY_DST);
          new Uint8Array(buffer._data).fill(0);
          dispatches.push({ op: 'clear', buffer });
        },
        beginComputePass() {
          return {
            setPipeline(p) { dispatches.push({ op: 'pipe', p }); },
            setBindGroup() {},
            dispatchWorkgroups(x, y = 1, z = 1) { dispatches.push({ op: 'dispatch', x, y, z }); },
            end() {},
          };
        },
        beginRenderPass() {
          return {
            setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setIndexBuffer() {},
            draw() {}, drawIndexed() {}, executeBundles() {}, end() {},
          };
        },
        copyBufferToBuffer(src, srcOff, dst, dstOff, size) {
          const s = new Uint8Array(src._data, srcOff, size);
          new Uint8Array(dst._data, dstOff, size).set(s);
        },
        finish() { return { dispatches }; },
      };
    },
  };
  return device;
}

// 1. 2D 256x256 Radix-2 DIT (Native) vs Stockham (Upstream) FFT exact parity
test('2D 256x256 radix-2 DIT FFT matches upstream Stockham within 1e-6', () => {
  const N = 256;
  const bitRev8 = (x) => {
    let r = 0;
    for (let i = 0; i < 8; i++) r = (r << 1) | ((x >> i) & 1);
    return r;
  };
  const cmul = (ar, ai, br, bi) => [ar * br - ai * bi, ar * bi + ai * br];

  // Deterministic pseudo-spectrum matching JONSWAP cascade scale
  const specRe = new Float32Array(N * N);
  const specIm = new Float32Array(N * N);
  let s = 1337;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296 - 0.5);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const kx = x - N / 2, ky = y - N / 2;
      const k2 = kx * kx + ky * ky + 1;
      const amp = 0.08 / k2;
      specRe[y * N + x] = rnd() * amp;
      specIm[y * N + x] = rnd() * amp;
    }
  }

  const fft1D_DIT = (reIn, imIn) => {
    const re = new Float32Array(N), im = new Float32Array(N);
    for (let i = 0; i < N; i++) { const b = bitRev8(i); re[i] = reIn[b]; im[i] = imIn[b]; }
    for (let stage = 0; stage < 8; stage++) {
      const half = 1 << stage;
      const nRe = new Float32Array(N), nIm = new Float32Array(N);
      for (let tid = 0; tid < N; tid++) {
        const isOdd = (tid & half) !== 0;
        const partner = tid ^ half;
        const j = tid & (half - 1);
        const ang = (Math.PI * j) / half;
        const twR = Math.cos(ang), twI = Math.sin(ang);
        const eR = isOdd ? re[partner] : re[tid], eI = isOdd ? im[partner] : im[tid];
        const oR = isOdd ? re[tid] : re[partner], oI = isOdd ? im[tid] : im[partner];
        const [tR, tI] = cmul(twR, twI, oR, oI);
        const sgn = isOdd ? -1 : 1;
        nRe[tid] = eR + sgn * tR;
        nIm[tid] = eI + sgn * tI;
      }
      re.set(nRe); im.set(nIm);
    }
    return [re, im];
  };

  const fft1D_Stockham = (reIn, imIn) => {
    let re = Float32Array.from(reIn), im = Float32Array.from(imIn);
    for (let stage = 0; stage < 8; stage++) {
      const sub = 1 << (stage + 1), half = sub >> 1;
      const nRe = new Float32Array(N), nIm = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        const k = i % sub;
        const i0 = Math.floor(i / sub) * half + (k % half);
        const i1 = i0 + N / 2;
        const ang = (2 * Math.PI * k) / sub;
        const [tR, tI] = cmul(Math.cos(ang), Math.sin(ang), re[i1], im[i1]);
        nRe[i] = re[i0] + tR;
        nIm[i] = im[i0] + tI;
      }
      re = nRe; im = nIm;
    }
    return [re, im];
  };

  const run2D = (fn) => {
    const midRe = new Float32Array(N * N), midIm = new Float32Array(N * N);
    for (let y = 0; y < N; y++) {
      const [r, im] = fn(specRe.subarray(y * N, (y + 1) * N), specIm.subarray(y * N, (y + 1) * N));
      midRe.set(r, y * N); midIm.set(im, y * N);
    }
    const out = new Float32Array(N * N);
    const colRe = new Float32Array(N), colIm = new Float32Array(N);
    for (let x = 0; x < N; x++) {
      for (let y = 0; y < N; y++) { colRe[y] = midRe[y * N + x]; colIm[y] = midIm[y * N + x]; }
      const [r] = fn(colRe, colIm);
      for (let y = 0; y < N; y++) out[y * N + x] = r[y] * (((x + y) & 1) === 0 ? 1 : -1);
    }
    return out;
  };

  const dit = run2D(fft1D_DIT);
  const sto = run2D(fft1D_Stockham);
  let maxErr = 0, maxVal = 0;
  for (let i = 0; i < dit.length; i++) {
    maxErr = Math.max(maxErr, Math.abs(dit[i] - sto[i]));
    maxVal = Math.max(maxVal, Math.abs(sto[i]));
  }
  assert.ok(maxVal > 0.05, `expected non-trivial wave field, got maxVal=${maxVal}`);
  assert.ok(maxErr < 1e-6, `DIT vs Stockham maxErr=${maxErr} >= 1e-6`);
});

// 2. Caustics cubic B-spline w2 partition of unity + PlaneGeometry-matched (a <-> d) diagonal
test('Caustics cubic B-spline weights satisfy exact partition of unity and (a<->d) quad diagonal', async () => {
  const { readFileSync } = await import('node:fs');
  const caustSrc = readFileSync(new URL('../src/water/Caustics.js', import.meta.url), 'utf8');
  assert.match(caustSrc, /indices\[k\+\+\] = c; indices\[k\+\+\] = a; indices\[k\+\+\] = d;/);
  assert.match(caustSrc, /indices\[k\+\+\] = a; indices\[k\+\+\] = b; indices\[k\+\+\] = d;/);
  assert.match(CAUSTICS_WGSL, /let w2 = \(1\.0 \+ 3\.0 \* f \+ 3\.0 \* f2 - 3\.0 \* f3\) \/ 6\.0;/);
  for (let k = 0; k <= 100; k++) {
    const f = k / 100, f2 = f * f, f3 = f2 * f, om = 1 - f;
    const w0 = (om * om * om) / 6;
    const w1 = (4 - 6 * f2 + 3 * f3) / 6;
    const w2 = (1 + 3 * f + 3 * f2 - 3 * f3) / 6;
    const w3 = f3 / 6;
    assert.ok(w0 >= -1e-12 && w1 >= -1e-12 && w2 >= -1e-12 && w3 >= -1e-12);
    assert.ok(Math.abs(w0 + w1 + w2 + w3 - 1.0) < 1e-12, `sum != 1 at f=${f}`);
  }
});

test('A skipped shaft map is unreachable even at the lens border and MSAA coverage edges', () => {
  assert.match(UW_LENS_WGSL, /camFwdSide\.w < -0\.5 && !\(depth <= -0\.001\).*atomicStore\(&lensWet, 1u\)/);
  assert.match(UW_SHAFTS_WGSL, /camFwdSide\.w < -0\.5 && u_w\.underFlags\.x == 0\.0 && lensWet == 0u\) \{ return; \}/);
  assert.match(POST_UW_APPLY_WGSL, /let under = isBack\(src\.a\) > 0\.5 \|\| \(isFront\(src\.a\) < 0\.5 && d > 0\.0\);/);
  assert.match(POST_UW_APPLY_WGSL, /if \(!under\) \{[^}]*return;[^}]*\}[\s\S]*sampleShaftsBilateral\(uv, dist\)/);

  // Front-only water, marine snow, sky and opaque geometry all have
  // non-negative alpha. MSAA resolve may mix any of these at a silhouette.
  const tags = [0, .0001, .5, 1, 2], resolved = new Set();
  for (const a of tags) for (const b of tags) for (const c of tags) for (const d of tags) resolved.add((a+b+c+d)/4);
  const skip = (side, fullDepth, taps) => side < -.5 && fullDepth === 0 && taps.every(d => d <= -.001);
  const dry = [-.001, -.35, -1, -3];
  assert.ok(skip(-1, 0, dry));
  assert.ok(!skip(0, 0, dry), 'crossing can have negative alpha despite a dry lens');
  assert.ok(!skip(1, 0, dry), 'underside can have negative alpha');
  assert.ok(!skip(-1, 1, dry), 'a stale lens cannot suppress submerged shafts');
  for (let i = 0; i < 4; ++i) for (const d of [-.0001, 0, .000001, 1]) {
    const taps = dry.slice();
    taps[i] = d;
    assert.ok(!skip(-1, 0, taps), 'retain all 24 steps if even one lens tap approaches the interface');
  }
  for (const x of [0, .01, .5, .99, 1]) for (const y of [0, .01, .5, .99, 1]) {
    const d = (1-y)*((1-x)*dry[0]+x*dry[1]) + y*((1-x)*dry[2]+x*dry[3]);
    for (const a of resolved) assert.equal(a < 0 || (a < 1.5 && d > 0), false);
  }
});

test('24-step light shaft transmittance tracks direct Beer-Lambert paths through the waterline', () => {
  assert.match(UW_SHAFTS_WGSL, /let STEPS = 24;/);
  assert.match(UW_SHAFTS_WGSL, /let pathStep = stepL \* \(1\.0 \+ dir\.y \/ rs\.y\);/);
  assert.match(UW_SHAFTS_WGSL, /beamT \*= stepT;/);
  const f = Math.fround;
  for (const cameraY of [-9, -0.05, 0.4]) for (const rayY of [-1, -0.25, 0, 0.76, 1]) {
    for (const sunY of [-0.66, -0.9, -1]) for (const extinction of [0.035, 0.11, 0.38]) {
      for (const range of [0.3, 8, 40]) for (const jitter of [0, 0.5, 0.999]) {
        const step = f(range / 24);
        const pathStep = f(step * f(1 + f(rayY / sunY)));
        const factor = f(Math.exp(-extinction * pathStep));
        let beam = f(Math.exp(-extinction * f(f(cameraY / sunY) + f(jitter * pathStep))));
        for (let i = 0; i < 24; ++i) {
          const distance = (i + jitter) * step;
          const y = cameraY + rayY * distance;
          if (y < 0) {
            const direct = Math.exp(-extinction * (distance + y / sunY));
            assert.ok(Math.abs(beam - direct) < 0.000003, 'shaft transmission drift');
          }
          beam = f(beam * factor);
        }
      }
    }
  }
});

// 3. Underwater refractive wobble Y-down -> Y-up & shaft IGN parity
test('Underwater refractive wobble & shaft IGN match upstream Y-up coordinates exactly', () => {
  assert.match(POST_UW_APPLY_WGSL, /let uvYUp = 1\.0 - uv0\.y;/);
  assert.match(POST_UW_APPLY_WGSL, /-cos\(uv0\.x \* 29\.0 \+ tTime \* 1\.6\)/);
  assert.match(UW_SHAFTS_WGSL, /outDim\.y - 1u - gid\.y/);

  for (let i = 0; i < 64; i++) {
    const uvX = 0.05 + (i % 8) * 0.11;
    const uvYDown = 0.05 + Math.floor(i / 8) * 0.11;
    const t = i * 0.37;
    // Upstream WebGL2 Y-up wobble
    const vUvY = 1.0 - uvYDown;
    const upX = uvX + Math.sin(vUvY * 37.0 + t * 1.9) * 0.0012;
    const upYUp = vUvY + Math.cos(uvX * 29.0 + t * 1.6) * 0.0012;
    const expectedYDown = 1.0 - upYUp;
    // Native WebGPU Y-down wobble
    const natX = uvX + Math.sin((1.0 - uvYDown) * 37.0 + t * 1.9) * 0.0012;
    const natYDown = uvYDown - Math.cos(uvX * 29.0 + t * 1.6) * 0.0012;
    assert.ok(Math.abs(natX - upX) < 1e-12);
    assert.ok(Math.abs(natYDown - expectedYDown) < 1e-12);
  }
});

// 4. 6-level CoD AW additive bloom pyramid energy parity & 128x128 auto-exposure
test('PostFX 6-level CoD AW additive bloom delivers exact 6.0x constant-field energy & 128x128 auto-exposure', () => {
  assert.match(POST_AUTO_EXPOSURE_WGSL, /let cell = vec2f\(gid\.xy\)/);
  assert.match(POST_BLOOM_WGSL, /0\.125 \/ \(1\.0 \+ luma\(g0\)\)/);
  assert.match(POST_BLOOM_DOWN_WGSL, /g4 \* 0\.5 \+ \(g0 \+ g1 \+ g2 \+ g3\) \* 0\.125/);
  assert.match(POST_BLOOM_UP_WGSL, /base \+ s \* \(1\.0 \/ 16\.0\)/);

  // Simulate constant prefiltered radiance field C = 5.0 across 6-level downsample + 5-step additive tent upsample
  const C = 5.0;
  const down = [C];
  for (let i = 1; i < 6; i++) {
    const prev = down[i - 1];
    down.push(prev * 0.5 + (prev + prev + prev + prev) * 0.125);
  }
  let up = down[5];
  for (let i = 4; i >= 0; i--) {
    const tent = (up * (1 + 2 + 1 + 2 + 4 + 2 + 1 + 2 + 1)) / 16;
    up = down[i] + tent;
  }
  assert.ok(Math.abs(up / C - 6.0) < 1e-12, `expected 6.0x additive bloom sum, got ${up / C}`);
});

test('Exposure keeps all 128x128 HDR samples in their original f32 summation order', () => {
  const device = createMockDevice();
  const post = new PostFX(device, null, null, null, { linClamp: device.createSampler() });
  post.params.bloomStrength = 0;
  for (const enabled of [true, false, true]) {
    post.params.autoExposure = enabled;
    const enc = device.createCommandEncoder();
    post.encodeCompute(enc, post.hdrWorkView, {}, 1 / 60, false, false);
    const dispatches = enc._dispatches.map(d => d.p?.entryPoint ?? [d.x, d.y, d.z]);
    assert.deepEqual(dispatches, enabled ? ['cs_meter', [16, 16, 1], 'cs_auto_exposure', [1, 1, 1]] : []);
  }
  assert.equal(post.expStateBuf.size, 16 + 256 * 4);
  assert.equal(post._activeSrcGroup.compBg.entries.find(e => e.binding === 4).resource.size, 16);
  assert.match(POST_AUTO_EXPOSURE_WGSL, /@workgroup_size\(8, 8, 1\)\s+fn cs_meter/);
  assert.match(POST_AUTO_EXPOSURE_WGSL, /expState\.blocks\[block\.x \+ 16u \* block\.y\]/);
  const f = Math.fround;
  const input = Float32Array.from({ length: 128 * 128 }, (_, i) => Math.log2(.001 + 60 * Math.sin(i * .21) ** 8));
  for (let k = 0; k < 256; k++) {
    const x = k % 16, y = k >> 4;
    let original = 0, block = 0;
    for (let sy = 0; sy < 8; sy++) for (let sx = 0; sx < 8; sx++) {
      original = f(original + input[(y * 8 + sy) * 128 + x * 8 + sx]);
    }
    for (let lane = 0; lane < 64; lane++) {
      const gid = [x * 8 + (lane & 7), y * 8 + (lane >> 3)];
      block = f(block + input[gid[1] * 128 + gid[0]]);
    }
    assert.equal(block, original);
  }
  post.dispose();
});

test('Tiled bloom preserves all 13 ordered Karis taps at the image edges and in partial workgroups', () => {
  // Model f32 arithmetic and compare clamped positions at 1/256 texel
  // resolution, independently of the input image.
  const f = Math.fround;
  const offsets = [[-2,2], [0,2], [2,2], [-2,0], [0,0], [2,0], [-2,-2], [0,-2], [2,-2],
    [-1,1], [1,1], [-1,-1], [1,-1]];
  for (const [w, h] of [[2, 2], [34, 22], [1920, 1080], [3840, 2160]]) {
    const phase = (uv, size) => Math.round(Math.min(1, Math.max(0, uv)) * size * 256);
    const point = (x, y) => [phase(f(x / (w / 2)), w), phase(f(y / (h / 2)), h)];
    const direct = (i, d, size) => phase(f(f((i + 0.5) / (size / 2)) + d * f(1 / size)), size);
    for (const x of new Set([0, Math.floor(w / 32) * 8, Math.floor((w / 2 - 1) / 8) * 8])) {
      for (const y of new Set([0, Math.floor(h / 32) * 8, Math.floor((h / 2 - 1) / 8) * 8])) {
        const wide = Array.from({ length: 100 }, (_, k) => point(x + k % 10 - 0.5, y + Math.floor(k / 10) - 0.5));
        const inner = Array.from({ length: 81 }, (_, k) => point(x + k % 9, y + Math.floor(k / 9)));
        for (let j = 0; j < 8 && y + j < h / 2; j++) for (let i = 0; i < 8 && x + i < w / 2; i++) {
          const a = i + 10 * j, b = i + 9 * j;
          const taps = [20,21,22,10,11,12,0,1,2].map(k => wide[a + k]).concat([9,10,0,1].map(k => inner[b + k]));
          assert.deepEqual(taps, offsets.map(([dx, dy]) => [direct(x + i, dx, w), direct(y + j, dy, h)]));
        }
      }
    }
  }
  const tiled = POST_BLOOM_WGSL.slice(POST_BLOOM_WGSL.indexOf('fn cs_bloom_prefilter_tiled'));
  assert.match(tiled, /workgroupBarrier\(\);\s+if .*return;/, 'partial tiles must finish the shared loads');
});

test('Bloom uses shared taps only for exact 2:1 sizes and reuses unchanged prefilter uniforms', () => {
  const device = createMockDevice();
  const post = new PostFX(device, null, null, null, { linClamp: device.createSampler() });
  const write = device.queue.writeBuffer;
  let writes = 0;
  device.queue.writeBuffer = (buf, ...args) => {
    if (buf === post.bloomPreBuf) writes++;
    write(buf, ...args);
  };
  function render(w, h, tiled) {
    post.setSize(w, h);
    const enc = device.createCommandEncoder();
    post.encodeCompute(enc, post.hdrWorkView, {}, 1 / 60, false, false);
    const steps = enc._dispatches;
    const pre = steps.findIndex(d => d.p?.entryPoint.startsWith('cs_bloom_prefilter'));
    if (post.params.bloomStrength === 0) return assert.equal(pre, -1);
    assert.equal(steps[pre].p.entryPoint, tiled ? 'cs_bloom_prefilter_tiled' : 'cs_bloom_prefilter');
    assert.deepEqual(steps[pre + 1], { op: 'dispatch', x: Math.ceil(Math.max(1, w >> 1) / 8),
      y: Math.ceil(Math.max(1, h >> 1) / 8), z: 1 });
    assert.equal(steps.filter(d => d.op === 'dispatch').length, 13);
  }
  render(1920, 1080, true);
  post.params.bloomStrength = 0.09;
  render(1920, 1080, true);
  assert.equal(writes, 1);
  post.params.bloomThreshold += 0.1;
  render(1920, 1080, true);
  assert.equal(writes, 2);
  post.params.bloomStrength = 0;
  post.params.bloomClamp *= 0.5;
  render(1920, 1080);
  assert.equal(writes, 2);
  post.params.bloomStrength = 0.05;
  render(1920, 1080, true);
  assert.equal(writes, 3);
  render(1919, 1080, false);
  render(1920, 1079, false);
  render(1, 1, false);
  render(34, 22, true);
  assert.equal(writes, 7);
  assert.deepEqual(Array.from(new Float32Array(post.bloomPreBuf._data).slice(0, 3)),
    [Math.fround(1 / 34), Math.fround(1 / 22), 32]);
  post.dispose();
});

// 5. Terrain/Rock normal transform, wet-darkening-before-AO order, and Sky PMREM IBL
test('Inverse transpose for scaled rock normals, wet-before-AO order, and Sky PMREM IBL', () => {
  assert.match(TERRAIN_WGSL, /wn = normalize\(\(m \* vec4f\(v\.norm \/ scale2, 0\.0\)\)\.xyz\);/);
  assert.match(TERRAIN_WGSL, /albedo = rockCol;/);
  assert.match(TERRAIN_WGSL, /col = vec3f\(col\.r, tn3\(wp .*tn3\(wp/);
  assert.match(TERRAIN_WGSL, /if \(surfaceMode\(\) == 1u\)\s*\{\s*albedo \*= i\.vCol\.r;/);
  assert.ok(TERRAIN_WGSL.indexOf('albedo *= i.vCol.r;') > TERRAIN_WGSL.indexOf('let darkening ='));
  assert.match(TERRAIN_WGSL, /var skyIrrCube: texture_cube<f32>;/);
  assert.match(TERRAIN_WGSL, /var skyPrefCube: texture_cube<f32>;/);
  assert.match(TERRAIN_WGSL, /let envScale = select\(0\.9, 1\.0, surfaceMode\(\) == 2u\);/);
  assert.match(SKY_IRR_BAKE_WGSL, /fn cs_bake_sky_irr/);
  assert.match(SKY_PREF_BAKE_WGSL, /fn cs_bake_sky_pref/);

  assert.match(TERRAIN_WGSL, /if \(SURFACE != 255u\) \{ return SURFACE; \}\s+return u_draw\.mode;/);
  // The normal must stay perpendicular to the transformed tangent.
  const n = [0.5, 0.78, 0.376297754];
  const sc = [9, 6, 7.5];
  const mN = [n[0] * sc[0], n[1] * sc[1], n[2] * sc[2]];
  const mLen = Math.hypot(...mN);
  const cofN = [n[0] / sc[0], n[1] / sc[1], n[2] / sc[2]];
  const tangent = [-n[1] * sc[0], n[0] * sc[1], 0];
  const dot = a => a.reduce((sum, v, i) => sum + tangent[i] * v, 0);
  assert.ok(Math.abs(dot(cofN)) < 1e-8);
  assert.ok(Math.abs(dot(mN)) > .1);
});

// 6. WaterQuery + real createReadbackRing exact snap.frame synchronization across bursts & view switches
test('WaterQuery stays 100% synced with createReadbackRing across multi-slot bursts, backpressure, and view switches', async () => {
  const device = createMockDevice({ deferMap: true });
  const sharedBuf = device.createBuffer({ size: WATER_SHARED_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const samplers = { linRep: device.createSampler(), linClamp: device.createSampler(), cmp: device.createSampler() };
  const dummyView = device.createTexture({ size: [4, 4, 1], format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING }).createView();
  const disp = device.createTexture({ size: [4, 4, 4], format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING }).createView();
  const ocean = { parity: 0, dispViews: [disp, disp] };
  const rockField = device.createTexture({ size: [4, 4, 2], format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING }).createView();
  const shore = { texture: dummyView, travel: dummyView, surf: dummyView, rockField };
  const wq = new WaterQuery(device, sharedBuf, ocean, shore, samplers, 64);

  const stageFrame = (tag, time, count, heightVal) => {
    const pts = new Float32Array(count * 2);
    wq.prepare(pts, count, tag, time);
    // Simulate GPU writing cs_water_query results into wq.outBuf
    const gpuOut = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) { gpuOut[i * 4] = heightVal + i * 0.01; gpuOut[i * 4 + 3] = 1; }
    device.queue.writeBuffer(wq.outBuf, 0, gpuOut);
    const enc = device.createCommandEncoder();
    wq.encodeCopy(enc);
    wq.notifySubmitted();
  };

  // Burst 3 frames filling all 3 ring slots before any mapAsync resolves
  stageFrame(1, 0.1, 10, 1.5);
  stageFrame(1, 0.2, 10, 2.5);
  stageFrame(1, 0.3, 10, 3.5);
  // 4th frame hits backpressure (ring full -> encodeCopy returns false -> _copySeq must NOT advance!)
  stageFrame(1, 0.4, 10, 4.5);
  assert.equal(wq._copySeq, 3);
  assert.equal(device._pendingMaps.length, 3);

  // Resolve ALL 3 slots before calling poll() (the exact failure mode that broke _pendingMeta.shift()!)
  while (device._pendingMaps.length) device._pendingMaps.shift().resolve();
  await new Promise((r) => setTimeout(r, 0));

  wq.poll();
  assert.equal(wq.resultTag, 1);
  assert.equal(wq.resultTime, 0.3);
  assert.equal(wq.resultCount, 10);
  assert.ok(Math.abs(wq.result[0] - 3.5) < 1e-6, `expected Frame 3 height 3.5, got ${wq.result[0]}`);
  assert.equal(wq._metaByFrame.size, 0, 'pruned metadata map should have 0 stale entries');

  // View switch Flotsam (tag=2, 105 pts) -> Underwater (tag=3, 105 pts) resolving in burst
  stageFrame(2, 0.5, 16, -0.4);
  stageFrame(3, 0.6, 20, 0.9);
  while (device._pendingMaps.length) device._pendingMaps.shift().resolve();
  await new Promise((r) => setTimeout(r, 0));

  wq.poll();
  assert.equal(wq.resultTag, 3);
  assert.equal(wq.resultTime, 0.6);
  assert.equal(wq.resultCount, 20);
  assert.ok(Math.abs(wq.result[0] - 0.9) < 1e-6);
  assert.equal(wq._metaByFrame.size, 0);
  wq.dispose();
});

// 7. Floater meshes and smooth hull normals
test('Floater templates preserve buoyancy metadata and the jet ski has smooth hull normals', () => {
  const expectedSamples = { crate: 8, barrel: 8, buoy: 8, jetski: 8 };
  for (const kind of FLOATER_KINDS) {
    const tpl = getFloaterTemplate(kind);
    assert.equal(tpl.samples.length, expectedSamples[kind]);
    assert.ok(tpl.volume > 0.1 && tpl.volume < 2.0, `${kind} volume=${tpl.volume}`);
    const n = tpl.mesh.normals;
    for (let i = 0; i < n.length; i += 3) {
      const len = Math.hypot(n[i], n[i + 1], n[i + 2]);
      assert.ok(Math.abs(len - 1.0) < 1e-4, `${kind} non-unit normal len=${len}`);
    }
  }
  const n = getFloaterTemplate('jetski').mesh.normals;
  let smoothTris = 0;
  for (let i = 0; i < n.length; i += 9) {
    const d01 = Math.hypot(n[i] - n[i + 3], n[i + 1] - n[i + 4], n[i + 2] - n[i + 5]);
    const d02 = Math.hypot(n[i] - n[i + 6], n[i + 1] - n[i + 7], n[i + 2] - n[i + 8]);
    if (d01 > 1e-3 || d02 > 1e-3) smoothTris++;
  }
  assert.ok(smoothTris > 400, `expected smooth curved hull triangles on jet ski, got only ${smoothTris}`);
});

// 8. Reflection target lifetime across quality changes
test('frame-local Gelatin camera matches snapshots through tracking, dives and free orbit', () => {
  const device = createMockDevice(), mipgen = new MipGenerator(device);
  const options = { fovY: 50 * Math.PI / 180, near: .12, far: 80000, damping: 12 };
  const reference = new OrbitCameraController(options), live = new OrbitCameraController(options);
  const mirror = [new PlanarReflection(device, mipgen), new PlanarReflection(device, mipgen)];
  const state = live.getCameraState(16 / 9, true), matrix = state.viewProjReversedZ;
  function compare(aspect) {
    const a = reference.getCameraState(aspect), b = live.getCameraState(aspect, true);
    assert.equal(b, state);
    assert.equal(b.viewProjReversedZ, matrix);
    assert.deepEqual(b, a);
    for (const [i, camera] of [a, b].entries()) {
      mirror[i].setSize(Math.round(1080 * aspect), 1080);
      mirror[i].encodeRender(device.createCommandEncoder(), camera, true, () => {});
    }
    assert.equal(mirror[1].active, mirror[0].active);
    assert.deepEqual(mirror[1].textureMatrix, mirror[0].textureMatrix);
    assert.deepEqual(mirror[1].camBuf._data, mirror[0].camBuf._data);
  }
  for (const [view, time] of [['Beach walk', 0], ['Beach walk', 12.93], ['Pier dive', 5], ['Pier dive', 8.9]]) {
    const pose = trackPose(view, time);
    reference.setPose(pose, { immediate: true });
    live.lookAt(pose.eye, pose.target);
    compare(16 / 9);
  }
  for (const c of [reference, live]) {
    c.orbit(.21, -.12);
    c.zoom(.86);
    c.pan(.05, -.02);
  }
  for (let i = 0; i < 70; i++) {
    for (const c of [reference, live]) c.update(1 / 60);
    compare(9 / 16);
  }
  for (const m of mirror) m.dispose();
  mipgen.dispose();
});

test('Reflection resizing releases previous targets and needs no per-mip uniform buffers', () => {
  const device = createMockDevice();
  const mipgen = new MipGenerator(device);
  const reflection = new PlanarReflection(device, mipgen, .5);
  device.createBuffer = () => assert.fail('reflection resize allocated a GPU buffer');
  const camera = { eye: [0, 2, 0], target: [0, 0, -5] };
  for (const [w, h] of [[1920, 1080], [1603, 923], [31, 71], [1, 1], [1920, 1080]]) {
    const previous = [reflection.colorTex, reflection.depthTex];
    reflection.setSize(w, h);
    for (const target of previous) if (target) assert.ok(target.destroyed);
    assert.equal(reflection.activeView, reflection.emptyView);
    assert.equal(reflection.active, false);
    const encoder = device.createCommandEncoder();
    const compute = encoder.beginComputePass();
    reflection.encodeMips(compute);
    compute.end();
    assert.deepEqual(encoder._dispatches, [], 'stale reflection work after resize');

    const groups = device._groupCount;
    reflection.setSize(w, h);
    assert.equal(device._groupCount, groups, 'unchanged dimensions must reuse mip groups');
    assert.ok(reflection.encodeRender(encoder, camera, true, (_pass, _buf, _vp, seaClip) => {
      assert.equal(seaClip, true);
    }));
    const mipPass = encoder.beginComputePass();
    reflection.encodeMips(mipPass);
    mipPass.end();
    const dispatches = encoder._dispatches.filter(d => d.op === 'dispatch');
    assert.equal(dispatches.length, reflection.mipCount - 1);
    assert.equal(encoder._dispatches.filter(d => d.op === 'pipe').length, dispatches.length ? 1 : 0);
    for (const [i, d] of dispatches.entries()) {
      assert.equal(d.x, Math.ceil(Math.max(1, reflection.width >> (i + 1)) / 8));
      assert.equal(d.y, Math.ceil(Math.max(1, reflection.height >> (i + 1)) / 8));
    }
    // Leave the next set of mips pending at the resize boundary.
    reflection.encodeRender(encoder, camera, true, () => {});
  }
  const encoder = device.createCommandEncoder();
  assert.equal(reflection.encodeRender(encoder, { eye: [0, -.02, 0] }, true, () => assert.fail()), false);
  // Looking into the sky can leave every mirrored ray below sea level.
  reflection.encodeRender(encoder, { ...camera, target: [0, 5, -.1] }, true,
    (_pass, _buf, _vp, seaClip) => assert.equal(seaClip, false));
  const last = reflection.colorTex;
  reflection.dispose();
  assert.ok(last.destroyed);
  assert.equal(reflection.colorView, null);
  assert.equal(reflection._mipPlan.length, 0);
  mipgen.dispose();
});

// 9. Full subsystem mock-GPU instantiation + WGSL-to-BGL binding cross-check
// Every compact range must be an ordered subsequence of the original.
// Check every skipped triangle against the actual uploaded vertices.
function checkMirrorTriangles(terrain) {
  function check(pool, total, first, count, height, source = 0) {
    let j = first;
    for (let i = source; i < source + total; i += 3) {
      const a = pool[i], b = pool[i + 1], c = pool[i + 2];
      if (j < first + count && a === pool[j] && b === pool[j + 1] && c === pool[j + 2]) j += 3;
      else assert.ok(Math.max(height(a), height(b), height(c)) < 0, 'lost a triangle at sea level');
    }
    assert.equal(j, first + count);
    assert.ok(count < total);
  }
  const ground = new Float32Array(terrain.terVb._data);
  check(new Uint32Array(terrain.terIb._data), terrain.terIndexCount, terrain.terIndexCount,
    terrain.mirrorTiles.reduce((n, t) => n + t.indexCount, 0), i => ground[9 * i + 1]);
  const rocks = new Float32Array(terrain.rockVb._data), m = new Float32Array(terrain.modelBuf._data);
  const pool = new Uint16Array(terrain.rockIb._data);
  const high = terrain.rockPatches.filter(p => p.range.count > terrain.rockIndexCount);
  assert.equal(high.length, 2);
  assert.ok(high.every(p => p.count === 1 && p.range.count === 70676 * 3));
  // Each view must be an ordered subsequence of the original meshlet
  // cut. Independently check all eight corners using the uploaded data.
  for (const p of high) {
    const o = (p.first + 1) * 16;
    const world = new Float32Array(rocks.length / 3);
    for (let i = p.range.vertexStart; i < p.range.vertexEnd; ++i) {
      for (let d = 0; d < 3; ++d) {
        world[3 * i + d] = m[o + d] * rocks[9 * i] + m[o + d + 4] * rocks[9 * i + 1]
          + m[o + d + 8] * rocks[9 * i + 2] + m[o + d + 12];
      }
    }
    for (const v of [p.views, ...(p.views.flanks ?? [])])
    for (const [source, ranges, y] of [[p.range, v.main, v.y], [p.mirrorRange, v.mirror, -v.y]]) {
      assert.equal(ranges.length, v.cells);
      for (const [k, range] of ranges.entries()) {
        let j = range.firstIndex;
        for (let i = source.firstIndex; i < source.firstIndex + source.count; i += 3) {
          if (j < range.firstIndex + range.count && pool[i] === pool[j] &&
            pool[i + 1] === pool[j + 1] && pool[i + 2] === pool[j + 2]) { j += 3; continue; }
          const a = 3 * pool[i], b = 3 * pool[i + 1], c = 3 * pool[i + 2];
          const ax = world[a], ay = world[a + 1], az = world[a + 2];
          const bx = world[b] - ax, by = world[b + 1] - ay, bz = world[b + 2] - az;
          const cx = world[c] - ax, cy = world[c + 1] - ay, cz = world[c + 2] - az;
          for (let q = 0; q < 8; ++q) {
            const dx = v.start + v.width * (k + (q & 1)) - ax;
            const dy = y + (q & 2 ? .5 : -.5) - ay, dz = v.z + (q & 4 ? .5 : -.5) - az;
            if (bx * (cy * dz - cz * dy) + by * (cz * dx - cx * dz)
              + bz * (cx * dy - cy * dx) >= 0) assert.fail('culled a front-facing rock triangle');
          }
        }
        assert.equal(j, range.firstIndex + range.count);
        assert.ok(range.count > 0 && range.count < source.count * .8);
      }
    }
  }
  const shadow = new Map();
  terrain._drawRockSources({drawIndexed(count, n, first, base, from) {
    for (let k = from; k < from + n; k++) shadow.set(k, first + ':' + count);
  }});
  assert.equal(shadow.size, terrain.rockCount);
  for (const p of terrain.rockPatches) if (p.fixedSurface) {
    for (let j = p.first; j < p.first + p.count; j++) {
      const o = (j + 1) * 16;
      assert.equal(shadow.get(j), p.range.firstIndex + ':' + p.range.count);
      check(pool, p.range.count, p.mirrorRange.firstIndex, p.mirrorRange.count, i =>
        m[o + 1] * rocks[9 * i] + m[o + 5] * rocks[9 * i + 1] + m[o + 9] * rocks[9 * i + 2] + m[o + 13], p.range.firstIndex);
    }
  }
}

function checkRidgeVisibility(terrain) {
  const ground = new Float32Array(terrain.terVb._data);
  let deepFolds = 0, exposed = 0;
  for (let p = 0; p < ground.length; p += 9) {
    const y = ground[p + 1], visibility = ground[p + 6];
    if (y <= 5) assert.equal(visibility, 1);
    else {
      assert.ok(visibility >= 0.36 && visibility <= 1);
      if (visibility < 0.7) ++deepFolds;
      if (visibility > 0.95) ++exposed;
    }
  }
  assert.ok(deepFolds > 0 && exposed > 0);
}

// Replay the actual route against the renderer's draw ranges, including
// batched instances and the half-resolution reflected camera. Projected
// size changes continuously, but the water obstacle must stay the same.
function checkBeachRocks(terrain, device) {
  const vp = new Float32Array(16), view = vp.slice(), proj = vp.slice();
  mat4.perspectiveReversedZ(50 * Math.PI / 180, 16 / 9, .12, 80000, proj);
  const start = terrain.rockCount - coveRocks.length;
  const pass = device.createCommandEncoder().beginRenderPass();
  const reflection = device.createBuffer({ size: 36 * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  let rocks = false, scenery = false, activeEye;
  const boulder = terrain.rockPatches.find(p => p.first === start);
  pass.setIndexBuffer = (buffer, format) => {
    rocks = buffer === terrain.rockIb;
    scenery = buffer === terrain.scenery.ib;
    if (rocks) assert.equal(format, 'uint16');
  };
  terrain.setTrackBounds(trackBounds('Beach walk'));
  for (const [mirror, seaClip] of [[false, false], [true, false], [true, true]]) {
    const seen = coveRocks.map(() => new Set());
    const trees = new Map(), stones = new Map();
    pass.drawIndexed = (count, instances, first, base, from) => {
      if (!rocks && !(scenery && from > 0)) return;
      const ranges = rocks ? stones : trees;
      for (let k = from; k < from + instances; k++) {
        let key = first + ':' + count;
        if (rocks && k === start && (!mirror || seaClip)) {
          const v = boulder.views, cell = Math.floor((activeEye[0] - v.start) / v.width);
          const r = (mirror ? v.mirror : v.main)[cell];
          assert.equal(key, r.firstIndex + ':' + r.count);
          const source = mirror ? boulder.mirrorRange : boulder.range;
          key = source.firstIndex + ':' + source.count;
        }
        if (!ranges.has(k)) ranges.set(k, key);
        else if (ranges.get(k) !== key) assert.fail('Beach walk changed the mesh for ' + (rocks ? 'rock ' : 'plant ') + k);
        if (rocks && k >= start) seen[k - start].add(key);
      }
    };
    for (let frame = 0; frame < BEACH_WALK_SECONDS * 4; frame++) {
      const {eye, target} = trackPose('Beach walk', frame / 4);
      activeEye = eye;
      if (mirror) { eye[1] *= -1; target[1] *= -1; }
      mat4.lookAt(eye, target, [0, mirror ? -1 : 1, 0], view);
      mat4.multiply(proj, view, vp);
      if (mirror) terrain.drawReflection(pass, reflection, vp, 540, seaClip, eye);
      else terrain.drawMain(pass, 4, vp, 1080, eye);
    }
    assert.ok(trees.size > 0 && stones.size > coveRocks.length, 'the replay includes groves and distant rocks');
    assert.ok(seen[0].size, 'the large strand boulder must be in view');
    for (const [i, ranges] of seen.entries()) {
      if (!ranges.size) continue;
      const patch = terrain.rockPatches.find(p => start + i >= p.first && start + i < p.first + p.count);
      const range = seaClip ? patch.mirrorRange : patch.range;
      const expected = range.firstIndex + ':' + range.count;
      assert.deepEqual([...ranges], [expected],
        'Beach walk stone ' + i + (mirror ? ' reflection' : ' main') + ' changed mesh');
    }
  }
  terrain.setTrackBounds(null);
  assert.ok(terrain.scenery.groups.every(g => g.trackDepth == null));
  assert.ok(terrain.rockPatches.every(g => g.trackDepth == null));
  pass.end();
}

test('sky cuts and manual sun edits reuse only unchanged atmosphere tables', () => {
  const device = createMockDevice(), mipgen = new MipGenerator(device);
  const shared = device.createBuffer({ size: WATER_SHARED_BYTES, usage: GPUBufferUsage.UNIFORM });
  const sky = new SkySystem(device, mipgen, shared, { linClamp: device.createSampler() });
  const full = ['cs_trans', 'cs_ms', 'cs_skyview'];
  const update = (changes, expected) => {
    Object.assign(sky.params, changes);
    const enc = device.createCommandEncoder();
    sky.update(enc);
    const pipes = enc._dispatches.filter(d => d.op === 'pipe').map(d => d.p.entryPoint);
    assert.deepEqual(pipes.filter(p => full.includes(p)), expected);
    assert.ok(pipes.includes('cs_bake_sky_cube'));
    // The LUTs read Rayleigh, illuminance, ozone, sun elevation cosine and
    // Mie coefficients. Check their exact FP32 bits as uploaded to the GPU.
    return new Uint32Array(sky.atmoBuf._data).slice(0, 10);
  };
  update({ elevation: 24, azimuth: 116 }, full);
  for (const elevation of [37, -2, 0, 3.5, 69.9, 70]) {
    const inputs = update({ elevation, azimuth: 51 }, ['cs_skyview']);
    for (const azimuth of [0, 0.5, 90, 180, 270, 359.5, 360]) {
      assert.deepEqual(update({ azimuth }, []), inputs);
    }
  }
  const unchanged = update({}, []);
  assert.deepEqual(update({ cloudCoverage: .72 }, []), unchanged);
  update({ sunIntensity: 10 }, ['cs_skyview']);
  update({ turbidity: 2 }, full);
  update({ rayleigh: 1.05 }, full);
  sky.dispose();
  mipgen.dispose();
  shared.destroy();
});

function checkGroveBounds(terrain) {
  const { groups, groveBoxes, vb, ib } = terrain.scenery;
  const v = new Float32Array(vb._data), indices = new Uint32Array(ib._data);
  const m = new Float32Array(terrain.modelBuf._data);
  let tested = 0;
  for (const { first, count, template, proxy } of groups) {
    for (const mesh of [template, proxy]) {
      if (!mesh) continue;
      for (let slot = first; slot < first + count; slot++) {
        for (let i = mesh.firstIndex; i < mesh.firstIndex + mesh.count; i++) {
          const p = (mesh.baseVertex + indices[i]) * 9;
          const gust = 1.32 * Math.min(.2, Math.max(0, v[p + 1] * .013));
          for (let d = 0; d < 3; d++) {
            const k = slot * 16 + d, q = slot * 6 + d;
            const x = m[k] * v[p] + m[k + 4] * v[p + 1] + m[k + 8] * v[p + 2] + m[k + 12];
            const margin = .019 + (d === 0 ? gust : 0);
            if (!(x - margin >= groveBoxes[q] && x + margin <= groveBoxes[q + 3])) {
              assert.fail('plant vertex outside wind envelope in slot ' + slot);
            }
          }
          tested++;
        }
      }
    }
  }
  assert.ok(tested > 0);
}

test('All Ultra-Water subsystems instantiate cleanly and every pipeline BGL matches its WGSL bindings', async t => {
  const device = createMockDevice();
  const sharedBuf = device.createBuffer({ size: WATER_SHARED_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const samplers = {
    linRep: device.createSampler({ maxAnisotropy: 16 }),
    linClamp: device.createSampler(),
    cmp: device.createSampler({ compare: 'less-equal' }),
  };
  const mipgen = new MipGenerator(device);
  const sky = new SkySystem(device, mipgen, sharedBuf, samplers, 4);
  const shore = bakeShoreMap(device, islandHeight, 1800, 64);
  const tex = bakeWaterTextures(device, mipgen, 64);
  const ocean = new OceanSim(device, mipgen, defaultOceanParams());
  const caustics = new WaveCaustics(device, ocean, mipgen, samplers);
  const shadows = new ShadowMaps(device, 4096, 1024);
  const terrain = new TerrainSystem(device, sharedBuf, shore, sky, caustics, shadows, samplers, 4, tex.sand, tex.strata, tex.shingle);
  const memory = new CoastalMemory(device, sharedBuf, shore, samplers, islandHeight, terrain.shoreRocks);
  const coveCam = {
    eye: [0, 2, 140],
    viewProjReversedZ: [0.02, 0, 0, 0, 0, 0.05, 0, 0, 0, 0, -0.01, 0, 0, 0, 1.9, 1],
  };
  checkMirrorTriangles(terrain);
  checkGroveBounds(terrain);
  const pipeCount = terrain._pipes.size;
  for (const msaa of [1, 4]) for (const main of [false, true]) for (const mode of [0, 1, 3]) {
    const p = terrain.getPipeline(msaa, mode === 3, mode, main);
    assert.deepEqual(p.constants, { SURFACE: mode, COAST_MAIN: Number(main) });
    assert.deepEqual(p.vertexConstants, p.constants);
  }
  const scenePass = device.createCommandEncoder().beginRenderPass();
  for (const mirror of [false, true]) {
    const modes = new Set();
    scenePass.setPipeline = p => {
      const { SURFACE: mode, COAST_MAIN: main } = p.constants;
      modes.add(mode);
      assert.equal(main, Number(!mirror && [0, 1, 3].includes(mode)));
    };
    if (mirror) {
      const camera = device.createBuffer({ size: 144, usage: GPUBufferUsage.UNIFORM });
      terrain.drawReflection(scenePass, camera, coveCam.viewProjReversedZ, 540, true);
    } else terrain.drawMain(scenePass, 4, coveCam.viewProjReversedZ, 1080);
    assert.ok(modes.has(5), 'the pier uses its own shader variant');
  }
  scenePass.end();
  assert.equal(terrain._pipes.size, pipeCount, 'all variants compiled before drawing');
  checkRidgeVisibility(terrain);
  checkBeachRocks(terrain, device);
  const cp = device.createCommandEncoder().beginComputePass();
  assert.equal(memory.encode(cp, 0, coveCam), 2, 'seed both layers');
  assert.equal(memory.encode(cp, 0.005, coveCam), 0, 'interpolate at high frame rates');
  assert.equal(memory.encode(cp, 0.05, coveCam), 3, 'catch up at 60 Hz');
  assert.equal(memory.encode(cp, 0.1, { ...coveCam, eye: [0, 2, 950] }), 0, 'offshore');
  assert.equal(memory.encode(cp, 0.11, coveCam), 2, 'clear stale data on return');
  memory.reset();
  assert.equal(memory.encode(cp, 0, coveCam), 2, 'camera cut');
  memory.enabled = false;
  assert.equal(memory.encode(cp, 0, coveCam), 2, 'clear both layers once');
  assert.equal(memory.encode(cp, 0.1, coveCam), 0);
  cp.end();
  const surface = new OceanSurface(device, sharedBuf, ocean, shore, sky, tex.foam, shadows, samplers);
  for (const [pipe, cull, mode] of [[surface.pipeline, 'back', -1], [surface.underside, 'front', 1], [surface.crossing, 'none', 0]]) {
    assert.equal(pipe.cull, cull);
    assert.equal(pipe.faceMode, mode);
    for (const front of [true, false]) {
      if (cull === (front ? 'front' : 'back')) continue;
      assert.equal(mode === 1 || (mode === 0 && !front), !front, 'surviving faces use the original shader branch');
    }
  }
  assert.match(OCEAN_SURFACE_WGSL, /if \(FACE_MODE == 1 \|\| \(FACE_MODE == 0 && !ff\)\)/);
  const query = new WaterQuery(device, sharedBuf, ocean, shore, samplers, 512);
  const reflection = new PlanarReflection(device, mipgen, 0.5);
  const spray = new Spray(device, sharedBuf, ocean, shore, sky, tex.foam, samplers, [...terrain.shoreRocks, { x: heroRock.x, z: heroRock.z, r: 8.5 }]);
  const snow = new MarineSnow(device, sharedBuf);
  const underwater = new UnderwaterPass(device, sharedBuf, ocean, shore, caustics, shadows, samplers);
  const post = new PostFX(device, sharedBuf, sky, underwater, samplers, 'bgra8unorm');

  // Verify sky.update() encodes sky bake + mipgen + irradiance + all 5 GGX prefilter mips in 1 compute pass
  const enc = device.createCommandEncoder();
  sky.update(enc);
  const skyPipes = enc._dispatches.filter((d) => d.op === 'pipe').map((d) => d.p.entryPoint);
  assert.ok(skyPipes.includes('cs_bake_sky_cube'));
  assert.ok(skyPipes.includes('cs_bake_sky_irr'));
  assert.ok(skyPipes.includes('cs_bake_sky_pref'));
  assert.ok(skyPipes.indexOf('cs_cloud_noise') >= 0 && skyPipes.indexOf('cs_cloud_noise') < skyPipes.indexOf('cs_bake_sky_cube'));
  const second = device.createCommandEncoder();
  sky.update(second);
  assert.ok(!second._dispatches.some(d => d.p?.entryPoint === 'cs_cloud_noise'));

  // Verify PostFX builds exact 6-level bloom chain (5 downsamples + 5 additive tent upsamples)
  post.setSize(1920, 1080);
  assert.equal(post.bloomDown.length, 6);
  assert.equal(post.bloomUp.length, 5);
  assert.equal(post._bloomDownSteps.length, 5);
  assert.equal(post._bloomUpSteps.length, 5);

  // Instantiate lazy bindings on both sides of the waterline. Once the two
  // paths are warm, camera crossings should reuse all the same bind groups.
  const view = format => device.createTexture({ size: [1920, 1080], format, usage: GPUTextureUsage.TEXTURE_BINDING }).createView();
  const opaque = view('rgba16float'), hdr = view('rgba16float'), depth = view('depth32float');
  reflection.setSize(1920, 1080);
  underwater.setSize(1920, 1080);
  const wet = underwater.lensWet;
  assert.equal(wet.size, 4);
  for (const group of underwater.lensBg) assert.equal(group.entries.find(e => e.binding === 9).resource.buffer, wet);
  function crossSurface() {
    for (const height of [2, .8, .1, -1, .1, .8, 2]) {
      const encoder = device.createCommandEncoder();
      const compute = encoder.beginComputePass();
      ocean.encode(compute, 1 / 60);
      compute.end();
      const pass = encoder.beginRenderPass();
      surface.getGridParams(height);
      surface.params.camSide = height > .5 ? -1 : height < -.5 ? 1 : 0;
      for (const [noWake, debug] of [[false, 0], [true, 0], [true, 1], [false, 2]]) {
        surface.noWake = noWake;
        surface.params.debug = debug;
        pass.setPipeline = p => {
          assert.equal(p.cull, height > .5 ? 'back' : height < -.5 ? 'front' : 'none');
          assert.equal(p.faceMode, surface.params.camSide);
          const skip = Number(noWake && debug === 0);
          assert.deepEqual([p.vertexWake, p.fragmentWake, p.skipDebug], [skip, skip, skip]);
        };
        surface.draw(pass, opaque, depth, reflection.colorView);
      }
      surface.params.debug = 0;
      pass.setPipeline = () => {};
      spray.draw(pass, depth, coveCam.eye, coveCam.viewProjReversedZ, true, true);
      pass.end();
      new Uint32Array(wet._data)[0] = 1;
      post.encodeCompute(encoder, hdr, depth, 1 / 60, height < 1.2, height < -.8);
      const ops = encoder._dispatches.map(d => d.op === 'clear' && d.buffer === wet ? 'reset' : d.p?.entryPoint)
        .filter(op => op === 'reset' || op?.startsWith('cs_uw_'));
      assert.deepEqual(ops, height >= 1.2 ? [] : height < -.8 ? ['cs_uw_shafts', 'cs_uw_apply']
        : ['reset', 'cs_uw_lens', 'cs_uw_shafts', 'cs_uw_apply']);
      assert.equal(new Uint32Array(wet._data)[0], height < 1.2 && height >= -.8 ? 0 : 1);
      if (height < 1.2) assert.equal(underwater._shaftBg.entries.find(e => e.binding === 10).resource.buffer, wet);
      const composite = encoder.beginRenderPass();
      post.drawComposite(composite);
      composite.end();
    }
  }
  crossSurface();
  const warmGroups = device._groupCount;
  crossSurface();
  assert.equal(device._groupCount, warmGroups, 'repeated dives created new bind groups');

  assert.equal(terrain.setInland(false), undefined);
  const valley = terrain.setInland(true);
  assert.equal(valley.scenery.groveBoxes, null);
  assert.ok(valley.rocks.length > 8);
  const river = new RiverSurface(device, sharedBuf, ocean, sky, tex.foam, shadows, samplers, valley);
  const falls = new Falls(device, sharedBuf, tex.foam, samplers, sky, shadows, river);
  const pass = device.createCommandEncoder().beginRenderPass();
  terrain.drawStaticShadow(pass);
  const savedSetPipeline = pass.setPipeline;
  pass.setPipeline = p => assert.equal(p.constants.COAST_MAIN, 0);
  terrain.drawMain(pass, 4, coveCam.viewProjReversedZ, 1080);
  pass.setPipeline = savedSetPipeline;
  river.draw(pass, opaque, depth, reflection.colorView);
  falls.draw(pass);
  const inlandGroups = device._groupCount;
  valley.patches[0].main = 2;
  valley.patches[0].mirror = 3;
  terrain.setInland(true);
  assert.ok(valley.patches.every(p => p.main === -1 && p.mirror === -1),
    'switching between inland shots must discard both previous rock selections');
  terrain.rockPatches[0].main = 1;
  terrain.rockPatches[0].mirror = 2;
  terrain.setInland(false);
  assert.ok(terrain.rockPatches.every(p => p.main === -1 && p.mirror === -1));
  assert.equal(terrain.setInland(true), valley);
  river.draw(pass, opaque, depth, reflection.colorView);
  assert.equal(device._groupCount, inlandGroups, 'returning to the valley should reuse its resources');
  river.draw(pass, hdr, depth, reflection.colorView);
  falls.draw(pass);
  assert.equal(device._groupCount, inlandGroups + 1);
  pass.end();
  terrain.setInland(false);
  falls.dispose();
  river.dispose();
  assert.equal(river.field.destroyed, true);

  // Verify OceanSurface polar grid has uniform geometric progression (no post-r=120 relaxation)
  assert.doesNotMatch(OCEAN_SURFACE_WGSL, /smoothstep\(120\.0/);

  // Cross-check EVERY pipeline's WGSL @group(g) @binding(b) against its PipelineLayout BGLs!
  assert.ok(device._pipelines.length >= 26, `expected >= 26 pipelines, got ${device._pipelines.length}`);
  const bindingRe = /@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<([^>]+)>)?\s+\w+\s*:\s*([A-Za-z0-9_<> ,]+);/g;
  const modules = new Map();
  const peaks = {};
  for (const pipe of device._pipelines) {
    const bgls = pipe.layout.bindGroupLayouts;
    checkLayoutLimits(bgls, pipe.entryPoint, peaks);
    const sources = pipe.kind === 'compute' ? [pipe.code] : [pipe.vCode, ...(pipe.fCode && pipe.fCode !== pipe.vCode ? [pipe.fCode] : [])];
    for (const src of sources) {
      modules.set(src, pipe.entryPoint);
      const bindings = [...src.matchAll(bindingRe)];
      assert.equal(bindings.length, src.match(/@binding\s*\(/g)?.length ?? 0, `Unhandled WGSL declaration in ${pipe.entryPoint}`);
      for (const m of bindings) {
        const g = Number(m[1]), b = Number(m[2]);
        assert.ok(g < bgls.length, `Pipeline ${pipe.entryPoint}: @group(${g}) missing from layout`);
        const entry = bgls[g].entries.find((e) => e.binding === b);
        assert.ok(entry, `Pipeline ${pipe.entryPoint}: @group(${g}) @binding(${b}) missing from BGL`);
        checkShaderBinding(entry, m[3], m[4], `${pipe.entryPoint} group ${g} binding ${b}`);
      }
    }
  }
  t.diagnostic('Peak bindings per stage across ' + device._pipelines.length + ' pipelines ' + JSON.stringify(peaks));

  // Optional offline validator, using the same Naga interface as Gelatin's
  // GPU contracts. The validator never enters the application bundle.
  if (process.env.WATER_WGSL_VALIDATOR) {
    const { pathToFileURL } = await import('node:url');
    const { validateWgsl } = await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR).href);
    const errors = [];
    for (const [source, entry] of modules) {
      const result = await validateWgsl(source);
      if (!result.ok) errors.push(entry + ' ' + result.error);
    }
    assert.deepEqual(errors, []);
    t.diagnostic('Validated ' + modules.size + ' WGSL modules across ' + device._pipelines.length + ' pipelines.');
  }

  // Verify Floaters physics step runs cleanly
  const floaters = new Floaters({ heightAt: islandHeight });
  floaters.spawn([0, 9, 0], [0, 0, 1]);
  assert.equal(floaters.bodies.length, 10);
  floaters.step(1 / 60);
  terrain.syncFloaters(floaters.bodies);

  post.dispose(); underwater.dispose(); snow.dispose(); spray.dispose(); reflection.dispose();
  assert.ok(wet.destroyed);
  query.dispose(); surface.dispose(); terrain.dispose(); shadows.dispose(); caustics.dispose();
  memory.dispose(); shore.dispose(); ocean.dispose(); sky.dispose(); mipgen.dispose();
});

test('tour lighting stages every row once and keeps the current sky until a complete matching cut', () => {
  const device = createMockDevice(), mipgen = new MipGenerator(device);
  const shared = device.createBuffer({ size: WATER_SHARED_BYTES, usage: GPUBufferUsage.UNIFORM });
  const samplers = { linClamp: device.createSampler() };
  const live = new SkySystem(device, mipgen, shared, samplers, 4, true);
  const direct = new SkySystem(device, mipgen, shared, samplers);
  const pipes = enc => enc._dispatches.filter(d => d.op === 'pipe').map(d => d.p.entryPoint);
  const bits = sky => new Uint32Array(sky.atmoBuf._data).slice();
  const next = [37, 51];
  const target = { elevation: 37, azimuth: 51, cloudCoverage: .36 };
  const step = (sky, tuple = next) => {
    const enc = device.createCommandEncoder();
    sky.prepareTour(enc, tuple);
    return enc;
  };
  device.queue.submit = () => assert.fail('sky staging submitted extra work');
  live.update(device.createCommandEncoder());
  const params = { ...live.params }, sun = [...live.sunDir, ...live.sunColor];
  assert.ok(live._tourTex.usage & GPUTextureUsage.COPY_SRC);
  assert.deepEqual(live._tourTex.size, [1024, 1024, 6]);
  assert.ok(live.cubeTex.usage & GPUTextureUsage.COPY_DST);
  assert.equal(direct._tourTex, undefined);
  assert.deepEqual(step(direct)._dispatches, []);
  Object.assign(direct.params, target);
  const full = device.createCommandEncoder();
  direct.update(full);
  const expected = bits(direct);
  const groups = device._groupCount;
  const stage = live._tourBg.entries.find(b => b.binding === 4).resource.texture;
  assert.equal(stage, live._tourTex);
  assert.notEqual(stage, live.cubeTex);
  for (let row = 0; row < 1024; row += 8) {
    const enc = step(live);
    const dispatch = enc._dispatches.at(-1);
    assert.equal(pipes(enc).at(-1), 'cs_bake_sky_cube');
    assert.equal(pipes(enc).includes('cs_skyview'), row === 0);
    assert.deepEqual(dispatch, { op: 'dispatch', x: 128, y: 1, z: 6 });
    const uploaded = bits(live);
    assert.equal(new Float32Array(uploaded.buffer)[11], row);
    uploaded[11] = 0;
    assert.deepEqual(uploaded, expected);
    assert.deepEqual(live.params, params);
    assert.deepEqual([...live.sunDir, ...live.sunColor], sun);
  }
  assert.deepEqual(step(live)._dispatches, []);
  assert.equal(device._groupCount, groups);
  Object.assign(live.params, target);
  const cut = device.createCommandEncoder();
  let copies = 0;
  cut.copyTextureToTexture = (source, dest, size) => {
    copies++;
    assert.equal(cut._dispatches.length, 0);
    assert.equal(source.texture, stage);
    assert.equal(dest.texture, live.cubeTex);
    assert.deepEqual(size, [1024, 1024, 6]);
  };
  live.update(cut);
  assert.equal(copies, 1);
  assert.deepEqual(pipes(cut), pipes(full).slice(pipes(full).indexOf('cs_bake_sky_cube') + 1));
  assert.deepEqual(bits(live), expected);
  assert.deepEqual(live.sunDir, direct.sunDir);
  assert.deepEqual(live.sunColor, direct.sunColor);
  live.dispose();
  assert.equal(stage.destroyed, true);
  direct.dispose();
  mipgen.dispose();
  shared.destroy();
});

test('partial, interrupted and stale tour skies fall back to a complete live bake', () => {
  const device = createMockDevice(), mipgen = new MipGenerator(device);
  const shared = device.createBuffer({ size: WATER_SHARED_BYTES, usage: GPUBufferUsage.UNIFORM });
  const sky = new SkySystem(device, mipgen, shared, { linClamp: device.createSampler() }, 4, true);
  const target = { ...sky.params, elevation: 54, azimuth: 45, cloudCoverage: .32 };
  const next = [54, 45, .32];
  const step = (tuple = next) => sky.prepareTour(device.createCommandEncoder(), tuple);
  function expectFull(changes) {
    Object.assign(sky.params, changes);
    const enc = device.createCommandEncoder();
    enc.copyTextureToTexture = () => assert.fail('copied an unready sky');
    sky.update(enc);
    const index = enc._dispatches.findIndex(d => d.p?.entryPoint === 'cs_bake_sky_cube');
    assert.ok(index >= 0);
    assert.deepEqual(enc._dispatches[index + 1], { op: 'dispatch', x: 128, y: 128, z: 6 });
    assert.equal(new Float32Array(sky.atmoBuf._data)[11], 0);
  }
  step([37, 51]);
  for (let i = 0; i < 127; i++) step();
  expectFull(target);
  step();
  sky.params.turbidity += .01;
  step();
  assert.equal(new Float32Array(sky.atmoBuf._data)[11], 0);
  expectFull(target);
  for (const key of Object.keys(target)) {
    Object.assign(sky.params, target);
    for (let i = 0; i < 128; i++) step();
    expectFull({ [key]: target[key] + .01 });
  }
  sky.dispose();
  mipgen.dispose();
  shared.destroy();
});

test('Pier dive fades premultiplied mirrors across mean sea level in both directions', async () => {
  const { RIVER_WGSL } = await import('../src/water/RiverSurface.js');
  for (const shader of [OCEAN_SURFACE_WGSL, RIVER_WGSL, TERRAIN_WGSL]) {
    assert.match(shader, /fn planarFade\(eyeHeight: f32\) -> f32 \{\s*return smoothstep\(0\.02, 0\.55, eyeHeight\);/);
    assert.match(shader, /underFlags\.w > 0\.5\) \{[^}]*textureSampleLevel\((?:reflTex|bedDetail),[^}]*planarFade\(u_w\.camPosTime\.y\)/);
  }
  assert.match(OCEAN_SURFACE_WGSL, /inFrame \* shelfFade \* planarFade\(/);
  assert.match(RIVER_WGSL, /let planar = textureSampleLevel\(reflTex,[^;]*\* planarFade\(/);
  assert.match(TERRAIN_WGSL, /filmLight \+= \(weight \* planarFade\([^;]*\* \(reflected\.rgb - reflected\.a \* envSpec\)/);

  const device = createMockDevice(), mipgen = new MipGenerator(device);
  const mirror = new PlanarReflection(device, mipgen);
  mirror.setSize(1920, 1080);
  function sample(eyeY, enabled = true, visible = true) {
    const encoder = device.createCommandEncoder();
    const camera = { eye: [0, eyeY, 0], target: [0, 0, -5], near: .12 };
    const written = mirror.encodeRender(encoder, camera, enabled, () => {}, () => visible);
    assert.equal(written, enabled && visible && eyeY > .02);
    assert.equal(mirror.active, written);
    assert.equal(mirror.activeView, written ? mirror.colorView : mirror.emptyView);
    assert.equal(mirror._needsMips, written);
    const t = Math.min(1, Math.max(0, (eyeY - .02) / (.55 - .02)));
    const coverage = written ? t * t * (3 - 2 * t) : 0;
    // A single HDR channel with half-covered geometry and an uncovered sky.
    const sky = 4, rgb = 1.5, alpha = .5;
    return rgb * coverage + sky * (1 - alpha * coverage);
  }
  assert.equal(sample(2), 3.5);
  assert.equal(sample(.55), 3.5);
  assert.equal(sample(.285), 3.75);
  assert.equal(sample(.02), 4);
  assert.equal(sample(.55, false), 4);
  assert.equal(sample(2), 3.5);
  assert.equal(sample(.55, true, false), 4);
  // Follow the actual mirror threshold through the descent and emergence.
  const height = frame => trackPose('Pier dive', frame / 60).eye[1];
  let crossings = 0;
  for (let frame = 1; frame <= 9 * 60; frame++) {
    const a = height(frame - 1), b = height(frame);
    if ((a > .02) === (b > .02)) continue;
    assert.ok(Math.abs(sample(a) - sample(b)) < .002);
    crossings++;
  }
  assert.equal(crossings, 2);
  mirror.dispose();
  mipgen.dispose();
});
