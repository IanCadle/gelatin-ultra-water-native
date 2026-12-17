import test from 'node:test';
import assert from 'node:assert/strict';
import { bakeWaterTextures, FOAM_BAKE_WGSL } from '../src/water/bakeTextures.js';
import { TERRAIN_WGSL } from '../src/scene/terrain.js';

test('sand ripples repeat at both tile edges and slopes use the same world scale as the beach', () => {
  const metres = Number(TERRAIN_WGSL.match(/let uvA = p \/ ([\d.]+)/)[1]);
  const span = Number(FOAM_BAKE_WGSL.match(/sandBed\(uv - u.yx\)\.x\) \/ \(([\d.]+) \* step/)[1]);
  assert.equal(span, 2 * metres, 'centred differences span two texels');
  const trains = [...FOAM_BAKE_WGSL.matchAll(/dot\(bent, vec2f\(([-\d.]+), ([-\d.]+)\)\)/g)];
  assert.equal(trains.length, 2);
  for (const [, x, y] of trains) {
    assert.ok(Number.isInteger(+x) && Number.isInteger(+y), 'fractional cycles would split a crest at the seam');
    const wavelength = metres / Math.hypot(x, y);
    assert.ok(wavelength > .15 && wavelength < .45, 'decimetre-scale ripple relief');
  }
});

test('close beach uses two filtered sand scales and keeps moisture variation separate from water contact', () => {
  const coast = TERRAIN_WGSL.slice(TERRAIN_WGSL.indexOf('fn fs_terrain('));
  assert.equal(coast.match(/textureSampleGrad\(sandTex,/g)?.length, 2);
  assert.doesNotMatch(coast, /textureSampleGrad\(bedDetail,/, 'seafloor pebbles are geometry');
  assert.match(coast, /surfaceMode\(\) == 0u && u_w\.underFlags\.w > 0\.5/);
  assert.match(coast, /textureSampleLevel\(bedDetail, linClampSmp, uv,/);
  assert.match(coast, /evalSwash\(i\.wPos\.xz, hgt,/);
  assert.match(coast, /let wet = .*dampHeight.*sw\.z.*history\.z/);
});

test('sand relief and grains use the existing whitewater dispatch and a complete filtered mip chain', () => {
  globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 4, STORAGE_BINDING: 8 };
  globalThis.GPUShaderStage ??= { COMPUTE: 4 };
  const draws = [], mips = [], released = [], writes = [];
  let submissions = 0;
  const pass = {
    setPipeline() {},
    setBindGroup(slot, group) {
      for (const { resource } of group.entries) {
        assert.equal(resource.mipLevelCount, 1);
        writes.push(resource.texture.label);
      }
    },
    dispatchWorkgroups(x, y, z) { draws.push([x, y, z]); },
    end() {},
  };
  const identity = value => value;
  const device = {
    createTexture(info) {
      return {
        ...info,
        createView(desc) { return { texture: this, ...desc }; },
        destroy() { released.push(info.label); },
      };
    },
    createShaderModule: identity, createBindGroupLayout: identity, createBindGroup: identity,
    createComputePipeline: identity, createPipelineLayout: identity,
    createCommandEncoder: () => ({ beginComputePass: () => pass, finish() {} }),
    queue: { submit() { submissions++; } },
  };
  const mipgen = {
    preparePow2(texture, w, h, count, layers, format) {
      assert.deepEqual(texture.size, [w, h, layers]);
      assert.equal(texture.format, format);
      assert.equal(texture.mipLevelCount, count);
      return texture;
    },
    encode(currentPass, texture) {
      assert.equal(pass, currentPass);
      mips.push(texture);
    },
  };
  const baked = bakeWaterTextures(device, mipgen);
  assert.equal(submissions, 1);
  assert.deepEqual(draws, [[64, 64, 1]]);
  assert.deepEqual(writes, ['uw-foam-tex', 'uw-sand-tex', 'uw-strata-tex', 'uw-shingle-tex']);
  assert.deepEqual(mips, [baked.foamTex, baked.sand.texture, baked.strata.texture, baked.shingle.texture]);
  assert.equal(baked.shingle.texture.mipLevelCount, 10);
  assert.equal(baked.sand.texture.mipLevelCount, 10);
  assert.equal(baked.sand.texture.format, 'rgba8unorm');
  assert.deepEqual(baked.sand.texture.size, [512, 512, 1]);
  baked.dispose();
  assert.deepEqual(released, writes);
});
