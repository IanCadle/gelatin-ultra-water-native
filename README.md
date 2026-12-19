# Ultra Water for Gelatin

[**Open live in browser**](https://iancadle.github.io/gelatin-ultra-water-native/) · [**Download the standalone island**](https://github.com/IanCadle/gelatin-ultra-water-native/releases/latest/download/Ultra-Water.html) · [Release notes](docs/RELEASE.md) · [Controls](#controls) · [Build from source](#build-from-source)

![The opening flight over breaking waves towards the pier, palms and headland](docs/Island.webp)

Skim the surf, pass over the pier and follow the river up to its source. **Ultra Water** is an interactive WebGPU island built with [Gelatin](https://github.com/IanCadle/Gelatin). The continuous 6 minute 36 second flight takes in 71 viewpoints, including a tidal cave, a waterfall, a coral reef and a jet ski run. Take over at any point with the keyboard or mouse.

Open the [live demo](https://iancadle.github.io/gelatin-ultra-water-native/) or save **Ultra-Water.html** and open it in a current WebGPU browser with hardware acceleration enabled (Chrome, Edge, Firefox, Safari 26+, or Android Chrome / Samsung Internet — Safari requires HTTPS or `localhost`, as it does not expose WebGPU on `file://` URLs). The file includes the engine, scene, material data, sound generator and licences. The first load compiles shaders and builds terrain. Press **M** or select **Sound** to hear the island. The slider just below it remembers your volume in this browser.

### What happens while loading

The island limits CPU use during startup. The terrain and ocean share a queue of up to six shader compilation jobs, with a lower limit on smaller machines. The loading screen reports the actual number completed while it waits.

The browser generates the coast, valley and cliffs in a background worker when available. It moves the resulting mesh buffers to the renderer and builds the remaining scenery in short batches so the browser can handle input between them. The same generators run in batches if workers are unavailable. These changes keep the existing scene detail, reflections and antialiasing settings.

## Controls

| Action | Control |
| --- | --- |
| Fly forward, left, back or right | W, A, S, D |
| Climb or descend | Space or E to climb, Q to descend |
| Fly faster or move precisely | Hold Shift or C |
| Look around | Drag with the mouse |
| Switch between drone and jet ski | J |
| Ride the jet ski | W for throttle, S to brake, A and D to steer |
| Move the chase camera | Drag to orbit, scroll to zoom, R to reset behind the rider |
| Enable or mute sound | M or the Sound button |
| Pause or resume the flight in the local viewer | P |
| Restart the flight or hide the local viewer controls | R or H |

## What the demo renders

- An ocean with folding wave crests, spray, surface foam, refraction and coastal reflections. The swash leaves a changing wet band on the beach.
- A connected headland, cave skylight, highland river and falls. The free camera can get close enough to see the relief of sand grains and curved foam bubbles.
- Procedurally constructed rock formations, vegetation, reef fish, squid, gulls, a jet ski and rider. No imported 3D models are required.
- Fifteen procedural stereo sound layers driven by position, orientation, submersion and jet ski movement. The browser runs the mixer in an AudioWorklet.

Geometry and placement come from code. Six generated source images provide material detail for geology, foliage, sand, foam and sky. The build packs those images and precomputed visibility data into the web experience. Sound is synthesized without external recordings or music.

## Build from source

Use Node.js 22.16 or newer and a WebGPU-capable browser. The Windows build was checked with Node, Vite 8.4.4 and Gelatin 1.7.3. On Windows x64, `npm ci` installs the locked dependencies.

```sh
npm install
npm run island
```

This builds the single-file demo and opens the [local camera viewer](http://127.0.0.1:5188/WaterReview/Live.html). On Windows you can also run `Start-Water-Preview.cmd` after installing dependencies. The [clean flight](http://127.0.0.1:5188/WaterReview/Live.html?promo=1) opens with controls hidden. Try [Sea cave](http://127.0.0.1:5188/WaterReview/Live.html?view=Sea+cave) or [Jet ski chase](http://127.0.0.1:5188/WaterReview/Live.html?view=Jet+ski+chase) to start at a particular location.

| Command | Output |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` | Web deployment in `dist/` |
| `npm run preview:standalone -- --inspect` | Standalone HTML and local camera viewer |
| `npm test` | Scene, water, audio and control tests |
| `node scripts/island/deploy.mjs --standalone` | Reconstructs the tested `dist/Ultra-Water.html` from `docs/` and checks its SHA-256 |

The browser build shares material generators and shader transforms under `native/photo` and `native/realism`. The optional Windows test host is used for offline capture. The release runs entirely in the browser.

## Measuring performance

The pier-first 1080p route replay on an RTX 3060 averaged **185.57 completed frames/s** across 23,760 steps with 4× MSAA, reflections enabled and dynamic resolution off. The mean completion interval was 5.39 ms, the 99th percentile was 8.02 ms and the longest was 23.33 ms. Three intervals exceeded 16.67 ms. None exceeded 25 ms.

These are uncapped offscreen measurements of the standalone WebGPU module on Dawn with D3D12. Browser compositing, monitor refresh, input and video encoding are outside that measurement. Results vary with the GPU, driver, browser and workload. The historical [15-scene report](SHOWCASE_REVIEW.md) covers an earlier version.

To test the standalone in a foreground browser, run the following after generating the inspection build. Open the printed URL and keep the tab visible until the run finishes.

```sh
node scripts/verify-photo.mjs preview/Ultra-Water.html .vite/browser-proof --live
```

The report separates uncapped frame completions from animation callbacks. Use `--stills` for image checks or `--macro` to time beach, foam and waterfall views.

## Recording the flight

The **three-minute island tour** follows the pier dive, a wave washing over a starfish, the jet ski, reef fish and squid, then the island ridge, sea cave and waterfall system. It follows the river back to the coast and closes at sunset. The edit keeps the original motion at full speed and crossfades the stereo sound across cuts.

The clean flight starts beside the pier, dives beneath the waves and reaches Beach Walk at 0:25. The camera continues around the entire 6:36 circuit without cuts. Sound follows the camera at 48 kHz stereo. Both the clean film and the version with counters play at 1080p60. The trailer takes 13 excerpts from the flight with counters.

The overlay samples main-camera triangle submissions four times per second. It includes instances and excludes mirrors and shadow passes. The FPS readout uses matching 60-frame windows from a separate uncapped replay.

The commands below require the [Windows test host](native/photo/BUILD.md), FFmpeg with NVENC and libass, and FFprobe. Use the inspection build. Run the two passes separately to keep encoder work out of the benchmark.

```sh
node scripts/island/verify.mjs preview/Ultra-Water.html .vite/film --flight --video --film60 --start-at=192
node scripts/island/verify.mjs preview/Ultra-Water.html .vite/film --route-fps --start-at=192
node scripts/island/film-stats.mjs .vite/film
node scripts/island/trailer.mjs .vite/film/stats --start-at=192
node scripts/island/highlights.mjs .vite/film preview/WaterReview
```

The last command exports both three-minute films to `preview/WaterReview/` from the pier-first master. Open the [local film player](http://127.0.0.1:5188/WaterReview/Films.html?film=tour) with the inspection preview running. **FPS + triangles** switches versions at the same point.

For the full flight and trailer tabs, copy `Ultra-Water-Drone-Flight.mp4` from `.vite/film/` and `Ultra-Water-Trailer.mp4` from `.vite/film/stats/` into `preview/WaterReview/`. Copy the flight from `.vite/film/stats/` there as `Ultra-Water-Drone-Flight-Stats.mp4`. The MP4s are local exports. To capture the original aerial opening, omit the three `--start-at` options and skip the highlights command.

To host the web version, serve the full `docs/` directory over HTTPS. The standalone HTML also works on its own. Keep its embedded licence notices intact.

[MIT licence](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
