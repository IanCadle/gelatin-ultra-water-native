// Opt-in, after the ordinary water benchmark. No second device or renderer.
import { buildMeshletHierarchy } from '@gelatin/engine/meshlet';
import { defineMaterial } from '@gelatin/engine/field';
import { buildRockGeometry } from '../src/scene/terrain.js';
import { sceneCounts, densityCount } from '../src/scene/sceneCounts.js';
import { coastOutcrops } from './outcrops.mjs';
import { attach } from './coast-runtime.mjs';
import { attachIntegrated } from './coast-integrated.mjs';

// Preserve all placements and the pixel error setting. Spend the same
// source budget on the larger silhouettes instead of the smallest debris.
export function gradeOutcrops(instances, budget) {
  const meshes = [19, 89].map(detail => {
    const { positions, normals, indices } = buildRockGeometry(detail, true);
    return buildMeshletHierarchy({ positions, normals, indices }, { maxTrisPerMeshlet: 84 });
  });
  const [small, large] = meshes.map(m => m.stats.perLodTriangles[0]);
  const count = Math.round((budget - small * instances.length) / (large - small));
  if (count < 1 || count >= instances.length) throw new RangeError('Invalid graded rock budget');
  const largest = new Set(instances.slice().sort((a, b) => b.scale[0] - a.scale[0]).slice(0, count));
  const placed = instances.map(p => ({ ...p, assetIndex: Number(largest.has(p)) }));
  const distribution = [{ count: instances.length - count, triangles: small }, { count, triangles: large }];
  return { meshes, placed, distribution };
}

// The test rocks use Gelatin's forward PBR path. Approximate the water
// renderer's distance haze and moss, which otherwise stop at their edges.
export function basaltMaterial() {
  return defineMaterial('Basalt', f => {
    const d = f.max(f.sub(f.distance(f.cameraPos, f.pos), 6), 0);
    const mist = f.sub(1, f.exp(f.mul(d, -.00112)));
    const moss = f.smoothstep(.38, .94, f.dot(f.normal, f.vec3(0, 1, 0)));
    const stone = f.mix(f.vec3(.18, .16, .135), f.vec3(.105, .15, .06), moss);
    return { color: f.mul(stone, f.sub(1, mist)), roughness: .87, metallic: 0,
      emissive: f.mul(f.vec3(.15, .175, .195), mist) };
  });
}

// Interactive review of the exact integrated arm, opt-in on desktop only.
export function previewIntegrated(terrain, invalidateSun) {
  const mesh = buildRockGeometry(44, true);
  const { positions, normals, indices } = mesh;
  const asset = buildMeshletHierarchy({ positions, normals, indices });
  const count = densityCount(sceneCounts(terrain).total, 20, indices.length / 3);
  return attachIntegrated(terrain, mesh, asset, coastOutcrops(terrain, count), invalidateSun);
}

export async function coastStress({ viewer, terrain, benchmark, selectView, renderFrame, timer,
  graded = false, hiZTest = false, matched = false, lighting, invalidateSun }) {
  const base = sceneCounts(terrain);
  const valley = terrain.valley && sceneCounts(terrain, terrain.valley);
  const config = {
    views: ['Beach walk', 'Surf run', 'Pier dive', 'Jet ski chase', 'Lagoon',
      'Shoreline', 'Aerial', 'Surf rock', 'Underwater'],
    runs: 2, frames: 360, warmup: 90, displayFrames: 0, samples: false, continuous: false,
  };
  const start = performance.now();
  const mesh = buildRockGeometry(44, true);
  const { positions, normals, indices } = mesh;
  const templateTriangles = indices.length / 3;
  const asset = buildMeshletHierarchy({ positions, normals, indices });
  const instances = coastOutcrops(terrain, densityCount(base.total, hiZTest ? 20 : 50, templateTriangles));
  const tier = graded && gradeOutcrops(instances, 49 * base.total);
  const materials = graded ? [basaltMaterial()] : undefined;
  const prepareMs = performance.now() - start;
  const canvas = document.createElement('canvas');
  canvas.width = viewer.canvas.width;
  canvas.height = viewer.canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const trials = [];
  async function trial(label, factor, occlusionCulling = false, alternate = null, integrated = false) {
    const count = densityCount(base.total, factor, templateTriangles);
    const distribution = alternate?.distribution ?? [{ count, triangles: templateTriangles }];
    const added = distribution.reduce((total, row) => total + row.count * row.triangles, 0);
    const sourceTriangles = base.total + added;
    const before = performance.now();
    const handle = integrated ? attachIntegrated(terrain, mesh, asset, instances, invalidateSun)
      : count ? await attach(viewer.renderer, alternate?.meshes ?? asset,
      alternate?.placed ?? instances.slice(0, count), 1, { occlusionCulling, materials }) : null;
    try {
      const setupMs = performance.now() - before;
      const { native1080pSettings, summary, results } = await benchmark.suite(config);
      const { liveMB, peakMB } = viewer.getTelemetry().vramLedger;
      const shots = [];
      // Read pixels and replay the GPU cut only outside the timed scope.
      // Copy the presentable canvas before yielding to the browser.
      if (label !== '1x repeat') for (const view of config.views) {
        const frame = view === 'Beach walk' ? 180 : 60;
        selectView(view);
        for (let i = 1; i < frame; i++) await renderFrame(1 / 60);
        const last = renderFrame(1 / 60);
        ctx.drawImage(viewer.canvas, 0, 0);
        await last;
        await timer.submitted();
        const stats = handle ? await handle.stats() : null;
        const image = canvas.toDataURL('image/webp', .95);
        shots.push({ view, frame, stats, image });
      }
      const valid = native1080pSettings &&
        results.every(r => r.gpuMs && !r.missingGpuFrames && !r.readback.missed && !r.readback.mapFailures) &&
        (!integrated || (shots.some(s => s.stats.shadowActive) && shots.some(s => s.stats.mirrorActive))) &&
        (!handle || (shots.some(s => s.stats.hasVisibleGeometry) &&
          shots.every(s => !s.stats.droppedWork && s.stats.msaa === 4 &&
            s.stats.virtualTriangles === added &&
            s.stats.occlusionCulling === occlusionCulling)));
      trials.push({ label, factor, count, distribution, sourceTriangles, setupMs, liveMB, peakMB,
        native1080pSettings, valid, summary, results, shots });
    } finally {
      try {
        if (integrated) await viewer.renderer.getLastSubmissionPromise();
      } finally {
        await handle?.detach();
      }
    }
  }
  await trial('1x', 1);
  if (hiZTest) {
    if (!matched) await trial('20x studio Hi-Z', 20, true);
    try {
      lighting(true);
      // Reverse the pair on the second run to check for order effects.
      if (matched) await trial('20x coastal', 20);
      await trial('20x coastal Hi-Z', 20, true);
      if (!matched) await trial('20x coastal', 20);
    } finally {
      lighting(false);
    }
    if (matched) await trial('20x integrated', 20, false, null, true);
  } else {
    await trial('20x', 20);
    await trial('50x', 50);
    if (graded) await trial('50x graded', 50, false, tier);
    else await trial('50x Hi-Z', 50, true);
  }
  await trial('1x repeat', 1);
  return { base, valley, config, templateTriangles, prepareMs, trials, graded, hiZTest, matched };
}
