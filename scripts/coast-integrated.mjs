// Comparison arm for the custom coastal lighting model. Reuse the exact
// Gelatin hierarchy and placements from the GPU traversal test, including
// the full-resolution mesh, per-vertex cavity and weathering information.
import { mat4 } from '@gelatin/engine/core';
import { interleavePNCA, rockLevel } from '../src/scene/terrain.js';
import { aabbInFrustum } from '../src/engine/frustum.js';

export function prepareOutcrops(mesh, asset, instances) {
  if (!instances.length || asset.stats.perLodTriangles[0] * 3 !== mesh.indices.length) {
    throw new Error('Invalid coastal source geometry');
  }
  let start = 0;
  const levels = asset.stats.perLodTriangles.map((n, i) => {
    const cut = { firstIndex: start, count: n * 3, error: asset.lodRanges[i].minErr };
    start += cut.count;
    return cut;
  });
  if (start !== asset.triangleIndices.length || mesh.positions.length / 3 > 65536) {
    throw new Error('Unexpected coastal index pool');
  }
  let radius = 0;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    radius = Math.max(radius, Math.hypot(mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]));
  }
  const groups = new Map();
  for (const p of instances) {
    const [x, , z] = p.pos;
    const key = [Math.floor(x / 24), Math.floor(z / 24), Math.floor(Math.log2(Math.max(...p.scale)))].join('/');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  // Put like-sized stones next to one another to merge adjacent draws.
  const tiles = [], models = new Float32Array(16 * instances.length);
  let first = 0;
  for (const group of groups.values()) {
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    const tile = { b, first, count: group.length, scale: 0, main: -1, mirror: -1 };
    for (const p of group) {
      const scale = Math.max(...p.scale);
      tile.scale = Math.max(scale, tile.scale);
      for (let j = 0; j < 3; j++) {
        b[j] = Math.min(b[j], p.pos[j] - radius * scale);
        b[j + 3] = Math.max(b[j + 3], p.pos[j] + radius * scale);
      }
      models.set(mat4.fromTRS(p.pos, p.rot, p.scale), first++ * 16);
    }
    tiles.push(tile);
  }
  return { levels, tiles, models };
}

// Freeze each track at its closest horizontal approach. Camera bob, turns
// and the reflected eye cannot change a stone's shape during playback.
export function outcropLevel(tile, levels, pixels, track, eye, mirror) {
  const b = tile.b;
  const slot = mirror ? 'mirror' : 'main';
  if (!track && !eye) return 0;
  const x = track ? track[0] : eye[0], z = track ? track[1] : eye[2];
  const dx = Math.max(x - b[3], b[0] - (track ? track[2] : x), 0);
  const dz = Math.max(z - b[5], b[2] - (track ? track[3] : z), 0);
  const dy = track ? 0 : Math.max(eye[1] - b[4], b[1] - eye[1], 0);
  const distance = Math.max(1, .9 * Math.sqrt(dx * dx + dy * dy + dz * dz));
  return tile[slot] = rockLevel(levels, pixels * tile.scale / distance, track ? -1 : tile[slot]);
}

export function attachIntegrated(terrain, mesh, asset, instances, invalidateSun) {
  const { device } = terrain;
  const { levels, tiles, models } = prepareOutcrops(mesh, asset, instances);
  const owned = [];
  function upload(data, usage) {
    const buffer = device.createBuffer({ size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
    owned.push(buffer);
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  }
  let submitted = 0, draws = 0, reflected = 0, shadowed = 0, mainSamples = 0;
  function detach() {
    terrain.outcrops = null;
    for (const buf of owned.splice(0)) buf.destroy();
    invalidateSun();
  }
  try {
    const vb = upload(interleavePNCA(mesh.positions, mesh.normals, mesh.colors), GPUBufferUsage.VERTEX);
    const ib = upload(new Uint16Array(asset.triangleIndices), GPUBufferUsage.INDEX);
    const binding = terrain._valleyBinding(1, 0, .85, upload(models, GPUBufferUsage.STORAGE));
    owned.push(binding.buf);
    terrain.outcrops = {
      draw(pass, msaa, bg0, planes, height, vp, eye, mirror) {
        const pixels = vp ? .5 * height * Math.hypot(vp[1], vp[5], vp[9]) : Infinity;
        let active = null, start = 0, count = 0, triangles = 0, calls = 0;
        for (const tile of tiles) {
          const b = tile.b;
          if (planes && !aabbInFrustum(planes, b[0], b[1], b[2], b[3], b[4], b[5])) continue;
          const cut = levels[outcropLevel(tile, levels, pixels, terrain.trackBounds, eye, mirror)];
          if (active !== cut || start + count !== tile.first) {
            if (count) {
              pass.drawIndexed(active.count, count, active.firstIndex, 0, start);
            } else {
              pass.setPipeline(terrain.getPipeline(msaa, false, 1));
              pass.setBindGroup(0, bg0);
              pass.setBindGroup(1, binding.bg);
              pass.setVertexBuffer(0, vb);
              pass.setIndexBuffer(ib, 'uint16');
            }
            active = cut;
            start = tile.first;
            count = 0;
            calls++;
          }
          count += tile.count;
          triangles += cut.count / 3 * tile.count;
        }
        if (count) pass.drawIndexed(active.count, count, active.firstIndex, 0, start);
        if (mirror) reflected += triangles;
        else { submitted = triangles; draws = calls; mainSamples = msaa; }
      },
      shadow(pass) {
        const cut = levels.at(-1);
        pass.setBindGroup(1, binding.shadow);
        pass.setVertexBuffer(0, vb);
        pass.setIndexBuffer(ib, 'uint16');
        pass.drawIndexed(cut.count, instances.length, cut.firstIndex);
        shadowed += cut.count / 3 * instances.length;
      },
    };
    invalidateSun();
  } catch (error) {
    detach();
    throw error;
  }
  return {
    detach,
    stats: () => ({
      statsScope: 'main-indexed', visibleTriangles: submitted, drawCalls: draws,
      hasVisibleGeometry: submitted > 0, virtualTriangles: mesh.indices.length / 3 * instances.length,
      mirrorActive: reflected > 0, shadowActive: shadowed > 0,
      occlusionCulling: false, msaa: mainSamples,
    }),
  };
}
