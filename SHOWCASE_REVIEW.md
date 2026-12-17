# Gelatin Ultra Water showcase review

## 15-scene release `d015c5a269`, 17 December 2026

**Beach walk opens the demo. Golden hour ends the tour.** The self-contained build in `dist/Ultra-Water.html` matches the preview and the `index.html` inside `dist/Ultra-Water-Site.zip`. The production build and 358 tests passed, including Naga shader checks. The top-right counters show live FPS and main-view triangles. Open the menu underneath to choose a scene, play the tour or change water colour.

### Picture and controls

- Beach walk uses a higher sun from the side, less cloud and a 19% exposure lift. River looks down the bend from 7.45 m at 16:9. Waterfall faces the curtain, and Headwaters looks diagonally across both tiers.
- Aerial now samples paint inside covered pixels on ropes, palm fronds and pebbles. Run `1797548129885-6f56e23299` followed all 240 frames of the movie flight and held the last pose for 60 frames. The one-frame flashes at the end of the pier disappeared. Moving wave highlights remain.
- The pier slopes up to a level landing at 2.93 m. The same run measured 294 fixed locations for 1,080 frames. The highest crest reached 2.043 m at 8.95 s. The main beams start at 2.40 m. Water still washes around the piles and ladder. The shader uses the distance through a rising crest to attenuate submerged wood.
- The jet ski uses a textured saddle, painted mirror backs and a more varied lacquer finish. The rider has a darker visor, fabric weave, folds and grippy gloves. These changes reuse the existing texture samples.
- Browser run `1797547968617-5f805b13c4` exercised WASD, simulated thumbstick travel, wrapping, scene selection, tour controls and all eight swatches. The menu fit without scrolling at 390 × 844 and 1530 × 844. The narrow viewport ran the mobile profile on desktop hardware. Physical-phone performance remains untested.

### Release check

The RTX 3060 quick check `1797548482106-d015c5a269` measured 180 completed frames per scene at 1920 × 1080 with 4× MSAA. 15 of 15 scenes passed the 200 FPS tier. 8 passed the 250 FPS tier. Surf run had the lowest average at 215.72 FPS. Aerial had the highest GPU p99 at 4.865 ms. Tracked GPU memory was 464.653 MiB with a 485.478 MiB peak.

The 76-second walk, 110-second tour and 76-second idle check covered 15,723 intervals, with 0 late timestamps, 0 late callbacks and 0 missed water reads.

### One-minute film

The silent master and web copy have 3,600 frames each at 1920 × 1080 and 60 FPS. At 00:08, Lagoon uses the menu to change from Jade to Rust orange, Purple and Reef. The overlay reads the swatch colours and selected names from that menu.

Capture `1797548247798-f8c2475a73` ran each four-second camera move twice. The first pass measured 240 uncapped, GPU-fenced frames after pre-roll with the encoder off. The second recorded all 240 frames at a fixed simulation step and counted main-view triangles per frame. The counter samples a real frame every quarter second. Shadow, reflection and fullscreen draws are excluded. The table gives the full recorded range on the RTX 3060 with 4× MSAA and half-resolution planar reflections.

| Start | Scene | Average completed FPS | Main-view triangles |
| --- | --- | ---: | ---: |
| 00:00 | Beach walk | 234.6 | 1,105,979–1,131,991 |
| 00:04 | Breakers | 267.2 | 1,113,425–1,132,409 |
| 00:08 | Lagoon | 259.1 | 1,164,564–1,187,139 |
| 00:12 | Underwater | 242.5 | 1,094,476–1,153,796 |
| 00:16 | River | 312.2 | 706,437–733,335 |
| 00:20 | Waterfall | 323.6 | 540,399–561,219 |
| 00:24 | Headwaters | 358.3 | 470,470–483,323 |
| 00:28 | Aerial | 243.6 | 1,127,712–1,153,967 |
| 00:32 | Jet ski chase | 263.5 | 548,039–1,184,708 |
| 00:36 | Surf run | 229.1 | 445,980–957,954 |
| 00:40 | Pier dive | 239.8 | 691,373–812,693 |
| 00:44 | Flotsam | 266.6 | 439,617–612,587 |
| 00:48 | Surf rock | 244.4 | 441,596–488,716 |
| 00:52 | Open ocean | 532.5 | 218,496 |
| 00:56 | Golden hour | 361.5 | 184,988–230,108 |

## Earlier local candidate `794bda4450`, 17 December 2026

The source at 21:46 UK is preserved in [a separate preview](http://127.0.0.1:5173/Water-794bda4450.html) and `.vite/handoff-794bda4450/`. All 333 tests passed with Naga enabled, and the production build passed. The concurrent full repeat `1797543448085-0b2e28b7cf` measured the earlier build. That repeat passed the 200 tier on 36 views and the 250 tier on 24. The idle control again failed with 82 late callbacks and a maximum gap of 32.855 ms.

The candidate reduces chase-camera allocations, corrects the first simulation step after a cut and stages the next sky across many frames. It also fades reflections through the waterline, corrects inverted lens streaks, softens distant basalt shimmer and fits waterfall sheets to the pool surface. The desktop sky buffer adds 48 MiB. Check tracked peak memory, the ten tour cut comparisons and both Pier dive exits. Repeat the timestamp-disabled chase around 12.066 s before drawing a conclusion about the original pause.

## First full run of `0b2e28b7cf`, 17 December 2026

**36 of 36 views passed the 200 FPS tier. The idle control failed pacing.** This RTX 3060 run used native 1920 × 1080, 4× MSAA and half-resolution planar reflections. [Compare the earlier and updated stills](http://127.0.0.1:5173/FinishSix.html?frame=above-lip-0060.png&compare=1). The quick capture was `1797541703131-0b2e28b7cf` and the full run was `1797542107059-0b2e28b7cf`.

Each of 108 repetitions warmed 300 frames and measured 2,000. All averaged at least 200 completed FPS and stayed at or below 5 ms GPU p99. Wave impact was slowest at 208.23 FPS. Pier dive had the highest p99 (4.888 ms) and longest span (5.362 ms). Of 216,000 GPU spans, 21,663 exceeded 4 ms and 22 exceeded 5 ms. **23 views** also reached 250 FPS with p99 at or below 4 ms in every repetition. All timed GPU samples and water reads returned. Live tracked memory was 416.616 MiB with a 437.440 MiB peak and zero growth.

The short display checks, Beach walk and the full tour recorded no late timestamps or callbacks. The ten tour transitions averaged 10.103 ms of GPU work, peaking at 13.974 ms entering River. The idle control recorded 67 late callbacks with normal animation timestamps. The strict verifier failed the run. These older reports do not expose separate readback counters for the short display checks.

| Run | Check | Intervals | Late timestamps | Late callbacks | Max timestamp gap (ms) | Max callback gap (ms) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Quick | Beach walk (76 s) | 4561 | 0 | 0 | 16.860 | 19.165 |
| Quick | Tour (110 s) | 6601 | 0 | 0 | 17.570 | 18.590 |
| Quick | Idle (76 s) | 4561 | 0 | 0 | 16.855 | 20.000 |
| Full | Short checks | 12960 | 0 | 0 | 16.985 | 18.935 |
| Full | Beach walk (76 s) | 4561 | 0 | 0 | 16.875 | 24.935 |
| Full | Tour (110 s) | 6601 | 0 | 0 | 17.200 | 18.500 |
| Full | Idle (76 s) | 4561 | 0 | 67 | 17.600 | 32.875 |

**GPU timestamps off.** Run `1797541155667-9fe4a7082b` covered two walks, two tours and one idle interval. One of 26,885 callbacks was late. At 12.066 s in the second Jet ski chase, the callback gap was 27.330 ms while the timestamp interval was 16.645 ms. No water copies were missed, no maps failed and at most one read was pending at callback entry. The earlier 326.845 ms gap coincided with main-thread and worker timer silence while the independent Node timer kept running. Neither experiment identifies the cause.

**Images and motion.** The pier timber, palm roots, waterfall layers and foam, and fish at the waterline were revised. Rock visibility, sky caching, water shader specialization and fish batching reduced repeated work. The jet ski still uses the indexed path. The waterfall crossing changed 6 of 8,000 luminance samples by at least 20 levels. Against the pre-optimization capture `1797539887441-f8e3e5d72c`, 43 of 46 native stills matched exactly. Three pixels across the remaining images differed by one channel level. The strict replay failed on 84 of 667 hashes. Repeating the unchanged reference had already changed 63 hashes and six native pixels. Bitwise parity remains unproven.

<details>
<summary>All 36 views in full run 1797542107059-0b2e28b7cf</summary>

| View | FPS 1 | FPS 2 | FPS 3 | Worst p99 ms | Max ms | Over 4 ms | Over 5 ms | 200 tier | 250 tier |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- |
| Jet ski chase | 285.00 | 278.59 | 271.71 | 4.384 | 4.757 | 858 | 0 | pass | fail |
| Beach walk | 255.32 | 251.47 | 247.64 | 4.557 | 5.092 | 1182 | 1 | pass | fail |
| Pier dive | 240.15 | 242.40 | 245.69 | 4.888 | 5.362 | 1430 | 11 | pass | fail |
| Surf run | 240.61 | 238.67 | 237.64 | 4.738 | 5.052 | 2232 | 4 | pass | fail |
| Golden hour | 359.02 | 356.63 | 357.07 | 2.989 | 3.332 | 0 | 0 | pass | pass |
| Breakers | 254.31 | 254.75 | 254.74 | 4.187 | 4.464 | 191 | 0 | pass | fail |
| Lagoon | 249.40 | 243.64 | 270.07 | 4.632 | 4.876 | 617 | 0 | pass | fail |
| Surf rock | 264.65 | 257.58 | 257.39 | 3.878 | 4.601 | 15 | 0 | pass | pass |
| Open ocean | 534.38 | 536.87 | 535.49 | 1.839 | 2.288 | 0 | 0 | pass | pass |
| Aerial | 237.76 | 237.95 | 237.53 | 4.363 | 5.319 | 3263 | 4 | pass | fail |
| Flotsam | 255.77 | 261.85 | 261.92 | 4.236 | 4.605 | 72 | 0 | pass | fail |
| Underwater | 256.57 | 248.65 | 254.75 | 4.426 | 4.849 | 491 | 0 | pass | fail |
| Waterfall | 307.01 | 311.32 | 313.40 | 3.288 | 4.012 | 1 | 0 | pass | pass |
| River | 301.15 | 293.28 | 291.94 | 3.517 | 4.035 | 2 | 0 | pass | pass |
| Headwaters | 408.78 | 404.37 | 410.24 | 2.501 | 2.801 | 0 | 0 | pass | pass |
| Gorge overlook | 310.73 | 312.55 | 305.48 | 3.228 | 3.640 | 0 | 0 | pass | pass |
| East wall | 378.09 | 404.77 | 393.99 | 2.483 | 2.819 | 0 | 0 | pass | pass |
| Pool edge | 335.99 | 340.71 | 339.12 | 3.036 | 3.587 | 0 | 0 | pass | pass |
| Above lip | 314.95 | 305.67 | 316.91 | 3.263 | 3.713 | 0 | 0 | pass | pass |
| Falls crest | 366.29 | 387.19 | 382.24 | 2.475 | 3.052 | 0 | 0 | pass | pass |
| Falls flank | 378.00 | 375.84 | 373.40 | 2.783 | 3.445 | 0 | 0 | pass | pass |
| Over the falls | 339.61 | 321.80 | 336.67 | 3.059 | 3.281 | 0 | 0 | pass | pass |
| Falls sweep | 334.81 | 336.49 | 335.78 | 3.091 | 3.337 | 0 | 0 | pass | pass |
| Falls reference | 336.80 | 328.34 | 328.46 | 3.103 | 4.945 | 3 | 0 | pass | pass |
| Falls bank | 332.21 | 330.94 | 325.46 | 3.097 | 3.712 | 0 | 0 | pass | pass |
| Ravine | 407.12 | 406.04 | 404.65 | 2.504 | 2.939 | 0 | 0 | pass | pass |
| River bank | 421.66 | 423.69 | 420.13 | 2.429 | 3.052 | 0 | 0 | pass | pass |
| Dry strand | 242.89 | 246.75 | 245.46 | 4.388 | 4.854 | 1577 | 0 | pass | fail |
| Shoreline | 260.24 | 259.51 | 243.60 | 4.366 | 4.785 | 1017 | 0 | pass | fail |
| Boulder wash | 239.24 | 235.34 | 240.90 | 4.522 | 4.827 | 2870 | 0 | pass | fail |
| Wave impact | 208.82 | 208.23 | 209.85 | 4.707 | 5.159 | 5842 | 2 | pass | fail |
| Palm roots | 380.88 | 378.73 | 381.21 | 2.479 | 2.670 | 0 | 0 | pass | pass |
| Diving stones | 422.11 | 419.34 | 422.95 | 2.359 | 2.451 | 0 | 0 | pass | pass |
| Coral shelf | 298.13 | 299.24 | 296.28 | 3.278 | 3.458 | 0 | 0 | pass | pass |
| Reef flank | 291.42 | 293.33 | 293.90 | 3.379 | 3.825 | 0 | 0 | pass | pass |
| Pier landing | 301.47 | 303.01 | 300.27 | 3.418 | 3.712 | 0 | 0 | pass | pass |

</details>

## Earlier hardware check of `025cea2b75`, 17 December 2026

**Build `025cea2b75` · RTX 3060 · native 1920 × 1080 · 4× MSAA · half-resolution mirrors.** The [46-frame comparison](http://127.0.0.1:5173/FinalPolish.html?frame=jet-ski-chase-0072.png&compare=1) uses stills from `1797526659868-025cea2b75` and the full timings from `1797526862320-025cea2b75`. The automated test suite passed 296 checks including shader validation. The strict image replay recorded small differences, detailed below.

**All 108 runs averaged over 200 completed FPS.** The slowest run was Wave impact at 203.49 FPS. Each run used 300 warm-up frames and 2,000 timed frames. Of 216,000 measured GPU spans, 70 exceeded 5 ms. All GPU samples and water readbacks arrived. Peak tracked allocation was 437.42 MiB. The stricter test combining throughput and GPU p99 passed 35 of 36 views. Pier dive reached 5.011 ms at p99 and 5.437 ms at maximum. Twenty views passed the 250 FPS tier.

**Playback still has an unresolved hitch.** All 12,960 short display intervals passed. The separate 76-second Beach walk recorded 4,547 intervals, two late timestamps and one late callback. At 12.93 s, the callback gap was 257.475 ms. The surrounding CPU draws took 0.68, 1.28 and 1.11 ms and GPU spans took 3.920, 3.939 and 4.728 ms. No long task, missing timestamp or missed water read accompanied it. The shorter repeat also saw a gap at a different point. The measurements do not identify the cause. A consistent 200 FPS floor and hitch-free playback remain unverified.

<details>
<summary>All 36 views and three runs</summary>

| View | FPS 1 | FPS 2 | FPS 3 | Worst GPU p99 ms | Longest GPU ms | GPU frames over 5 ms | 200 tier |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Jet ski chase | 265.55 | 263.60 | 263.59 | 4.317 | 4.817 | 0 | pass |
| Beach walk | 238.57 | 238.38 | 237.82 | 4.410 | 4.915 | 0 | pass |
| Pier dive | 224.64 | 225.23 | 225.70 | 5.011 | 5.437 | 61 | fail |
| Surf run | 224.33 | 224.75 | 224.97 | 4.627 | 5.011 | 1 | pass |
| Golden hour | 332.45 | 331.17 | 333.69 | 2.912 | 3.197 | 0 | pass |
| Breakers | 244.02 | 243.34 | 243.98 | 3.863 | 4.232 | 0 | pass |
| Lagoon | 236.69 | 234.95 | 234.76 | 4.169 | 4.618 | 0 | pass |
| Surf rock | 223.20 | 244.11 | 244.02 | 3.933 | 4.623 | 0 | pass |
| Open ocean | 508.42 | 512.11 | 508.51 | 1.865 | 2.059 | 0 | pass |
| Aerial | 230.16 | 229.12 | 230.18 | 4.379 | 4.753 | 0 | pass |
| Flotsam | 249.33 | 249.15 | 248.19 | 3.877 | 4.194 | 0 | pass |
| Underwater | 240.42 | 241.56 | 242.14 | 4.214 | 4.578 | 0 | pass |
| Waterfall | 297.77 | 299.34 | 298.62 | 3.303 | 3.653 | 0 | pass |
| River | 282.18 | 281.80 | 276.94 | 3.502 | 3.839 | 0 | pass |
| Headwaters | 394.92 | 382.22 | 382.60 | 2.471 | 2.614 | 0 | pass |
| Gorge overlook | 291.80 | 291.78 | 291.69 | 3.235 | 3.593 | 0 | pass |
| East wall | 376.55 | 376.56 | 376.94 | 2.504 | 3.014 | 0 | pass |
| Pool edge | 313.26 | 312.02 | 313.72 | 3.056 | 3.408 | 0 | pass |
| Above lip | 291.85 | 292.61 | 291.53 | 3.265 | 3.588 | 0 | pass |
| Falls crest | 365.21 | 364.15 | 364.07 | 2.437 | 2.779 | 0 | pass |
| Falls flank | 340.78 | 337.07 | 341.06 | 2.828 | 3.231 | 0 | pass |
| Over the falls | 308.02 | 308.52 | 307.05 | 3.089 | 3.421 | 0 | pass |
| Falls sweep | 306.37 | 305.08 | 302.81 | 3.295 | 4.778 | 0 | pass |
| Falls reference | 312.21 | 244.52 | 232.26 | 3.367 | 3.773 | 0 | pass |
| Falls bank | 243.36 | 232.78 | 310.56 | 3.273 | 3.545 | 0 | pass |
| Ravine | 383.73 | 383.02 | 384.18 | 2.468 | 2.737 | 0 | pass |
| River bank | 398.81 | 397.48 | 400.15 | 2.377 | 2.497 | 0 | pass |
| Dry strand | 228.75 | 227.79 | 227.07 | 4.456 | 5.407 | 1 | pass |
| Shoreline | 241.60 | 240.96 | 241.12 | 4.289 | 4.699 | 0 | pass |
| Boulder wash | 232.05 | 232.03 | 231.71 | 4.326 | 4.695 | 0 | pass |
| Wave impact | 203.94 | 204.08 | 203.49 | 4.870 | 5.166 | 7 | pass |
| Palm roots | 360.41 | 363.59 | 360.44 | 2.762 | 3.134 | 0 | pass |
| Diving stones | 409.12 | 409.95 | 410.83 | 2.362 | 2.741 | 0 | pass |
| Coral shelf | 289.56 | 289.93 | 290.82 | 3.348 | 3.658 | 0 | pass |
| Reef flank | 279.75 | 282.38 | 280.58 | 3.437 | 3.803 | 0 | pass |
| Pier landing | 280.75 | 282.37 | 280.32 | 3.475 | 3.771 | 0 | pass |

</details>

## Jet ski and rider, 17 December 2026

[Compare the original and polished model](http://127.0.0.1:5173/JetSki.html?compare=1) in four close-ups and six scene frames. The high front angle is a recreation of the user's viewpoint. The paired cameras, simulation time and display settings match. [Compare 12,965 and 929,142 triangles](http://127.0.0.1:5173/JetDetail.html?frame=jet-ski-chase-0072.png&compare=1) to isolate the effect of extra curvature.

The revised craft has a rounded prow, an inset hood, fitted louvres, a deflector, controls, a saddle seam and textured footboards. The gloved fingers curl around the grips. The knees, boots, elbows, harness and helmet were rebuilt, with the head partially correcting for bank and pitch in the main, mirror and shadow views. The three parts share one draw per pass. Gelatin traced 371,654 rays offline for the updated contact shading. Paint, neoprene, vinyl, steel and glass respond separately to light. At chase frame 72 the front buoyancy station clears the water by roughly 50 cm. No extra foam was added beneath the airborne bow.

Both reviewers signed off after a detached side intake and dotted reflections on the visor and hood were fixed. The shader validator passed a version which Chrome rejected due to a derivative after divergent control flow. Moving the calculation earlier resolved the error in the application.

### Full-scene geometry comparison

One quick run per build on the RTX 3060 at native 1920 × 1080 with 4× MSAA and half-resolution reflections. Each view used 30 warm-up and 180 measured frames. This table measures the custom scene renderer with the water, shadow and mirror passes. The two refined builds use indexed triangles. The automatic meshlet measurement follows separately.

| Model | Triangles | Jet ski chase FPS | Surf run FPS | Flotsam FPS | Peak tracked MiB |
| --- | ---: | ---: | ---: | ---: | ---: |
| Original `767d1ff622` | 7,980 | 258.94 | 210.16 | 247.89 | 436.90 |
| Polished `11fb4345ce` | 12,965 | 250.06 | 202.41 | 240.66 | 437.41 |
| Extra rider curvature `a00102d72b` | 59,733 | 252.88 | 206.62 | 243.69 | 439.51 |
| Both parts refined `f3262fc572` | 929,142 | 205.66 | 175.55 | 205.37 | 468.75 |

**Decision** Keep the 12,965-triangle model. Its sculpted detail made the largest visible difference. Further subdivision of the rider slightly smoothed the elbow and knee. It also altered small reflections in the visor. The small timing difference from the 59,733-triangle model is within the variation seen between runs. The dense version lost the clean fairing highlight and took over 5 ms on the GPU in 168 of 180 Surf run frames. Both higher-density builds remain opt-in through the [benchmark instructions](README.md).

### Isolated Gelatin test on the dense geometry

The dense build used 455,616 hull triangles and 473,526 rider and helmet triangles. Point-normal patches interpolate the baked colours, pin creases and curve smooth faces. Directly drawing this mesh exposed a streak above the white bow trim at frame 72. The custom water material needs a way to suppress the engine's automatic forward draw while retaining independent meshlet selections. [GELATIN_ISSUES.md](GELATIN_ISSUES.md) records this as E-05, an API request.

Run `1797526285159-f3262fc572` also tested the same geometry in a separate Gelatin renderer. One grey material, an orbiting camera, 4× MSAA, no water, no shadow pass and no mirror. Each path used 40 warm-up frames and 48 measured frames in batches of four. The WASM hierarchy had 13 levels. Counts and silhouette overlap are from the final orbit frame. The overlap compares foreground masks, excluding finish detail.

| Geometry path | Triangles in final frame | Mean batch time per frame | Silhouette overlap |
| --- | ---: | ---: | ---: |
| Indexed | 929,142 | 1.433 ms | Reference |
| Meshlets, 1 px | 42,509 | 1.231 ms | 99.928% |
| Meshlets, 0.5 px | 89,509 | 2.034 ms | 99.963% |
| Meshlets, 0.25 px | 144,048 | 1.045 ms | 99.979% |

No overflow or dropped tiles were reported. Times varied out of order across thresholds. The short trial demonstrates substantial geometry reduction. It cannot establish a preferred error threshold or predict full-scene FPS.

## Scene provenance, 17 December 2026

The entire 3D scene is procedural. No GLB, glTF or other imported models, photographic textures or HDRI skies are used. The rider and craft are built in [jetSkiMesh.js](src/scene/jetSkiMesh.js), the foam and terrain textures in [bakeTextures.js](src/water/bakeTextures.js), and the atmosphere and sky in [atmosphere.js](src/scene/atmosphere.js) and [sky.js](src/scene/sky.js).

Two independent source and bundle checks found 61 JavaScript files and one stylesheet in the runtime source. Four data modules contain precomputed visibility and runoff from this project's own geometry. The [rebuild commands](README.md) regenerate them. The standalone HTML also embeds Gelatin WebAssembly kernels, the shoreline worker, SVG interface art and a lil-gui font. Some code is adapted from credited projects in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The comparison pages use real screenshots stored separately from the demo. The user's MP4 is review material only.

## Motion review, 17 December 2026

### Packaged build `025cea2b75`

The strict replay compared `1797526072577-11fb4345ce` with `1797526659868-025cea2b75`. The second is the packaged release candidate with the extra jet ski camera instrumentation removed. All 46 shot cameras, durations and settings matched. The raw hashes **did not match** for 61 of 667 samples. The small motion previews matched in 665 cases. The other two were Surf run 168 and Diving stones 60. After JPEG decoding, 45 and 43 pixels differed by at most three and two levels, respectively. The reviewers found no visible change at these sample sizes. Among the 46 full-size stills, 38 were identical. The other eight differed by one 8-bit level on 141 pixels in total. Full-size intermediate frames were hashed but only their previews were retained, so single-level differences cannot be assumed throughout.

In the short repeat, Beach walk had two late display intervals at 6.83 s and 6.93 s. The first callback arrived 245.105 ms after the previous one. CPU render durations over the three surrounding frames were 0.77, 1.05 and 0.93 ms. Corresponding GPU spans were 4.312, 5.118 and 5.129 ms. There were no long-task entries, dropped GPU timestamps or missed water results in that playback. The cause of the gap is unresolved.

The first matched replay exposed missing nearby water as the camera rose past the pier. Retaining the near part of the polar grid on both sides of the waterline fixed frames 432, 444 and 456. Increasing the sample count then exposed a separate three-frame flash at 427–429 and a smaller seam at 248–249. At frame 428 the lens and surface disagreed on water height by about 12 cm. The lens now uses the rendered grid footprint when solving for the displaced surface. The water reviewer inspected all 206 samples from both dives in `1797525356786-196909cca9`. The exposed grey seabed and entry seam are gone, including at the fast transition through frame 250.

The coast reviewer checked 87 Beach walk and 23 Surf rock samples. The two boulders separated gradually with camera position. The river reviewer checked 76 Falls sweep samples, including both crossings. Neither saw sudden silhouette changes. The water reviewer also checked 47 Jet ski chase and 35 Surf run samples before the rider revision. These 384 × 216 previews are for motion review. They cannot exclude shimmer or a transient on a skipped frame.

### Repeatability and timing controls

An earlier pair of runs used the same executable code with a different HTML comment (`217ae9ef5e` and `0ba666d3ad`). The strict comparison flagged 47 of 395 full-resolution hashes. All 395 small preview images matched. Of 46 full-size PNGs, 42 matched exactly and the other four differed by five pixels in total, by one 8-bit level each. This bound applies only to the saved PNGs. The later schedule includes both full Pier dive crossings.

Completion rates varied on identical code. Wave impact fell from 195.8 to 170.1 FPS in the repeat while mean GPU duration changed from 4.61 to 4.62 ms and mean completion time increased from 5.10 to 5.86 ms. A later quick run (`d70369ab77`) reached just 154.3 FPS in that view. These data do not establish a cause. The 200 FPS floor remains unproven.

## Initial visual reference, 17 December 2026

Three reviewers covered the 15 tour views and 21 inspection views. Two contributors addressed the findings. The initial visual reference was `1797523766670-d8cb0c46e2`. Use [the matched viewer](http://127.0.0.1:5173/FinalPolish.html?frame=pier-dive-0534.png&compare=1) to compare the latest polished build with the pre-polish lighting build. The viewer keeps both sets of 46 original screenshots locally.

| Check | Findings and disposition |
| --- | --- |
| Pier dive, frame 534 | Softer lens refraction preserves the pier and foreground. Frames 30 and 310 matched the original in the isolated recheck. |
| Falls sweep and Falls reference, frame 60 | Drawing wall mist behind the sheets and fading its outer edge greatly reduced the vertical seam. A short edge remains above the rock around x930, y889 under magnification. |
| Waterfall and East wall | Thickened thin projecting ledges, then rebaked static visibility with 6,570,495 Gelatin rays. The thin cliff fragments identified by the reviewers are gone. |
| Palm roots, Breakers and Lagoon, frame 60 | Rounded the nearest leaves and tapered the stems within the existing mesh budgets. A footing test removes one unsupported fan on the ridge at x480, y65 without reseeding other vegetation. |
| Surf rock, frame 123 | The dark line near x895, y668 remained with reflection and refraction disabled. A wave crest brings the visible surface about 2.4 m closer in one pixel. Disabling water shows the underlying rock fissures. The smaller refraction offset did not improve it and was discarded. |

### Gelatin integration evidence

The linked development checkout was based on `49515f8` with edits in progress. The SHA alone does not identify the new APIs. The ocean, river and falls now share the engine lighting include. Comparing `08b5d3c3ff` with `a0d7f5026d` found 33 of 46 images identical. The other 13 differed by at most one 8-bit level on 540 pixels in total.

The opt-in GPU check drew the 70,676-triangle rock with a custom wet material and three separate selections at level zero. Facing the rock selected 1,429 clusters in each view. Turning the main camera away left zero main clusters and pixels. The mirror retained 2,532 covered pixels and the sun depth pass retained 3,128. Both buffers were byte-identical to the first draw. This 128 × 128 test verifies independent selections. It does not measure a speedup in the showcase. The main render retains its stable detailed rock mesh.

The reference quick run used an RTX 3060, native 1920 × 1080, 4× MSAA, half-resolution reflections, 30 warmup frames and 180 measured frames per view. Wave impact averaged 198.6 FPS, GPU p99 was 4.962 ms and the longest GPU frame was 4.966 ms. The other 35 views cleared 200 FPS. Beach walk recorded no late frames or missed water reads over 20 seconds. GPU timing excludes some submission and presentation costs.

### Lossless performance trials

Run `1797524059634-765cc61306` compared three isolated changes on the RTX 3060. Each row used the same camera reset, 30 warmup frames and 180 measured frames per trial. The four configurations ran in forward order and then reverse order. Values are mean FPS over the two runs. The trial clock steps by 5 ms, so compare columns within this table only. The regular hardware suite steps by 1/120 s.

| Scene | Original | Draw scenery after rocks | Draw scenery after ground | Skip zero-weight reflections |
| --- | ---: | ---: | ---: | ---: |
| Wave impact | 206.5 | 202.0 | 206.0 | 204.3 |
| Surf run | 208.2 | 208.0 | 207.7 | 207.7 |
| Beach walk | 237.3 | 233.9 | 228.2 | 236.4 |
| Lagoon | 238.5 | 232.9 | 229.6 | 236.5 |

No variant produced a repeatable benefit. The original draw order and reflection shader remain in the showcase. No resolution, MSAA, geometry, shadow or simulation setting was reduced.

## Earlier moving camera and angle review

17 December 2026 · Windows · RTX 3060 · Gelatin 1.7.1

**Earlier quick check** · Package `6a8a6f9b5d` · 46 captures · 271 project tests passed

All 36 views averaged above 200 FPS at native 1920 × 1080, 4× MSAA and half-resolution reflections. The reviewer measured 180 frames after 30 warm-up frames per view. Falls sweep averaged 311.48 FPS, Waterfall 289.04 FPS, Above lip 298.66 FPS and Beach walk 229.19 FPS. The separate 20-second Beach walk replay recorded zero late callbacks, late arrivals or missed readings.

Wave impact was slowest at 201.49 FPS. Its GPU p99 was 4.818 ms and one of the 6,480 total GPU samples exceeded 5 ms, reaching 5.083 ms. No samples were missing. Wave impact had averaged 196.5 FPS on the preceding package. The short checks do not establish a sustained 200 FPS floor or hitch-free presentation.

Two reviewers independently found an abrupt brightness change in the 7.3-second waterfall recording. It is visible at 0.90–0.93 s and again on the return pan at 1.77–1.80 s. The demo reversed all three transparent layers as the camera crossed the crest. The denser inner sheets now draw first and the continuous outer surface draws last. The order remains fixed even when the camera looks upstream.

| Inspection | Evidence |
| --- | --- |
| [Moving sweep](http://127.0.0.1:5173/Ultra-Water.html?inspect&view=Falls+sweep) and [matched stills](http://127.0.0.1:5173/Sweep.html?view=Falls+sweep&compare=1) | The cameras straddle the old switch by 2 mm. The water is at exactly one second in both frames. The percentage of 8,000 curtain samples that changed by at least 20 brightness levels fell from about 36.4% to 0.075% (6 samples). The new 5% limit rejects the original pair. The reference and Above lip PNGs were byte-identical across the isolated fix (`0ae448c798` and `9a958bca58`). |
| [Crest](http://127.0.0.1:5173/Angles.html?view=Falls+crest&compare=1) | The river and waterfall now share the edge, travel time, ripple slope and stone contact shading across all 89 vertices. Distributing the buried bank margin upstream removed the sharp fold at the last visible row. |
| [Upstream](http://127.0.0.1:5173/Upstream.html?view=Above+lip&compare=1) | From above the lip, a straight diagonal crossed the riverbed behind the right rock. The shader now projects the current water height onto the bed and fades its contribution before the view ray clears the sill. This removed the abrupt colour change in the close view. |
| [Bank](http://127.0.0.1:5173/Bank.html?view=Falls+bank&compare=1) | A second camera looks down at the near bank. The cliff beneath the curtain now has wet stone, uneven ledges and spray. Twenty-four of the existing 104 lower mist particles drift against the wall. Gelatin traced 6,596,009 rays offline for the updated ground and cliff shading. |
| [Reef](http://127.0.0.1:5173/Reef.html?view=Reef+flank&compare=1) | Rounded 140 staghorn shoots and blended the joints. Rebuilt the baked visibility with Gelatin. This used 348 more triangles and six fewer vertices. Small buds can still look angular at extreme close range. |

The desktop watcher was already running when the automatic comparison was added. The saved 1080p PNGs were checked separately with the same brightness threshold and crop. Newly started inspection reviewers record the result in `captures.json`. Inspect the complete five-second pan in both directions as well. This one comparison cannot detect every local artifact. The wet wall is still visible at steep angles, and the three transparent sheets use a fixed order, an approximation for views directly behind the falling water.

**Measurement scope.** The linked engine identified itself as 1.7.1. Its working tree at `49515f8` had concurrent development changes during the later captures. Use the exact package digests for these results. They do not establish a performance difference between engine releases. No engine code was changed by the water review.

## Earlier 29-view runs

17 December 2026 · Windows · RTX 3060 · Gelatin 1.7.0 with the G-09 fix at `311585f` · Package `7b384c9b5b`

The unchanged package passed 27 of 29 views on the first run and all 29 on each of two repeats. The third run started after the separate engine review window. Its slowest view was Wave impact at 204.28 FPS, and its highest GPU p99 was 4.944 ms at Pier dive. The 76-second Beach walk replay recorded no late timestamps, late arrivals or missed water readings on any run.

Pool edge and Above lip recovered without rendering or quality changes. Median CPU utilisation across five-second samples fell from 20.3% during the overlapping review to 12.3% in the quieter run. GPU utilisation had a median of 98% in both. Throughput did not consistently rise as CPU use fell. The cause of the first slowdown remains unresolved. Frame pacing results apply to the recorded intervals and cannot guarantee uninterrupted presentation.

## What changed

| Area | Decision and evidence |
| --- | --- |
| Sea, shore and wake | The surface reuses the existing wind channels for fine reflections and whitecaps on compressed crests. A separate check of 12 beach and surf frames found no visible change to the approved lighting or wet sand. A small refracted streak at Surf rock frame 123 remains visible in the reference and candidate. |
| Jet ski and rider | The bow has a recessed intake. The rider’s matte suit, webbing and visor now read separately. Gelatin spatial queries traced 242,416 offline rays for contact shading. The mesh gained 340 triangles, keeping one draw and the same hull probes. At frames 72 and 545 the bow is above the water during a crest crossing. |
| Spray and hull contact | The existing 3,072 particles now include spray from the forward hull. Their launch position follows pitch and bank. The wake keeps small gaps between foam patches. Attitude history adds 272 bytes to the water uniform. |
| Coral and fish | Corallite cups, plate ridges and mottled limestone use 124 fewer reef triangles. Gelatin traced 3,969,538 rays offline. Silver jacks and reef fusiliers share a 246-triangle mesh with different proportions and pigments. |
| Seabed and underwater light | Chipped stones contact the bed, with smaller fragments near the pier and along the river. Integrating attenuation independently of the jittered sample position reduces background grain. The 24 light samples remain. |
| Gorge and river | Steep chutes break up foam along the direction of flow. Sheltered rock edges admit clearer water. Spray resolves into translucent droplets. Fracture repetition is reduced on gorge walls. River bank moved back to show the waterline, so it is excluded from older matched pairs. |
| Pier and floating props | Corrected rescue ring webbing, shaded pile and ladder contacts, crate chamfers, barrel colour and the buoy lantern. Gelatin ray queries checked ladder and pile faces. |
| Palms and sky | Folded young fronds, uneven trunk scars and softer grass tones use the existing triangles and placements. Kept the sky palette and reflections. A few small isolated cloud specks remain. |
| Wet basalt | The grey mineral finish and dark wet base remain live. The brown Field material is confined to the [comparison](http://127.0.0.1:5173/Rock.html?view=Wave+impact&pair=1). Its GPU-selected levels reduced submitted boulder triangles without a reliable whole-scene win. |
| Terrain and startup | Contiguous ranges of up to 1,024 terrain triangles let the renderer skip more off-camera geometry. Direct inland desktop starts wait on Gelatin’s submission fence before removing the cover. |

## Measurement

The [showcase gallery](http://127.0.0.1:5173/Showcase.html?view=Coral+shelf&compare=1) pairs all 39 final PNGs with the preceding water pass. The [water comparison](http://127.0.0.1:5173/Water.html?view=Open+ocean&compare=1) uses the earlier approved coast and pairs 38 frames. The galleries use local review files. The [live demo](http://127.0.0.1:5173/Ultra-Water.html?view=Jet+ski+chase) uses the display refresh rate and current window size.

The terrain control `1797513034237-7fde78d0b6` used the same sources with the finer range rejection disabled. Comparing it to the final capture `1797513460617-7b384c9b5b`, 34 of 39 PNGs matched byte for byte. Of the other five frames, just 11 pixels differed in total by at most one 8-bit level. Wave impact improved from 203.18 to 214.28 completed FPS and its GPU p99 fell from 5.132 to 4.814 ms in the short checks. These two checks cannot establish the size of the gain across repeated runs.

All three runs used the same packaged file at native 1920 × 1080, 4× MSAA and half-resolution planar reflections. Each of 29 views ran three times with 300 warm-up and 2,000 measured frames per repetition. Each table entry uses the lowest average completed FPS and highest GPU p99 of three repetitions. A pass needs all three at or above 200 FPS, GPU p99 at or below 5 ms and complete samples. Individual GPU spans above 5 ms are counted separately. Browser pacing tests ran at about 60 Hz. They do not measure physical presentation or establish an Unreal Engine comparison.

The full runs in order are `1797513579646-7b384c9b5b`, `1797514641048-7b384c9b5b` and `1797516010896-7b384c9b5b`. Reports are stored in the corresponding folders under `.vite/water-review/`. “Quieter” refers to the lower measured CPU utilisation on the third run. All 522,000 GPU samples were recorded.

| Run | Passed | GPU spans >5 ms | Max GPU ms | Late per-view intervals | Late Beach walk intervals | Late Beach walk callbacks | Max callback gap ms | Peak MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| First | 27/29 | 35 | 5.827 | 0 / 10440 | 0 / 4561 | 0 | 17.09 | 436.90 |
| Repeat | 29/29 | 68 | 5.519 | 0 / 10440 | 0 / 4561 | 0 | 17.86 | 436.90 |
| Quieter | 29/29 | 40 | 6.606 | 0 / 10440 | 0 / 4561 | 0 | 20.38 | 436.90 |

| View | First FPS | Repeat FPS | Quieter FPS | First p99 ms | Repeat p99 ms | Quieter p99 ms | Spans >5 ms in run order | Passed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Jet ski chase | 281.59 | 284.36 | 281.10 | 4.274 | 4.236 | 4.296 | 0 / 0 / 0 | All three |
| Beach walk | 253.46 | 248.57 | 252.66 | 4.398 | 4.412 | 4.410 | 1 / 0 / 0 | All three |
| Pier dive | 238.11 | 239.05 | 240.43 | 4.809 | 4.947 | 4.944 | 28 / 34 / 34 | All three |
| Surf run | 238.21 | 238.06 | 238.96 | 4.654 | 4.710 | 4.699 | 1 / 0 / 1 | All three |
| Golden hour | 346.29 | 348.01 | 355.40 | 3.098 | 2.954 | 2.957 | 0 / 0 / 0 | All three |
| Breakers | 256.02 | 247.20 | 256.69 | 4.067 | 3.930 | 3.929 | 2 / 0 / 0 | All three |
| Lagoon | 243.14 | 251.60 | 251.48 | 4.335 | 4.257 | 4.269 | 0 / 0 / 0 | All three |
| Surf rock | 251.45 | 251.60 | 238.28 | 3.963 | 3.982 | 3.974 | 0 / 0 / 0 | All three |
| Open ocean | 522.36 | 495.68 | 498.31 | 1.857 | 1.871 | 1.867 | 0 / 0 / 0 | All three |
| Aerial | 236.73 | 237.20 | 223.73 | 4.456 | 4.468 | 4.480 | 0 / 0 / 3 | All three |
| Flotsam | 256.80 | 256.82 | 240.59 | 3.922 | 3.929 | 3.911 | 0 / 0 / 0 | All three |
| Underwater | 248.46 | 247.70 | 240.86 | 4.279 | 4.329 | 4.146 | 0 / 0 / 0 | All three |
| Waterfall | 305.52 | 304.12 | 295.80 | 3.350 | 3.397 | 3.290 | 0 / 0 / 0 | All three |
| River | 291.88 | 284.06 | 278.08 | 3.488 | 3.671 | 3.446 | 0 / 0 / 0 | All three |
| Headwaters | 400.14 | 404.77 | 393.50 | 2.469 | 2.448 | 2.483 | 0 / 0 / 0 | All three |
| Gorge overlook | 311.26 | 309.30 | 298.67 | 3.294 | 3.311 | 3.240 | 0 / 0 / 0 | All three |
| East wall | 365.36 | 392.72 | 388.23 | 2.467 | 2.483 | 2.450 | 0 / 0 / 0 | All three |
| Pool edge | 77.91 | 332.99 | 318.87 | 3.106 | 3.142 | 3.095 | 1 / 0 / 0 | Last two |
| Above lip | 75.10 | 316.67 | 301.48 | 3.155 | 3.295 | 3.247 | 0 / 0 / 0 | Last two |
| Ravine | 398.65 | 403.82 | 388.21 | 2.448 | 2.479 | 2.459 | 0 / 0 / 0 | All three |
| River bank | 415.92 | 418.14 | 407.15 | 2.365 | 2.380 | 2.418 | 0 / 0 / 0 | All three |
| Dry strand | 243.31 | 241.02 | 233.52 | 4.387 | 4.431 | 4.417 | 0 / 0 / 0 | All three |
| Shoreline | 253.78 | 250.96 | 242.91 | 4.418 | 4.336 | 4.259 | 0 / 0 / 0 | All three |
| Boulder wash | 245.67 | 241.84 | 233.33 | 4.235 | 4.407 | 4.298 | 0 / 0 / 0 | All three |
| Wave impact | 215.71 | 212.04 | 204.28 | 4.778 | 4.979 | 4.844 | 2 / 34 / 2 | All three |
| Palm roots | 383.32 | 368.13 | 359.85 | 2.644 | 2.818 | 2.751 | 0 / 0 / 0 | All three |
| Diving stones | 424.61 | 422.66 | 407.65 | 2.355 | 2.376 | 2.363 | 0 / 0 / 0 | All three |
| Coral shelf | 296.38 | 301.65 | 289.30 | 3.352 | 3.410 | 3.350 | 0 / 0 / 0 | All three |
| Pier landing | 296.12 | 290.59 | 280.16 | 3.375 | 3.531 | 3.442 | 0 / 0 / 0 | All three |

See [GELATIN_ISSUES.md](GELATIN_ISSUES.md) for the remaining engine API requests.
