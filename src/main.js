// Gelatin Water — 100% Native WebGPU (@gelatin/engine + @gelatin/engine/compute) Ocean Demo.
// Zero Three.js, zero bridge shims, zero runtime GLSL.
import { mountShowcase } from './showcase.js';
import { FrameTriangles } from './engine/frameTriangles.js';
import { composeView } from './scene/composition.js';
import { mountNavigation } from './scene/navigation.js';
import { releaseScenes, releaseTour as tour, nextTourIndex } from './scene/showcaseTour.js';
import { loadMeshletWasm } from '@gelatin/engine/wasm';
import { triangleAudit } from './engine/triangleAudit.js';
import { createReplaySampler, replaySample } from '../scripts/replay-sample.mjs';
import { createBenchmark, suiteOptions, downloadReport } from './engine/benchmark.js';
import { measureWaterVram, assertWaterVram } from './engine/waterVram.js';
import { JetWake } from './water/JetWake.js';
import { CoastalMemory } from './water/CoastalMemory.js';
import { BEACH_WALK_SECONDS, JetPilot, followOrbit, isTrack, trackBounds, trackPose, waterlineState, coveProps, surfRockEye } from './scene/routes.js';
import { mat4, vec3 } from '@gelatin/engine/core';
import { mountViewer, OrbitCameraController } from '@gelatin/engine/viewer';
import GUI from 'lil-gui';
import { MipGenerator } from './engine/mipgen.js';
import { PlanarReflection } from './engine/PlanarReflection.js';
import { extractFrustumPlanesRZ, aabbInFrustum } from './engine/frustum.js';
import { BOTH, WaterVisibility } from './scene/waterVisibility.js';
import { riverCenter } from './scene/valley.js';
import { channel } from './scene/headwaters.js';
import { RiverSurface } from './water/RiverSurface.js';
import { Falls } from './water/Falls.js';
import { PostFX } from './engine/PostFX.js';
import { GpuTimer, retireFrame } from './engine/gpuTimer.js';
import { PlaybackClock, replayTrack } from './engine/playback.js';
import { WATER_SHARED_BYTES, WATER_SHARED_FLOATS } from './water/waterWgsl.js';
import { OceanSim, defaultOceanParams } from './water/OceanSim.js';
import { OceanSurface } from './water/OceanSurface.js';
import { bakeShoreMapAsync } from './water/shoreMap.js';
import { bakeWaterTextures } from './water/bakeTextures.js';
import { WaveCaustics } from './water/Caustics.js';
import { WaterQuery } from './water/WaterQuery.js';
import { Spray } from './water/Spray.js';
import { MarineSnow } from './water/MarineSnow.js';
import { UnderwaterPass } from './water/UnderwaterPass.js';
import { SkySystem } from './scene/sky.js';
import { TerrainSystem, heroRock } from './scene/terrain.js';
import { createShoal } from './scene/shoal.js';
import { ShadowMaps } from './scene/floaterShadow.js';
import { islandHeight } from './scene/islandHeight.js';
import { Floaters } from './scene/floaters.js';
import { FLOATER_KINDS, getFloaterTemplate } from './scene/floaterMeshes.js';

// --- Color helpers (linear RGB <-> sRGB hex for lil-gui) ----------------------------
function linToSrgbByte(x) {
  const c = Math.max(0, Math.min(1, x));
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * (c ** (1 / 2.4)) - 0.055;
  return Math.round(Math.max(0, Math.min(1, s)) * 255);
}
function srgbByteToLin(b) {
  const s = b / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}
function linearToHex(rgb) {
  const r = linToSrgbByte(rgb[0]).toString(16).padStart(2, '0');
  const g = linToSrgbByte(rgb[1]).toString(16).padStart(2, '0');
  const b = linToSrgbByte(rgb[2]).toString(16).padStart(2, '0');
  return `#${r}${g}${b}`;
}
function hexToLinear(hex, out = [0, 0, 0]) {
  const h = String(hex).replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/(.)/g, '$1$1') : h, 16) || 0;
  out[0] = srgbByteToLin((n >> 16) & 255);
  out[1] = srgbByteToLin((n >> 8) & 255);
  out[2] = srgbByteToLin(n & 255);
  return out;
}

// --- Profile detection (?mobile / ?desktop override) --------------------------------
const args = new URLSearchParams(location.search);
const showBootPaint = !args.has('suite') && !args.has('profile') && !args.has('capture') && !args.has('memoryCheck');
const _phaseEl = document.getElementById('phase');
const _bootBarEl = document.getElementById('bootBar');
const _bootFillEl = document.getElementById('bootBarFill');
const _bootPctEl = document.getElementById('bootPct');
function setBootProgress(pct, label, paint = false) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  if (_phaseEl && label) _phaseEl.textContent = label;
  if (_bootBarEl) _bootBarEl.setAttribute('aria-valuenow', String(clamped));
  if (_bootFillEl) _bootFillEl.style.width = `${clamped}%`;
  if (_bootPctEl) _bootPctEl.textContent = `${clamped}%`;
  if (paint && showBootPaint && typeof requestAnimationFrame === 'function') {
    return new Promise(resolve => requestAnimationFrame(() => resolve()));
  }
}
await setBootProgress(8, 'Mounting WebGPU viewer…', true);
const mobile = args.has('mobile') || (!args.has('desktop') && matchMedia('(pointer: coarse)').matches);
const profiling = (args.has('profile') || args.has('suite')) && !args.has('noGpuTimer');
const quality = args.has('speed')
  ? { resolution: 1, msaa: 1, reflections: true, reflectionScale: .33, autoResolution: false }
  : mobile
  ? { resolution: 0.6, msaa: 1, reflections: true, reflectionScale: 0.35, autoResolution: !args.has('suite') }
  : { resolution: 1.0, msaa: 4, reflections: true, reflectionScale: 0.5, autoResolution: false };
document.body.classList.toggle('mobile', mobile);

// --- Mount Gelatin native WebGPU viewer ---------------------------------------------
const emptyScene = {
  objects: [],
  materials: [],
  environment: { preset: 'studio', backgroundColor: [0, 0, 0], exposure: 1, bloomStrength: 0, vignette: 0, cloudCoverage: 0 },
};

const viewer = await mountViewer(document.body, emptyScene, {
  preferredBackend: 'webgpu',
  trackVram: true,
  strictBackend: true,
  timestampQueries: profiling,
  quality: mobile ? 'mobile' : 'high',
  msaa: quality.msaa,
  ssao: false,
  ssgi: false,
  ssr: false,
  taa: false,
  shadows: false,
  drs: false,
  interactive: false,
  continuous: false,
  autoFrame: false,
  pauseWhenHidden: false,
  environment: { preset: 'studio', backgroundColor: [0, 0, 0], exposure: 1, bloomStrength: 0, vignette: 0, cloudCoverage: 0 },
}).catch(error => {
  // Safari 18 drops unhandledrejection for rejected top-level await in modules.
  window.dispatchEvent(new ErrorEvent('error', { error, message: String(error?.message || error) }));
  throw error;
});
viewer.setAutoRender(false);

const controls = new OrbitCameraController({
  fovY: (50 * Math.PI) / 180,
  near: 0.12,
  far: 80000,
  minDistance: 0.5,
  maxDistance: 6000,
  damping: 12,
  aspect: window.innerWidth / Math.max(1, window.innerHeight),
});
controls.attach(viewer.canvas);

const renderer = viewer.renderer;
const triangles = new FrameTriangles();
const device = renderer.device;
if (args.has('capture') || profiling) {
  device.addEventListener('uncapturederror', event => console.error('WebGPU validation', event.error.message));
  device.lost.then(info => console.error('WebGPU device lost', info.message));
}
renderer.setToneMapping('none'); // PostFX outputs exact Ultra-Water Rec2020 AgX + sRGB + TPDF dither directly to swapchain!

// --- Shared WebGPU samplers & uniform slab --------------------------
const samplers = {
  linRep: device.createSampler({
    addressModeU: 'repeat',
    addressModeV: 'repeat',
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'linear',
    maxAnisotropy: 16,
  }),
  linClamp: device.createSampler({
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'linear',
  }),
  cmp: device.createSampler({
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
    magFilter: 'linear',
    minFilter: 'linear',
    compare: 'less-equal',
  }),
};

const sharedBuf = device.createBuffer({
  size: WATER_SHARED_BYTES,
  usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
  label: 'uw-water-shared',
});
const sharedF32 = new Float32Array(WATER_SHARED_FLOATS);

// --- World subsystems (100% pure native WebGPU) -------------------------------------
await setBootProgress(16, 'Compiling sky & ocean shaders…', true);
const shoreBake = bakeShoreMapAsync(device, islandHeight, 1800, 512, heroRock);
// Compile the optional Gelatin meshlet kernel in parallel with the shore
// worker and sky setup. The engine's JS builder handles unsupported hosts.
const meshletReady = loadMeshletWasm().catch(() => null);
const mipgen = new MipGenerator(device);
const sky = new SkySystem(device, mipgen, sharedBuf, samplers, 4, !mobile);

const tex = bakeWaterTextures(device, mipgen, 512);
const ocean = new OceanSim(device, mipgen, defaultOceanParams(), { radix: args.has('radix2') ? 2 : 4 });
const caustics = new WaveCaustics(device, ocean, mipgen, samplers);
const shadows = new ShadowMaps(device, mobile ? 2048 : 4096, 1024);
await setBootProgress(32, 'Baking shoreline & WASM meshlets…', true);
const shore = await shoreBake;
await meshletReady;
await setBootProgress(48, 'Generating procedural coast & cliffs…', true);
const terrain = new TerrainSystem(device, sharedBuf, shore, sky, caustics, shadows, samplers, quality.msaa, tex.sand, tex.strata, tex.shingle);
let river, falls;
await setBootProgress(68, 'Building surf, reef & post-FX…', true);
const shoal = createShoal(device, sharedBuf, quality.msaa, caustics, samplers);
const coastMemory = new CoastalMemory(device, sharedBuf, shore, samplers, islandHeight, terrain.shoreRocks);
coastMemory.enabled = !args.has('noContact');
const wake = new JetWake();
const surface = new OceanSurface(device, sharedBuf, ocean, shore, sky, tex.foam, shadows, samplers);
surface.params.rock = [heroRock.x, heroRock.z, 8.5, 0];

// A burst of late map callbacks can fill three staging buffers. Reserve
// another 24 KiB on desktop without changing how many frames we submit.
const query = new WaterQuery(device, sharedBuf, ocean, shore, samplers, 512, mobile ? 3 : 6);
const floaters = new Floaters({ heightAt: terrain.heightAt });
const reflection = new PlanarReflection(device, mipgen, quality.reflectionScale);
const spray = new Spray(device, sharedBuf, ocean, shore, sky, tex.foam, samplers, [
  ...terrain.shoreRocks,
  { x: heroRock.x, z: heroRock.z, r: 8.5, hero: true },
]);
const snow = new MarineSnow(device, sharedBuf);
const underwater = new UnderwaterPass(device, sharedBuf, ocean, shore, caustics, shadows, samplers);
const post = new PostFX(device, sharedBuf, sky, underwater, samplers, renderer.swapFormat);
post.params.bloomStrength = mobile ? 0 : 0.05;
post.params.bloomThreshold = 1.5;

const timer = new GpuTimer(device, {
  viewer, detailed: args.has('passDetails') || import.meta.env.VITE_WATER_PASS_DETAILS === '1',
});

// --- Frame state & WaterShared uniform packer ---------------------------------------
let elapsed = 0;
let frameDt = 1 / 60;
let sunDirty = true;
let camWater = 0;
let waterline = { submerged: false, droplets: 0 };
let pilot = null;
let tracking = false;
let touring = false;
let tourIndex = 0;
const repeatTour = args.has('capture') || args.has('loop');
let showcase;
let composed = false;
let uwComp = 1;
let frameNearSurface = false;
let frameFullSubmerged = false;
let frameSubmerged = false;
let frameHasImpacts = false;
let curW = 0;
let curH = 0;
const look = { underwater: 0.55 };
const _mainPlanes = new Float32Array(24);
const waterVisibility = new WaterVisibility(terrain);

const _invVP = new Float32Array(16);
const _invP = new Float32Array(16);
const _camWorld = new Float32Array(16);
let _activeCam = controls.getCameraState(window.innerWidth / Math.max(1, window.innerHeight), true);

function syncTargetSizes(w, h) {
  if (w === curW && h === curH) return;
  curW = w;
  curH = h;
  if (tracking) updateTrackBounds();
  if (composed) views[ui.view]();
  reflection.scale = quality.reflectionScale;
  reflection.setSize(w, h);
  post.setSize(w, h);
  underwater.setSize(w, h);
}

let lastDisplayDpr = 0, lastResolution = 0;
function applyResolution() {
  const baseDpr = Math.min(window.devicePixelRatio || 1, 2);
  lastDisplayDpr = baseDpr;
  lastResolution = quality.resolution;
  const dpr = Math.max(0.25, baseDpr * quality.resolution);
  const w = Math.max(1, Math.round(window.innerWidth * dpr));
  const h = Math.max(1, Math.round(window.innerHeight * dpr));
  if (renderer.width !== w || renderer.height !== h) renderer.resize(w, h, dpr);
  syncTargetSizes(w, h);
}

function packSharedUniforms(cam) {
  const f = sharedF32;
  const vp = cam.viewProjReversedZ;
  const view = cam.view;
  const proj = cam.projReversedZ;
  mat4.invert(vp, _invVP);
  mat4.invert(proj, _invP);
  mat4.invert(view, _camWorld);

  f.set(vp, 0);
  f.set(_invVP, 16);
  f.set(view, 32);
  f.set(proj, 48);
  f.set(_invP, 64);
  f.set(_camWorld, 80);
  f.set(reflection.textureMatrix, 96);
  f.set(shadows.sunMatrix, 112);
  f.set(shadows.floatMatrix, 128);

  const eye = cam.eye;
  const fwd = cam.forward;
  const grid = surface.getGridParams(eye[1]);
  const swellRad = (ocean.params.swellDirection * Math.PI) / 180;
  const sp = surface.params;
  const up = underwater.params;

  f[144] = eye[0]; f[145] = eye[1]; f[146] = eye[2]; f[147] = elapsed % 3600;
  f[148] = fwd[0]; f[149] = fwd[1]; f[150] = fwd[2]; f[151] = sp.camSide;
  f[152] = curW; f[153] = curH; f[154] = cam.near; f[155] = cam.far;
  f[156] = sky.sunDir[0]; f[157] = sky.sunDir[1]; f[158] = sky.sunDir[2]; f[159] = shadows.sunBias;
  f[160] = sky.sunColor[0]; f[161] = sky.sunColor[1]; f[162] = sky.sunColor[2]; f[163] = shadows.floatBias;
  f[164] = ocean.lengths[0]; f[165] = ocean.lengths[1]; f[166] = ocean.lengths[2]; f[167] = ocean.lengths[3];
  f[168] = sp.shoreWave[0]; f[169] = sp.shoreWave[1]; f[170] = sp.shoreWave[2]; f[171] = sp.shoreWave[3];
  f[172] = shore.extent; f[173] = ocean.params.windSpeed; f[174] = -Math.cos(swellRad); f[175] = -Math.sin(swellRad);
  f[176] = sp.waveDamp[0]; f[177] = sp.waveDamp[1]; f[178] = grid.gridScale; f[179] = grid.cellStep;
  f[180] = sp.absorption[0]; f[181] = sp.absorption[1]; f[182] = sp.absorption[2]; f[183] = sky.maxLod;
  f[184] = sp.scatterColor[0]; f[185] = sp.scatterColor[1]; f[186] = sp.scatterColor[2]; f[187] = sp.glint;
  f[188] = sp.foamTint[0]; f[189] = sp.foamTint[1]; f[190] = sp.foamTint[2];
  f[191] = terrain.causticStrength * ((inspection[ui.view] ?? ui.view) === 'Lagoon' || terrain.inland ? 0.52 : 0.89);
  f[192] = sp.sss[0]; f[193] = sp.sss[1]; f[194] = sp.sss[2]; f[195] = sp.debug;
  f[196] = sp.foam[0]; f[197] = sp.foam[1]; f[198] = sp.foam[2]; f[199] = sp.foam[3];
  f[200] = sp.rock[0]; f[201] = sp.rock[1]; f[202] = sp.rock[2]; f[203] = sp.rock[3];
  f[204] = sp.optics[0]; f[205] = sp.optics[1]; f[206] = sp.optics[2];
  // The aerial view crosses only a small fraction of the sea mist.
  f[207] = sp.optics[3] / (1 + Math.max(0, eye[1]) * 0.024);
  const pxScale = (curH * 0.5) / Math.tan((cam.fovY ?? (50 * Math.PI) / 180) * 0.5);
  f[208] = spray.params.amount; f[209] = spray.params.size; f[210] = spray.params.distance; f[211] = pxScale;
  f[212] = up.scattering; f[213] = up.shafts; f[214] = up.shaftRange; f[215] = up.meniscus;
  f[216] = frameFullSubmerged ? camWater - eye[1] : 0;
  f[217] = underwater.frameMod64; f[218] = frameNearSurface ? 1 : 0; f[219] = reflection.active ? 1 : 0;

  let hasImpacts = 0;
  for (let i = 0; i < 8; i++) {
    const e = floaters.impacts[i];
    const age = e ? floaters.time - e.t : 1e9;
    const amp = age < 30 ? (e?.amp ?? 0) : 0;
    if (amp > 0) hasImpacts = 1;
    const base = 220 + i * 4;
    f[base] = e?.x ?? 0;
    f[base + 1] = e?.z ?? 0;
    f[base + 2] = age;
    f[base + 3] = amp;
    f[252 + i] = e?.size ?? 1;
  }
  f[203] = terrain.inland ? -1 : hasImpacts;
  frameHasImpacts = hasImpacts > 0;

  wake.pack(f);
  surface.noWake = !wake.active;
  device.queue.writeBuffer(sharedBuf, 0, f);
}

// --- Native Gelatin frame graph -----------------------------------------------------
function registerFrameGraphPasses(msaaCount) {
  // 1. Pre-Shadow Compute Pass: Fused OceanSim SRAM FFT + Mips + WaterQuery
  viewer.addComputePass({
    id: 'uw_pre_shadow',
    stage: 'preShadow',
    execute(encoder, ctx) {
      timer.stage(ctx);
      syncTargetSizes(ctx.width, ctx.height);
      const cp = encoder.beginComputePass({ timestampWrites: timer.writes('ocean') });
      ocean.encode(cp, frameDt);
      if (!terrain.inland) {
        coastMemory.encode(cp, elapsed, _activeCam);
        query.encodeDispatch(cp);
      }
      cp.end();
      if (!terrain.inland) query.encodeCopy(encoder);
    },
  });

  // 2. Pre-Opaque Stage: Sky (dirty only) + Static Sun Shadow (dirty only) + Floater Shadow + Caustics + Reflection + 1 Shared Mipgen
  viewer.addComputePass({
    id: 'uw_pre_opaque',
    stage: 'preOpaque',
    execute(encoder, ctx) {
      timer.stage(ctx);
      if (sunDirty) {
        sky.update(encoder, timer);
        shadows.encodeSunShadow(encoder, sky.sunDir, (pass) => terrain.drawStaticShadow(pass), timer, terrain.inland);
        sunDirty = false;
      } else if (touring && !mobile) {
        const next = nextTourIndex(tourIndex, repeatTour);
        if (next !== null) sky.prepareTour(encoder, sceneSun[tour[next][0]], timer);
      }
      shadows.encodeFloaterShadow(encoder, floaters.bodies, sky.sunDir, (pass) => terrain.drawFloatersShadow(pass), timer);

      // Clip receivers to the depths sampled by each caustic target.
      extractFrustumPlanesRZ(_activeCam.viewProjReversedZ, _mainPlanes);
      waterVisibility.sync(floaters.bodies);
      caustics.encodeRender(encoder, sky.sunDir, terrain.inland ? BOTH : waterVisibility.caustics(_mainPlanes, frameNearSurface), timer);
      reflection.encodeRender(encoder, _activeCam, quality.reflections && !frameSubmerged, (pass, reflCamBuf, reflVP, seaClip) => {
        terrain.drawReflection(pass, reflCamBuf, reflVP, reflection.height, seaClip, reflection.reflEye);
      }, terrain.inland ? null : waterVisibility.reflects, timer);
      // The queue sees this write before the one shared command buffer is submitted.
      // The earlier compute dispatches also read these current-frame uniforms.
      packSharedUniforms(_activeCam);
      // 1 shared compute pass for caustics + planar reflection mipmaps
      if (caustics._needsMipgen || reflection._needsMips) {
        const cp = encoder.beginComputePass({ timestampWrites: timer.writes('mips') });
        caustics.encodeMips(cp);
        reflection.encodeMips(cp);
        cp.end();
      }
    },
  });

  // 3. Opaque geometry shares Gelatin's MSAA solid pass.
  viewer.addRenderPass({
    id: 'uw_opaque',
    stage: 'postOpaque',
    depthWrite: true,
    wgsl: ' ',
    pipeline: terrain.getPipeline(msaaCount),
    draw(pass, ctx) {
      pass = triangles.count(pass);
      terrain.drawMain(pass, ctx.msaa, _activeCam.viewProjReversedZ, curH, _activeCam.eye, reflection.colorView);
      if (!terrain.inland) shoal.draw(pass, _activeCam.viewProjReversedZ, _activeCam.eye, ctx.msaa, elapsed);
    },
  });

  // 4. Zero-Overdraw Hillaire Sky Background (depthCompare: 'equal' at Reversed-Z z = 0)
  viewer.addRenderPass({
    id: 'uw_sky_bg',
    stage: 'postOpaque',
    depthWrite: false,
    wgsl: ' ',
    pipeline: sky.getBgPipeline(msaaCount),
    draw(pass, ctx) {
      sky.drawBackground(pass, ctx.msaa);
    },
  });

  // 5. Transparent Pass (inside Gelatin's 1x transparent pass with resolved opaque color & depth): Ocean + Spray + MarineSnow
  viewer.addRenderPass({
    id: 'uw_transparent',
    stage: 'transparent',
    depthWrite: true,
    needsOpaqueColor: true,
    needsDepth: true,
    wgsl: ' ',
    pipeline: surface.pipeline,
    draw(pass, ctx) {
      pass = triangles.count(pass, falls?.curtain);
      if (terrain.inland) {
        river.draw(pass, ctx.opaqueColorView, ctx.resolvedDepthView, reflection.colorView, _mainPlanes);
        if (aabbInFrustum(_mainPlanes, -12, -1, -14, 12, 24, 14)) falls.draw(pass);
        return;
      }
      // underFlags.w gates sampling. Keep the previous binding through dive and frustum transitions.
      surface.draw(pass, ctx.opaqueColorView, ctx.resolvedDepthView, reflection.colorView, _activeCam.forward, _activeCam.fovY, _activeCam.aspect);
      spray.draw(pass, ctx.resolvedDepthView, _activeCam.eye, _activeCam.viewProjReversedZ, frameHasImpacts, wake.spraying);
      snow.draw(pass);
    },
  });

  // 6. Underwater lens and shafts, metering, auto-exposure and bloom
  viewer.addComputePass({
    id: 'uw_post_compute',
    stage: 'postProcess',
    needsDepth: true,
    execute(encoder, ctx) {
      timer.stage(ctx);
      post.encodeCompute(encoder, ctx.hdrColorView, ctx.resolvedDepthView, frameDt, frameNearSurface, frameFullSubmerged, timer);
    },
  });

  // 7. Composite directly to the swapchain.
  viewer.addRenderPass({
    id: 'uw_post_comp',
    stage: 'postProcess',
    execute(encoder, ctx) {
      timer.stage(ctx);
      const swapView = renderer.context.getCurrentTexture().createView();
      const pass = encoder.beginRenderPass({
        timestampWrites: timer.writes('composite'),
        colorAttachments: [{
          view: swapView,
          clearValue: { r: 0, g: 0, b: 0, a: 1 },
          loadOp: 'clear',
          storeOp: 'store',
        }],
      });
      post.drawComposite(pass);
      pass.end();
      timer.resolve(encoder);
    },
  });
}

registerFrameGraphPasses(quality.msaa);
// Re-run setScene after registering passes so Gelatin pre-loads hdrFrameMod & pre-compiles comp/dRes BEFORE frame 0!
await viewer.setScene(emptyScene);

function applyMsaa(nextMsaa) {
  const m = nextMsaa > 1 ? 4 : 1;
  const current = viewer.getMsaaCount();
  quality.msaa = current;
  if (current !== m && viewer.setMsaaCount) {
    quality.msaa = viewer.setMsaaCount(m);
    // Gelatin replays the descriptors. Our externally supplied opaque and
    // sky pipelines must also be replaced with their new sample variants.
    registerFrameGraphPasses(quality.msaa);
  }
  return quality.msaa;
}

// Keep all eight named regression presets alongside the four animated routes.
function coast(bearingDeg) {
  const a = (bearingDeg * Math.PI) / 180;
  let r = 100;
  while (r < 800 && islandHeight(Math.cos(a) * r, Math.sin(a) * r) > 0) r += 2;
  return [Math.cos(a) * r, Math.sin(a) * r];
}
function sunBearing() { return Math.PI / 2 - sky.params.azimuth * Math.PI / 180; }
function getCamState() {
  // Gelatin's frame-local state reuses the five camera matrices on every
  // moving shot. Captures copy the eye and direction before the next tick.
  return controls.getCameraState(curW / Math.max(1, curH), true);
}
function setCameraPose(eye, target) {
  controls.lookAt(eye, target);
}
let coastLighting = false;
function setSun(elevation, azimuth, cloudCoverage = .36) {
  const p = sky.params;
  if ((import.meta.env.VITE_COAST_STRESS === 'hiz' || import.meta.env.VITE_COAST_STRESS === 'matched' ||
       import.meta.env.VITE_COAST_STRESS === 'rock') && coastLighting) {
    viewer.setEnvironment({ preset: 'coastal', sunElevation: elevation, sunAzimuth: azimuth,
      sunIntensity: p.sunIntensity, ambientIntensity: 1.35, fogDensity: .00112,
      cloudCoverage, exposure: 1, bloomStrength: 0, vignette: 0 });
  }
  if (p.elevation !== elevation || p.azimuth !== azimuth || p.cloudCoverage !== cloudCoverage) {
    Object.assign(p, { elevation, azimuth, cloudCoverage });
    sunDirty = true;
  }
}

// Share the actual view settings with the desktop tour sky baker.
const sceneSun = {
  'Jet ski chase': [24, 116, .32],
  'Beach walk': [49, 107, .26],
  'Pier dive': [55, 52],
  'Surf run': [37, 51],
  'Golden hour': [3.5, 205, .22],
  Breakers: [38, 205],
  Lagoon: [24, 103, .27],
  'Surf rock': [32, 205],
  'Open ocean': [14, 205],
  Aerial: [30, 205],
  Flotsam: [40, 205],
  Underwater: [48, 190],
  Waterfall: [41, 44, .32],
  River: [36, 111, .31],
  Headwaters: [54, 45, .32],
};

function frameInland(name) {
  const { eye, target } = composeView(name, curW / Math.max(1, curH));
  setCameraPose(eye, target);
}

const presets = {
  'Jet ski chase': () => {
    pilot = new JetPilot(floaters);
  },
  'Beach walk': () => {
    coveProps(floaters);
  },
  'Pier dive': () => {
    coveProps(floaters);
  },
  'Surf run': () => {
    pilot = new JetPilot(floaters, true);
    coveProps(floaters);
  },
  'Golden hour': () => {
    const b = sunBearing(), c = coast((b * 180) / Math.PI + 18);
    setCameraPose(
      [c[0] + Math.cos(b) * 120, 5, c[1] + Math.sin(b) * 120],
      [c[0] + Math.cos(b) * 400, 0, c[1] + Math.sin(b) * 400],
    );
  },
  Breakers: () => {
    const b = sunBearing() + 1.9, c = coast((b * 180) / Math.PI);
    const ox = Math.cos(b), oz = Math.sin(b), sx = -oz, sz = ox;
    setCameraPose(
      [c[0] + ox * 53 - sx * 39, 11.5, c[1] + oz * 53 - sz * 39],
      [c[0] + ox * 20 - sx * 10, 3, c[1] + oz * 20 - sz * 10],
    );
  },
  Lagoon: () => {
    setCameraPose([-37, 8.5, 182], [5, 3.7, 124]);
  },
  'Surf rock': () => {
    setCameraPose(surfRockEye(heroRock), [heroRock.x, 0, heroRock.z]);
  },
  'Open ocean': () => {
    const b = sunBearing() + 0.5;
    setCameraPose(
      [Math.cos(b) * 1500, 9, Math.sin(b) * 1500],
      [Math.cos(b) * 2400, 0, Math.sin(b) * 2400 + 600],
    );
  },
  Aerial: () => {
    // Pull back along the same sightline on tall displays.
    const scale = Math.max(1, 1.42 * curH / Math.max(1, curW));
    setCameraPose([284 * scale, 6 + 364 * scale, 85 + 545 * scale], [0, 6, 85]);
  },
  Flotsam: () => {
    const b = sunBearing() + 1.2, c = coast((b * 180) / Math.PI);
    const ox = Math.cos(b), oz = Math.sin(b), sx = -oz, sz = ox;
    const eye = [c[0] + ox * 75 + sx * 10, 9, c[1] + oz * 75 + sz * 10];
    const tgt = [c[0] + ox * 53.5 - sx * 8, 0, c[1] + oz * 53.5 - sz * 8];
    setCameraPose(eye, tgt);
    floaters.spawn(eye, vec3.sub(tgt, eye));
  },
  Underwater: () => {
    setCameraPose([0, -4, 250], [0, -4.8, 242]);
  },
  Waterfall: () => frameInland('Waterfall'),
  River: () => frameInland('River'),
  Headwaters: () => frameInland('Headwaters'),
};
const views = Object.fromEntries(releaseScenes.map(name => [name, presets[name]]));

// Repeatable off-axis views for geometry inspection. They share the
// lighting, water and objects of the parent scene. Keep them out of the
// standard performance suite and tour unless inspection is requested.
const inspection = Object.create(null);
if (args.has('inspect') || (import.meta.env.VITE_WATER_INSPECTION === '1' &&
    (args.has('capture') || args.has('suite') || args.has('memoryCheck')))) {
  function inspect(name, parent, eye, target) {
    inspection[name] = parent;
    views[name] = () => {
      views[parent]();
      setCameraPose(eye, target);
    };
  }
  inspect('Gorge overlook', 'Waterfall', [-4, 28, 62], [0, 17, -2]);
  inspect('East wall', 'Waterfall', [-9.2, 6.1, 9.5], [6.1, 9.2, .7]);
  inspect('Pool edge', 'Waterfall', [3.5, 1.8, 9.4], [.5, 2.6, 2.8]);
  inspect('Above lip', 'Headwaters', [1.6, 18.5, -3.9], [0, 14.7, .9]);
  // Keep the join in the middle of the frame. From downstream the rock
  // sill is behind the water, while a raking view exposes separated jets.
  inspect('Falls crest', 'Waterfall', [-.65, 19.25, 6.9], [0, 15.36, .25]);
  inspect('Falls flank', 'Headwaters', [4.8, 17.8, 3.5], [-.6, 15.36, .46]);
  inspect('Over the falls', 'Headwaters', [-1.5, 22.4, 1.65], [.1, 15.6, .35]);
  // Compare these at the same instant, on opposite sides of the lip.
  const sweep = trackPose('Falls sweep', 0);
  inspect('Falls sweep', 'Waterfall', sweep.eye, sweep.target);
  inspect('Falls reference', 'Waterfall', [4.4, 27.4, .001], sweep.target);
  inspect('Falls bank', 'Waterfall', [6.32, 28.64, 2.26], [0, 14.2, 1.56]);
  inspect('Ravine', 'Headwaters', [-5.9, 42, 2.7], [0, 21, -9.5]);
  // Look across the current so the near bank boulder and its wake fit in
  // the frame together. The old eye was just behind the upstream face.
  inspect('River bank', 'River', [riverCenter(54) - .65, 1.75, 54], [riverCenter(58) + 6.5, .22, 58.8]);
  inspect('Dry strand', 'Beach walk', [-28, 2, 128], [-24, .27, 130.9]);
  inspect('Shoreline', 'Beach walk', [-6, 1.5, 132], [-16, .75, 135]);
  inspect('Boulder wash', 'Beach walk', [-17.8, 1.1, 133.1], [-13.2, .44, 137.4]);
  inspect('Wave impact', 'Beach walk', [-13.9, 2.8, 143.6], [-13.6, .5, 137.5]);
  inspect('Palm roots', 'Lagoon', [-17, 4, 132], [-17, 2, 118]);
  inspect('Diving stones', 'Underwater', [18, -2, 165.5], [17.2, -4, 163]);
  inspect('Coral shelf', 'Underwater', [3, -4, 245.7], [1, -6, 241]);
  inspect('Reef flank', 'Underwater', [4.85, -4.15, 244.75], [2.9, -4.68, 244.1]);
  inspect('Pier landing', 'Pier dive', [8, 3.4, 152], [14, 2, 166]);
}

// --- Detailed tuning controls --------------------------------------------------------
const $ = (id) => document.getElementById(id);
const benchButton = $('pBench');

let fSun = null;
const gui = new GUI({ title: 'Water settings', autoPlace: false });

const ui = { view: releaseScenes[0], benchmark: () => benchButton.click(), exposure: 1 };
const cameraControl = gui.add(ui, 'view', releaseScenes).name('camera').onChange(selectView);
gui.add(ui, 'benchmark').name('benchmark (uncapped)');

fSun = gui.addFolder('Sun & sky');
// Rebake the sky and cloud layers once when a slider is released.
fSun.add(sky.params, 'elevation', -2, 70, .1).onFinishChange(() => (sunDirty = true));
fSun.add(sky.params, 'azimuth', 0, 360, .5).onFinishChange(() => (sunDirty = true));
fSun.add(sky.params, 'sunIntensity', 0, 20, .1).onFinishChange(() => (sunDirty = true));
fSun.add(sky.params, 'cloudCoverage', 0, 1, .01).onFinishChange(() => (sunDirty = true));
fSun.add(sky.params, 'turbidity', 1, 10, .1).onFinishChange(() => (sunDirty = true));

const op = ocean.params;
const dirtyOcean = () => (ocean.dirty = true);
const fWave = gui.addFolder('Waves');
fWave.add(op, 'windSpeed', 1, 25, 0.1).onChange(dirtyOcean);
fWave.add(op, 'windDirection', -180, 180, 1).onChange(dirtyOcean);
fWave.add(op, 'fetchKm', 5, 1000, 1).onChange(dirtyOcean);
fWave.add(op, 'waveScale', 0, 3, 0.01).onChange(dirtyOcean);
fWave.add(op, 'spreadBlend', 0, 1, 0.01).onChange(dirtyOcean);
fWave.add(op, 'swellScale', 0, 3, 0.01).onChange(dirtyOcean);
fWave.add(op, 'swellDirection', -180, 180, 1).onChange(dirtyOcean);
fWave.add(op, 'choppiness', 0, 2, 0.01);
fWave.add(op, 'timeScale', 0, 3, 0.01);

const sp = surface.params;
const shoreUi = {
  amplitude: sp.shoreWave[0],
  wavelength: sp.shoreWave[1],
  speed: sp.shoreWave[2],
  steepness: sp.shoreWave[3],
};
const setShore = () => {
  sp.shoreWave[0] = shoreUi.amplitude;
  sp.shoreWave[1] = shoreUi.wavelength;
  sp.shoreWave[2] = shoreUi.speed;
  sp.shoreWave[3] = shoreUi.steepness;
};
const fShore = gui.addFolder('Shore waves');
fShore.add(shoreUi, 'amplitude', 0, 1.5, 0.01).onChange(setShore);
fShore.add(shoreUi, 'wavelength', 8, 60, 0.5).onChange(setShore);
fShore.add(shoreUi, 'speed', 0.3, 2, 0.01).onChange(setShore);
fShore.add(shoreUi, 'steepness', 0, 1.5, 0.01).onChange(setShore);
fShore.add(spray.params, 'amount', 0, 3, 0.01).name('spray');
fShore.add(spray.params, 'size', 0.2, 3, 0.01).name('spray size');

const WATER_PRESETS = {
  reef: { absorption: [.134, .051, .035], scatter: [.002, .067, .115], foam: [.68, .83, .86], turbidity: .033 },
  clear: { absorption: [0.29, 0.079, 0.051], scatter: [0.002, 0.031, 0.046], foam: [0.64, 0.75, 0.80], turbidity: 0.03 },
  tropical: { absorption: [0.255, 0.082, 0.051], scatter: [0.003, 0.037, 0.059], foam: [0.73, 0.82, 0.86], turbidity: 0.02 },
  jade: { absorption: [0.207, 0.085, 0.079], scatter: [0.003, 0.024, 0.028], foam: [0.71, 0.81, 0.85], turbidity: 0.022 },
  'toxic green': { absorption: [0.45, 0.1, 1.1], scatter: [0.05, 0.1, 0.004], foam: [0.74, 0.84, 0.42], turbidity: 0.08 },
  purple: { absorption: [0.22, 0.85, 0.1], scatter: [0.05, 0.0, 0.09], foam: [0.8, 0.66, 0.88], turbidity: 0.04 },
  'rust orange': { absorption: [0.1, 0.34, 1.2], scatter: [0.11, 0.035, 0.004], foam: [0.9, 0.72, 0.55], turbidity: 0.1 },
  'murky brown': { absorption: [0.55, 0.62, 0.9], scatter: [0.045, 0.045, 0.022], foam: [0.78, 0.74, 0.6], turbidity: 0.25 },
};

const fWater = gui.addFolder('Water');
const absorptionBase = [...sp.absorption];
const w = {
  preset: 'clear',
  roughness: sp.optics[0],
  refraction: sp.optics[1],
  reflectionDistort: sp.optics[2],
  sssPeak: sp.sss[0],
  sssView: sp.sss[1],
  foamBias: sp.foam[0],
  foamScale: sp.foam[1],
  shoreFoamBand: sp.foam[2],
  foamRecovery: op.foamRecovery,
  caustics: terrain.causticStrength,
  scatter: linearToHex(sp.scatterColor),
  clarity: 1,
};
const setWater = () => {
  sp.optics[0] = w.roughness; sp.optics[1] = w.refraction; sp.optics[2] = w.reflectionDistort;
  sp.sss[0] = w.sssPeak; sp.sss[1] = w.sssView;
  sp.foam[0] = w.foamBias; sp.foam[1] = w.foamScale; sp.foam[2] = w.shoreFoamBand;
  op.foamRecovery = w.foamRecovery;
  terrain.causticStrength = w.caustics;
  hexToLinear(w.scatter, sp.scatterColor);
  const invC = 1 / w.clarity;
  sp.absorption[0] = absorptionBase[0] * invC;
  sp.absorption[1] = absorptionBase[1] * invC;
  sp.absorption[2] = absorptionBase[2] * invC;
};
const applyPreset = () => {
  const p = WATER_PRESETS[w.preset];
  if (!p) return;
  absorptionBase[0] = p.absorption[0]; absorptionBase[1] = p.absorption[1]; absorptionBase[2] = p.absorption[2];
  w.scatter = linearToHex(p.scatter);
  sp.foamTint[0] = p.foam[0]; sp.foamTint[1] = p.foam[1]; sp.foamTint[2] = p.foam[2];
  underwater.params.scattering = p.turbidity;
  setWater();
  showcase?.syncPreset(w.preset);
  gui.controllersRecursive().forEach((c) => c.updateDisplay());
};
fWater.add(w, 'preset', Object.keys(WATER_PRESETS)).name('colour preset').onChange(applyPreset);
fWater.add(w, 'clarity', 0.2, 4, 0.01).onChange(setWater);
fWater.addColor(w, 'scatter').onChange(setWater);
fWater.add(w, 'roughness', 0.005, 0.2, 0.001).onChange(setWater);
fWater.add(w, 'refraction', 0, 0.2, 0.001).onChange(setWater);
fWater.add(w, 'reflectionDistort', 0, 0.2, 0.001).onChange(setWater);
fWater.add(w, 'sssPeak', 0, 6, 0.01).onChange(setWater);
fWater.add(w, 'sssView', 0, 0.5, 0.001).onChange(setWater);
fWater.add(w, 'foamBias', -0.5, 1.5, 0.01).onChange(setWater);
fWater.add(w, 'foamScale', 0, 6, 0.01).onChange(setWater);
fWater.add(w, 'foamRecovery', 0.05, 3, 0.01).onChange(setWater);
fWater.add(w, 'shoreFoamBand', 0, 2, 0.01).onChange(setWater);
fWater.add(w, 'caustics', 0, 2, 0.01).onChange(setWater);
fWater.add(sp, 'glint', 0, 1, 0.01).name('glitter');

const fFloat = gui.addFolder('Floaters & underwater');
const ahead = (d) => {
  const cam = getCamState();
  const fx = cam.forward[0], fz = cam.forward[2];
  const fl = Math.hypot(fx, fz) || 1;
  return [cam.eye[0] + (fx / fl) * d, Math.max(camWater, 0) + 4, cam.eye[2] + (fz / fl) * d];
};
const floatUi = {
  spawn: () => {
    stopCraft();
    const cam = getCamState();
    floaters.spawn(cam.eye, cam.forward);
  },
  drop: () => floaters.add(FLOATER_KINDS[Math.floor(floaters.random() * FLOATER_KINDS.length)], ahead(14)),
  clear: () => { stopCraft(); floaters.clear(); },
};
fFloat.add(floatUi, 'spawn').name('spawn flotsam ahead');
fFloat.add(floatUi, 'drop').name('drop random prop');
fFloat.add(floatUi, 'clear');
fFloat.add(floaters.params, 'drag', 0, 6, 0.01);
fFloat.add(floaters.params, 'angularDrag', 0, 4, 0.01);
fFloat.add(floaters.params, 'buoyancy', 0, 2, 0.01);
fFloat.add(underwater.params, 'scattering', 0, 0.5, 0.001);
fFloat.add(underwater.params, 'shafts', 0, 4, 0.01);
fFloat.add(underwater.params, 'shaftRange', 5, 120, 1);
fFloat.add(underwater.params, 'meniscus', 0, 1, 0.01);
fFloat.add(look, 'underwater', 0.2, 2, 0.01).name('underwater exposure');

const fPost = gui.addFolder('Post');
fPost.add(ui, 'exposure', 0.25, 4, 0.01).name('exposure comp');
fPost.add(post.params, 'autoExposure');
fPost.add(post.params, 'keyValue', 0.05, 0.6, 0.01);
fPost.add(post.params, 'bloomStrength', 0, 0.5, 0.001);
fPost.add(post.params, 'bloomThreshold', 0, 10, 0.01);
fPost.add(post.params, 'contrast', 0.7, 1.6, 0.01);
fPost.add(post.params, 'saturation', 0, 2, 0.01);

const fQ = gui.addFolder('Quality');
const resController = fQ.add(quality, 'resolution', 0.25, 1, 0.05).onFinishChange(applyResolution);
if (mobile) fQ.add(quality, 'autoResolution').name('auto resolution');
if (viewer.setMsaaCount) fQ.add(quality, 'msaa', [1, 4]).onChange(applyMsaa);
fQ.add(quality, 'reflections');
fQ.add(coastMemory, 'enabled').name('coastal memory');
fQ.add(quality, 'reflectionScale', 0.25, 1, 0.05).onFinishChange(() => {
  reflection.scale = quality.reflectionScale;
  reflection.setSize(curW, curH);
});
[fWave, fShore, fWater, fFloat, fPost].forEach((f) => f.close());

window.addEventListener('resize', applyResolution);

function updateTrackBounds() {
  terrain.setTrackBounds(tracking ? trackBounds(ui.view, pilot, curW / Math.max(curH, 1)) : null);
}

function updateControls() {
  updateTrackBounds();
  cameraControl.updateDisplay();
  showcase?.sync(ui.view, touring, tracking, !!pilot);
}

function stopCraft() {
  navigation.reset();
  pilot = null;
  wake.clear();
  tracking = touring = false;
  updateControls();
}

function isInland(parent) {
  return parent === 'Waterfall' || parent === 'River' || parent === 'Headwaters';
}

function selectView(name, { tourCut = false } = {}) {
  if (!Object.hasOwn(views, name)) return;
  navigation.reset();
  composed = isInland(name) || name === 'Aerial';
  if (!tourCut) touring = false;
  ui.view = name;
  elapsed = camWater = 0;
  pilot = null;
  tracking = isTrack(name);
  floaters.clear();
  query.reset();
  wake.clear();
  coastMemory.reset();
  ocean.reset();
  post.reset();
  underwater.frameMod64 = 0;
  const parent = inspection[name] ?? name;
  waterline = { submerged: parent === 'Underwater', droplets: 0 };
  uwComp = waterline.submerged ? look.underwater : 1;
  const inCove = isTrack(parent) && parent !== 'Jet ski chase';
  const inland = isInland(parent);
  fFloat.show(!inland);
  fShore.show(!inland);
  if (!!terrain.inland !== inland) sunDirty = true;
  const valley = terrain.setInland(inland);
  if (inland) {
    river ??= new RiverSurface(device, sharedBuf, ocean, sky, tex.foam, shadows, samplers, valley);
    falls ??= new Falls(device, sharedBuf, tex.foam, samplers, sky, shadows, river);
  }
  const direction = inCove ? 83 : -15;
  if (op.swellDirection !== direction) {
    op.swellDirection = direction;
    dirtyOcean();
  }
  // An enclosed morning lagoon has a short fetch. Fade the gravity
  // waves while keeping capillary ripples for the reflection.
  sp.waveDamp[1] = parent === 'Lagoon' ? 0.21 : 0.55;
  sp.optics[3] = inland ? 0.0024 : parent === 'Lagoon' ? 0.0027 : 0.00112;
  shoreUi.amplitude = inland ? 0 : inCove ? .81 : parent === 'Lagoon' ? .145 : .55;
  setShore();
  w.preset = parent === 'Underwater' ? 'reef' : parent === 'Lagoon' || inland ? 'jade' : isTrack(parent) ? 'tropical' : 'clear';
  setSun(...sceneSun[parent]);
  views[name]();
  if (tracking) followTrack();
  applyPreset();
  bench = '';
  hud.textContent = '';
  updateControls();
}

const trackingPose = { eye: [0, 0, 0], target: [0, 0, 0] };
const cameraProbe = [null];
function followTrack() {
  const pose = trackPose(ui.view, elapsed, pilot, curW / Math.max(curH, 1), trackingPose);
  followOrbit(controls, pose.eye, pose.target);
}

function toggleTour() {
  if (benchmarking) return;
  touring = !touring;
  if (touring) {
    tourIndex = 0;
    selectView(tour[0][0], { tourCut: true });
  } else updateControls();
}

function toggleTracking() {
  if (!isTrack(ui.view) || benchmarking) return;
  navigation.reset();
  if (!pilot && (ui.view === 'Jet ski chase' || ui.view === 'Surf run')) return selectView(ui.view);
  touring = false;
  tracking = !tracking;
  updateControls();
}

function freeCamera() {
  if (!benchmarking) composed = false;
  if (!benchmarking && (tracking || touring)) {
    tracking = touring = false;
    updateControls();
  }
}
viewer.canvas.addEventListener('pointerdown', freeCamera);
viewer.canvas.addEventListener('wheel', freeCamera, { passive: true });
const navigation = mountNavigation({
  controls, canvas: viewer.canvas, mobile, freeCamera,
  disabled: () => benchmarking || args.has('capture'),
  getPilot: () => tracking ? pilot : null,
  stopTour() { touring = false; updateControls(); },
});

// --- Per-frame render loop ----------------------------------------------------------
function clampCamera() {
  const cam = getCamState();
  const water = terrain.inland && cam.eye[2] < 0 ? channel(-cam.eye[2]).level : 0;
  const floor = terrain.inland ? Math.max(water + 1.3, terrain.valley.heightAt(cam.eye[0], cam.eye[2]) + 0.8)
    : terrain.heightAt(cam.eye[0], cam.eye[2]) + 0.8;
  if (cam.eye[1] < floor) {
    const target = tracking ? cam.target : [cam.target[0], cam.target[1] + floor - cam.eye[1], cam.target[2]];
    setCameraPose([cam.eye[0], floor, cam.eye[2]], target);
    return getCamState();
  }
  return cam;
}

function renderFrame(dt) {
  timer.beginFrame();
  // Window resize and the resolution slider already call applyResolution.
  // Avoid layout reads during playback, including after UI text updates.
  if (lastDisplayDpr !== Math.min(window.devicePixelRatio || 1, 2) ||
      quality.resolution !== lastResolution || renderer.width !== curW || renderer.height !== curH) {
    applyResolution();
  }
  if (touring && elapsed + dt >= tour[tourIndex][1]) {
    const next = nextTourIndex(tourIndex, repeatTour);
    if (next === null) {
      touring = false;
      updateControls();
    } else {
      tourIndex = next;
      selectView(tour[tourIndex][0], { tourCut: true });
      // Start the incoming camera, hull, waves and lens at the same instant.
      dt = 0;
    }
  }
  frameDt = dt;
  elapsed += dt;
  controls.update(dt);
  navigation.step(dt);

  // Pull latest non-blocking GPU water query results (1-2 frames behind, 0 stalls)
  timer.begin('buoyancy');
  query.poll();
  if (terrain.inland) camWater = 0;
  else if (query.resultCount > 0 && query.resultTag === floaters.layout) camWater = query.result[0];
  floaters.ingest(query, 1);
  floaters.step(dt);
  if (pilot && !args.has('noWake')) {
    wake.update(elapsed, pilot.body.pos, pilot.body.matrix, pilot.waterSpeed, pilot.contact, pilot.throttle);
  }
  terrain.syncFloaters(floaters.bodies);
  if (tracking) followTrack();

  const cam = clampCamera();
  _activeCam = cam;

  // Stage next water query (slot 0 = camera, rest = floater sample cells)
  if (!terrain.inland) {
    cameraProbe[0] = cam.eye;
    const pts = floaters.collectPoints(cameraProbe);
    query.prepare(pts, floaters.count, floaters.layout, elapsed);
  }

  const camY = cam.eye[1];
  waterlineState(waterline, camY - camWater, dt, waterline);
  frameSubmerged = waterline.submerged;
  frameNearSurface = camY < camWater + 1.2;
  frameFullSubmerged = camY < camWater - 0.8;
  surface.params.camSide = camY > camWater + 0.5 ? -1 : camY < camWater - 0.5 ? 1 : 0;
  snow.visible = frameNearSurface;

  uwComp += ((frameSubmerged ? look.underwater : 1) - uwComp) * (1 - Math.exp(-dt * 3));
  post.params.exposure = ui.exposure * uwComp * (ui.view === 'Beach walk' ? 1.19 : 1);
  post.params.droplets = waterline.droplets;

  timer.begin('frame');
  triangles.begin();
  if (!renderer.render(cam, elapsed, { force: true, targetTexture: null })) {
    throw new Error('Gelatin skipped the water frame. Check the device and render targets.');
  }
  const readback = query.notifySubmitted();
  timer.endFrame();
  return readback;
}

// --- Rolling, GPU-fenced throughput and per-frame timing -----------------------------
let benchmarking = false;
function percentiles(s) {
  return s ? [s.p50, s.p95, s.p99].map(v => v.toFixed(2)).join(' / ') : 'unavailable';
}
const benchmark = createBenchmark({
  timer, renderFrame, views: Object.keys(views), selectView,
  enginePassSnapshot: () => viewer.getTelemetry().passTimingsMs,
  describe: () => ({
    view: ui.view, width: viewer.canvas.width, height: viewer.canvas.height, msaa: renderer.getMsaaCount(), resolution: quality.resolution,
    reflectionScale: quality.reflectionScale, reflections: quality.reflections,
    adapter: adapterName, driver: args.get('driver') || null,
    waterSha: __WATER_SHA__, engineSha: __ENGINE_SHA__, waterDirty: __WATER_DIRTY__,
    coastalMemory: coastMemory.enabled, wake: !args.has('noWake'), profile: profiling, fftRadix: ocean.radix,
    rockBackend: terrain.rockBackend, rockLods: terrain.rockLevels.length,
  }),
  readback: () => ({ missed: query.missed, mapFailures: query.mapFailures, age: query.age }),
  sunChange: () => {
    const original = sky.params.azimuth;
    sky.params.azimuth += 3;
    sunDirty = true;
    return () => { sky.params.azimuth = original; sunDirty = true; };
  },
  onProgress: ({ view, stage, run, runs }) => {
    hud.textContent = view + ' · ' + stage + (run ? ' ' + run + '/' + runs : '');
  },
});

async function measure(action) {
  if (benchmarking) return null;
  navigation.reset();
  benchmarking = true;
  touring = false;
  bench = '';
  updateControls();
  showcase.setBusy(true);
  try {
    const result = await action();
    window.lastBenchmark = result;
    if (result.summary) {
      bench = result.summary.map(v => v.view + '  ' + v.minFps.toFixed(2) + ' fps  ' +
        (v.worstGpuP99Ms?.toFixed(3) ?? '-') + ' ms p99  ' +
        (v.floor200 === 'pass' ? 'Pass' : v.floor200 === 'fail' ? 'Below' : 'Incomplete')).join('\n');
      console.table(result.summary);
    } else {
      bench = 'Throughput ' + result.fps.toFixed(2) + ' fps (' + result.ms.toFixed(3) + ' ms)';
      if (result.cpuMs) bench += '\np50 / p95 / p99 (ms)\nGPU ' + percentiles(result.gpuMs)
        + '\nCPU ' + percentiles(result.cpuMs) + (result.missingGpuFrames ? '\nMissing GPU frames ' + result.missingGpuFrames : '');
      if (!profiling) bench += '\nUse ?profile for GPU timestamps';
    }
    console.log(bench, result);
    return result;
  } catch (error) {
    bench = 'Benchmark failed · ' + error.message;
    throw error;
  } finally {
    benchmarking = false;
    showcase.setBusy(false);
    last = lastHud = performance.now();
    playback.reset();
    syncDisplay = true;
    frames = 0;
    hud.textContent = bench;
  }
}
const runBenchmark = count => measure(() => benchmark.run(count));
window.runBenchmark = runBenchmark;
window.runBatchBenchmark = count => measure(() => benchmark.batch(count));
function auditWaterMemory() {
  return measureWaterVram({
    viewer, profile: mobile ? 'mobile' : 'desktop', views: Object.keys(views), restore: ui.view,
    presets: Object.keys(WATER_PRESETS),
    async render(name, preset) {
      selectView(name);
      if (preset) {
        w.preset = preset;
        applyPreset();
      }
      await renderFrame(1 / 60);
      await timer.submitted();
    },
  });
}
window.runWaterSuite = options => measure(async () => {
  const report = await benchmark.suite(options);
  // The short per-view pacing samples begin after the uncapped run.
  // Replay the actual approach from time zero on the automated review
  // page, where there is no second rAF loop. Keep this out of throughput.
  const reviewPlayback = !suite && args.has('capture') && !uncapped && !args.has('fixed') && report.summary.some(v => v.view === 'Beach walk');
  if (import.meta.env.VITE_WATER_PACING === '1' && reviewPlayback) {
    const { checkPacing } = await import('../scripts/check-pacing.mjs');
    const previous = ui.view;
    try {
      await checkPacing(report, {
        query, timer, viewer, renderFrame, tick, selectView, isInland,
        heartbeat: import.meta.env.VITE_WATER_HEARTBEAT === '1',
        tour: import.meta.env.VITE_WATER_TOUR === '1' ? tour : null,
        startTour() {
          touring = true;
          tourIndex = 0;
          selectView(tour[0][0], { tourCut: true });
        },
        reset(stamp) { playback.reset(); last = lastHud = stamp; frames = 0; },
        currentView: () => ui.view, sceneTime: () => elapsed,
      });
    } finally { selectView(previous); }
  } else if (reviewPlayback) {
    const previous = ui.view;
    selectView('Beach walk');
    const startWater = renderFrame(0);
    await retireFrame(timer.submitted(), startWater);
    const missed = query.missed, failed = query.mapFailures;
    const reads = new Array(query.ring.slotCount);
    let slot = 0;
    const pacing = await replayTrack(report.sampleBudgetMet ? BEACH_WALK_SECONDS : 20, stamp => {
      playback.reset();
      last = lastHud = stamp;
      frames = 0;
    }, stamp => { reads[slot++ % reads.length] = tick(stamp); }, {
      diagnostics: { query, timer, viewer },
    });
    // The water maps are requested just after the renderer's fence.
    // Retire the final ring without serialising the timed display loop.
    await retireFrame(timer.submitted(), ...reads);
    report.beachPlayback = { ...pacing, simulatedSeconds: elapsed,
      missed: query.missed - missed, mapFailures: query.mapFailures - failed };
    selectView(previous);
  }
  // Exercise both external pipeline variants outside the timed region.
  // Keep mobile and speed runs within their original target budgets.
  if (report.native1080pSettings && viewer.setMsaaCount) {
    const counts = [];
    for (const n of [1, 4]) {
      applyMsaa(n);
      await renderFrame(1 / 60);
      await timer.submitted();
      if (viewer.getMsaaCount() !== n) throw new Error('Unexpected MSAA sample count');
      counts.push(n);
    }
    report.msaaSwitches = counts;
  }
  report.vram = await auditWaterMemory();
  if (import.meta.env.VITE_COAST_STRESS === 'rock' && profiling && !mobile && report.native1080pSettings) {
    const { closeRockTrial } = await import('../scripts/close-rock.mjs');
    try {
      coastLighting = true;
      setSun(sky.params.elevation, sky.params.azimuth, sky.params.cloudCoverage);
      report.closeRock = await closeRockTrial({ viewer, terrain, benchmark, selectView, renderFrame, timer });
    } finally {
      coastLighting = false;
      viewer.setEnvironment(emptyScene.environment);
    }
  }
  if ((import.meta.env.VITE_COAST_STRESS === '1' || import.meta.env.VITE_COAST_STRESS === 'graded' ||
      import.meta.env.VITE_COAST_STRESS === 'hiz' || import.meta.env.VITE_COAST_STRESS === 'matched')
      && profiling && !mobile && report.native1080pSettings) {
    const { coastStress } = await import('../scripts/coast-stress.mjs');
    report.coastStress = await coastStress({ viewer, terrain, benchmark, selectView, renderFrame, timer,
      graded: import.meta.env.VITE_COAST_STRESS === 'graded',
      hiZTest: import.meta.env.VITE_COAST_STRESS === 'hiz' || import.meta.env.VITE_COAST_STRESS === 'matched',
      matched: import.meta.env.VITE_COAST_STRESS === 'matched',
      invalidateSun() { sunDirty = true; },
      lighting(outdoor) {
        coastLighting = outdoor;
        if (outdoor) setSun(sky.params.elevation, sky.params.azimuth, sky.params.cloudCoverage);
        else viewer.setEnvironment(emptyScene.environment);
      } });
  }
  // A separate offscreen renderer exercises Gelatin's indexed and clustered
  // paths only in an explicitly requested diagnostic build. Finish all
  // water measurements before allocating its resources or reading pixels.
  if (import.meta.env.VITE_GEOMETRY_STRESS === '1' && !mobile && profiling) {
    const { geometryStress } = await import('../scripts/geometry-stress.mjs');
    report.geometryStress = await geometryStress({
      device, viewer, width: viewer.canvas.width, height: viewer.canvas.height,
      ski: import.meta.env.VITE_SKI_TRIAL ? getFloaterTemplate('jetski').mesh : undefined,
    });
  }
  return report;
});
window.saveWaterReport = () => window.lastBenchmark && downloadReport(window.lastBenchmark);
const playback = new PlaybackClock();
window.app = {
  playback,
  viewer,
  controls,
  renderer,
  sky,
  post,
  surface,
  ocean,
  terrain,
  timer,
  views,
  quality,
  floaters,
  query,
  underwater,
  spray,
  snow,
  caustics,
  shadows,
  reflection,
  camWater: () => camWater,
  markSun: () => (sunDirty = true),
  setView: selectView, coastMemory, wake,
  get pilot() { return pilot; },
  get view() { return ui.view; },
  get triangles() { return triangles.total; },
  toggleTour, toggleTracking,
  get waterPreset() { return w.preset; },
  setWaterPreset: (name) => {
    if (WATER_PRESETS[name]) {
      w.preset = name;
      applyPreset();
    }
  },
};

// --- HUD + VSYNC / Uncapped loop ----------------------------------------------------
const hud = $('hud');
const graph = $('pGraph').getContext('2d');
const uncapButton = $('pUncap');
const fpsHistory = [];
let bench = '';
let frames = 0;
let lastHud = performance.now();
let last = performance.now();
let uncapped = false;
let syncDisplay = true;

const adapterInfo = viewer.capabilities().adapterInfo;
const adapterName = adapterInfo?.description || adapterInfo?.device || adapterInfo?.vendor || 'WebGPU';
$('pGpu').textContent = adapterName;

uncapButton.onclick = () => {
  uncapped = !uncapped;
  playback.reset();
  syncDisplay = true;
  uncapButton.textContent = uncapped ? 'Cap to display' : 'Uncap FPS';
  uncapButton.classList.toggle('on', uncapped);
  fpsHistory.length = 0;
};

benchButton.onclick = async () => {
  if (benchButton.disabled) return;
  benchButton.disabled = true;
  benchButton.textContent = 'Benchmarking…';
  try {
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r)));
    await runBenchmark();
  } catch (error) {
    console.error(error);
  } finally {
    benchButton.disabled = false;
    benchButton.textContent = 'Run benchmark';
  }
};

const triangleFormat = new Intl.NumberFormat('en-US');
function updateHud(now) {
  const fps = (frames * 1000) / Math.max(1, now - lastHud);
  fpsHistory.push(fps);
  if (fpsHistory.length > 40) fpsHistory.shift();
  frames = 0;
  lastHud = now;
  if (!$('showcase').hidden && !benchmarking) {
    const reading = fps.toFixed(0);
    if ($('pFps').textContent !== reading) $('pFps').textContent = reading;
    const submitted = triangles.total === null ? '—' : triangleFormat.format(triangles.total);
    if ($('pTriangles').textContent !== submitted) $('pTriangles').textContent = submitted;
  }
  if ($('perf').hidden || benchmarking) return;
  $('pSpec').textContent = `${curW}×${curH} · ${quality.msaa}× MSAA · WebGPU · ${mobile ? 'mobile' : 'desktop'}`;
  $('pMode').textContent = uncapped ? 'UNCAPPED' : 'VSYNC';
  $('pMs').textContent = `${(1000 / Math.max(fps, 1e-3)).toFixed(2)} ms/frame`;
  const { width: gw, height: gh } = graph.canvas;
  const lo = Math.min(...fpsHistory) * 0.9;
  const hi = Math.max(...fpsHistory) * 1.05;
  graph.clearRect(0, 0, gw, gh);
  graph.beginPath();
  fpsHistory.forEach((v, i) => graph.lineTo((gw * i) / Math.max(1, fpsHistory.length - 1), gh - (gh * (v - lo)) / (hi - lo || 1)));
  graph.strokeStyle = '#7aefde';
  graph.lineWidth = 3;
  graph.stroke();
  let text = '';
  if (!uncapped && playback.period) {
    text = `Playback gaps ${playback.late} · longest ${playback.longestMs.toFixed(1)} ms\n`;
  }
  const memory = viewer.getTelemetry().vramLedger;
  if (memory) text += `VRAM ${memory.liveMB.toFixed(1)} MiB live · ${memory.peakMB.toFixed(1)} MiB peak\n`;
  if (timer.total > 0) {
    text += `CPU frame ${timer.total.toFixed(2)} ms`;
    for (const [k, v] of Object.entries(timer.ms)) text += `\n  ${k.padEnd(10)} ${v.toFixed(3)} ms`;
  }
  if (bench) text += `${text ? '\n' : ''}${bench}`;
  hud.textContent = text;
}

// Mobile adaptive resolution governor (target 60 fps, fall back to 30 fps if at floor)
const auto = { n: -240, missed: 0, clean: 0, top: quality.resolution, cap30: false, odd: false };
function autoResolution(ms) {
  if (ms > 250) return;
  if (++auto.n <= 0) return;
  if (ms > (auto.cap30 ? 40 : 20)) auto.missed++;
  if (auto.n < 120 || auto.cap30) return;
  const r = quality.resolution, miss = auto.missed / auto.n;
  auto.n = auto.missed = 0;
  if (miss > 0.04) {
    auto.clean = 0;
    if (r > 0.5) setResolution(r - 0.05);
    else if (miss > 0.25) auto.cap30 = true;
  } else if (miss <= 0.01 && ++auto.clean >= 3 && r < auto.top) {
    auto.clean = 0;
    setResolution(r + 0.05);
  }
}
function setResolution(r) {
  quality.resolution = Math.round(r * 20) / 20;
  resController.updateDisplay();
  applyResolution();
  auto.n = -60;
}

function tick(now) {
  const raw = Math.max(0, (now - last) / 1000);
  const dt = args.has('fixed') ? 1 / 60 : uncapped ? Math.min(raw, .1) : playback.advance(raw);
  last = now;
  const water = renderFrame(dt);
  frames++;
  if (now - lastHud > 500) updateHud(now);
  return water;
}

document.addEventListener('visibilitychange', () => {
  playback.reset();
  syncDisplay = true;
  last = lastHud = performance.now();
  frames = 0;
});

function loop(now) {
  if (document.hidden) { requestAnimationFrame(loop); return; }
  if (uncapped && !document.hidden) { spin(); return; }
  if (auto.cap30 && (auto.odd = !auto.odd)) { requestAnimationFrame(loop); return; }
  // The first rAF follows an arbitrary fraction of a display interval.
  // Learn the refresh period from consecutive callbacks, never that gap.
  if (benchmarking || syncDisplay) {
    last = lastHud = now;
    frames = 0;
    syncDisplay = benchmarking;
  }
  else {
    if (quality.autoResolution) autoResolution(now - last);
    tick(now);
  }
  requestAnimationFrame(loop);
}

// Use the same completion fence as Gelatin to bound the queue to three frames.
let inFlight = 0;
const chan = new MessageChannel();
chan.port1.onmessage = spin;
function spin() {
  if (!uncapped || document.hidden) {
    requestAnimationFrame(loop);
    return;
  }
  if (benchmarking) { requestAnimationFrame(loop); return; }
  if (inFlight >= 3) return;
  inFlight++;
  const water = tick(performance.now());
  retireFrame(timer.submitted(), water).finally(() => {
    if (inFlight-- === 3) chan.port2.postMessage(0);
  });
  if (inFlight < 3) chan.port2.postMessage(0);
}

// --- Boot ---------------------------------------------------------------------------
showcase = mountShowcase({
  names: releaseScenes, gui, selectView, toggleTour, toggleTracking, isTrack,
  presets: Object.keys(WATER_PRESETS), onPreset: window.app.setWaterPreset,
});
applyResolution();
const suite = suiteOptions(args);
const start = args.get('view');
const initialView = Object.hasOwn(views, start) ? start : ui.view;
if (import.meta.env.VITE_COAST_STRESS === 'matched' && args.has('outcrops') &&
    !mobile && !suite && !profiling && !args.has('memoryCheck')) {
  const { previewIntegrated } = await import('../scripts/coast-stress.mjs');
  previewIntegrated(terrain, () => { sunDirty = true; });
}
// Build the valley and draw the river, upper channel and falls under the
// startup cover. Leave cold starts measurable and mobile allocation lazy.
const desktopBoot = !mobile && !suite && !args.has('profile') && !args.has('memoryCheck');
const warmValley = desktopBoot && (args.has('tour') || !isInland(inspection[initialView] ?? initialView));
let warmReadback;
if (warmValley) {
  await setBootProgress(82, 'Warming river, valley & waterfall…', true);
  selectView('Waterfall');
  warmReadback = renderFrame(0);
}
// Reset simulation and exposure, then submit the requested view in the
// same turn so the browser never presents the warm-up frame by itself.
await setBootProgress(94, 'Rendering first frame…', true);
selectView(initialView);
if (args.has('tour') && !suite) toggleTour();
const firstReadback = renderFrame(0);
benchmark.noteBoot();
// An inland start has no water readback. Wait for Gelatin's completion
// fence even then so the cover cannot expose an unfinished first frame.
if (desktopBoot) await retireFrame(timer.submitted(), firstReadback, warmReadback);
setBootProgress(100, 'Ready');
showcase.ready();
last = lastHud = performance.now();
if (args.has('memoryCheck')) {
  await firstReadback;
  const vram = await auditWaterMemory();
  const result = document.createElement('pre');
  result.style.cssText = 'position:fixed;top:15%;left:4%;padding:20px;max-width:92%;white-space:pre-wrap;background:#07151cf0;color:#c5f8ef;z-index:100';
  document.body.append(result);
  try {
    assertWaterVram(vram, Object.keys(views));
    result.textContent = `VRAM check passed · ${vram.profile} · ${curW} × ${curH}\n${vram.liveMB} MiB live · ${vram.peakMB} MiB peak · ${vram.limitMiB} MiB limit\nZero growth · ${vram.checks.length} scene switches · ${vram.presetChecks.length} preset switches`;
  } catch (error) {
    result.textContent = error.message;
    throw error;
  }
} else if (args.has('capture') && !suite) {
  // Exercise Gelatin's independent GPU selections on private targets before
  // installing the capture counters. Never include this in timing runs.
  let meshletViews;
  if (import.meta.env.VITE_MESHLET_VIEWS === '1' && !profiling) {
    const { probeMeshletViews } = await import('../scripts/meshlet-views.mjs');
    await firstReadback;
    meshletViews = await probeMeshletViews(renderer, { getSamples: () => viewer.getMsaaCount(), setSamples: applyMsaa });
  }
  const sampleFrame = import.meta.env.VITE_WATER_REPLAY === '1' && !profiling
    ? createReplaySampler(viewer.canvas) : null;
  const audit = import.meta.env.VITE_WATER_PASS_DETAILS === '1' && !profiling
    ? triangleAudit({ terrain, shoal, surface, spray, snow, caustics }) : null;
  // Offline captures retire every query so the hull sees the preceding frame.
  // Never use this synchronous path for timing.
  async function advance(frames = 1) {
    if (benchmarking || !Number.isSafeInteger(frames) || frames < 0) throw new Error('Invalid capture request');
    await firstReadback;
    audit?.start(river, falls);
    const replay = sampleFrame ? [] : undefined;
    for (let i = 0; i < frames; i++) {
      audit?.begin();
      const submitted = renderFrame(1 / 60);
      if (sampleFrame) {
        const frame = Math.round(elapsed * 60);
        if (i + 1 === frames || replaySample(ui.view, frame)) {
          const [sample] = await Promise.all([sampleFrame(frame), submitted]);
          replay.push(sample);
        } else await submitted;
      } else await submitted;
      audit?.end();
    }
    await timer.submitted();
    return { view: ui.view, elapsed, eye: Array.from(_activeCam.eye), forward: Array.from(_activeCam.forward),
      replay, meshletViews, triangles: triangles.total, submerged: frameSubmerged,
      triangleAudit: audit?.result(),
      droplets: waterline.droplets, throttle: pilot?.throttle, missed: query.missed, mapFailures: query.mapFailures,
      width: viewer.canvas.width, height: viewer.canvas.height, fftRadix: ocean.radix,
      waterSha: __WATER_SHA__, waterDirty: __WATER_DIRTY__, engineSha: __ENGINE_SHA__,
      rockBackend: terrain.rockBackend, rockLods: terrain.rockLevels.length,
      adapter: adapterName, quality: { ...quality, msaa: renderer.getMsaaCount() } };
  }
  if (sampleFrame) {
    // Include the return pan and both dives before installing the regular
    // shot counters. Additional submissions would invalidate the stills.
    selectView('Falls sweep');
    const fallsLoop = await advance(300);
    selectView('Pier dive');
    const pierLoop = await advance(1080);
    selectView(initialView);
    await renderFrame(0);
    let tourCuts;
    window.app.advance = async frames => {
      // The reviewer calls advance(0) before installing shot counters.
      // Keep these extra draws outside the navigation timeout and all
      // timing loops. The reference forces a full, unstaged sky bake.
      if (import.meta.env.VITE_WATER_TOUR === '1' && !mobile && frames === 0 && !tourCuts) {
        const { compareTourCuts } = await import('../scripts/replay-sample.mjs');
        const restore = ui.view;
        touring = true;
        tourIndex = 0;
        selectView(tour[0][0], { tourCut: true });
        await renderFrame(0);
        tourCuts = await compareTourCuts(viewer.canvas, tour, {
          renderFrame, view: () => ui.view, copies: () => sky.tourCopies, fence: () => timer.submitted(),
          synchronized: () => elapsed === 0 && frameDt === 0 && ocean.time === 0 && floaters.time === 0,
          restart(name) {
            selectView(name, { tourCut: true });
            sunDirty = true;
          },
        });
        selectView(restore);
        await renderFrame(0);
      }
      const shot = await advance(frames);
      const frame = Math.round(shot.elapsed * 60);
      if (shot.view === 'Falls sweep' && frame === 60) shot.loopReplay = fallsLoop.replay;
      if (shot.view === 'Pier dive' && frame === 30) shot.loopReplay = pierLoop.replay;
      if (shot.view === 'Jet ski chase' && frame === 72) shot.tourCuts = tourCuts;
      return shot;
    };
  } else window.app.advance = advance;
  if (import.meta.env.VITE_WATER_PROMO === '1' && !profiling && !mobile) {
    const { installPromoCapture } = await import('../scripts/promo-capture.mjs');
    installPromoCapture(window.app, {
      canvas: viewer.canvas, selectView, renderFrame, timer, query, controls, adapterName,
      quality: { ...quality, msaa: renderer.getMsaaCount() },
    });
  }
} else requestAnimationFrame(loop);
if (suite) window.runWaterSuite(suite).catch(console.error);
