# Ultra Water — Native `@gelatin/engine` WebGPU Edition

100% native WebGPU ocean renderer built directly on [`@gelatin/engine`](https://github.com/IanCadle/Gelatin) and `@gelatin/engine/compute` — **zero `three`, zero `@gelatin/three-bridge`, zero runtime GLSL, and zero WebGL2 contexts**.

Migrated cleanly from upstream [`IanCadle/Ultra-Water@30ea65e`](https://github.com/IanCadle/Ultra-Water) (Three.js WebGL2) into **25 pure JS/WGSL modules** (`28/28` shaders validated by Rust Naga 31.0.1), collapsing **63 legacy WebGL2 render passes** down to **10 steady-state WebGPU passes** (**7 passes** on `Open ocean`) in **1 queue submit/frame** with **0 steady-state GPU allocations**.

## Quickstart

Requires Node.js 20+, a WebGPU-capable browser (Chrome / Edge / Firefox Nightly), and [`@gelatin/engine`](https://github.com/IanCadle/Gelatin) checked out as a sibling folder (`../Gelatin`) or installed via npm.

```bash
npm install
npm run dev      # Vite dev server
npm run build    # Production bundle -> dist/
npm run preview  # Preview production build
```

Open the printed localhost URL. Orbit with mouse or touch, switch shots from the `camera` dropdown (`Lagoon`, `Golden hour`, `Breakers`, `Surf rock`, `Open ocean`, `Aerial`, `Flotsam`, `Underwater`), or run the GPU-fenced benchmark via the HUD `Run benchmark` button or `window.runBenchmark(150)`.

## Architecture & Native Pass Collapse

| Subsystem | Upstream Three.js (WebGL2) | Native `@gelatin/engine` (WebGPU) |
|---|---|---|
| **4-Cascade FFT Ocean (`src/water/OceanSim.js`)** | 16 MRT Stockham fragment ping-pong draws + 32 mipmap blits (`256²×4`: 600 / 85 / 12 / 2.1 m) | `@gelatin/engine/compute` `defineComputeGraph` workgroup-shared 256-pt SRAM radix-2 Stockham IFFT (`maxErr = 1.114e-12` vs naive DFT) + compute mipgen |
| **Caustics (`src/water/Caustics.js`)** | Fragment splat + manual mip blits | 4× MSAA area-ratio caustic splat (`rgba16float`) + compute mip chain |
| **Buoyancy Readback (`src/water/WaterQuery.js`)** | `readRenderTargetPixelsAsync` (PBO + fence) | Single-workgroup compute height sampler + 3-slot zero-stall `@gelatin/engine/compute` `createReadbackRing` driving 240 Hz rigid-body floaters |
| **Planar Reflection (`src/engine/PlanarReflection.js`)** | Separate WebGL render target + mip blits | Zero-copy half-res mipmapped `viewer.renderToTexture(..., { format: 'rgba16float', mipmaps: true, gpuTexture: true })` |
| **Ocean Surface & Underwater (`src/water/`)** | Multi-pass GLSL `ShaderMaterial` + raw WebGL2 hooks | Native WGSL ocean pass (LEAN slope-variance roughness, `4×` aniso slopes, Lagarde Fresnel, GGX sun glints, eikonal shore breakers, foam/swash, spray, Snell's window, volumetric shafts, marine snow) |
| **HDR Post-FX (`src/engine/PostFX.js`)** | 14 manual fragment passes | Compute log-luminance auto-exposure + Karis dual-filter bloom + AgX + lens droplets + TPDF dither direct-to-swapchain |
| **Steady-State Frame Budget** | **63 passes/frame** | **10 passes/frame** (`7` render + `3` compute; **7 passes** on `Open ocean`), **1 submit/frame**, **0 steady-state allocs** (**6.3× pass reduction**) |

## Verified Live RTX 3060 Visual Parity (1920×1080, 4× MSAA)

Apples-to-apples against upstream `IanCadle/Ultra-Water@30ea65e` (Three.js WebGL2, 1920×1080, 4× MSAA, `maxAnisotropy: 4`, `depth32float` 4096² sun shadow, `f32` `256²×4` FFT, **0 console/WebGPU errors, 0 warnings**):

| Preset | MS-SSIM | dE2000 med | dE2000 p95 | Tile P05 | Edge-IoU | Edge-Grad SSIM |
|---|---:|---:|---:|---:|---:|---:|
| **Lagoon** | **0.9924** | 1.49 | 2.72 | 0.9610 | 0.9076 | 0.9474 |
| **Aerial** | **0.9895** | 1.24 | 3.22 | 0.9081 | 0.9698 | 0.9576 |
| **Golden hour** | **0.9828** | 1.26 | 13.77 | 0.8182 | 0.9628 | 0.9246 |
| **Breakers** | **0.9828** | 1.66 | 4.52 | 0.9082 | 0.9322 | 0.9136 |
| **Open ocean** | **0.9819** | 1.50 | 11.17 | 0.8069 | 0.9757 | 0.9123 |
| **Surf rock** | **0.9806** | 1.35 | 5.56 | 0.9410 | 0.9402 | 0.9187 |
| **Flotsam** | **0.9747** | 1.74 | 5.04 | 0.8570 | 0.9132 | 0.8921 |
| **Underwater** | **0.9621** | 0.66 | 3.49 | 0.7071 | 0.2362* | 0.6065* |

*\*Underwater `Edge-IoU` reflects a 1–2 px phase shift on fine seabed caustic filaments between PCG and WebGL PRNG; Snell's window, floaters, meniscus, and volumetric god-rays match visually.*

## Verified Honest GPU-Fenced RTX 3060 ABBA Benchmarks (4× MSAA)

Interleaved ABBA (`Three.js → Gelatin → Gelatin → Three.js`), GPU-fenced (`onSubmittedWorkDone` vs `gl.finish` + `fenceSync`), all features enabled:

### 1920×1080 4× MSAA (48-frame GPU-fenced batch — 8-view geomean `0.724×` / `1.38×` faster)

| Preset | Upstream WebGL2 | Native WebGPU | G/T Ratio | Speedup |
|---|---:|---:|---:|---:|
| **Lagoon** | 4.52 ms (221 FPS) | **3.40 ms (294 FPS)** | 0.752× | **1.33×** |
| **Golden hour** | 3.74 ms (268 FPS) | **2.69 ms (371 FPS)** | 0.721× | **1.39×** |
| **Breakers** | 4.06 ms (246 FPS) | **3.09 ms (324 FPS)** | 0.760× | **1.32×** |
| **Surf rock** | 4.73 ms (212 FPS) | **3.43 ms (292 FPS)** | 0.725× | **1.38×** |
| **Open ocean** | 2.86 ms (349 FPS) | **1.71 ms (586 FPS)** | 0.596× | **1.68×** |
| **Aerial** | 3.93 ms (255 FPS) | **2.88 ms (347 FPS)** | 0.733× | **1.36×** |
| **Flotsam** | 4.42 ms (226 FPS) | **3.31 ms (302 FPS)** | 0.749× | **1.34×** |
| **Underwater** | 3.74 ms (267 FPS) | **2.88 ms (347 FPS)** | 0.770× | **1.30×** |

### 1280×720 4× MSAA `window.runBenchmark(150)` (8-view geomean `0.659×` / `1.52×` faster)

| Preset | Upstream WebGL2 | Native WebGPU | G/T Ratio | Speedup |
|---|---:|---:|---:|---:|
| **Lagoon** | 2.76 ms (363 FPS) | **2.14 ms (467 FPS)** | 0.776× | **1.29×** |
| **Golden hour** | 2.52 ms (397 FPS) | **1.66 ms (603 FPS)** | 0.659× | **1.52×** |
| **Breakers** | 2.56 ms (390 FPS) | **1.77 ms (565 FPS)** | 0.690× | **1.45×** |
| **Surf rock** | 2.89 ms (346 FPS) | **1.92 ms (520 FPS)** | 0.665× | **1.50×** |
| **Open ocean** | 1.99 ms (502 FPS) | **0.93 ms (1,080 FPS)** | 0.464× | **2.15×** |
| **Aerial** | 2.54 ms (393 FPS) | **1.72 ms (582 FPS)** | 0.676× | **1.48×** |
| **Flotsam** | 2.81 ms (356 FPS) | **1.88 ms (531 FPS)** | 0.670× | **1.49×** |
| **Underwater** | 2.35 ms (425 FPS) | **1.70 ms (587 FPS)** | 0.723× | **1.38×** |

### 300-Frame Soak, Bundle Size & Gate 0 Purity

- **300-Frame Soak (1920×1080, 4× MSAA, 320 frames):** `3.262 ms/frame` (**306.6 FPS**), **10 steady-state passes/frame**, **1 submit/frame**, **0 bind-group / 0 buffer / 0 texture steady-state allocations**, **0 GPU validation errors**.
- **Brotli-11 Bundle Size:** Initial entry bundle **`101.15 KB`** vs upstream Three.js **`164.41 KB`** (**`0.615×` — 38.5% smaller initial entry**); live-loaded WebGPU runtime **`167.38 KB`** (`14` chunks; `281.16 KB` static dynamic-import closure; `473.81 KB` full `dist/` including lazy dormant WebGL2/software/IR/WASM chunks).
- **Gate 0 Native Purity (`lintNativePurity(..., { requireDist: true, checkIr: true })`):** `pass: true`, **`0` violations**, **`0` unresolved items** in [`gelatin-migrate.ir.json`](gelatin-migrate.ir.json), **`28/28` WGSL shaders valid under Naga 31.0.1**.

## Provenance & License

- **Upstream source:** [`IanCadle/Ultra-Water@30ea65e`](https://github.com/IanCadle/Ultra-Water) (MIT License)
- **License:** MIT — see [`LICENSE`](LICENSE) and [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
