import { attachMeshletRuntime } from '@gelatin/engine/meshlet';

// The caller owns the frame loop and renderer. Attach between views, warm up
// on the actual camera path, sample stats after timing, then detach in finally.
// No changes to scene contents, MSAA, water passes or the camera are needed.
export async function attach(renderer, asset, instances, errorPx = 1, options = {}) {
  if (!renderer?.device) throw new Error('A live WebGPU renderer is required');
  if (!Array.isArray(instances) || !instances.length) throw new Error('Expected coastal instances');
  if (!Number.isFinite(errorPx) || errorPx < 0) throw new RangeError('Invalid meshlet pixel error');
  const assets = Array.isArray(asset) ? asset : [asset];
  const {
    materials = [{ color: [0.16, 0.13, 0.10], roughness: 0.81, metallic: 0 }],
    occlusionCulling = false, enableStats = false,
  } = options;
  await renderer.getLastSubmissionPromise();
  const runtime = attachMeshletRuntime(renderer, {
    assets, instances, materials, useSceneMaterials: false,
    errorThresholdPx: errorPx, occlusionCulling, enableStats,
    // Forward shading shares Ultra Water's HDR color and reversed-Z depth.
    // Separate custom mirror and shadow passes don't draw these instances.
    visBuffer: false, castShadow: false,
  });
  let pendingRead, closing;
  function detach() {
    return closing ??= (async () => {
      try {
        await pendingRead;
        await renderer.getLastSubmissionPromise();
      } finally {
        // Gelatin owns the passes, depth request, resources and shadow bounds.
        runtime.dispose();
      }
    })();
  }
  try {
    await runtime.whenTexturesReady();
    await renderer.whenReady();
    if (!runtime.attached || runtime.slabCount !== 1 || !runtime.virtualTriangles ||
        runtime.getLoadErrors().length) {
      throw new Error('Meshlet runtime failed to load a complete single-slab scene');
    }
  } catch (error) {
    await detach();
    throw error;
  }

  async function read() {
    await renderer.getLastSubmissionPromise();
    const state = runtime.getState();
    const counts = await runtime.readStats();
    return {
      ...counts,
      instanceCount: state.instanceCount, useBvhTraversal: state.useBvhTraversal,
      errorThresholdPx: state.errorThresholdPx, msaa: renderer.getMsaaCount(),
      occlusionCulling: state.occlusionCulling, twoPassHiZ: state.twoPassHiZ,
      prevDepthAvailable: renderer.hasValidPrevDepth(), enableStats: state.enableStats,
      // Older builds replayed only pass 1 when counters were disabled.
      statsScope: counts.statsScope ?? (state.twoPassHiZ && !state.enableStats ? 'pass1' : 'full'),
      hasVisibleGeometry: counts.visibleTriangles > 0,
      droppedWork: Boolean(counts.overflow || counts.droppedTiles || counts.traversalOverflowCount),
    };
  }
  function stats() {
    if (closing) throw new Error('Meshlet runtime is closing');
    return pendingRead ??= read().finally(() => { pendingRead = undefined; });
  }
  return { runtime, stats, detach };
}

export async function detach(handle) {
  await handle?.detach();
}
