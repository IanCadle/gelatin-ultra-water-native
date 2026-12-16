# Ultra Water — Native `@gelatin/engine` WebGPU Edition

100% native WebGPU ocean renderer built directly on [`@gelatin/engine`](https://github.com/IanCadle/Gelatin) (`c7294f8`) and `@gelatin/engine/compute` — **zero `three`, zero `@gelatin/three-bridge`, zero runtime GLSL, and zero WebGL2 contexts**.

Migrated cleanly from upstream [`IanCadle/Ultra-Water@30ea65e`](https://github.com/IanCadle/Ultra-Water) (Three.js WebGL2) into **24 pure JS/WGSL source modules** (`31/31` WGSL shaders and `33/33` instantiated runtime pipelines + `BindGroupLayout`s validated under strict WebGPU 1.0 Rust Naga 31.0.1), collapsing **63 legacy WebGL2 render passes** down to **6–11 steady-state WebGPU passes** (**6 passes** on `Open ocean`, **10** on coastal/underwater, **11** on `Flotsam` with dynamic floater shadows) in **1 queue submit/frame** with **0 steady-state GPU allocations**.

## Quickstart

Requires Node.js 20+, a WebGPU-capable browser (Chrome / Edge / Firefox Nightly), and [`@gelatin/engine`](https://github.com/IanCadle/Gelatin) checked out as a sibling folder (`../Gelatin`) or installed via npm.

```bash
npm install
npm run dev                             # Vite dev server
npm run build                           # Production bundle -> dist/
npm run preview                         # Preview production build
node --test test/water-parity.test.mjs  # CPU numerical & mock-WebGPU BGL parity suite
```

Open the printed localhost URL. Orbit with mouse or touch, switch shots from the `camera` dropdown (`Lagoon`, `Golden hour`, `Breakers`, `Surf rock`, `Open ocean`, `Aerial`, `Flotsam`, `Underwater`), or run the GPU-fenced benchmark via the HUD `Run benchmark` button or `window.runBenchmark(150)`.

## Frame timing

Use the HUD or `await window.runBenchmark(300)`. The simulation advances at 5 ms per frame, with 30 warmup frames and up to three submissions in flight. Results include the measured dimensions, view, MSAA, per-frame samples and nearest-rank percentiles in milliseconds.

- `ms` and `fps` measure completed, uncapped throughput including profiling overhead. These differ from display refresh and from the historical batch measurements below.
- `gpuMs` reports the GPU span from the start of the ocean compute pass through the end of the swapchain composite. This includes engine opaque, depth and transparent work. `gpuPasses` times the custom passes separately when present. Caustic slices are summed per frame. `gpu` and `passes` are the corresponding means.
- `cpuMs` and `cpuPasses` report JavaScript timing. `submitIntervalMs` includes queue backpressure. No CPU value substitutes for a GPU measurement. Check `missingGpuFrames` and `readError` before using GPU percentiles.
- Gelatin must support the `timestampQueries` viewer option. When timestamps are unavailable, `gpu` and `gpuMs` are null. Use `?noGpuTimer` to skip the feature request. The water query sets and readback buffers exist only during a benchmark. The engine may run its own profiler whenever timestamps are enabled.

## Architecture & Native Pass Collapse

| Subsystem | Upstream Three.js (WebGL2) | Native `@gelatin/engine` (WebGPU) |
|---|---|---|
| **4-Cascade FFT Ocean (`src/water/OceanSim.js`)** | 16 MRT Stockham fragment ping-pong draws + 32 mipmap blits (`256²×4`: 600 / 85 / 12 / 2.1 m) | Direct WebGPU compute pipelines scheduled via `viewer.addComputePass` (`preShadow`): workgroup-shared 256-pt SRAM radix-2 DIT IFFT (`corr = 1.00000` live GPU vs upstream Stockham) + `MipGenerator` (`src/engine/mipgen.js`) + 1-thread mip-8 slope-variance summary |
| **Shore Bathymetry & Eikonal Maps (`src/water/shoreMap.js`)** | CPU bake + `DataTexture` uploads | Pure CPU Felzenszwalb EDT + eikonal travel-time + ray-tube shoaling + surf shelter baker uploaded via `@gelatin/engine/compute` `uploadTexture` (`rgba16float` / `r16float`) |
| **Sky & PMREM IBL (`src/scene/sky.js`, `src/scene/terrain.js`)** | Hillaire sky cubemap + `PMREMGenerator` + patched `MeshStandardMaterial` | Hillaire 2020 HDR sky cubemap (`1024²×6 rgba16float`, 11 mips) + cosine-weighted irradiance (`32²×6`) & 5-mip GGX specular prefilter (`64²×6`) baked strictly on sun updates (`0` steady-state passes); `terrain.js` implements exact `mat3(m) * n` rock normal parity, wet-before-AO order, and Fdez-Aguera multi-scattering IBL |
| **Caustics (`src/water/Caustics.js`)** | Fragment splat + manual mip blits | 4× MSAA area-ratio caustic splat (`rgba16float`) with exact partition-of-unity cubic B-spline derivatives, matched `(a↔d)` fold diagonal, and shared compute mip chain |
| **Buoyancy Readback (`src/water/WaterQuery.js`, `src/scene/floaters.js`)** | `readRenderTargetPixelsAsync` (PBO + fence) | Single-workgroup compute height sampler + 3-slot zero-stall `@gelatin/engine/compute` `createReadbackRing` (exact `snap.frame`-keyed metadata sync across burst completions & view switches) driving 240 Hz rigid-body floaters with smooth per-face boat hull normals |
| **Planar Reflection (`src/engine/PlanarReflection.js`)** | Separate WebGL render target + mip blits | Direct half-res `rgba16float` WebGPU render pass with Lengyel Reversed-Z oblique near-plane clipping + shared compute mipgen scheduled inside `preOpaque` via `viewer.addComputePass` |
| **Ocean Surface & Underwater (`src/water/`)** | Multi-pass GLSL `ShaderMaterial` + raw WebGL2 hooks | Native WGSL ocean pass on exact uniform geometric polar grid (lossless 8-sector FOV culling, `16×` anisotropic slopes, LEAN variance, Lagarde Fresnel, GGX sun glints, eikonal shore breakers, foam/swash, spray, Snell's window, volumetric shafts with Y-up IGN parity, marine snow) |
| **HDR Post-FX (`src/engine/PostFX.js`)** | 14 manual fragment passes | Single `postProcess` compute pass (Y-up-parity underwater refractive wobble + 128×128 R2-jittered single-workgroup auto-exposure + exact 6-level CoD AW 13-tap Karis-per-group downsample & 5× 9-tap additive tent upsample bloom) + 1 direct-to-swapchain Rec2020 AgX + lens droplets + TPDF dither render pass |
| **Steady-State Frame Budget** | **63 passes/frame** | **10 passes/frame** (`7r+3c`; **6** on `Open ocean`, **11** on `Flotsam`), **1 submit/frame**, **0/0/0 steady-state allocs** (**5.7×–10.5× pass reduction**) |

## Verified Live RTX 3060 Visual Parity (1920×1080, 4× MSAA)

Apples-to-apples against upstream [`IanCadle/Ultra-Water@30ea65e`](https://github.com/IanCadle/Ultra-Water) (Three.js WebGL2, `1920×1080`, `4×` MSAA, `16×` anisotropy, deterministic `60`-frame `16 ms` paced clock, seed `1592606784`, matched initial floater yaws, **0 console/WebGPU errors, 0 warnings**):

| Preset | MS-SSIM | dE2000 med | dE2000 p95 | Tile P05 | Tile Min | Edge-IoU | Edge-Grad SSIM | Max Quad Luma | Steady Passes | Allocs |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|---|
| **Underwater** | **0.9979** | **0.34** | **0.91** | **0.9778** | **0.9509** | 0.8853 | 0.8437 | 0.4% | `7r+3c=10` | `0/0/0` |
| **Lagoon** | **0.9970** | **0.50** | **1.29** | **0.9792** | **0.9724** | **0.9539** | **0.9783** | 0.2% | `7r+3c=10` | `0/0/0` |
| **Open ocean** | **0.9950** | **0.51** | **3.46** | **0.9496** | **0.8448** | **0.9907** | **0.9583** | 0.2% | `4r+2c=6` | `0/0/0` |
| **Aerial** | **0.9932** | **0.52** | **1.78** | **0.9363** | **0.6659** | **0.9857** | **0.9812** | 0.5% | `7r+3c=10` | `0/0/0` |
| **Breakers** | **0.9931** | **0.61** | **2.42** | **0.9370** | **0.8244** | **0.9684** | **0.9598** | 0.2% | `7r+3c=10` | `0/0/0` |
| **Surf rock** | **0.9930** | **0.54** | **2.10** | **0.9625** | **0.7943** | **0.9748** | **0.9638** | 0.3% | `7r+3c=10` | `0/0/0` |
| **Golden hour** | **0.9912** | **0.56** | **4.25** | **0.9049** | **0.7296** | **0.9803** | **0.9461** | 0.4% | `7r+3c=10` | `0/0/0` |
| **Flotsam** | **0.9907** | **0.60** | **2.61** | **0.9166** | **0.7902** | **0.9624** | **0.9561** | 0.5% | `8r+3c=11` | `0/0/0` |

## Verified Honest GPU-Fenced RTX 3060 ABBA Benchmarks (4× MSAA)

Interleaved ABBA (`T1 → N1 → N2 → T2`), GPU-fenced (`queue.onSubmittedWorkDone` vs `gl.finish` + `fenceSync`), identical full-fidelity settings (`16×` aniso, uniform polar grid, 6-level CoD AW bloom, PMREM IBL, `4096²` sun shadow, `256²×4` FFT, `0` errors):

### 1920×1080 4× MSAA (48-frame GPU-fenced batch — 8-view geomean `0.863×` / `1.16×` faster)

| Preset | Upstream WebGL2 (T1/T2 avg) | Native WebGPU (N1/N2 avg) | G/T Ratio | Speedup |
|---|---:|---:|---:|---:|
| **Lagoon** | 4.49 ms (223 FPS) | **3.72 ms (269 FPS)** | 0.830× | **1.21×** |
| **Golden hour** | 3.68 ms (272 FPS) | **3.32 ms (301 FPS)** | 0.902× | **1.11×** |
| **Breakers** | 4.12 ms (243 FPS) | **3.58 ms (279 FPS)** | 0.869× | **1.15×** |
| **Surf rock** | 4.71 ms (212 FPS) | **4.06 ms (246 FPS)** | 0.863× | **1.16×** |
| **Open ocean** | 2.86 ms (350 FPS) | **2.31 ms (433 FPS)** | 0.807× | **1.24×** |
| **Aerial** | 3.93 ms (254 FPS) | **3.35 ms (298 FPS)** | 0.853× | **1.17×** |
| **Flotsam** | 4.50 ms (222 FPS) | **3.89 ms (257 FPS)** | 0.866× | **1.15×** |
| **Underwater** | 3.63 ms (275 FPS) | **3.33 ms (301 FPS)** | 0.915× | **1.09×** |

### 1280×720 4× MSAA `window.runBenchmark(150)` (8-view geomean `0.786×` / `1.27×` faster)

| Preset | Upstream WebGL2 (T1/T2 avg) | Native WebGPU (N1/N2 avg) | G/T Ratio | Speedup |
|---|---:|---:|---:|---:|
| **Lagoon** | 2.71 ms (369 FPS) | **2.08 ms (481 FPS)** | 0.768× | **1.30×** |
| **Golden hour** | 2.46 ms (406 FPS) | **2.04 ms (491 FPS)** | 0.828× | **1.21×** |
| **Breakers** | 2.54 ms (393 FPS) | **2.08 ms (482 FPS)** | 0.817× | **1.22×** |
| **Surf rock** | 2.82 ms (354 FPS) | **2.27 ms (441 FPS)** | 0.803× | **1.25×** |
| **Open ocean** | 1.96 ms (511 FPS) | **1.28 ms (781 FPS)** | 0.655× | **1.53×** |
| **Aerial** | 2.50 ms (400 FPS) | **1.99 ms (503 FPS)** | 0.795× | **1.26×** |
| **Flotsam** | 2.83 ms (353 FPS) | **2.23 ms (448 FPS)** | 0.789× | **1.27×** |
| **Underwater** | 2.34 ms (428 FPS) | **2.00 ms (500 FPS)** | 0.855× | **1.17×** |

## Shader Legality, CPU Parity, Bundle Size & Gate 0 Purity

- **Rust Naga 31.0.1 Strict WebGPU 1.0 Validation:** **`31/31` WGSL shaders** (`30` exported + `CLEAR_TURB_WGSL`) and **`33/33` instantiated runtime pipelines with full `BindGroupLayout` cross-validation** pass with **`0` errors, `0` warnings, and `0` optional WebGPU capabilities**.
- **CPU Numerical & Mock-WebGPU Parity Suite (`node --test test/water-parity.test.mjs`):** **`8/8` PASS** (`0` failures).
- **Gate 0 Native Purity (`lintNativePurity(..., { requireDist: true, checkIr: true })`):** `pass: true`, **`0` violations**, **`0` unresolved items** in [`gelatin-migrate.ir.json`](gelatin-migrate.ir.json).
- **Brotli-11 Bundle Size (`npm run build` against `@gelatin/engine c7294f8`):**
  - **Initial entry chunk (`index-*.js`):** `308.39 KiB` raw / **`77.02 KiB` (`78.86 KB`) Brotli-11**
  - **Static entry closure (`8` JS chunks):** `381.07 KiB` raw / **`103.13 KiB` (`105.61 KB`) Brotli-11** (vs upstream Three.js `164.41 KiB` / `168.36 KB` Brotli-11)
  - **Live browser-requested WebGPU runtime (`21` JS chunks):** `666.94 KiB` raw / **`188.99 KiB` (`193.53 KB`) Brotli-11** (vs upstream `733.88 KiB` raw / `164.41 KiB` Brotli-11)
  - **Full `dist/` JS (`60` chunks, incl. dormant lazy WebGL2 / software / IR / optional engine passes):** `1,616.93 KiB` raw / **`477.59 KiB` (`489.06 KB`) Brotli-11** (`+55.16 KiB` across `5` dormant `.wasm` assets)

## Provenance & License

- **Upstream source:** [`IanCadle/Ultra-Water@30ea65e`](https://github.com/IanCadle/Ultra-Water) (MIT License)
- **Engine baseline:** [`@gelatin/engine@c7294f8`](https://github.com/IanCadle/Gelatin)
- **License:** MIT — see [`LICENSE`](LICENSE) and [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
