# Gelatin Ultra Water Photo for Windows x64

Extract the whole folder and launch **UltraWaterPhoto.exe**. The title bar should say **Ultra Water Photo**. It opens on Beach walk. Allow time for terrain generation and shader compilation, especially on the first launch after a graphics driver change. Run **Vulkan.cmd** to try Vulkan instead of the default DirectX 12.

Keep the executable, player, material pack, runtime, DLLs and licences together. This native version runs offline in a Win32 window using Dawn, Node.js, WebAssembly and the project's Gelatin renderer. It requires a current graphics driver, Windows x64, the Visual C++ x64 runtime and .NET Framework. No separate Node installation, browser or live ray-tracing support is required.

## Controls

| Control | Action |
| --- | --- |
| X | Inspect the sea star, then use the right arrow for Tide star and Boulder wash |
| Left and right arrows | Cycle all 18 views |
| Right-click | Choose a tour scene or water colour |
| T or Space | Start or stop the tour |
| Drag and scroll | Orbit or zoom |
| WASD | Move or steer |
| F | Toggle tracking or piloting where available |
| C or 1–8 | Change the water colour |
| H | Toggle title bar statistics |
| Alt + Enter | Toggle fullscreen |
| Esc | Quit |

## How the coast is made

The terrain, rocks, plants, shells, sea stars and pier are built from geometry and seeded placement rules. The water uses procedural waves, shoreline depth and wave paths around the rocks. It moves and lights the foam as the crests and wash travel. The sky, foam and surface materials include texels from six images generated for the project. They are stored in materials.bin. Relief, roughness and small-scale occlusion are estimated from the sources. These are synthetic materials and include no measured CC0 scans.

A 512 × 512 visibility map stores the result of hardware ray queries against the generated palms, undergrowth, pier and rock geometry. It controls ambient light reaching the shore and seabed. The map is baked with Gelatin Native on Vulkan before packaging. Live water reflection uses the planar and sky passes. The player uses full render scale, 4× MSAA, half-resolution planar reflections and up to 4× anisotropic filtering. A packed HDR intermediate holds the next tour sky. The live sky uses the original floating-point format.

## Close inspection

Zoom in on the palm trunks and beach shrubs. The bark follows each trunk around its circumference. Each nearby leaf has a curved blade and its own texture coordinates. The Jet ski chase and Surf run use a one-second history of eight buoyancy probes to drive the wash. Pier dive follows the same wave and post interactions above and below the waterline.

## Reproduce a test

Benchmark.cmd runs a short test. The full benchmark covers the 15 touring views, with three trials of 2,000 measured frames after 300 warm-up frames per view. The three inspection views are outside that suite. Results are uncapped offscreen throughput, separate from frame pacing on a monitor. Run the following in the extracted folder with fresh output names.

```bat
UltraWaterPhoto.exe --capture --view "Beach walk" --frames 1 --out Opening.png
UltraWaterPhoto.exe --capture --view "Boulder wash" --frames 60 --out Boulder.png
UltraWaterPhoto.exe --benchmark --full --out dx12-full.json
UltraWaterPhoto.exe --benchmark --backend vulkan --full --out vulkan-full.json
UltraWaterPhoto.exe --review --out Review
```
