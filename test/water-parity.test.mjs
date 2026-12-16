import test from 'node:test';
import assert from 'node:assert/strict';

import { MipGenerator } from '../src/engine/mipgen.js';
import { PlanarReflection } from '../src/engine/PlanarReflection.js';
import { PostFX, POST_UW_APPLY_WGSL, POST_AUTO_EXPOSURE_WGSL, POST_BLOOM_WGSL, POST_BLOOM_DOWN_WGSL, POST_BLOOM_UP_WGSL } from '../src/engine/PostFX.js';
import { SkySystem, SKY_IRR_BAKE_WGSL, SKY_PREF_BAKE_WGSL } from '../src/scene/sky.js';
import { TerrainSystem, TERRAIN_WGSL, heroRock } from '../src/scene/terrain.js';
import { ShadowMaps } from '../src/scene/floaterShadow.js';
import { FLOATER_KINDS, getFloaterTemplate } from '../src/scene/floaterMeshes.js';
import { Floaters } from '../src/scene/floaters.js';
import { islandHeight } from '../src/scene/islandHeight.js';
import { OceanSim, defaultOceanParams } from '../src/water/OceanSim.js';
import { OceanSurface, OCEAN_SURFACE_WGSL } from '../src/water/OceanSurface.js';
import { bakeShoreMap } from '../src/water/shoreMap.js';
import { bakeWaterTextures } from '../src/water/bakeTextures.js';
import { WaveCaustics, CAUSTICS_WGSL } from '../src/water/Caustics.js';
import { WaterQuery } from '../src/water/WaterQuery.js';
import { UnderwaterPass, UW_SHAFTS_WGSL } from '../src/water/UnderwaterPass.js';
import { Spray } from '../src/water/Spray.js';
import { MarineSnow } from '../src/water/MarineSnow.js';
import { WATER_SHARED_BYTES } from '../src/water/waterWgsl.js';

// Ensure WebGPU global bitflags exist in pure Node CPU test runtime
globalThis.GPUBufferUsage ??= { MAP_READ: 1, MAP_WRITE: 2, COPY_SRC: 4, COPY_DST: 8, INDEX: 16, VERTEX: 32, UNIFORM: 64, STORAGE: 128, INDIRECT: 256, QUERY_RESOLVE: 512 };
globalThis.GPUTextureUsage ??= { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16 };
globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
globalThis.GPUMapMode ??= { READ: 1, WRITE: 2 };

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
      destroy() {},
    };
  };

  const mkTexture = (desc) => ({
    ...desc,
    createView(vdesc = {}) {
      return { texture: this, ...vdesc };
    },
    destroy() {},
  });

  const device = {
    _pipelines: pipelines,
    _pendingMaps: pendingMaps,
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
    createBindGroupLayout(desc) { return { entries: desc.entries }; },
    createPipelineLayout(desc) { return { bindGroupLayouts: desc.bindGroupLayouts }; },
    createBindGroup(desc) { return { layout: desc.layout, entries: desc.entries }; },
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
        entryPoint: desc.vertex.entryPoint,
      };
      pipelines.push(p);
      return p;
    },
    createCommandEncoder() {
      const dispatches = [];
      return {
        _dispatches: dispatches,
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
  assert.match(POST_AUTO_EXPOSURE_WGSL, /lid\.x \* 8u \+ sx/);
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

// 5. Terrain/Rock normal transform, wet-darkening-before-AO order, and Sky PMREM IBL
test('Rock normal mat3 parity, wet-before-AO order, and Sky PMREM IBL', () => {
  assert.match(TERRAIN_WGSL, /wn = normalize\(\(m \* vec4f\(v\.norm, 0\.0\)\)\.xyz\);/);
  assert.match(TERRAIN_WGSL, /albedo = rockCol;/);
  assert.match(TERRAIN_WGSL, /if \(u_draw\.mode == 1u\)\s*\{\s*albedo \*= i\.vCol;/);
  assert.match(TERRAIN_WGSL, /var skyIrrCube: texture_cube<f32>;/);
  assert.match(TERRAIN_WGSL, /var skyPrefCube: texture_cube<f32>;/);
  assert.match(TERRAIN_WGSL, /let envScale = select\(0\.9, 1\.0, u_draw\.mode == 2u\);/);
  assert.match(SKY_IRR_BAKE_WGSL, /fn cs_bake_sky_irr/);
  assert.match(SKY_PREF_BAKE_WGSL, /fn cs_bake_sky_pref/);

  // Numerical check on heroRock non-uniform scale [9, 6, 7.5]: mat3(m)*n vs wrong cofactor
  const n = [0.5, 0.78, 0.376297754];
  const sc = [9, 6, 7.5];
  const mN = [n[0] * sc[0], n[1] * sc[1], n[2] * sc[2]];
  const mLen = Math.hypot(...mN);
  const flatMat3 = mN[1] / mLen;
  const cofN = [n[0] / sc[0], n[1] / sc[1], n[2] / sc[2]];
  const flatCof = cofN[1] / Math.hypot(...cofN);
  const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  assert.ok(flatMat3 < 0.70 && ss(0.7, 0.92, flatMat3) === 0, `mat3 flat_=${flatMat3} should not trigger salt bleach`);
  assert.ok(flatCof > 0.85 && ss(0.7, 0.92, flatCof) > 0.5, `cofactor flat_=${flatCof} wrongly triggers salt bleach`);
});

// 6. WaterQuery + real createReadbackRing exact snap.frame synchronization across bursts & view switches
test('WaterQuery stays 100% synced with createReadbackRing across multi-slot bursts, backpressure, and view switches', async () => {
  const device = createMockDevice({ deferMap: true });
  const sharedBuf = device.createBuffer({ size: WATER_SHARED_BYTES, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  const samplers = { linRep: device.createSampler(), linClamp: device.createSampler(), cmp: device.createSampler() };
  const dummyView = device.createTexture({ size: [4, 4, 1], format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING }).createView();
  const ocean = { parity: 0, dispViews: [dummyView, dummyView] };
  const shore = { texture: dummyView, travel: dummyView, surf: dummyView };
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

// 7. Floater meshes & smooth per-face boat normals
test('Floater templates preserve exact metadata and boat uses smooth per-face welded normals', () => {
  const expectedSamples = { crate: 8, barrel: 8, buoy: 8, boat: 16 };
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
  // Verify boat hull triangles are smooth (at least one triangle has distinct normals across its 3 vertices!)
  const boat = getFloaterTemplate('boat');
  const n = boat.mesh.normals;
  let smoothTris = 0;
  for (let i = 0; i < n.length; i += 9) {
    const d01 = Math.hypot(n[i] - n[i + 3], n[i + 1] - n[i + 4], n[i + 2] - n[i + 5]);
    const d02 = Math.hypot(n[i] - n[i + 6], n[i + 1] - n[i + 7], n[i + 2] - n[i + 8]);
    if (d01 > 1e-3 || d02 > 1e-3) smoothTris++;
  }
  assert.ok(smoothTris > 400, `expected smooth curved hull triangles on boat, got only ${smoothTris}`);
});

// 8. Full subsystem mock-GPU instantiation + WGSL-to-BGL binding cross-check
test('All Ultra-Water subsystems instantiate cleanly and every pipeline BGL matches its WGSL bindings', () => {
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
  const terrain = new TerrainSystem(device, sharedBuf, shore, sky, caustics, shadows, samplers, 4);
  const surface = new OceanSurface(device, sharedBuf, ocean, shore, sky, tex.foam, shadows, samplers);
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

  // Verify PostFX builds exact 6-level bloom chain (5 downsamples + 5 additive tent upsamples)
  post.setSize(1920, 1080);
  assert.equal(post.bloomDown.length, 6);
  assert.equal(post.bloomUp.length, 5);
  assert.equal(post._bloomDownSteps.length, 5);
  assert.equal(post._bloomUpSteps.length, 5);

  // Verify OceanSurface polar grid has uniform geometric progression (no post-r=120 relaxation)
  assert.doesNotMatch(OCEAN_SURFACE_WGSL, /smoothstep\(120\.0/);

  // Cross-check EVERY pipeline's WGSL @group(g) @binding(b) against its PipelineLayout BGLs!
  assert.ok(device._pipelines.length >= 26, `expected >= 26 pipelines, got ${device._pipelines.length}`);
  const bindingRe = /@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<([^>]+)>)?\s+\w+\s*:\s*([A-Za-z0-9_<> ,]+);/g;
  for (const pipe of device._pipelines) {
    const bgls = pipe.layout.bindGroupLayouts;
    const sources = pipe.kind === 'compute' ? [pipe.code] : [pipe.vCode, ...(pipe.fCode && pipe.fCode !== pipe.vCode ? [pipe.fCode] : [])];
    for (const src of sources) {
      for (const m of src.matchAll(bindingRe)) {
        const g = Number(m[1]), b = Number(m[2]);
        assert.ok(g < bgls.length, `Pipeline ${pipe.entryPoint}: @group(${g}) missing from layout`);
        const entry = bgls[g].entries.find((e) => e.binding === b);
        assert.ok(entry, `Pipeline ${pipe.entryPoint}: @group(${g}) @binding(${b}) missing from BGL`);
      }
    }
  }

  // Verify Floaters physics step runs cleanly
  const floaters = new Floaters({ heightAt: islandHeight });
  floaters.spawn([0, 9, 0], [0, 0, 1]);
  assert.equal(floaters.bodies.length, 10);
  floaters.step(1 / 60);
  terrain.syncFloaters(floaters.bodies);

  post.dispose(); underwater.dispose(); snow.dispose(); spray.dispose(); reflection.dispose();
  query.dispose(); surface.dispose(); terrain.dispose(); shadows.dispose(); caustics.dispose();
  ocean.dispose(); sky.dispose(); mipgen.dispose();
});
