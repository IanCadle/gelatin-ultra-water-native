// Opt-in --inspect --coastRock experiment. Keep the submitted shape,
// shell anchors and water boundary fixed while comparing render paths.
import { buildMeshletHierarchy } from '@gelatin/engine/meshlet';
import { defineMaterial } from '@gelatin/engine/field';
import { buildForegroundRock } from '../src/scene/terrain.js';
import { attach } from './coast-runtime.mjs';

export function tidalBasalt() {
  return defineMaterial('Tidal basalt', f => {
    const n = f.fbm(f.mul(f.pos, 2.1), 3);
    const grain = f.noise(f.mul(f.pos, 43));
    const notch = f.ridged(f.mul(f.pos, 5.7), 2);
    const ridge = f.smoothstep(.66, .93, notch);
    const elevation = f.add(f.pos.y, f.mul(.48, f.sub(n, .5)));
    const moss = f.sub(1, f.smoothstep(.17, .97, elevation));
    const wet = f.sub(1, f.smoothstep(.08, .61, elevation));
    const iron = f.mix(f.vec3(.086, .093, .106), f.vec3(.4, .253, .139), n);
    const base = f.mix(iron, f.vec3(.058, .091, .033), f.mul(.88, moss));
    const brightness = f.mul(f.add(.54, f.mul(.84, grain)), f.sub(1, f.mul(.6, ridge)));
    const relief = f.sub(f.mul(.0024, grain), f.mul(.009, ridge));
    return {
      color: f.mul(base, f.mul(brightness, f.sub(1, f.mul(.4, wet)))),
      roughness: f.sub(.82, f.mul(.29, wet)), metallic: 0, height: relief,
      clearcoat: f.mul(.79, wet), clearcoatNormal: f.normal,
      clearcoatRoughness: f.add(.071, f.mul(.12, grain)), clearcoatIor: 1.333,
    };
  }, { normalSpace: 'world' });
}

export function closeRockInstance(terrain) {
  const p = terrain.covePatch;
  if (!p || p.count !== 1 || !p.fixedSurface) throw new Error('Expected a single fixed cove boulder');
  const offset = (p.first + 1) * 16;
  const matrix = terrain._modelData.slice(offset, offset + 16);
  if (matrix.length !== 16 || matrix[15] !== 1 || !matrix.every(Number.isFinite)) throw new Error('Invalid cove transform');
  return { matrix };
}

export async function closeRockTrial({ viewer, terrain, benchmark, selectView, renderFrame, timer }) {
  const config = { views: ['Beach walk', 'Shoreline', 'Boulder wash', 'Wave impact'],
    runs: 2, frames: 360, warmup: 90, displayFrames: 0, samples: false, continuous: false };
  const instance = closeRockInstance(terrain);
  const { positions, normals, indices } = buildForegroundRock();
  if (terrain.covePatch.range.count !== indices.length) throw new Error('Rock source mismatch');
  const asset = buildMeshletHierarchy({ positions, normals, indices });
  const canvas = document.createElement('canvas');
  canvas.width = viewer.canvas.width;
  canvas.height = viewer.canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const trials = [];
  async function measure(label, handle) {
    const { native1080pSettings, summary, results } = await benchmark.suite(config);
    const shots = [];
    for (const view of config.views) {
      const frame = view === 'Beach walk' ? 1020 : 60;
      selectView(view);
      for (let i = 1; i < frame; i++) await renderFrame(1 / 60);
      const done = renderFrame(1 / 60);
      ctx.drawImage(viewer.canvas, 0, 0);
      await done;
      await timer.submitted();
      const stats = handle ? await handle.stats() : null;
      shots.push({ view, frame, stats, image: canvas.toDataURL('image/webp', .95) });
    }
    const valid = native1080pSettings && results.every(r => r.gpuMs && !r.missingGpuFrames &&
      !r.readback.missed && !r.readback.mapFailures) && (!handle || shots.every(({stats:s}) =>
        s.instanceCount === 1 && s.hasVisibleGeometry && !s.droppedWork && s.msaa === 4 &&
        s.virtualTriangles === indices.length / 3 && !s.occlusionCulling));
    trials.push({ label, valid, summary, shots, results });
  }
  await measure('Approved', null);
  const handle = await attach(viewer.renderer, asset, [instance], 1, { materials: [tidalBasalt()] });
  try {
    terrain.forwardRock = terrain.covePatch;
    handle.runtime.setForcedLod(0);
    await measure('Fixed GPU', handle);
    handle.runtime.setForcedLod(null);
    await measure('Adaptive GPU', handle);
  } finally {
    terrain.forwardRock = null;
    await handle.detach();
  }
  await measure('Repeat', null);
  return { config, triangles: indices.length / 3, levels: asset.stats.perLodTriangles, trials };
}
