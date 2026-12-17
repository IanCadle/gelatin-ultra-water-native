# Ultra Water • A tropical coast at 200–300 FPS

**Engineering plan · 16 December 2026**  
[Reference film](https://x.com/dangreenheck/status/2130957856774013216/video/1) · [Water source at db057c7](https://github.com/IanCadle/gelatin-ultra-water-native/tree/db057c7a10c4c90fb8a614e7e3185ddd03fe1a02) · [Recorded benchmark](https://github.com/IanCadle/gelatin-ultra-water-native/blob/db057c7a10c4c90fb8a614e7e3185ddd03fe1a02/README.md)

## Agreed finishing order · 17 December 2026

1. **Finish the integrations and freeze features.** Finish the current amendments. Verify Gelatin's standalone lighting include and test independent GPU meshlet selections for the main camera, mirror and sun. Keep the approved material, shadows and silhouettes. Record any remaining engine blockers in `GELATIN_ISSUES.md`.
2. **Inspect every scene.** Three independent reviewers cover the coast, the open sea and underwater scenes, and the inland river and falls. Review the 15 regular scenes and 21 inspection views. Check movement, reverse pans and changes of water level alongside stills. Log the camera, time, location in the image and visible symptom for each finding.
3. **Polish only.** One or two people fix the confirmed findings. The original reviewer checks each fix at the reported angle, from an adjacent angle and in motion. Keep a reference build and its matched captures after visual sign-off.
4. **Optimise without changing the picture.** Measure one change at a time against that reference. Keep the same resolution, antialiasing, reflections, lighting, geometry and simulation. Check each scene's throughput, frame-time spikes and display pacing separately. Keep only repeatable improvements.
5. **Replay before sign-off.** Repeat the same camera moves with the same simulation clock and quality settings. Compare matching frames against the approved pre-optimisation build. Recheck the waterfall crossing in both directions, Beach walk silhouettes, Surf rock refraction, the jet ski wake and Pier dive waterline. Investigate changed pixels and any new flicker, shape changes or hitches. Revert a speedup if it loses visual detail. Report the slowest view, worst frame, missed samples and any exceptions with the build identifier.

## Decision

**17 December 2026**. Prioritise photographic detail while keeping the most demanding scenes at 200 completed FPS or better. Retain 250 FPS as the stretch goal. Check both rates separately at native 1080p with 4× MSAA and half-resolution reflections. For each scene report the slowest run, worst GPU p99, frame counts over 5 ms and 4 ms, and absolute worst GPU time. The earlier budgets below record the initial planning assumptions.

Keep Gelatin WebGPU, the four 256² FFT cascades, the existing shore wave model and the single queue submission. Build a short playable stretch of beach and a powered boat. Spend the first engineering effort on contact between waves, rocks, wet sand and hulls. A bigger FFT would still leave the same beach obstacles and the same lack of a continuous propeller trail.

Use the local RTX 3060 at native 1920 × 1080, desktop 4× MSAA and half-resolution planar reflections as the first acceptance machine. Count every existing preset plus the new camera paths. Aim for a **5.00 ms ceiling at p99** for the 200 FPS throughput tier and **4.00 ms median** for 250 FPS. Check **3.33 ms** separately for a 300 FPS tier. These are proposed thresholds, with no measured guarantee for the new visuals. Never average away a failing scene.

## What to match

The timestamps are approximate observations from the X player. Use the visual cues as targets. The implementation below is a proposal for Gelatin.

| Film | What matters in motion | Build and review |
|---|---|---|
| 0–10 s | Sideways view along a curving beach. Dark pool under the palms, translucent teal in sunlight, hazy horizon behind the rock. | Track 1.6–2 m above the beach. Match field of view and lighting first. Keep the seabed legible in the shallows and let it fall away into deeper water. |
| 10–22 s | A curling band of white water crosses floating crates and barrels near the pier. Small patches linger after the front passes. | Put the existing buoyant props on a breaker path. The crest, lift, spray and foam source should arrive together. |
| 22–32 s | Broken foam wraps rock clusters. Water recedes through gaps over reflective sand. | Track parallel to the beach. Check the upstream face, sheltered side and drainage channels across three wave cycles. |
| 35–45 s | Brief dive into blue-green water, then droplets as the camera emerges by the dock. | Cross both ways at slow and fast speeds. Look for a double horizon, whole-screen colour pops, repeated droplet triggers and dry gaps around piles. |
| 48–82 s | A powered boat pitches on swells. Bow spray and a widening, broken white trail sit against clustered sun glints. | Run a chase camera, a side view, a turn and a throttle cut. Old foam should keep drifting where the boat was. The spray should stop before the trail fades. |

## Budget by scene

The repository reports 48-frame, GPU-fenced batch averages on an RTX 3060. The FPS values below come from that report. Margins use rounded frame times. A negative margin is the minimum saving required before adding any work. These are planning numbers, **not p99 measurements**.

| Scene | Recorded ms | FPS | Margin to 200 FPS | Margin to 250 FPS | Margin to 300 FPS |
|---|---:|---:|---:|---:|---:|
| Surf rock | 4.06 | 246 | +0.94 | −0.06 | −0.73 |
| Flotsam | 3.89 | 257 | +1.11 | +0.11 | −0.56 |
| Lagoon | 3.72 | 269 | +1.28 | +0.28 | −0.39 |
| Breakers | 3.58 | 279 | +1.42 | +0.42 | −0.25 |
| Aerial | 3.35 | 298 | +1.65 | +0.65 | −0.02 |
| Underwater | 3.33 | 301 | +1.67 | +0.67 | +0.00 |
| Golden hour | 3.32 | 301 | +1.68 | +0.68 | +0.01 |
| Open ocean | 2.31 | 433 | +2.69 | +1.69 | +1.02 |

On Surf rock, limit the first experiment to **+0.40 ms** on the same batch test. Allocate 0.15 ms to contact and foam history, 0.15 ms to scenery including reflection costs, and 0.10 ms to shading and spray. That would give 4.46 ms, leaving 0.54 ms to investigate variance. These are spending limits, not predicted costs. To reach 250 or 300 FPS with that full change would require recovering about 0.46 or 1.13 ms respectively. Measure the combined boat and shore route independently.

## Delivery sequence

### 1 · Establish reliable numbers and repeatable shots

- Record both Git SHAs. The water checkout is clean at db057c7. Its README references Gelatin c7294f8. The sibling engine currently reads 67aa262 and the package uses a local file dependency. Build and measure the unchanged pair before changing shaders. Keep any engine upgrade as its own comparison.
- In **src/main.js** keep runBenchmark for historical comparisons. Its synchronous loop waits for queue completion after a batch. During that loop, pending mapAsync callbacks cannot update buoyancy each frame. The result cannot establish live interaction speed. **src/engine/gpuTimer.js** uses performance.now(). Relabel the returned gpu sum as CPU encoding time.
- On the newer engine, enable timestampQueries in profiling builds where supported. The engine's built-in list covers selected passes. Instrument missing custom passes with their own timestamp pairs and asynchronous resolution. Check coverage against the full frame. Use controlled feature toggles to separate dispatches inside a fused pass. Avoid per-frame blocking waits.
- Add deterministic camera tracks, a fixed simulation clock and seeded yaw for props. Reset bodies, impact history, pending query tags, exposure, droplets and any new history fields between shots. Test a second continuous run without resets. Prewarm all shader variants. Show view name, actual canvas size, GPU, driver, sample count, reflection scale and both SHAs in the result.
- Record 3 runs of 2,000 live frames per view after 300 warm-up frames. Use a bounded queue with at most three outstanding frames and yield to the event loop. Report per-frame GPU span where supported, CPU encode time, uncapped submission intervals, completed throughput and displayed frame intervals separately. Report p50, p95, p99 and worst frame for each timing stream. Track missed readbacks and query age. A display refresh cap can limit presented FPS. When timestamp queries are unavailable, flag GPU percentiles as unknown.
- Use interleaved baseline, candidate, candidate, baseline runs. Measure cold boot, sun changes, first use and view switches separately. Capture image sequences outside timing runs. Keep the normal rendering path free of profiler overhead.

### 2 · Make the beach believable before increasing simulation cost

**src/main.js, src/scene/terrain.js, src/scene/sky.js, src/water/OceanSurface.js**

Create a new coastal shot alongside the eight originals. The existing Lagoon, Surf rock and Breakers eyes are at 16, 14 and 10 m. Lower the new camera to beach height and aim along the swash line. Use the built-in tropical preset as a starting point. Freeze exposure while tuning. Adjust sand reflectance, absorption, scattering and reflected sky in that order. Calibrate colour in sun and shadow with the same settings. Preserve the current slope variance and GGX sun response. Review highlights during a pan for single-pixel flashing.

Dress a single cove with irregular rock clusters, a pier, palms, dune grass, a few floating crates and a recognisable workboat silhouette. Instance and cull props, bake static shadows and use simplified silhouettes in reflections. Include their bounds in the existing reflection test. Improve cloud forms in the sky bake and reuse that radiance for reflections and ambient light. Keep full-resolution cloud marching out of the water shader.

**Review gate** • Compare three captures of the same path with the original scene, new framing and lighting, and finally new geometry. Judge them at normal playback speed. Stop tuning the ocean if the missing cue is a shore shadow or a scale reference.

### 3 · Give small obstacles local detail and foam a memory

**src/water/shoreMap.js, src/scene/terrain.js, src/water/waterWgsl.js, src/water/OceanSurface.js, src/water/Spray.js**

The global 1,800 m bake uses 512 samples across, or 3.516 m per texel. The obstacle callback in main.js models one 8.5 m radius dome. Terrain has separate rock maps for swash and spray already uses shoreRocks. In bakeShoreMapCpu the land/sea masks use island height while obstacle height feeds travel and shelter. Keep a beach distance field and a distinct obstacle contact field. Treating every rock as a beach would create artificial run-up rings.

1. Extract shared shoreline rock and pile footprints before baking. Keep the global eikonal travel field for incoming phase. Bake a separate **64 m × 64 m, 256²** detail tile at the cove, giving 25 cm per texel. Store local bed height, signed obstacle distance and shelter. Use analytic circles for thinner piles. Start with one fixed tile and blend at its boundary. Add streamed tiles only after the shot passes.
2. Drive foam birth from compression, breaking strength, obstacle-facing flow and shallow depth. Advect and decay a compact ping-pong field at a proposed fixed 60 Hz. Sample in world space, interpolate between updates and use elapsed time for decay. Clip flow through solid cells. Use a fast bright phase and a slower broken residual. Reuse existing erosion textures and lighting. OceanSim already carries FFT turbulence between frames. Leave that mechanism intact.
3. Derive wet-sand recession from recent maximum run-up and a slower drying curve. Feed the same breaking event to spray, foam and wetness. Gate work to visible coastal regions and cap spray overdraw. Preallocate textures and bind groups. Test tile seams and camera cuts.
4. If crest direction still ignores channels, test a **local residual** shallow-water solver with incoming FFT/shore boundary forcing, obstacle walls, a damped edge and a stable time step based on depth and grid spacing. Blend only the correction into the base wave. Use the same displacement in WaterQuery and the surface. Require a visible win over the cheaper version before adoption.

**Local CPU check** • Running the repository's 512² bake with its actual island and hero-rock function took 221.9, 227.7 and 211.2 ms in three warm Node runs. With the dome removed, the base data array was identical, while travel and surf arrays changed. This measures CPU preprocessing only. Prebake static fields or use a worker. Never rebuild that map in the frame loop.

### 4 · Build the powered boat and its trail

**src/scene/floaters.js, src/scene/floaterMeshes.js, src/water/WaterQuery.js, src/water/Spray.js, src/main.js**

The current boat is a passive buoyant body. Its impact events are capped at eight and triggered by downward water entry. Add a scripted throttle and rudder run before adding player controls. Use existing buoyancy sample points and relative water speed to drive bow lift, side spray and stern turbulence. Reserve the impact rings for individual splashes.

Emit a bounded series of hull segments into a moving, world-aligned wake tile. Start with 256² over 64 m. Stamp between previous and current poses to avoid gaps. Add divergent shoulder waves, broken prop wash and short-lived spray on hard impacts. Shift history in integer texels, clear newly exposed strips and fade borders. Avoid a per-pixel loop over every vessel. First test foam and normals, then add actual local displacement if the side silhouette needs it. Keep physics and visible height consistent and avoid a boat reacting excessively to its own source. Turn this work off when no wake is active.

**Review gate** • At rest there is no continuous white jet. During a turn the trail curves through past positions. After a throttle cut the trail thins without rotating with the hull. Stress the boat beside the pier with the original Flotsam population.

### 5 · Finish the dive and recover the measured costs

**src/water/UnderwaterPass.js, src/engine/PostFX.js, src/engine/PlanarReflection.js, src/water/Caustics.js**

- Cross the surface repeatedly. Synchronise the camera water query, per-pixel interface, exposure and existing five-second droplet decay. Use hysteresis for the emergence event if repeated crossings cause flicker. Check caustics and marine particles in shallow and deep water.
- Profile Surf rock and Flotsam first. Compare reflection proxy geometry, culling by reflected bounds and a tighter visible receiver test for caustics. Preserve moving hull reflections and near-shore caustics. If bloom dominates, test smaller far levels or fewer taps while preserving the sun streak. If spray dominates, reduce off-screen and overlapping particles first.
- With the camera offshore, skip local updates when no active region is visible or needed by simulation. Keep Open ocean within 3% of its remeasured baseline. Check that profiling is off, submission count remains one and there are no steady-state GPU allocations.
- If 300 FPS still fails at fixed quality, publish the measured limit. Test a separately named speed preset with explicit changes to reflection scale, sample count or internal resolution. Always show actual render dimensions. Do not count scaled rendering as native 1080p.

## Release checklist

- [ ] Original eight presets plus beach walk, pier dive, boat chase and combined boat-in-surf route pass individually. Include a camera pan, rapid turn, start/stop and a route across tile boundaries.
- [ ] All eight current Node tests still pass. Add tests for obstacle distance, shoreline phase continuity, frame-rate-independent foam decay, wake reprojection, stale query rejection and waterline hysteresis. Validate WGSL and binding layouts on a baseline WebGPU device.
- [ ] Keep the legacy path for image regression. Review the new path against approved native footage with matched camera tracks. Pixel similarity to a compressed video of different scenery is not a useful acceptance metric.
- [ ] Each route averages at least 200 completed frames/s uncapped and meets the 5 ms p99 GPU target where measurable. Flag CPU stalls and delivery gaps separately. Document any unverified metric and list exactly which routes pass 250 and 300 FPS.
- [ ] No WebGPU errors, uncontrolled readback backlog, new per-frame resource creation or hidden quality changes.

**Evidence limits** • I sampled the original film in the X player, inspected the local source and ran the CPU tests and shore bake. All eight existing tests passed. The in-app browser timed out on the local server and blocked the offline file preview. The GPU figures are from the repository, and the proposed changes have not been benchmarked. The recorded comparison is with the earlier Ultra Water WebGL2 implementation. It does not establish a speed ratio against the Water Pro v4 film.
