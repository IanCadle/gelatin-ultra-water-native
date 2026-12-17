import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { MipGenerator } from '../src/engine/mipgen.js';
import { N, OceanSim, OCEAN_SLOPE_VAR_WGSL, oceanFftShaders } from '../src/water/OceanSim.js';
import { OCEAN_SURFACE_WGSL } from '../src/water/OceanSurface.js';
import { SPRAY_WGSL } from '../src/water/Spray.js';
import { UW_LENS_WGSL } from '../src/water/UnderwaterPass.js';
import { WATER_QUERY_WGSL } from '../src/water/WaterQuery.js';

globalThis.GPUBufferUsage ??= { STORAGE: 128, UNIFORM: 64, COPY_DST: 8 };
globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 4, STORAGE_BINDING: 8 };
globalThis.GPUShaderStage ??= { COMPUTE: 4 };

test('only the slope array is sampled in the 2.1 m band', () => {
  for (const source of [OCEAN_SURFACE_WGSL, SPRAY_WGSL, UW_LENS_WGSL, WATER_QUERY_WGSL]) {
    const layers = [...source.matchAll(/textureSample\w+\(dispArray,\s*[^,]+,\s*[^,]+,\s*([^,]+),/g)];
    assert.deepEqual(layers.map(m => m[1]), source === OCEAN_SURFACE_WGSL
      ? ['0', '1', '2', '0', '1', '2'] : ['0', '1', '2']);
    assert.doesNotMatch(source, /textureLoad\(dispArray/);
  }
  assert.match(OCEAN_SURFACE_WGSL, /textureSampleGrad\(slopeArray, linRepSmp, uv3, 3,/);
  assert.match(OCEAN_SLOPE_VAR_WGSL, /textureLoad\(slopeTex, vec2i\(0, 0\), 3, 8\)/);
});

function mockDevice() {
  const descriptor = d => d;
  return {
    queue: { writeBuffer(buffer, offset, data) { assert.equal(offset, 0); buffer.values = [...data]; } },
    createBuffer: d => ({ ...d, destroy() {} }),
    createBindGroupLayout: descriptor, createPipelineLayout: descriptor, createShaderModule: descriptor,
    createComputePipeline: descriptor, createBindGroup: descriptor, createSampler: descriptor,
    createTexture: d => ({
      ...d, destroy() {},
      createView(v) {
        assert.equal(v.dimension, '2d-array');
        assert.equal(v.baseArrayLayer, 0);
        assert.equal(v.arrayLayerCount, d.size[2]);
        assert.ok(v.baseMipLevel + v.mipLevelCount <= (d.mipLevelCount ?? 1));
        return { ...v, texture: this };
      },
    }),
  };
}

for (const radix of [2, 4]) {
  test('radix ' + radix + ' clears three layers and generates all slope mips across parity switches', () => {
    const device = mockDevice(), mips = new MipGenerator(device);
    const sim = new OceanSim(device, mips, undefined, { radix });
    assert.deepEqual([sim.h0Buf, sim.mid0Buf, sim.mid1Buf].map(b => b.size / (16 * N * N)), [4, 3, 4]);
    assert.deepEqual([...sim.dispViews, sim.currentSlopeView].map(v => v.arrayLayerCount), [3, 3, 4]);
    assert.match(sim.clearPipe.compute.module.code, /gid\.z >= 3u/);
    for (const tick of [0, 1, 2]) {
      if (tick === 2) sim.reset();
      const prev = sim.parity;
      let pipeline, group;
      const calls = [];
      sim.encode({
        setPipeline(p) { pipeline = p; },
        setBindGroup(i, g) { assert.equal(i, 0); group = g; },
        dispatchWorkgroups(x, y, z) {
          assert.equal(pipeline.layout.bindGroupLayouts[0], group.layout);
          const name = pipeline.compute.entryPoint;
          const resources = group.entries.map(e => e.resource);
          if (name === 'cs_fft_vertical_assemble') {
            assert.equal(resources[3].texture, sim.dispTex[prev]);
            assert.equal(resources[4].texture, sim.dispTex[prev ^ 1]);
            assert.equal(resources[5].texture, sim.slopeTex);
          } else if (name === 'cs_clear_turb') {
            assert.equal(resources[0].texture, sim.dispTex[prev]);
          } else if (name === 'cs_mip_pow2') {
            assert.equal(resources[0].buffer.values[3], z);
            for (const view of resources.slice(1)) {
              assert.equal(view.texture, z === 3 ? sim.dispTex[prev ^ 1] : sim.slopeTex);
              assert.equal(view.arrayLayerCount, z);
            }
          }
          calls.push([name, x, y, z]);
        },
      }, 1 / 60);
      assert.deepEqual(calls, [
        ...(tick === 1 ? [] : [['cs_clear_turb', 32, 32, 3]]),
        ...(tick === 0 ? [['cs_init_spectrum', 32, 32, 4]] : []),
        ['cs_fft_horizontal', 1, N, 4], ['cs_fft_vertical_assemble', N, 1, 4],
        ['cs_mip_pow2', 8, 8, 3], ['cs_mip_pow2', 1, 1, 3],
        ['cs_mip_pow2', 8, 8, 4], ['cs_mip_pow2', 1, 1, 4],
        ['cs_slope_var', 1, 1, 1],
      ]);
      assert.equal(sim.currentDispView.texture, sim.dispTex[prev ^ 1]);
    }
    sim.dispose();
    mips.dispose();
  });
}

test('the workgroup layer guards enclose every access to the shorter fields', () => {
  for (const radix of [2, 4]) {
    const { horizontal, vertical } = oceanFftShaders(radix);
    for (const src of [horizontal, vertical]) {
      assert.match(src, /const DISP_LAYERS = 3u/);
      assert.match(src, /if \(c < DISP_LAYERS\) \{[^}]*mid0Buf\[idx\]/);
      assert.equal(src.match(/mid0Buf\[/g).length, 1);
    }
    assert.match(vertical, /if \(c < DISP_LAYERS\) \{[^}]*textureLoad\(dispPrevTex[^}]*textureStore\(dispOutTex[^}]*\}\s*textureStore\(slopeOutTex/);
  }
});

test('Naga validates both ocean FFT pairs', { skip: !process.env.WATER_WGSL_VALIDATOR }, async () => {
  const { validateWgsl } = await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR).href);
  for (const radix of [2, 4]) for (const shader of Object.values(oceanFftShaders(radix))) {
    const result = await validateWgsl(shader);
    assert.ok(result.ok, result.error);
  }
});
