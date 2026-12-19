# Gelatin Ultra Water Realism · Windows x64

Keep the extracted folder together and run **UltraWaterRealism.exe**. Press **X** for the first sea star, then use the **right arrow** for the second specimen and the rock pool. The default scene is Beach walk. The first launch generates the terrain and material maps and compiles the shaders.

This is a separate experimental Windows build. It uses the same Gelatin scene, JavaScript, WebAssembly and WGSL in the project-specific Win32 and Dawn player, with a bundled Node.js runtime. It needs a modern DirectX 12 driver, Windows x64, the Visual C++ x64 runtime and the .NET Framework. Vulkan is optional. No browser or internet connection is required.

## Controls

| Key | Action |
| --- | --- |
| X | Starfish close-up |
| Left and right arrows | Cycle all 18 views, including the three inspection cameras |
| Right-click | Choose one of the 15 tour scenes or a water colour |
| T or Space | Start or stop the tour |
| Drag and scroll | Orbit or zoom |
| WASD | Move or steer |
| F | Toggle tracking or piloting in compatible views |
| C or 1 to 8 | Change the water colour |
| H | Toggle title bar statistics |
| Alt + Enter | Toggle fullscreen |
| Esc | Quit |

## What is generated

The player builds the sea stars, intertidal shells, wrack, rock formations, foliage and contact shading from geometry and seeded rules. At startup, compute shaders make 1024 by 1024 mipmapped texture sets for sand, stone, timber, gravel and foam. Two AI-generated material studies provided colour and scale measurements for eight materials. The player includes numerical descriptors, with no reference photographs, imported texture maps, HDRI skies or downloaded meshes. Valley lighting includes cached visibility calculated by ray casting against this version of the procedural valley.

## Testing

Run **Benchmark.cmd** for a quick DirectX 12 check. The full test measures 15 views with three trials of 2,000 timed frames and 300 warm-up frames per trial. The three inspection views are excluded. Default resolution is 1920 by 1080 at full render scale, 4x MSAA and half-resolution reflections. Benchmarks run uncapped offscreen. They measure throughput and workload spikes, without measuring monitor presentation or proving hitch-free play.

Run these commands from the extracted folder. Pick fresh output names to preserve previous results.

```bat
UltraWaterRealism.exe --view "Starfish"
UltraWaterRealism.exe --backend vulkan --tour
UltraWaterRealism.exe --benchmark --full --out dx12-full.json
UltraWaterRealism.exe --benchmark --backend vulkan --full --out vulkan-full.json
UltraWaterRealism.exe --capture --view "Starfish" --frames 60 --out star.png
UltraWaterRealism.exe --review --out stills
```

The review writes 25 matching PNGs and camera metadata. Capture mode waits for readback and is separate from timing.
