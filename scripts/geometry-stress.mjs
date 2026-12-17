// Opt-in diagnostic for the review build, run AFTER the water timing and VRAM audit.
// One shared mesh per tier. This measures Gelatin's forward PBR renderer
// with a neutral material and no water, shadows or reflections.
import { createScene } from '@gelatin/engine/core';
import { WebGpuCinemaRenderer } from '@gelatin/engine/gpu';
import { attachMeshletRuntime, buildMeshletHierarchy } from '@gelatin/engine/meshlet';
import { buildRockGeometry } from '../src/scene/terrain.js';

const side = 50, batchSize = 4, batches = 12, warmupBatches = 10;
const thresholds = [1, 0.5, 0.25];
const material = { color: [0.38, 0.33, 0.28], roughness: 0.78, metallic: 0 };
const environment = {
  preset: 'studio', backgroundColor: [0, 0, 0], softboxes: [], fogDensity: 0,
  sunElevation: 50, sunAzimuth: 30, sunIntensity: 3, ambientIntensity: 0.65,
  bloomStrength: 0, shadowStrength: 0,
};

// The bed fits inside the 16:9 camera frustum throughout. Moving the camera
// every frame exercises fresh GPU cuts instead of the static visibility cache.
function camera(frame) {
  return {
    eye: [(frame - 16) * 0.15, 105, 104], target: [0, 0, 0],
    fov: 53, near: 0.1, far: 350,
  };
}

function compare(reference, candidate) {
  // This black-background coverage proxy includes MSAA edge differences.
  // Use each frame's own background to avoid discarding dark rock faces.
  function covered(pixels, i) {
    return Math.max(Math.abs(pixels[i] - pixels[0]), Math.abs(pixels[i+1] - pixels[1]),
      Math.abs(pixels[i+2] - pixels[2])) > 3;
  }
  let union = 0, ref = 0, test = 0, rgb = 0, sharedRgb = 0;
  for (let i = 0; i < reference.length; i += 4) {
    const a = covered(reference, i), b = covered(candidate, i);
    if (!a && !b) continue;
    union++;
    ref += Number(a);
    test += Number(b);
    for (let j = i; j < i + 3; j++) {
      const diff = Math.abs(reference[j] - candidate[j]);
      rgb += diff;
      if (a && b) sharedRgb += diff;
    }
  }
  if (Math.min(ref, test) < reference.length / 400 || union >= reference.length / 4) {
    throw new Error('Geometry diagnostic failed foreground coverage check');
  }
  return {
    indexedPixels: ref, clusterPixels: test, silhouetteIoU: (ref + test - union) / union,
    foregroundMeanAbsRgb8: rgb / (3 * union),
    sharedMeanAbsRgb8: sharedRgb / (3 * (ref + test - union)),
  };
}

async function measure(renderer, mesh, instances, asset, ctx, errorThresholdPx, poseAt = camera) {
  const scene = createScene(environment);
  if (!asset) {
    const mat = scene.addMaterial(material);
    instances.forEach((pose, i) => scene.add('geometry' + i, mesh, mat, pose));
  }
  await renderer.setScene(scene);
  const runtime = asset ? attachMeshletRuntime(renderer, {
    assets: [asset], instances, materials: [material], castShadow: false,
    errorThresholdPx, visBuffer: false, occlusionCulling: false,
    maxVisibleClusters: instances.length * asset.stats.lod0Meshlets,
  }) : null;
  try {
    await runtime?.whenTexturesReady();
    await renderer.whenReady();
    if (runtime && !runtime.attached) throw new Error('Meshlet GPU runtime did not attach');
    const draw = frame => {
      if (!renderer.render(poseAt(frame), frame / 60, { force: true })) {
        throw new Error('Geometry diagnostic skipped frame ' + frame);
      }
    };
    const runBatch = async first => {
      for (let i = 0; i < batchSize; i++) draw(first + i);
      await renderer.getLastSubmissionPromise();
    };
    await runBatch(0);
    await renderer.whenReady();
    for (let i = 1; i < warmupBatches; i++) await runBatch(i * batchSize);
    const batchMsPerFrame = [];
    for (let i = 0; i < batches; i++) {
      const start = performance.now();
      await runBatch(i * batchSize);
      batchMsPerFrame.push((performance.now() - start) / batchSize);
    }
    const meanMs = batchMsPerFrame.reduce((sum, ms) => sum + ms, 0) / batches;
    // Capture the last pose again before the browser can present and discard
    // the canvas. Both the pixel readback and GPU counters are outside timing.
    draw(batches * batchSize - 1);
    ctx.drawImage(renderer.canvas, 0, 0);
    const pixels = ctx.getImageData(0, 0, renderer.width, renderer.height).data;
    await renderer.getLastSubmissionPromise();
    const result = { errorThresholdPx, meanMs, fps: 1000 / meanMs, batchMsPerFrame };
    if (runtime) {
      const stats = await runtime.readStats();
      if (stats.virtualTriangles !== instances.length * mesh.indexCount / 3 ||
          !(stats.visibleTriangles > 0) || stats.overflow || stats.droppedTiles || stats.traversalOverflowCount) {
        throw new Error('Invalid geometry cut ' + JSON.stringify(stats));
      }
      Object.assign(result, { stats, bvh: runtime.getState().useBvhTraversal });
    } else {
      const { triangles, totalInstances, batches: drawBatches } = renderer.getTelemetry();
      if (triangles !== instances.length * mesh.indexCount / 3 || drawBatches !== 1) {
        throw new Error('Expected one indexed geometry batch, got ' +
          JSON.stringify({ triangles, totalInstances, drawBatches }));
      }
      Object.assign(result, { triangles, totalInstances, drawBatches });
    }
    return { result, pixels };
  } finally {
    runtime?.dispose();
  }
}

// Comparable to a chase camera in screen coverage. The single neutral
// material isolates geometry cost. This renderer has no sea or mirror.
function skiCamera(frame) {
  const angle = 0.6 + frame * .019;
  return { eye: [5.4 * Math.sin(angle), 1.75, 5.4 * Math.cos(angle)],
    target: [0, .6, 0], fov: 50, near: .1, far: 350 };
}

export async function geometryStress({ device, viewer, width, height, ski }) {
  const adapter = viewer.renderer.adapter;
  if (!adapter || !device || device !== viewer.renderer.device) throw new Error('Missing shared WebGPU device');
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  const renderer = new WebGpuCinemaRenderer({
    gpu: { adapter, device }, msaa: 4, taa: false, ssao: false, ssgi: false, ssr: false,
    shadows: false, gpuCull: false, environment,
  });
  const instances = ski ? [{}] : Array.from({ length: side * side }, (_, i) => ({
    pos: [(i % side - 24.5) * 2.6, 0, (Math.floor(i / side) - 24.5) * 2.6],
    rot: [0, (i * 2.399963) % (Math.PI * 2), 0],
  }));
  const tiers = [];
  try {
    await renderer.init(canvas, { width, height });
    if (renderer.getMsaaCount() !== 4 || renderer.device !== device) throw new Error('Unexpected diagnostic renderer');
    for (const detail of ski ? ['jet ski'] : [19, 44]) {
      // Keep erosion identical. Omit baked vertex colours on both paths.
      const { positions, normals, indices } = ski ?? buildRockGeometry(detail, true);
      const mesh = { positions, normals, indices, vertexCount: positions.length / 3, indexCount: indices.length };
      const asset = buildMeshletHierarchy(mesh);
      const poseAt = ski ? skiCamera : camera;
      const indexed = await measure(renderer, mesh, instances, null, ctx, undefined, poseAt);
      const cuts = [];
      for (const threshold of thresholds) {
        const clustered = await measure(renderer, mesh, instances, asset, ctx, threshold, poseAt);
        cuts.push({ ...clustered.result, finalFrame: compare(indexed.pixels, clustered.pixels) });
      }
      tiers.push({
        detail, uniqueTriangles: indices.length / 3, sourceTriangles: instances.length * indices.length / 3,
        buildBackend: asset.stats.buildBackend, levels: asset.stats.lodLevels,
        indexed: indexed.result, cuts,
      });
    }
    return {
      width, height, msaa: 4, instances: instances.length,
      frames: batches * batchSize, warmup: warmupBatches * batchSize, batchSize, tiers,
    };
  } finally {
    renderer.dispose();
  }
}
