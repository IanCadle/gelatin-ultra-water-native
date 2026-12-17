# Ultra Water for Gelatin

**[Download the standalone demo](https://github.com/IanCadle/gelatin-ultra-water-native/raw/refs/heads/main/docs/index.html)** · [See the 15 scenes and performance results](SHOWCASE_REVIEW.md)

Open the downloaded HTML file in a WebGPU-capable browser. It includes the engine and all scene assets. Use the menu below the counters to play the tour or try the water colours.

A procedural volcanic coast with a rideable jet ski, plus a tropical waterfall and winding river. The landscape, reef, vegetation, rocks, pier, craft, rider, sky and water textures are built from code. The demo uses [Gelatin](https://github.com/IanCadle/Gelatin) and WebGPU with native WGSL passes. There are no downloaded models, photo textures, Three.js runtime, bridge or WebGL fallback. The settings panel uses lil-gui.

## Run

Use Node 22.16 or newer and a WebGPU browser. `@gelatin/engine` (`^1.7.3`) installs directly from npm (if developing against a local engine checkout, point `@gelatin/engine` to `file:../Gelatin` in `package.json`). The water shaders require `LIGHTING_HELPERS_WGSL` from `@gelatin/engine/gpu`. The optional meshlet check uses `createViewSelection`, `MESHLET_VIEW_UNPACK_WGSL` and the `selectionOnly` runtime option verified with Gelatin 1.7.3. See [the offscreen check](GELATIN_ISSUES.md) for the view and MSAA results.

```sh
npm install
npm run dev
```

Open the local address Vite prints. The demo starts in **Beach walk**. Open the menu under the counters to choose one of 15 scenes, play the tour or open settings. Left and right arrows step through the scenes. The tour ends at **Golden hour** and leaves the water running. Use `?tour&loop` for continuous playback.

**Water colour** is just below Play tour. Choose any of the eight swatches to adjust absorption, scattering, foam and turbidity while the scene runs. Try Purple or Rust orange in Lagoon to see the shallow and deep water respond differently. Each scene restores its own starting colour when selected.

**Move** with WASD or the mobile thumbstick. Hold Shift to move faster. Drag to orbit, then scroll or pinch to zoom. Moving releases a scripted camera. In a chase view the controls steer the craft until you release the camera by dragging or pressing the tracking button. While steering, W/S change throttle and A/D turn. Select the scene again to restore autopilot. **H** hides and restores the interface.

**Performance** appears at the top right. Tap the counters to open detailed timings and the uncapped option. Live FPS follows the display by default. The triangle count covers geometry submitted to the main camera after CPU culling, including instances, strips, water and particles. It excludes mirrors, shadows, sky, caustics and fullscreen passes.

| Shot | What to watch |
| --- | --- |
| Jet ski chase | Chase and side angles, banking, spray and a throttle cut at 8.2 s. The hull coasts and accelerates again at 12.4 s. |
| Beach walk | Watch the shoreline boulder as the camera approaches and recedes. Its mesh should stay fixed in the main view and the reflection while the foam and wetted area change. |
| Pier dive | Two descents and two emergences at different speeds. Check the meniscus, shafts, droplet fade and submerged posts. |
| Surf run | Ride across the contact tile boundary near ten floating props. Check wake curvature, prop lift and shoreline spray together. |
| Waterfall | Look across the plunge pool towards a 16 m cascade. Watch the streams separate in flight and the mist drift across the foot of the cliff. |
| Headwaters | Look over the brink into a stepped, winding channel. Check that the rapids split around ledges and the pool flows directly into the curtain. |
| River | Face upstream from a gravel bend. Follow the submerged stones, the streaks of foam around the boulders and the sheltered water behind them. |

The public order is Beach walk, Breakers, Lagoon, Underwater, River, Waterfall, Headwaters, Aerial, Jet ski chase, Surf run, Pier dive, Flotsam, Surf rock, Open ocean and Golden hour. The [earlier native revision](https://github.com/IanCadle/gelatin-ultra-water-native/tree/cf1db078ea8ff41fb119b7a6d2d369cfae18fd3a) preserves historical measurements.

## Release and promo

For a single-file deployment, use `dist/Ultra-Water.html` as `index.html` on an HTTPS host. Keep the embedded notices. A WebGPU-capable browser is required. The standard Vite build also works when served with its matching assets.

The GitHub Pages copy lives in `docs/index.html`. After testing the regular standalone build, copy `dist/Ultra-Water.html` there byte for byte. Keep `docs/LICENSE` alongside it. The build in `docs/` runs without a separate Gelatin checkout.

The two silent MP4 exports in `promo/` use the same 15 four-second shots and measured figures. Both play at 60 frames per second. At 00:08, Lagoon cycles from Jade to Rust orange, Purple and Reef through the same controls as the interactive demo. The FPS label gives the average uncapped rate over 240 completed frames of the same camera move on the RTX 3060 before encoding. The triangle readout samples the recorded geometry four times a second. The web version limits bitrate for sharing.

To reproduce the film, use the existing review watcher and a desktop browser with H.264 WebCodecs support. Install FFmpeg with libass and libx264, and Segoe UI. The title script verifies the adapter name before labelling the hardware. Run the first command and wait for the quick review to complete. Replace `RUN_ID` with that capture's ID. Rebuild the regular standalone last to leave promo recording out of the preview.

```sh
npm run preview:standalone -- --promo
node scripts/promo-video.mjs RUN_ID
node scripts/promo-video.mjs RUN_ID --web
npm run preview:standalone -- --pacing-tour
```

## Inspect without screen sharing

The public menu always has 15 choices. Use an explicit `?inspect&view=...` link for an off-axis developer camera. A review build with `npm run preview:standalone -- --inspect` measures all 36 views. The separate `--passDetails` switch uses water-specific pass timestamps to diagnose costs. Compare performance using the same timer and engine revision.

| Area | Camera checks | What to look for in motion |
| --- | --- | --- |
| Waterfall pan | [Falls sweep](http://127.0.0.1:5173/Ultra-Water.html?inspect&view=Falls+sweep), [Falls reference](http://127.0.0.1:5173/Ultra-Water.html?inspect&view=Falls+reference), [Falls bank](http://127.0.0.1:5173/Ultra-Water.html?inspect&view=Falls+bank) | Watch a complete five-second sweep in both directions. The falling water should stay continuous as the camera crosses the lip. Check the near bank where spray meets the cliff. |
| Waterfall | [Falls crest](http://127.0.0.1:5173/Ultra-Water.html?inspect&view=Falls+crest), [Falls flank](http://127.0.0.1:5173/Ultra-Water.html?inspect&view=Falls+flank), [Over the falls](http://127.0.0.1:5173/Ultra-Water.html?inspect&view=Over+the+falls), [Above lip](http://127.0.0.1:5173/Ultra-Water.html?inspect&view=Above+lip) | Follow a foam patch over the rim. Check the water at both stones, the bank edges and the transition to spray. Look for a second rim from upstream. |
| Reef | [Coral shelf](http://127.0.0.1:5173/Ultra-Water.html?inspect&view=Coral+shelf), [Reef flank](http://127.0.0.1:5173/Ultra-Water.html?inspect&view=Reef+flank), [Diving stones](http://127.0.0.1:5173/Ultra-Water.html?inspect&view=Diving+stones) | Inspect coral forks, tips, colour changes, contact shadows and the connection between colonies and rock. |
| Shore and valley | [Boulder wash](http://127.0.0.1:5173/Ultra-Water.html?inspect&view=Boulder+wash), [Wave impact](http://127.0.0.1:5173/Ultra-Water.html?inspect&view=Wave+impact), [Palm roots](http://127.0.0.1:5173/Ultra-Water.html?inspect&view=Palm+roots), [Gorge overlook](http://127.0.0.1:5173/Ultra-Water.html?inspect&view=Gorge+overlook) | Check that crests part around rock, trees meet soil and distant silhouettes stay stable. |

The inspection capture compares Falls sweep with Falls reference at frame 60. The two eyes straddle the lip by 2 mm at the same water time. The reviewer checks 8,000 points on the falling water. A brightness change of at least 20 out of 255 at more than 5% of them fails the capture. The result is stored under `curtain` in `captures.json`. This check targets a whole-sheet flash. Still review the moving camera for local flicker and edges.

On Windows, start `Review-Water.cmd` once after installing dependencies. On other platforms use `npm run review`. Keep the console open. A second launch reports the last preview address and leaves the running reviewer alone. If the default port is busy, use the address printed in the original console.

Open [the live preview](http://127.0.0.1:5173/) in the in-app browser, Chrome or Edge. Go straight to [Surf rock](http://127.0.0.1:5173/?view=Surf+rock), [Beach walk](http://127.0.0.1:5173/?view=Beach+walk) [Waterfall](http://127.0.0.1:5173/?view=Waterfall), [Headwaters](http://127.0.0.1:5173/?view=Headwaters) or [Underwater](http://127.0.0.1:5173/?view=Underwater) to inspect individual scenes. Reload after rebuilding. The local server only needs to run on the machine displaying the page. Close other active 3D tabs for a repeatable throughput measurement.

Run `npm run preview:standalone` after changing the demo. The watcher detects a changed page, captures it in a dedicated headless browser and then loads a clean page to measure all 15 views. It reads the packaged page, never the desktop. The optional `.vite/water-review/latest.json` pointer can lag if another Windows application has the file locked. Use the most recent run directory to confirm status and the SHA-256 digest. Each run directory holds `status.json`, `benchmark.json` and, for quick runs, the individual PNGs and `captures.json`. Review the Surf rock sequence across the wave cycle.

[Frame review](http://127.0.0.1:5173/Review.html) displays the original captures and timing results without launching another simulation. Use the arrow keys to step through the frames, click a frame to open the full PNG or use **Play scene** to enter the live demo. The reviewer prefers a completed full benchmark of the same packaged build when available. To recreate the page from existing reports, run `npm run review -- --page`. The page and PNGs are generated locally and excluded from the source tree.

For a draggable comparison, run `npm run review -- --page --compare=<capture-id>` with the previous capture directory name from `.vite/water-review`. To exclude shots whose cameras have moved, append `--skip-moved`. Select **Compare** or open `Review.html?view=Underwater&compare`. The two frames must match in scene, time, eye position, dimensions, adapter and quality settings. Only the current build supplies the timing table. The comparison stays outside the demo and uses no WebGPU resources. Both sets of PNGs use capture-specific folders. Save a copy of `Review.html` alongside it to keep that comparison when the watcher publishes a later run.

In the console type **R** and Enter to repeat, **B** and Enter for a full suite or **Q** and Enter to stop. A watcher started from this revision also accepts `npm run review -- --queue-suite` from another shell in the project. The request applies only to the matching HTML digest and is consumed once. Use `npm run review -- --suite` for a single full benchmark without a watcher.

### Check for hitches

Keep the reviewer running and build the diagnostic page with `npm run preview:standalone -- --replay --pacing-tour`. Wait for the quick review to finish before requesting the full suite. The extended check records a 76-second Beach walk, a 110-second tour including the return to the first scene, and a 76-second idle control. Use `--pacing` in place of `--pacing-tour` to omit the tour. These checks run outside the uncapped benchmark. They require Gelatin's normal GPU timestamps, so leave `--passDetails` off.

Use the capture ID printed by the reviewer in place of `RUN_ID`. For the full review, use its own ID and add `--full`.

```sh
node scripts/verify-pacing.mjs .vite/water-review/RUN_ID/benchmark.json --inspect --tour
```

The command exits with a failure on late timestamps, late callback arrivals, a missing scene, missing measurements or readback errors. Both browser clocks can flag the same stall. The extended threshold is 1.5 times the median frame interval, with a maximum of 25 ms for the 60 Hz review. An idle failure remains visible even if all moving views passed. A valid WebGPU render can still fail pacing. Check the 5 ms GPU budget separately.

The combined desktop replay and tour build also compares the first image after each automatic cut with a direct reset at time zero. The 15 `tourCuts` entries on Jet ski chase frame 72 in `captures.json` include the number of changed pixels and the largest channel difference. The reviewer includes the return to Beach walk, even when the public tour stops at sunset. This comparison runs outside the timing loop. The full suite reports short display readback errors separately under `displayReadback`. The verifier flags older reports without those counters with `shortReadbacksChecked: false`.

For diagnosis only, add `--heartbeat` to the standalone build. The report records timer activity on the main thread and in a dedicated worker during each gap. Shared timer silence can narrow an investigation but cannot establish its cause. Repeat without the probes for the final measurement. The ordinary demo omits the diagnostic worker.

```sh
npm test
npm run preview:standalone
npm run preview:geometry
npm run preview:geometry -- --view "Jet ski chase" --time 8.3 --width 960
npm run verify:gpu -- --quick
npm run verify:gpu -- --view "Pier dive" --out .vite/dive
npm run verify:gpu
```

- **Direct preview** creates `preview/Ultra-Water.html` and `dist/Ultra-Water.html`. Open either in desktop Chrome or Edge. The page embeds the shore worker, shaders, WASM and notices. Shore baking falls back to the main thread if the browser disallows workers. The preview copy survives subsequent Vite builds.
- **Composition** uses Gelatin's software renderer, generated meshes, route cameras and pick-ID coverage. Images in `.vite/geometry/` use simplified water and lighting. They can reveal framing and geometry problems. Judge foam, spray, refraction, underwater effects and shadows on WebGPU.
- **Full rendering** uses Gelatin's `@gelatin/engine/testing` server and headless Chrome runner. Set `GELATIN_CHROME` to a compatible executable if Chrome isn't in a standard location. Captures use the actual composited page at 1920 × 1080, advance at a fixed 60 Hz and wait for buoyancy readbacks. The command writes PNGs, frame state, resource counts and browser diagnostics to `.vite/water-*/` or `--out`. It checks for blank frames, unexpected submissions and failed reads. Inspect counts after first use for recurring allocations. `--quick` takes one early frame per view. `--cpu` requests a software adapter for capture only.
- **Shader checks** are independent of capture. The Node suite tests the wave maths, the generated scene, the asynchronous rings and mock WebGPU layouts. For offline shader validation set `WATER_WGSL_VALIDATOR` to an absolute ES module path exporting Gelatin's test interface `validateWgsl(source)` returning `{ ok, error }`. No validator enters the runtime.

### Replay the same camera moves

With the review watcher running, build the approved version with `npm run preview:standalone -- --replay`. Wait for the review to finish and keep its ID from `.vite/water-review/latest.json`. Repeat with the candidate using the same display settings, GPU and build flags. Compare the two completed capture IDs in order.

```sh
node scripts/compare-replay.mjs <approved-id> <candidate-id>
```

The replay build includes the inspection views. It hashes the full canvas at shot endpoints and selected intermediate frames. Separate loops cover the five-second waterfall pan in both directions and all 18 seconds of Pier dive. In `captures.json`, the Falls sweep shot at frame 60 and Pier dive shot at frame 30 carry the extra `loopReplay` samples. Each sample includes a small JPEG preview for visual inspection. The checksum uses uncompressed, full-resolution RGBA data.

The check rejects changed samples, incomplete captures, mismatched cameras and quality changes. It reports timing separately. A match covers the sampled images only. If hashes change, compare matched PNGs and repeat the unchanged program before attributing the difference to an optimisation. Check the moving routes and frame pacing as well. The benchmark opens a fresh page without image readbacks.

Add `--meshletViews` to run a separate offscreen test of Gelatin 1.7.3's `selectionOnly` mode before capture. It draws a wet boulder in a main view, a reflected view and a depth-only sun pass. Turning the main selection away must remove its clusters and leave the other two images byte-identical. The test also switches the main MSAA count and back, then checks the original bind group layouts and all three readbacks. Each shot in `captures.json` records `meshletViews`. The demo retains its indexed rendering path.

## Measure on hardware

```sh
npm run bench:gpu -- --quick --view "Surf rock"
npm run bench:gpu -- --samples --out .vite/reset
npm run bench:gpu -- --continuous --out .vite/continuous
```

Use `--driver VERSION` to record a driver version unavailable to browser APIs. The default benchmark covers all 15 views. Each receives three repetitions of 300 warm-up and 2,000 measured frames with a 1/120 s simulation step and at most three pending submissions. It measures 120 requestAnimationFrame intervals separately. The continuous option keeps history across repetitions of each route and defers display pacing until the last one. The full reset suite measures 90,000 frames. The quick option measures 180 frames per view and serves as a smoke test. Reports include the engine and water revisions, dirty flag, dimensions, adapter, settings, startup, sun changes, view switches, missing samples and query lag.

**Read the results per shot.** The `floor200` check requires at least 200 completed FPS in every repetition, GPU p99 at or below 5 ms and complete measurements. The `target250` goal uses 250 FPS and 4 ms. Inspect `gpuOver5Ms`, `gpuOver4Ms` and `worstGpuMaxMs` for individual slow frames. A passing percentile can hide occasional stalls. GPU execution time, completed throughput and display intervals measure different things.

**Historical tiers.** The desktop target is native 1920 × 1080 with 4× MSAA and half-resolution planar reflections. Each repetition must meet the completed rate and a GPU p99 of at most 5 ms. The 250 and 300 tiers additionally require GPU medians at or below 4 and 3.33 ms respectively. Missing timestamps or failed water maps prevent a pass. Check both `sampleBudgetMet` and `native1080pSettings`. GPU spans run from the ocean pass through the final composite. CPU encoding, submission intervals, completion intervals, completed FPS and display callbacks are separate streams. Display callbacks do not measure physical scanout.

For an interleaved comparison run the same command four times. Use `--radix2` on the first and last runs and the default radix-4 in the middle. Keep the adapter, driver, engine, quality, view and frame counts fixed. For example, use `--out .vite/a1`, then `b1`, `b2` and `a2` under the same directory.

```sh
node scripts/compare-water.mjs .vite/a1/benchmark.json .vite/b1/benchmark.json .vite/b2/benchmark.json .vite/a2/benchmark.json
```

Use `--noContact`, `--noWake` or `--noGpuTimer` to isolate individual costs. The separate `--speed` setting retains the pixel dimensions with 1× MSAA and 0.33 reflection scale. The same flags work as browser query parameters. Mobile starts at 0.6 resolution with 1× MSAA and adaptive scaling during normal viewing.

In a browser, `?tour&clean` starts the film and `?view=Pier+dive&fixed` advances by 1/60 s per frame. Open `?profile` for Gelatin timestamps or `?profile&passDetails` for diagnostic per-pass timestamps, then use `await window.runBenchmark(300)` or `await window.runWaterSuite()`. Call `window.saveWaterReport()` after the suite completes to include memory results. The automatic `?suite=all&download=1` export contains timings only. The legacy `await window.runBatchBenchmark(48)` blocks live buoyancy callbacks during each burst and only supports historical throughput comparisons.

### Beach walk pacing

The reviewer replays 20 seconds of Beach walk after a quick run and the full 76-second route after a full run. The camera covers the same 44 m strand at up to 1.3 m/s. During live playback, a late callback can spread its excess animation time over subsequent frames. The uncapped benchmark uses a fixed simulation step.

Check `beachPlayback` in the JSON for the raw browser intervals and callback arrival times. Each series counts gaps longer than 1.5 times the median browser interval. Both are independent of the animation clock. Check `cpuOver5Ms`, the worst interval, missed water probes and mapping failures alongside these counts.

### Where the coast uses Gelatin

| Stage | Current use | Limits and remaining tests |
| --- | --- | --- |
| Rendering | Gelatin owns the WebGPU device, camera controls, HDR frame graph, reversed depth, MSAA resolve and submission. The water, terrain, sky, reflection and shadow shaders are custom passes. | Engine material changes do not automatically change custom WGSL. |
| Rocks | Gelatin builds meshlet hierarchies using WASM, with JavaScript as a fallback. Its geometry derivatives supply edge and cavity shading. Indexed draws use complete detail levels, with stable choices along camera tracks. | The closest two rocks keep their highest detail. GPU cluster selection, Hi-Z and Field materials are measured separately in the diagnostic builds. |
| Simulation and profiling | Gelatin texture upload, readback rings, completion fences, timestamp slots, timing history and memory ledger support the simulation and review. | Water dynamics, waves, foam and the shore interaction are calculated by the demo. |
| Verification | Gelatin triangle queries independently check the placement of shells against the rendered rock geometry. The GPU reviewer uses the engine browser test harness. | Geometry validation takes place offline. |

### GPU selection on one wet rock

Build the diagnostic with `node scripts/standalone.mjs --inspect --coastRock`. The reviewer runs the normal scene, switches just the foreground boulder's main-camera draw to Gelatin's forward meshlets at full and adaptive detail, then restores the original for a repeat. Water contact, shells, shadow and mirror keep the same source geometry. Run `node scripts/close-rock-report.mjs 1797513178990-9f7108c98f` with the completed local run to view the [four comparisons](http://127.0.0.1:5173/Rock.html?view=Wave+impact&pair=1). Rebuild without `--coastRock` for normal use.

In the initial Gelatin 1.7.0 run `1797511478260-4bd32852dc`, the two forward modes used the same Field material. Only those two modes isolate cluster selection. Counts cover one 70,676-triangle rock at the captured instant. FPS is the slower whole-scene mean of two 360-frame runs after 90 warm-up frames at native 1080p, 4× MSAA on the RTX 3060. The Beach walk image is at 17 seconds, outside the timed section.

| Camera | Fixed → adaptive triangles | Approved FPS | Fixed FPS | Adaptive FPS | Approved repeat FPS |
| --- | ---: | ---: | ---: | ---: | ---: |
| Beach walk | 67,352 → 41,283 | 216.71 | 208.88 | 214.23 | 217.51 |
| Shoreline | 67,037 → 40,409 | 229.76 | 226.53 | 228.66 | 231.10 |
| Boulder wash | 66,654 → 54,576 | 223.08 | 219.21 | 217.59 | 223.39 |
| Wave impact | 66,498 → 47,938 | 200.35 | 197.28 | 196.20 | 199.53 |

Adaptive selection reduced submitted triangles on the boulder by 18–40%. It gave no consistent whole-scene gain. Both forward modes lost visible wet-film detail and produced a darker rock. The default retains the approved coastal shading. See [the material probe](scripts/probe-meshlet-material.mjs) and the E-03 custom pass request in [GELATIN_ISSUES.md](GELATIN_ISSUES.md).

The G-09 retest in `1797513178990-9f7108c98f` submitted the same triangle counts. Wave impact reached 207.04 FPS with the original finish, 198.01 with the fixed GPU level, 200.65 with adaptive selection and 205.16 on the original repeat. GPU p99 for those four arms was 4.838, 5.228, 5.042 and 5.058 ms. The custom finish still looked better in close-up. These short tests compare the four arms within a run. Foliage, water and other scenery changed between builds, so they cannot isolate the cost of the engine patch.

### Foreground detail and matched captures

The foreground build `80dee97406` contains 2,251,285 placed static coast triangles. The 190,804 added since `c060fe26a9` include the refined sand mesh, extra vegetation, broken shell deposits, washed-up plant fragments and shellfish. The two featured rocks keep 70,676 triangles each. Their jointed faces were recut with ledges and recessed beds, then the wave boundary, attached shells, shadows and reflections were derived from the resulting mesh. The shader uses Gelatin's per-vertex curvature and cavity data alongside filtered mineral texture. The wet strand reads the current planar mirror only after rendering that mirror has finished.

The new eye regions use precomputed, conservative back-face rejection on the same fixed geometry. The full index range remains available to cameras outside those regions. Finer beach tiles avoid submitting whole strips of invisible gravel. Tests check front-facing triangles at the corners of each eye volume, including the mirrored positions.

For the before-and-after slider, run `node scripts/review-water.mjs --page --compare=1797503946653-ea5c66807f --skip-moved` after a capture, using the baseline ID from this workstation. Open `Review.html?view=Wave+impact&compare=1` or `Review.html?frame=beach-walk-1020.png&compare=1` on the local review server. The gallery matches camera position, time, size and quality against the earlier PNGs. It omits the comparison for Boulder wash because that camera moved. Both geometry and shading changed between the builds.

#### Which triangles affect the image?

Run `node scripts/foreground-report.mjs 1797507548408-c060fe26a9 1797509862271-a99c9ccdf2` with the two completed local `--coastMatched` runs. Use `node scripts/coast-report.mjs 1797509862271-a99c9ccdf2 --output preview/Release.html` for the timing table linked from the viewer. The generated `Detail.html` compares the original and revised shore, each with or without the extra hillside placements. The two same-build comparisons isolate outcrops. The cross-build comparison also includes changes in terrain, lighting, materials and engine revision.

The following fractions count pixels whose mean absolute difference across decoded 8-bit RGB channels was at least 16. Each pair uses the same simulation frame and 1920 × 1080 WebP capture settings. The cutoff is a descriptive measure of image coverage. Compression, shading and occlusion can all affect the count. It cannot rate visual quality or measure the number of visible triangles.

| Comparison | Beach walk, frame 180 | Shoreline, frame 60 |
| --- | ---: | ---: |
| Original coast with 20× outcrops versus original coast | 0.05% | 0.23% |
| Reworked coast versus original coast | 8.16% | 10.13% |
| Reworked coast with 20× outcrops versus reworked coast | 0.05% | 0.52% |

### Reproduce the 20× and 50× coastal trials

With the local reviewer running, use `npm run preview:standalone -- --inspect --coastStress`. After the review completes, run `node scripts/coast-report.mjs <run-id>` using the directory name in `.vite/water-review/`. Open `preview/Scale.html` to compare the same cameras and simulation times. Return to the ordinary inspection build with `npm run preview:standalone -- --inspect`.

The baseline counts each placed static object once at its highest detail. It excludes dynamic water, particles, vehicles, alternate detail levels and extra passes. The original scale comparison used 1,986,951 coast triangles. The Hi-Z lighting test used 2,044,783. After the western cliff and close coral work the coast contains 2,060,481. The valley is a separate environment with 2,532,645 triangles. Use `--inspect --passDetails` for actual per-frame draw counts in `captures.json`. Its `triangleAudit` counts submitted primitives before GPU clipping, separates changing sun shadows and excludes fullscreen passes. Timing runs use a fresh page without draw instrumentation.

The original coastal diagnostic added 932 or 2,404 instances of a 40,500-triangle basalt mesh to the live water renderer. New runs recalculate the counts from the current coast and round to the nearest instance. Placement on the dry slopes is deterministic and the larger group preserves every smaller placement. This measures reuse of one detailed asset with Gelatin's GPU meshlet hierarchy. The maximum source count does not measure unique asset capacity or the number of triangles drawn. The added rocks use forward PBR and share main depth. They are absent from the demo's separate mirror and sun shadow passes.

Each trial runs nine views twice with 90 warm-up and 360 timed frames per run at a 1/120 s simulation step, native 1080p, 4× MSAA and half-resolution reflections. After the 1×, 20× and 50× trials, the test repeats 50× with two-pass Hi-Z, then remeasures 1× to check for drift. Both geometry densities use a one-pixel error threshold. The GPU selection counts come from an untimed replay at the pictured frame. The first Hi-Z comparison counted pass one only in the replay. The screenshots use WebP at quality 0.95. Timings exclude hierarchy construction, instance placement, attachment, screenshot encoding and stats readback. The diagnostic is excluded from the normal build.

The second comparison uses `npm run preview:standalone -- --inspect --coastGraded`, followed by `node scripts/coast-report.mjs <run-id> --output preview/Graded.html`. This substitutes a second 50× pass for the Hi-Z trial. The recorded trial kept all transforms, assigned the 507 largest outcrops 162,000 triangles each and the remaining 1,897 rocks 8,000 each, and packed both meshes with a limit of 84 triangles per cluster. It also uses the same Gelatin field material for every density within this comparison. Compare the two 50× arms within the same run to measure the combined effect of asset allocation and packing. Do not attribute their difference to meshlet size alone.

### Isolate Hi-Z, lighting and the custom coast passes

Run `npm run preview:standalone -- --inspect --coastHiZ`, then `node scripts/coast-report.mjs <run-id> --output preview/HiZ.html`. Compare studio and coastal light with Hi-Z enabled, then switch between the two coastal columns to isolate occlusion. Hi-Z uses a hierarchy of depth images to reject hidden clusters. The second pass can recover geometry exposed by movement. Earlier builds reported first-pass counters only. The gallery labels the scope recorded by the engine.

For the reverse order and a third rendering path, use `--inspect --coastMatched` and generate `preview/Matched.html` with the same command and a new output path. The integrated arm draws whole cuts from the same Gelatin hierarchy, with the water demo's own material, haze, static shadows and planar reflections. Track detail is fixed at the nearest approach to each group. Its main-view counts include backfaces before rasterisation. Comparing the integrated and forward images evaluates the complete rendering paths. Only the two forward coastal arms isolate Hi-Z. Add `?view=Beach+walk&outcrops` to this diagnostic build for interactive desktop playback. The normal build omits the stress test.

### Matched comparisons on the RTX 3060

Each row covers nine coastal views at 1920 × 1080 with 4× MSAA, two repetitions of 360 measured frames per view. The minimum is the lowest completed run average across the nine views. A passing view must meet both 200 FPS and a GPU p99 of at most 5 ms in both repetitions. Compare rows within one package. Source counts include repeated placements of the same asset.

| Package | Trial | Static source triangles | Beach walk FPS | Minimum FPS | Worst GPU p99 (ms) | Passes |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `56849ba970` | Original | 1,986,951 | 256.74 | 227.76 | 4.609 | 9/9 |
| `56849ba970` | 20× | 39,732,951 | 238.23 | 214.92 | 4.952 | 9/9 |
| `56849ba970` | 50× | 99,348,951 | 219.34 | 156.67 | 5.637 | 6/9 |
| `56849ba970` | 50× Hi-Z | 99,348,951 | 210.29 | 184.99 | 5.812 | 6/9 |
| `1c8ed7d3aa` | 50× uniform, field material | 99,348,951 | 226.15 | 197.45 | 5.287 | 7/9 |
| `1c8ed7d3aa` | 50× graded, field material | 99,296,951 | 218.02 | 171.04 | 5.947 | 7/9 |
| `19ade1c2de` | Refined coast | 2,044,783 | 247.03 | 222.26 | 4.584 | 9/9 |
| `19ade1c2de` | 20× coastal, Hi-Z | 40,884,283 | 216.04 | 200.85 | 5.505 | 7/9 |
| `19ade1c2de` | 20× coastal | 40,884,283 | 236.46 | 180.52 | 4.911 | 8/9 |
| `19ade1c2de` | Refined coast repeat | 2,044,783 | 192.84 | 171.46 | 4.917 | 2/9 |
| `c060fe26a9` | Refined coast | 2,060,481 | 242.08 | 221.06 | 4.587 | 9/9 |
| `c060fe26a9` | 20× coastal | 41,223,981 | 229.37 | 208.09 | 4.897 | 9/9 |
| `c060fe26a9` | 20× coastal, Hi-Z | 41,223,981 | 201.13 | 189.36 | 5.520 | 7/9 |
| `c060fe26a9` | 20× integrated | 41,223,981 | 237.13 | 212.56 | 4.723 | 9/9 |
| `c060fe26a9` | Refined coast repeat | 2,060,481 | 243.27 | 218.96 | 4.680 | 9/9 |
| `a99c9ccdf2` | Reworked coast | 2,251,285 | 228.49 | 222.29 | 4.556 | 9/9 |
| `a99c9ccdf2` | 20× coastal | 45,019,285 | 211.70 | 210.82 | 4.892 | 9/9 |
| `a99c9ccdf2` | 20× coastal, Hi-Z | 45,019,285 | 191.83 | 191.83 | 5.482 | 6/9 |
| `a99c9ccdf2` | 20× integrated | 45,019,285 | 218.97 | 211.00 | 4.734 | 9/9 |
| `a99c9ccdf2` | Reworked coast repeat | 2,251,285 | 226.46 | 219.23 | 4.613 | 9/9 |

The repeat in `19ade1c2de` slowed substantially. This limits attribution of FPS differences.

In `c060fe26a9` the two controls were closer. The 20× configurations placed the same 967 copies of a 40,500-triangle rock. At Beach walk frame 180 the integrated path submitted 300,802 additional main-view triangles from those 39,163,500. The forward path reported 265,684 without Hi-Z and 170,455 with Hi-Z. This time the statistics covered both occlusion passes. Over 6,480 GPU spans per configuration, four exceeded 5 ms in the forward path, 227 with Hi-Z and one with integrated lighting. Hi-Z stays off. It uses depth at multiple resolutions to skip hidden clusters, and in these scenes the second pass cost more than it saved.

The 20× test measures repeated geometry on hillsides. A comparison between two of its arms can show little visible change because they share the same placements. Use the 1× control for a geometry comparison. The nine-view runs cannot certify the 29-view demo.

On the revised coast with Gelatin 1.7.0 (`dbc6635`), `a99c9ccdf2` added 1,056 outcrops. The integrated path submitted 333,552 of their 42,768,000 extra triangles to the main view at Beach walk frame 180. With the forward material, the reported count was 268,345 without Hi-Z and 189,420 with both Hi-Z passes. Respectively three and 354 GPU spans exceeded 5 ms. The integrated path recorded none in this nine-view test. The regular demo keeps the reworked coast alone.

### Reproduce the isolated Gelatin geometry comparison

For the jet ski, run `npm run preview:standalone -- --replay --skiTrial=dense`. The playable scene uses an indexed, curved mesh of 929,142 triangles with the normal water, lighting, rider materials, mirror and shadows. Use `--skiTrial=medium` for a 59,733-triangle alternative with the original hull and extra rider detail. The trial leaves buoyancy, mass, inertia and camera paths unchanged. Omit the trial flag for the standard model.

Both trials also measure the same source geometry separately with Gelatin's indexed and automatic meshlet paths on a 5.4 m camera orbit. See `geometryStress` in the benchmark JSON for the isolated results. The isolated renderer uses one neutral material, a fixed rider pose and no water or shadow draws. Its FPS applies only to the geometry comparison. Use the regular per-view results to assess the complete water demo.

With the reviewer running, use `npm run preview:standalone -- --inspect --geometryStress`. The opt-in build adds a `geometryStress` section to the benchmark JSON. It runs after all water timing, playback and memory checks. Rebuild with just `--inspect` to return to the ordinary inspection page.

This test fills a separate 1920 × 1080, 4× MSAA canvas with a 50 × 50 array of rotated rocks, all inside the frustum. It compares one indexed instanced draw with Gelatin's forward GPU meshlet renderer at three error thresholds. Each arm uses 40 warm-up frames, then 48 frames timed in batches of four including queue completion. The test reads the counters and compares the final images after timing. It uses Gelatin's standard PBR material with shadows, occlusion culling and the visibility buffer disabled. Water, the custom wet material and the mirror are excluded. Each tier stores only one unique mesh.

On 17 December 2026, inspection package `5a04a62a71` and Gelatin `94260de` produced these results on the RTX 3060. Foreground overlap measures intersection over union of the foreground pixels relative to the matching indexed image. It excludes differences in colour between shared pixels.

| Unique triangles | Instanced total | Renderer and error | Triangles in final draw | Completed FPS | Foreground overlap |
| ---: | ---: | --- | ---: | ---: | ---: |
| 8,000 | 20,000,000 | Indexed | 20,000,000 | 235 | Reference |
| 8,000 | 20,000,000 | Meshlets at 1 px | 147,532 | 886 | 89.4% |
| 8,000 | 20,000,000 | Meshlets at 0.5 px | 731,926 | 440 | 95.5% |
| 8,000 | 20,000,000 | Meshlets at 0.25 px | 3,642,196 | 169 | 98.1% |
| 40,500 | 101,250,000 | Indexed | 101,250,000 | 55 | Reference |
| 40,500 | 101,250,000 | Meshlets at 1 px | 1,778,650 | 379 | 91.7% |
| 40,500 | 101,250,000 | Meshlets at 0.5 px | 3,966,911 | 168 | 96.9% |
| 40,500 | 101,250,000 | Meshlets at 0.25 px | 9,361,200 | 84 | 98.4% |

At 1 px the largest scene used 2.64 ms per frame. At 0.5 px it needed 5.96 ms before adding any water. Close shoreline rocks therefore keep their original triangles. At load, the demo builds conservative index ranges from the Gelatin index pool. A range can skip a face only if it faces away from every point in the corresponding camera region. Cameras outside these regions use the full source range. Comparing `5a04a62a71` with `f6a53fef6c` across 39 native captures, 34 matched exactly. The other five differed in ten pixels combined by at most one 8-bit level.

## GPU memory checks

Open `?memoryCheck&desktop` or `?memoryCheck&mobile` to exercise the selected profile at your window size. The page stops on the result. The live performance panel also shows current and peak allocations. The review gallery lists the largest allocations under **Timings**. To benchmark the mobile settings in the test browser run `npm run bench:gpu -- --quick --mobile` after building.

The reviewer and GPU benchmark read `viewer.getTelemetry().vramLedger` after timing. The peak includes startup. The project budgets are 512 MiB on desktop and 256 MiB on mobile. Every scene and colour preset is warmed once. Two more cycles check exact live bytes after each switch and once after restoring the camera. A missing ledger, a peak over budget or any change from the warmed baseline fails review. See `benchmark.json` under `vram` for raw totals, label groups and individual samples. Gelatin counts the device's buffers and textures, including custom passes. This excludes driver overhead and swapchain storage. Do not add the renderer estimate a second time.

## How the water works

Four offline bakes use Gelatin. Rebuild the data after changing the corresponding geometry or normals. The three visibility bakes pack four bits per vertex and feed existing vertex attributes at load time.

| Command | Purpose |
| --- | --- |
| `node scripts/bake-ridge-runoff.mjs` | Derive drainage and curvature from island heights without displacing the shore. |
| `node scripts/bake-valley-visibility.mjs` | Trace diffuse sky visibility from the gorge floor against nearby cliff faces. |
| `node scripts/bake-reef-visibility.mjs` | Trace about four million rays among the colonies and supporting sand. Moving grass is excluded as an occluder. |
| `node scripts/bake-jet-ski-visibility.mjs` | Shade contacts on the rigid craft and rider. Grouping identical corners by position and normal reduces the bake to 242,416 rays while retaining the hard edges of the hull. |

The sea, river and waterfall use Gelatin's standalone `LIGHTING_HELPERS_WGSL` export from `@gelatin/engine/gpu`. Use a linked build that exports this include. The custom water passes write linear HDR so the renderer applies its display transform once. The river also filters unresolved variation in the surface normal. The upper rapids use a filtered layer of smaller bubbles on the steepest sections. The deep ocean reuses the wind texture to vary capillary reflections and break up compressed crests.

- **The valley** stays cached after its first frame. Interactive desktop tours and coast starts prepare it under the loading screen to avoid a mid-tour pause. Mobile and profiling sessions retain first-use loading. The inland cameras share a tiled heightfield, instanced foliage, shadow map and meshlet rock levels. The river follows a 25 cm current field baked from the mesh shoreline and circular waterline approximations of the boulders. Two overlapping flow phases advect spectral slopes and foam. Banks slow the surface flow, and a pair of eddies forms behind each obstruction. This is a surface approximation. Inland cameras stay above water and the ocean floater controls are hidden.
- **The upper river** follows 224 metres of bedrock through eight sloping steps. The mesh and the channel use the same cross sections, with a shared 88-segment outlet at the lip. Flow time and the effect of stones are baked into vertex attributes. Shaded shelves and overlapping crags give the gorge its profile.
- **The waterfall** uses three sheets and 15 smaller jets generated from vertex indices. A parcel's departure time sets its texture coordinates as gravity stretches the stream. The pool combines a spreading pulse, entrained bubbles and foam at impact. A second draw covers airborne drops, splashes and low mist.

- **The shore** includes closed pebble meshes with submerged bases, contact shading around the dive beds, sorted sand, broken shell deposits and a wet film. Rock clearances use transformed mesh footprints when placing the palms and undergrowth.
- **Basalt** uses Gelatin's meshlet hierarchy builder. The WASM kernel runs at startup with a JavaScript fallback. The primary Beach walk boulder and Surf rock share a 70,676-triangle mesh. Subdividing the 40,500-triangle original only near bed joints and fractures gives the broken lips real depth in the main view, reflections, shadows and water contact fields. The other rocks start at 8,000 triangles. Wave contacts keep their source shape across camera distances. In moving shots, the camera and mirror choose stable detail levels for distant rocks and vegetation over the route. The free camera uses projected error and hysteresis. The custom wet material uses indexed draws and 4× MSAA.
- **Ridgelines** use shared midpoints on exposed slopes, splitting fully selected triangles into four and stitching their neighbours. The height query follows the resulting triangles. Ground geometry rises from 166,254 to 205,432 triangles across the island. Gelatin's surface derivatives supply cavity shading for the upper slopes without an additional rendering pass.
- **Contact** uses two 64 m fields at 25 cm spacing, cut from the transformed rock triangles at mean sea level. A fast sweeping solver computes how much farther a crest must travel around each obstruction for the preset swell. The shader converts the extra distance to a phase delay using local depth. Horizontal motion tapers near the face, where a reflected pulse and foam mark the impact. The water surface, probes and camera share the delay. This approximates wave propagation around fixed waterline sections. It does not resolve an overturning fluid volume.
- **Beach and pier** share the wetness history with the breaking waves. A startup compute pass generates mipmapped grain, sediment, shell fragments, timber rings, stone relief and two sizes of rounded gravel. The gravel stores slopes and mineral tones so it responds to changes in lighting. The water film reduces sand roughness as the swash recedes. The pier has separate timber braces, hardware, rope and shell clusters, with simplified geometry for the mirror.
- **Reef life** grows along two eroded limestone spurs. Procedural branches, sponges and sea fans root on the generated triangles. The reef uses a single mesh. Each of two sites has fifteen fish. Visible schools share one upload and instanced draw. Body flex, banking, fins, colour and the illumination from the animated wave caustics are procedural. The 24 underwater light samples advance Beer-Lambert transmittance by a constant ratio along each ray.
- **Ocean** uses four 256² spectral cascades. The default adapts Gelatin's tiled radix-4 inverse FFT to full-precision intermediate buffers. Each axis uses 64 lanes and three inter-stage barriers. Wave evolution, transforms, mip generation, shoreline history and water probes share the pre-shadow compute pass.
- **Coast** uses a worker to build the global travel and shelter fields and a separate 64 m, 256² contact tile. The tile tracks advected whitewater, residual foam, stationary wetness and obstacle response at 60 Hz. The beach distance stays continuous around piles. The history fades at the edges and resets on re-entry.
- **Craft** samples the simulated water at eight hull points through Gelatin's readback ring. A bounded world-space trail stores 32 segments at 1.5 m spacing. The surface and probes evaluate the same wake displacement. A separate time history feeds jet spray. This implementation uses a sampled path in place of a second 256² moving texture.
- **Lighting** uses one marine haze model across the coast, its mirror image and the sea. Lagoon has lower swell, a jade absorption profile and morning light. Cliff faces use three projections of the weathering texture. The sun lights the back of palm leaves through their thin blades. The surface resolves small wind ripples only where the pixel footprint supports them.
- **Rendering** uses Gelatin's reversed-Z camera and custom frame graph. Terrain and foliage use instancing, bounds and reflection proxies. Rock colours incorporate Gelatin's curvature and cavity estimates. Visible depth bands drive caustics on tiled grids aligned to the corresponding wave mip. Spray sectors skip distant and off-camera emitters. The top and underside pipelines specialize the fragment shader. The waterline crossing keeps both paths. The underwater composite uses the measured camera depth, then bloom and AgX output go to the swapchain.

## Verification status

Desktop water queries use six staging buffers. The extra three slots cost 24 KiB and let outstanding maps finish without increasing the three-frame submission limit. Mobile keeps three slots. Desktop tours reserve 48 MiB for the next full-resolution sky and bake eight rows per face per frame before a cut. If the sky is incomplete or the lighting changes, the cut uses the normal full bake. Mobile uses the normal bake throughout.

### Jet ski, reef and water review

The [36-view review](SHOWCASE_REVIEW.md) records the RTX 3060 results at native 1080p, 4× MSAA and half-resolution planar reflections. The first full run of `0b2e28b7cf` passed the 200 FPS and 5 ms GPU p99 tier in all 36 views. The slowest repetition reached 208.23 FPS. Beach walk and the tour passed their pacing checks. The idle control recorded 67 late callbacks, so the overall pacing check failed. The earlier `025cea2b75` run, rider and hull revisions, and geometry trials remain in the report.

#### Earlier 29-view measurements

See [SHOWCASE_REVIEW.md](SHOWCASE_REVIEW.md) for the 29-view table, exact run IDs and remaining visual limitations. On 17 December 2026, package `7b384c9b5b` passed 27 of 29 views and then 29 of 29 twice without any code changes. Wave impact was slowest on the two repeats at 212.04 and 204.28 FPS. The last run's highest GPU p99 was 4.944 ms at Pier dive. All three 76-second Beach walk playbacks each recorded 4,561 intervals without a late timestamp, late callback arrival or missed water sample. These findings apply to the RTX 3060 at native 1080p with 4× MSAA and half-resolution planar reflections. The uncapped measurements and the browser's display cadence are independent. See A-10 for the two slower first-run views.

### Approved coast on Gelatin 1.7.0

In `1797510366327-8de82eb63a` the RTX 3060 completed 174,000 measured frames at native 1920 × 1080 with 4× MSAA and half-resolution planar reflections. Each view had three repetitions of 300 warm-up and 2,000 timed frames. All 29 views met both 200 completed FPS and 5 ms GPU p99. Seventeen met the 250 FPS target with GPU p99 at or below 4 ms. The slowest run averaged 212.54 FPS at Wave impact with a worst GPU p99 of 4.917 ms. Across the suite 27 individual GPU spans exceeded 5 ms. Peak tracked allocation was 436.84 MiB.

Beach walk averaged 250.48, 249.29 and 249.32 completed FPS. The separate 76-second display test at about 60 Hz had 4,561 timestamp intervals, no late timestamps and one late callback arrival at 8.25 seconds (29.125 ms). None of the additional 10,440 per-view display intervals were late. All GPU spans and water probes returned. These are separate throughput and browser pacing measurements. See A-10 for the outlier record.

### 29-view inspection run on 17 December 2026

Water package `ea5c66807f` with local Gelatin `94260de` ran on the RTX 3060 at native 1080p with 4× MSAA. All 174,000 measured GPU frames and water probes returned. 28 of 29 views passed the 200 FPS and 5 ms GPU p99 check. Underwater reached 199.69 FPS on its slowest repetition with a worst GPU p99 of 4.31 ms. Sixteen individual GPU spans exceeded 5 ms. Peak tracked memory was 427.6 MiB.

Beach walk reached at least 275.75 completed FPS in each of the three throughput runs. Its separate 76-second playback recorded 4,561 display intervals and no late callbacks or arrivals. Across the shorter per-view display tests, three of 10,440 intervals ran late, one at Pool edge and two at Palm roots. These observations do not guarantee hitch-free display on other runs.

### Previous 14-scene run

The packaged build `40a755cb58` ran on Windows with an RTX 3060, driver 610.88, and a local Gelatin checkout reporting `e24cc4f`. The engine working tree was being developed separately. Use the package digest to identify the exact build. The headless WebGPU reviewer captured 23 images in a separate pass. The reset suite then measured 84,000 frames across all 14 scenes at native 1920 × 1080 with 4× MSAA, half-resolution planar reflections and nine WASM meshlet levels. Each repetition used 300 warm-up frames and 2,000 timed frames. There were no missing GPU timestamps, missed water queries or map failures.

The table gives uncapped completed FPS for each repetition and the highest GPU median and p99 across the three runs. The Previous column is the published minimum of three runs of `010d5c05e3` on the same hardware with Gelatin `85d2c9c`. The tier requires all three runs to pass. The 120 display intervals per repetition are measured separately.

| View | Previous | FPS 1 | FPS 2 | FPS 3 | Median (ms) | p99 (ms) | Tier |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Jet ski chase | 301.2 | 235.6 | 248.4 | 249.2 | 3.30 | 3.81 | 200 |
| Beach walk | 271.9 | 232.6 | 231.9 | 229.3 | 3.52 | 3.82 | 200 |
| Pier dive | 238.2 | 199.0 | 198.8 | 197.9 | 4.03 | 4.92 | Below 200 |
| Surf run | 261.6 | 204.3 | 206.5 | 209.3 | 3.81 | 4.18 | 200 |
| Golden hour | 356.1 | 258.1 | 258.7 | 297.1 | 2.71 | 2.88 | 250 |
| Breakers | 286.1 | 244.6 | 254.1 | 230.7 | 3.37 | 3.57 | 200 |
| Lagoon | 274.6 | 228.9 | 229.3 | 232.6 | 3.46 | 3.68 | 200 |
| Surf rock | 273.9 | 232.5 | 231.4 | 239.1 | 3.52 | 3.73 | 200 |
| Open ocean | 517.1 | 471.3 | 407.2 | 390.3 | 1.73 | 1.88 | 300 |
| Aerial | 264.3 | 200.4 | 197.6 | 198.9 | 3.62 | 3.81 | Below 200 |
| Flotsam | 263.1 | 196.9 | 198.0 | 197.2 | 3.66 | 3.89 | Below 200 |
| Underwater | 278.1 | 206.3 | 206.8 | 208.3 | 3.61 | 3.84 | 200 |
| Waterfall | New | 246.9 | 241.9 | 233.8 | 2.98 | 3.22 | 200 |
| River | New | 219.3 | 215.2 | 218.5 | 3.18 | 3.46 | 200 |

Eleven of the 14 views passed 200 FPS in all three runs. The minimum completed rates were 233.8 FPS for Waterfall and 215.2 for River. Pier dive, Aerial and Flotsam missed 200 despite GPU p99 times under 5 ms. Their worst repetitions averaged 4.05, 3.64 and 3.65 ms of GPU work respectively. Completion includes queue and scheduling delays. Only Open ocean passed 300 FPS. The VRAM ledger peaked at 426.654 MiB with zero growth over 28 scene switches and 16 preset changes.

The continuous run, the Open ocean 3% regression limit and the Surf rock 0.40 ms batch budget remain unverified. Desktop GPU load can change between runs, so these measurements cannot isolate the cost of individual changes. The reference film supplies no matched timing baseline.

Keep [GELATIN_ISSUES.md](GELATIN_ISSUES.md) focused on open engine issues and API requests. The project descends from [Ultra-Water at 30ea65e](https://github.com/IanCadle/Ultra-Water/tree/30ea65e). See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
