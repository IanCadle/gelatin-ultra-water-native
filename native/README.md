# Gelatin Ultra Water for Windows

Extract the entire UltraWater folder to a writable location and open **UltraWater.exe**. The first start builds the procedural coast and compiles shaders. The loading screen shows progress. A DirectX 12 GPU, a current driver, 64-bit Windows and the Microsoft Visual C++ x64 runtime are required. The launcher uses the Windows .NET Framework.

## Controls

| Input | Action |
| --- | --- |
| Right-click | Choose any of the 15 scenes or eight water colours |
| Left or right arrow | Previous or next view |
| T or Space | Toggle the guided tour |
| F | Toggle tracking or piloting where supported |
| W A S D | Move the camera or steer when piloting |
| Drag and scroll | Orbit and zoom |
| C or 1–8 | Cycle or select a water colour |
| H | Toggle title-bar information |
| Alt + Enter | Toggle fullscreen |
| Esc | Quit |

## Measure performance

Close other GPU workloads before comparing results. Double-click **Benchmark.cmd** to run every scene on DirectX 12 and save a uniquely named JSON file beside the player. The windowed demo follows presentation timing. Benchmarks use an uncapped offscreen texture so a monitor refresh limit cannot cap the measurement. These runs do not test display hitches.

From a Command Prompt in the extracted folder, use these examples. Keep the output paths distinct to retain previous results.

```bat
UltraWater.exe --tour
UltraWater.exe --view "Jet ski chase"
UltraWater.exe --benchmark --out dx12.json
UltraWater.exe --benchmark --backend vulkan --out vulkan.json
UltraWater.exe --benchmark --full --out extended.json
UltraWater.exe --capture --view "Beach walk" --frames 70 --out beach.png
UltraWater.exe --review --out stills
```

The quick test records 180 frames after 30 warm-up frames per view. The extended test uses 3 runs of 2,000 frames after 300 warm-up frames per run. At 1920 × 1080 the defaults retain 4× MSAA, half-resolution reflections and the original scene settings. The project's 200 FPS check requires a 5 ms or faster GPU 99th percentile, sufficient throughput and complete timing and readback data. Inspect each run, including the worst case.

The optional Vulkan backend uses the system Vulkan loader. The primary tested presentation path is DirectX 12. The review command writes 25 deterministic PNGs and capture metadata. It waits for each readback and is unsuitable for timing.

## How it works

The Windows launcher starts the bundled Node.js 22.16.0 runtime. The scene runs the project's Gelatin JavaScript, WebAssembly and WGSL code. A C++ Node-API module creates the Win32 window, translates the GPU calls used by Ultra Water and presents via Dawn. No browser, external server, npm install or network connection is needed to play. The player is specific to this project. The upstream Gelatin Native Rust/V8 runner is a separate utility.

The native menu and title bar take the place of the web controls. The web debug editor is omitted. Shoreline generation uses the project's synchronous fallback during startup. There are no new photorealism effects in this baseline. The app is a local, unsigned test build.

## Build from the project

Use PowerShell 7, Visual Studio 2022 Build Tools with C++ x64, CMake, Ninja, the Windows 10.0.26100 SDK including its x64 D3D redistributables, Node 22.16.0 x64 and matching node-gyp headers and import library. Install the project dependencies. Use the Dawn Windows Release SDK at revision `7e347c06066e20a4a670bb428a65c675ea0bcf5f`. Set `DAWN_SDK` and `NODE_GYP_ROOT` if your cache locations differ.

```powershell
pwsh -NoProfile -File native/build.ps1
```

The build creates the Windows player and ZIP under `native/dist`. The browser entry and shader sources stay unchanged. DXC and DXIL come from the Windows SDK D3D x64 redistributables, version 1.8.2502.11. The DXC open-source notices correspond to Microsoft DirectXShaderCompiler v1.8.2502. See the licenses folder and THIRD_PARTY_NOTICES.md.
