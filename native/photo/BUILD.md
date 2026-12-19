# Rebuilding Ultra Water Photo

Run from the project root on Windows x64 using Node 22.16.0 and PowerShell 7. The browser and native builds use the same ordered scene transforms in `scripts/photo-scene.mjs`. The native player adds three inspection cameras. Both builds use the same uncompressed material bytes.

## Local web preview

Run `npm run dev` for Vite or `npm run preview:standalone` for an offline copy in `preview/Ultra-Water.html` and `dist/Ultra-Water.html`. The latter is replaced by a production Vite build. These commands leave the published copy in `docs` untouched.

The web plugin in `scripts/photo-web.mjs` embeds the material pack in the HTML using lossless channel deltas and gzip. Restart Vite after editing the build transforms or source images. Run `node scripts/verify-photo.mjs preview/Ultra-Water.html native/dist/PhotoReview/Web --full` on a machine with a working hardware WebGPU browser to measure the new HTML. A full suite times the 15 original tour scenes. Omitting `--full` runs a short check and saves four frames.

## Native build

Use the Dawn and node-gyp prerequisites from the native project. For a full build run `pwsh -NoProfile -File native/build.ps1 -Photo`. For a JS and material rebuild with an existing native addon, run these commands in order.

```powershell
node native/bundle.mjs --photo
pwsh -NoProfile -File native/package.ps1 -Photo
```

The runtime reads the local materials.bin file next to player.cjs. Keep the complete output folder or distribute its ZIP. The build uses the six original image-generation outputs in `native/photo/sources` and the cove visibility cache. No media is fetched at startup.

| Source | Use |
| --- | --- |
| Shore.png | Dry sand, wet sand, basalt and algae |
| Organic.png | Pier timber, palm leaves and starfish skin |
| Palm.png | Palm fibres, ring scars and root relief |
| Geology.png | Mineral grit, cliff colour, pebbles and porous limestone |
| Foam.png | Coverage, local thickness, slopes and wash |
| Sky.png | Daylight cloud bank in the procedural sky and lighting cube |
| Cove.visibility | Cosine-weighted static visibility of sky above the terrain |

## Update the cove cache

Run `node native/photo/coast-light.mjs` after changing coastal mesh shapes, positions, heights or seeds. This is a one-time development step. It needs a Vulkan ray-query device and a sibling gelatin-native executable, tested at 01f8bf7. Set GELATIN_NATIVE_EXE to override the path. The script builds the same transformed procedural casters and projects 64 hemisphere rays from each of 512 × 512 ground points. It checks the hardware dispatch, validates each result and tests that external allocations have been released. The generated field uses the spare channel of cliff layer 21. Rebundle and package afterward.

## Review

In the extracted release run the player with `--review --view "Starfish" --out <directory>` to include the three inspection shots. Capture the earlier Realism player's first frame with `--capture --view "Beach walk" --frames 1`. The review scripts expect the earlier captures in native/dist/RealismReview/After, the new DX12 captures in native/dist/PhotoReview/DirectX and the earlier opening in native/dist/PhotoReview/Before/beach-walk-0001.png.

- `node native/photo/record.mjs dx12` uses the native render loop and FFmpeg to record 900 samples at 30 fps. Every other 60 Hz simulation frame is recorded. It writes Opening.png, Shoreline.mp4 and frame metadata.
- `node native/photo/compare-hosts.mjs` exercises the local standalone ES module and embedded materials against those 25 standard DirectX captures. It uses the native Dawn addon and a simulated DOM, then checks the mobile memory profile on Vulkan. It does not establish browser performance. Build the Windows player and HTML first.
- `node native/photo/angles.mjs native/dist/PhotoReview/CloseAfter dx12` captures 17 fixed close views and moving craft angles. Use the same command with `CloseBefore`, `--bundle=native/dist/Review-1621/photo.cjs` and `--materials=native/dist/Review-1621/materials.bin` to regenerate the earlier views from the previous local build.
- `node native/photo/review.mjs` checks scene metadata and builds the offline comparison slider. It reads the previous tour frames from `native/dist/Review-1621/DirectX`.
- `node native/photo/perception.mjs` measures opening-frame colour changes using the sibling Gelatin c69a3c8 CIEDE2000 helper. It does not grade realism.
- `node native/photo/report.mjs` reads the archived 18 December 2026 Chrome, original and Realism results alongside the latest Photo runs. It verifies matched settings and the released HTML digests before writing the report.
