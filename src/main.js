// Gelatin Water — 100% Native WebGPU (@gelatin/engine + @gelatin/engine/compute) Ocean Demo.
// Zero Three.js, zero bridge shims, zero runtime GLSL.
// 63 legacy WebGL2 passes collapsed into <= 10 native WebGPU compute + render passes.
import { mat4, vec3 } from '@gelatin/engine/core';
import { mountViewer, OrbitCameraController } from '@gelatin/engine/viewer';
import GUI from 'lil-gui';
import { MipGenerator } from './engine/mipgen.js';
import { PlanarReflection } from './engine/PlanarReflection.js';
import { extractFrustumPlanesRZ, aabbInFrustum } from './engine/frustum.js';
import { PostFX } from './engine/PostFX.js';
import { GpuTimer } from './engine/gpuTimer.js';
import { WATER_SHARED_BYTES, WATER_SHARED_FLOATS } from './water/waterWgsl.js';
import { OceanSim, defaultOceanParams } from './water/OceanSim.js';
import { OceanSurface } from './water/OceanSurface.js';
import { bakeShoreMap } from './water/shoreMap.js';
import { bakeWaterTextures } from './water/bakeTextures.js';
import { WaveCaustics } from './water/Caustics.js';
import { WaterQuery } from './water/WaterQuery.js';
import { Spray } from './water/Spray.js';
import { MarineSnow } from './water/MarineSnow.js';
import { UnderwaterPass } from './water/UnderwaterPass.js';
import { SkySystem } from './scene/sky.js';
import { TerrainSystem, heroRock } from './scene/terrain.js';
import { ShadowMaps } from './scene/floaterShadow.js';
import { islandHeight } from './scene/islandHeight.js';
import { Floaters } from './scene/floaters.js';
import { FLOATER_KINDS } from './scene/floaterMeshes.js';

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
const mobile = args.has('mobile') || (!args.has('desktop') && matchMedia('(pointer: coarse)').matches);
const quality = mobile
  ? { resolution: 0.6, msaa: 1, reflections: true, reflectionScale: 0.35, autoResolution: true }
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
  strictBackend: true,
  timestampQueries: !args.has('noGpuTimer'),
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
});
viewer.setAutoRender(false);

const controls = new OrbitCameraController({
  fovY: (50 * Math.PI) / 180,
  near: 0.5,
  far: 80000,
  minDistance: 0.5,
  maxDistance: 6000,
  damping: 0.12,
  aspect: window.innerWidth / Math.max(1, window.innerHeight),
});
controls.attach(viewer.canvas);

const renderer = viewer.renderer;
const device = renderer.device;
renderer.setToneMapping('none'); // PostFX outputs exact Ultra-Water Rec2020 AgX + sRGB + TPDF dither directly to swapchain!

// --- Shared WebGPU samplers & uniform slab (1040 B std140) --------------------------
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
const mipgen = new MipGenerator(device);
const sky = new SkySystem(device, mipgen, sharedBuf, samplers);

// The surf rock as a dome in the shore bake: fronts wrap around it, break on its face, shelter its lee
const shore = bakeShoreMap(device, islandHeight, 1800, 512, (x, z) => {
  const q = ((x - heroRock.x) ** 2 + (z - heroRock.z) ** 2) / (8.5 * 8.5);
  return q < 1 ? 4 * (1 - q) : -Infinity;
});
const tex = bakeWaterTextures(device, mipgen, 512);
const ocean = new OceanSim(device, mipgen, defaultOceanParams());
const caustics = new WaveCaustics(device, ocean, mipgen, samplers);
const shadows = new ShadowMaps(device, mobile ? 2048 : 4096, 1024);
const terrain = new TerrainSystem(device, sharedBuf, shore, sky, caustics, shadows, samplers, quality.msaa);
const surface = new OceanSurface(device, sharedBuf, ocean, shore, sky, tex.foam, shadows, samplers);
surface.params.rock = [heroRock.x, heroRock.z, 8.5, 0];

const query = new WaterQuery(device, sharedBuf, ocean, shore, samplers, 512);
const floaters = new Floaters({ heightAt: islandHeight });
const reflection = new PlanarReflection(device, mipgen, quality.reflectionScale);
const spray = new Spray(device, sharedBuf, ocean, shore, sky, tex.foam, samplers, [
  ...terrain.shoreRocks,
  { x: heroRock.x, z: heroRock.z, r: 8.5 },
]);
const snow = new MarineSnow(device, sharedBuf);
const underwater = new UnderwaterPass(device, sharedBuf, ocean, shore, caustics, shadows, samplers);
const post = new PostFX(device, sharedBuf, sky, underwater, samplers, renderer.swapFormat);
post.params.bloomStrength = mobile ? 0 : 0.05;
post.params.bloomThreshold = 1.5;

const timer = new GpuTimer(device);

// --- Frame state & WaterShared uniform packer ---------------------------------------
let elapsed = 0;
let frameDt = 1 / 60;
let sunDirty = true;
let camWater = 0;
let wasSubmerged = false;
let uwComp = 1;
let frameNearSurface = false;
let frameFullSubmerged = false;
let frameSubmerged = false;
let frameHasImpacts = false;
let curW = 0;
let curH = 0;
const look = { underwater: 0.55 };
const _mainPlanes = new Float32Array(24);
const _reflAabb = new Float32Array(6);

const _invVP = new Float32Array(16);
const _invP = new Float32Array(16);
const _camWorld = new Float32Array(16);
let _activeCam = controls.getCameraState(window.innerWidth / Math.max(1, window.innerHeight));

function syncTargetSizes(w, h) {
  if (w === curW && h === curH) return;
  curW = w;
  curH = h;
  reflection.scale = quality.reflectionScale;
  reflection.setSize(w, h);
  post.setSize(w, h);
  underwater.setSize(w, h);
}

function applyResolution() {
  const baseDpr = Math.min(window.devicePixelRatio || 1, 2);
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
  f[188] = sp.foamTint[0]; f[189] = sp.foamTint[1]; f[190] = sp.foamTint[2]; f[191] = terrain.causticStrength;
  f[192] = sp.sss[0]; f[193] = sp.sss[1]; f[194] = sp.sss[2]; f[195] = sp.debug;
  f[196] = sp.foam[0]; f[197] = sp.foam[1]; f[198] = sp.foam[2]; f[199] = sp.foam[3];
  f[200] = sp.rock[0]; f[201] = sp.rock[1]; f[202] = sp.rock[2]; f[203] = sp.rock[3];
  f[204] = sp.optics[0]; f[205] = sp.optics[1]; f[206] = sp.optics[2]; f[207] = sp.optics[3];
  const pxScale = (curH * 0.5) / Math.tan((cam.fovY ?? (50 * Math.PI) / 180) * 0.5);
  f[208] = spray.params.amount; f[209] = spray.params.size; f[210] = spray.params.distance; f[211] = pxScale;
  f[212] = up.scattering; f[213] = up.shafts; f[214] = up.shaftRange; f[215] = up.meniscus;
  f[216] = frameFullSubmerged ? 1 : 0; f[217] = underwater.frameMod64; f[218] = frameNearSurface ? 1 : 0; f[219] = reflection.active ? 1 : 0;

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
  f[203] = hasImpacts;
  frameHasImpacts = hasImpacts > 0;

  device.queue.writeBuffer(sharedBuf, 0, f);
}

// --- Register Native Gelatin Frame-Graph Passes (63 legacy -> <= 10 passes!) --------
function registerFrameGraphPasses(msaaCount) {
  // 1. Pre-Shadow Compute Pass: Fused OceanSim SRAM FFT + Mips + WaterQuery
  viewer.addComputePass({
    id: 'uw_pre_shadow',
    stage: 'preShadow',
    execute(encoder, ctx) {
      syncTargetSizes(ctx.width, ctx.height);
      const cp = encoder.beginComputePass({ timestampWrites: timer.writes('ocean') });
      ocean.encode(cp, frameDt);
      query.encodeDispatch(cp);
      cp.end();
      query.encodeCopy(encoder);
    },
  });

  // 2. Pre-Opaque Stage: Sky (dirty only) + Static Sun Shadow (dirty only) + Floater Shadow + Caustics + Reflection + 1 Shared Mipgen
  viewer.addComputePass({
    id: 'uw_pre_opaque',
    stage: 'preOpaque',
    execute(encoder) {
      if (sunDirty) {
        sky.update(encoder, timer);
        shadows.encodeSunShadow(encoder, sky.sunDir, (pass) => terrain.drawStaticShadow(pass), timer);
        sunDirty = false;
      }
      shadows.encodeFloaterShadow(encoder, floaters.bodies, sky.sunDir, (pass) => terrain.drawFloatersShadow(pass), timer);

      // Check whether island seabed is in main frustum (skips Caustics completely on Open ocean & Golden hour!)
      extractFrustumPlanesRZ(_activeCam.viewProjReversedZ, _mainPlanes);
      const wa = terrain.worldAabb;
      const needCaustics = frameNearSurface || aabbInFrustum(_mainPlanes, wa[0], wa[1], wa[2], wa[3], wa[4], wa[5]);
      caustics.encodeRender(encoder, sky.sunDir, needCaustics, timer);

      // Compute above-water AABB (island + rocks + active floaters) to frustum-cull PlanarReflection!
      _reflAabb.set(terrain.aboveAabb);
      for (let i = 0; i < floaters.bodies.length; i++) {
        const b = floaters.bodies[i];
        const x = b.pos[0], y = b.pos[1], z = b.pos[2];
        if (x - 6 < _reflAabb[0]) _reflAabb[0] = x - 6;
        if (z - 6 < _reflAabb[2]) _reflAabb[2] = z - 6;
        if (x + 6 > _reflAabb[3]) _reflAabb[3] = x + 6;
        if (y + 6 > _reflAabb[4]) _reflAabb[4] = y + 6;
        if (z + 6 > _reflAabb[5]) _reflAabb[5] = z + 6;
      }
      reflection.encodeRender(encoder, _activeCam, quality.reflections && !frameSubmerged, (pass, reflCamBuf, reflVP) => {
        terrain.drawReflection(pass, reflCamBuf, reflVP);
      }, _reflAabb, timer);
      // Re-upload shared uniforms after shadows/reflection updated matrices (guaranteed visible before opaque/water passes)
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

  // 3. Opaque Pass (inside Gelatin's single MSAA solid pass): Terrain + 91 Rocks (RenderBundle) + Floaters
  viewer.addRenderPass({
    id: 'uw_opaque',
    stage: 'postOpaque',
    depthWrite: true,
    wgsl: ' ',
    pipeline: terrain.getPipeline(msaaCount),
    draw(pass, ctx) {
      terrain.drawMain(pass, ctx.msaa, _activeCam.viewProjReversedZ);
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
      surface.draw(pass, ctx.opaqueColorView, ctx.resolvedDepthView, reflection.activeView, _activeCam.forward, _activeCam.fovY, _activeCam.aspect);
      spray.draw(pass, ctx.resolvedDepthView, _activeCam.eye, _activeCam.viewProjReversedZ, frameHasImpacts);
      snow.draw(pass);
    },
  });

  // 6. Post-Process Compute Pass: Underwater Lens + God-Rays + Apply + Single-Workgroup Auto-Exposure + 2-Dispatch Bloom
  viewer.addComputePass({
    id: 'uw_post_compute',
    stage: 'postProcess',
    needsDepth: true,
    execute(encoder, ctx) {
      post.encodeCompute(encoder, ctx.hdrColorView, ctx.resolvedDepthView, frameDt, frameNearSurface, frameFullSubmerged, timer);
    },
  });

  // 7. Post-Process Direct-to-Swapchain Composite Pass (skips Gelatin's redundant composite pass -> <= 9 passes!)
  viewer.addRenderPass({
    id: 'uw_post_comp',
    stage: 'postProcess',
    execute(encoder) {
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
  quality.msaa = m;
  if (renderer.getMsaaCount() !== m) {
    renderer._rebuildForMsaa(m);
    registerFrameGraphPasses(m);
  }
}

function applySun() {
  sky.update();
  const enc = device.createCommandEncoder();
  shadows.encodeSunShadow(enc, sky.sunDir, (pass) => terrain.drawStaticShadow(pass));
  device.queue.submit([enc.finish()]);
  sunDirty = false;
}

// --- Camera presets (all 8 exact Ultra-Water presets) -------------------------------
function coast(bearingDeg) {
  const a = (bearingDeg * Math.PI) / 180;
  let r = 100;
  while (r < 800 && islandHeight(Math.cos(a) * r, Math.sin(a) * r) > 0) r += 2;
  return [Math.cos(a) * r, Math.sin(a) * r];
}
function sunBearing() { return Math.atan2(sky.sunDir[2], sky.sunDir[0]); }
function getCamState() {
  return controls.getCameraState(curW / Math.max(1, curH));
}
function setCameraPose(eye, target) {
  controls.setPose({ eye, target }, { immediate: true });
  _activeCam = getCamState();
}
function setSun(elevation, azimuth) {
  Object.assign(sky.params, { elevation, azimuth });
  fSun?.controllers.forEach((c) => c.updateDisplay());
  applySun();
}

const views = {
  'Golden hour': () => {
    setSun(3.5, 205);
    const b = sunBearing(), c = coast((b * 180) / Math.PI + 18);
    setCameraPose(
      [c[0] + Math.cos(b) * 120, 5, c[1] + Math.sin(b) * 120],
      [c[0] + Math.cos(b) * 400, 0, c[1] + Math.sin(b) * 400],
    );
  },
  Breakers: () => {
    setSun(38, 205);
    const b = sunBearing() + 1.9, c = coast((b * 180) / Math.PI);
    const ox = Math.cos(b), oz = Math.sin(b), sx = -oz, sz = ox;
    setCameraPose(
      [c[0] + ox * 48 - sx * 35, 10, c[1] + oz * 48 - sz * 35],
      [c[0] + ox * 20 - sx * 10, 0, c[1] + oz * 20 - sz * 10],
    );
  },
  Lagoon: () => {
    setSun(50, 205);
    const b = sunBearing() - 1.48, c = coast((b * 180) / Math.PI);
    const ox = Math.cos(b), oz = Math.sin(b), sx = -oz, sz = ox;
    setCameraPose(
      [c[0] - ox * 2 + sx * 25, 16, c[1] - oz * 2 + sz * 25],
      [c[0] + ox * 34 - sx * 10, 0, c[1] + oz * 34 - sz * 10],
    );
  },
  'Surf rock': () => {
    setSun(40, 205);
    const rl = Math.hypot(heroRock.x, heroRock.z) || 1;
    const ox = heroRock.x / rl, oz = heroRock.z / rl, sx = -oz, sz = ox;
    setCameraPose(
      [heroRock.x - ox * 28 + sx * 22, 14, heroRock.z - oz * 28 + sz * 22],
      [heroRock.x, 0, heroRock.z],
    );
  },
  'Open ocean': () => {
    setSun(14, 205);
    const b = sunBearing() + 0.5;
    setCameraPose(
      [Math.cos(b) * 1500, 9, Math.sin(b) * 1500],
      [Math.cos(b) * 2400, 0, Math.sin(b) * 2400 + 600],
    );
  },
  Aerial: () => {
    setSun(30, 205);
    setCameraPose([900, 420, 900], [0, 0, 0]);
  },
  Flotsam: () => {
    setSun(40, 205);
    const b = sunBearing() + 1.2, c = coast((b * 180) / Math.PI);
    const ox = Math.cos(b), oz = Math.sin(b), sx = -oz, sz = ox;
    const eye = [c[0] + ox * 75 + sx * 10, 9, c[1] + oz * 75 + sz * 10];
    const tgt = [c[0] + ox * 53.5 - sx * 8, 0, c[1] + oz * 53.5 - sz * 8];
    setCameraPose(eye, tgt);
    floaters.spawn(eye, vec3.sub(tgt, eye));
  },
  Underwater: () => {
    setSun(48, 205);
    const a = sunBearing() + Math.PI + 0.3;
    let r = 200;
    while (r < 1000 && islandHeight(Math.cos(a) * r, Math.sin(a) * r) > -9) r += 2;
    const x = Math.cos(a) * r, z = Math.sin(a) * r;
    const eye = [x, -3.2, z];
    const tgt = [x - Math.cos(a) * 25, -1.8, z - Math.sin(a) * 25];
    setCameraPose(eye, tgt);
    floaters.spawn(eye, vec3.sub(tgt, eye));
  },
};

// --- GUI (all exact Ultra-Water folders & controls) ---------------------------------
const $ = (id) => document.getElementById(id);
const benchButton = $('pBench');

let fSun = null;
const gui = new GUI({ title: 'Gelatin Water' });
if (mobile) gui.close();
const ui = { view: 'Lagoon', benchmark: () => benchButton.click(), exposure: 1 };
gui.add(ui, 'view', Object.keys(views)).name('camera').onChange((v) => views[v]?.());
gui.add(ui, 'benchmark').name('benchmark (uncapped)');

fSun = gui.addFolder('Sun & sky');
fSun.add(sky.params, 'elevation', -2, 70, 0.1).onChange(() => (sunDirty = true));
fSun.add(sky.params, 'azimuth', 0, 360, 0.5).onChange(() => (sunDirty = true));
fSun.add(sky.params, 'sunIntensity', 0, 20, 0.1).onChange(() => (sunDirty = true));
fSun.add(sky.params, 'cloudCoverage', 0, 1, 0.01).onChange(() => (sunDirty = true));
fSun.add(sky.params, 'turbidity', 1, 10, 0.1).onChange(() => (sunDirty = true));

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
  clear: { absorption: [0.40, 0.062, 0.032], scatter: [0.0, 0.05, 0.08], foam: [0.62, 0.78, 0.82], turbidity: 0.03 },
  tropical: { absorption: [0.36, 0.045, 0.06], scatter: [0.0, 0.085, 0.085], foam: [0.66, 0.86, 0.84], turbidity: 0.02 },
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
    const cam = getCamState();
    floaters.spawn(cam.eye, cam.forward);
  },
  drop: () => floaters.add(FLOATER_KINDS[Math.floor(Math.random() * FLOATER_KINDS.length)], ahead(14)),
  clear: () => floaters.clear(),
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
fQ.add(quality, 'msaa', [1, 4]).onChange(applyMsaa);
fQ.add(quality, 'reflections');
fQ.add(quality, 'reflectionScale', 0.25, 1, 0.05).onFinishChange(() => {
  reflection.scale = quality.reflectionScale;
  reflection.setSize(curW, curH);
});
[fWave, fShore, fWater, fFloat, fPost].forEach((f) => f.close());

window.addEventListener('resize', applyResolution);

// --- Per-frame render loop ----------------------------------------------------------
function clampCamera() {
  const cam = getCamState();
  const floor = islandHeight(cam.eye[0], cam.eye[2]) + 0.8;
  if (cam.eye[1] < floor) {
    controls.setPose({ eye: [cam.eye[0], floor, cam.eye[2]], target: cam.target }, { immediate: true });
  }
}

function renderFrame(dt) {
  timer.beginFrame();
  applyResolution();
  frameDt = dt;
  elapsed += dt;
  controls.update(dt);

  // Pull latest non-blocking GPU water query results (1-2 frames behind, 0 stalls)
  timer.begin('buoyancy');
  query.poll();
  if (query.resultCount > 0) camWater = query.result[0];
  floaters.ingest(query, 1);
  floaters.step(dt);
  terrain.syncFloaters(floaters.bodies);

  clampCamera();
  const cam = getCamState();
  _activeCam = cam;

  // Stage next water query (slot 0 = camera, rest = floater sample cells)
  const pts = floaters.collectPoints([cam.eye]);
  query.prepare(pts, floaters.count, floaters.layout, elapsed);

  const camY = cam.eye[1];
  frameSubmerged = camY < camWater - 0.3;
  frameNearSurface = camY < camWater + 1.2;
  frameFullSubmerged = camY < camWater - 0.8;
  surface.params.camSide = camY > camWater + 0.5 ? -1 : camY < camWater - 0.5 ? 1 : 0;
  snow.visible = frameNearSurface;

  uwComp += ((frameSubmerged ? look.underwater : 1) - uwComp) * Math.min(1, dt * 3);
  post.params.exposure = ui.exposure * uwComp;
  post.params.droplets = wasSubmerged && !frameSubmerged ? 1 : frameSubmerged ? 0 : Math.max(0, post.params.droplets - dt / 5);
  wasSubmerged = frameSubmerged;

  timer.begin('frame');
  packSharedUniforms(cam);
  // targetTexture: null skips Gelatin's redundant fs_composite pass since uw_post_comp composites directly to swapchain!
  renderer.render(cam, elapsed, { force: true, targetTexture: null });
  query.notifySubmitted();
  timer.endFrame();
}

// --- Rolling, GPU-fenced throughput and per-frame timing -----------------------------
let benchmarking = false;
function percentiles(s) {
  return s ? [s.p50, s.p95, s.p99].map(v => v.toFixed(2)).join(' / ') : 'unavailable';
}
async function runBenchmark(count = 300) {
  if (benchmarking) return null;
  benchmarking = true;
  bench = '';
  const view = ui.view, width = curW, height = curH, msaa = quality.msaa;
  try {
    const result = await timer.measure(() => {
      renderFrame(1 / 200);
      if (ui.view !== view || width !== curW || height !== curH || quality.msaa !== msaa)
        throw new Error('View or resolution changed during benchmark');
    }, count);
    Object.assign(result, { view, width, height, msaa });
    bench = `Throughput ${result.fps.toFixed(0)} fps (${result.ms.toFixed(2)} ms)\np50 / p95 / p99 (ms)`
      + `\nGPU ${percentiles(result.gpuMs)}\nCPU ${percentiles(result.cpuMs)}`
      + (result.missingGpuFrames ? `\nGPU samples ${result.gpuMs?.count ?? 0}/${count}` : '');
    console.log(`${view} ${width}×${height} ${bench}`, result);
    return result;
  } catch (error) {
    bench = 'Benchmark failed: ' + error.message;
    throw error;
  } finally {
    benchmarking = false;
    last = lastHud = performance.now();
    frames = 0;
    hud.textContent = bench;
  }
}
window.runBenchmark = runBenchmark;
window.app = {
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
  setView: (name) => {
    if (views[name]) {
      ui.view = name;
      views[name]();
      gui.controllersRecursive().forEach((c) => c.updateDisplay());
    }
  },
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

const adapterInfo = viewer.capabilities().adapterInfo;
$('pGpu').textContent = adapterInfo?.description || adapterInfo?.device || adapterInfo?.vendor || 'WebGPU';

uncapButton.onclick = () => {
  uncapped = !uncapped;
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

function updateHud(now) {
  const fps = (frames * 1000) / Math.max(1, now - lastHud);
  $('pSpec').textContent = `${curW}×${curH} · ${quality.msaa}× MSAA · WebGPU · ${mobile ? 'mobile' : 'desktop'}`;
  $('pFps').textContent = fps.toFixed(0);
  $('pMode').textContent = uncapped ? 'UNCAPPED' : 'VSYNC';
  $('pMs').textContent = `${(1000 / Math.max(fps, 1e-3)).toFixed(2)} ms/frame`;
  fpsHistory.push(fps);
  if (fpsHistory.length > 40) fpsHistory.shift();
  const { width: gw, height: gh } = graph.canvas;
  const lo = Math.min(...fpsHistory) * 0.9;
  const hi = Math.max(...fpsHistory) * 1.05;
  graph.clearRect(0, 0, gw, gh);
  graph.beginPath();
  fpsHistory.forEach((v, i) => graph.lineTo((gw * i) / Math.max(1, fpsHistory.length - 1), gh - (gh * (v - lo)) / (hi - lo || 1)));
  graph.strokeStyle = '#2cc9ff';
  graph.lineWidth = 3;
  graph.stroke();
  let text = '';
  if (timer.total > 0) {
    text += `CPU frame ${timer.total.toFixed(2)} ms`;
    for (const [k, v] of Object.entries(timer.ms)) text += `\n  ${k.padEnd(10)} ${v.toFixed(3)} ms`;
  }
  if (bench) text += `${text ? '\n' : ''}${bench}`;
  hud.textContent = text;
  frames = 0;
  lastHud = now;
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
  const dt = Math.max(0, Math.min((now - last) / 1000, 0.1));
  last = now;
  renderFrame(dt);
  frames++;
  if (now - lastHud > 500) updateHud(now);
}

function loop(now) {
  if (uncapped) { spin(); return; }
  if (auto.cap30 && (auto.odd = !auto.odd)) { requestAnimationFrame(loop); return; }
  if (benchmarking) last = now;
  else {
    if (quality.autoResolution) autoResolution(now - last);
    tick(now);
  }
  requestAnimationFrame(loop);
}

// Uncapped WebGPU mode: back-to-back frames capped at 3 in-flight via queue.onSubmittedWorkDone()
let inFlight = 0;
const chan = new MessageChannel();
chan.port1.onmessage = spin;
function spin() {
  if (!uncapped || document.hidden) {
    requestAnimationFrame(loop);
    return;
  }
  if (inFlight < 3 && !benchmarking) {
    inFlight++;
    tick(performance.now());
    device.queue.onSubmittedWorkDone().finally(() => { inFlight = Math.max(0, inFlight - 1); });
  }
  chan.port2.postMessage(0);
}

// --- Boot ---------------------------------------------------------------------------
applyResolution();
applySun();
views[ui.view]();
requestAnimationFrame(loop);
