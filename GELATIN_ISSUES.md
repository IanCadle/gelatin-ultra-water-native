# Gelatin engine integration log

This log is for problems encountered while building and measuring the water demo. Add one entry per issue. Include the date, engine and demo revisions, environment, smallest reproduction, expected and observed behaviour, impact, workaround, test evidence and status. Distinguish application bugs from engine defects and feature requests. Update a previous entry when a fix is verified.

## E-03 · Meshlet surface shading for wet coastal rocks

**Integration request · 17 December 2026**

Run `node scripts/probe-meshlet-material.mjs` with Gelatin 1.7.3. The regular and forward meshlet shader paths both read all seven material channels in this probe, including the clearcoat normal, index of refraction and roughness. The probe checks shader data flow only.

The matched coastal tests in [README.md](README.md) still showed a darker boulder and less visible wet-film detail in the forward path. The demo keeps its custom coastal shader. A way to pair meshlet selection with the existing custom pass would let the demo reuse that shading while testing geometry reduction independently.

## G-01 · Custom passes are missing from the built-in GPU frame total

**Open · profiling coverage · 16 December 2026**  
Gelatin 1.5.0 at `0ce78ac`, demo base `cf1db07`, Windows, RTX 3060.

- In `src/gpu/renderer-ops.mjs` inspect `initTimestampProfilerOp` and `TS_SLOTS`. Enable viewer timestamp queries, register a custom pre-shadow FFT compute pass and a post-process composite, then record timestamps spanning the two alongside the engine counters.
- A frame total suitable for p99 analysis should cover both custom and built-in work and identify dropped samples. The built-in profiler sums selected named passes. It has no explicit slots for these two custom passes and skips resolution while its previous readback is mapping. This is a source-level coverage finding. No numerical discrepancy is inferred from it.
- This demo keeps a rolling three-slot timer for benchmarks and reports missing frames. Its start and end timestamps cover intervening engine work. Keep CPU encoding and completion throughput separate.
- An engine-level first-to-last span, sample frame IDs and a dropped-sample counter would let custom pass users rely on the same profiler.

## G-02 · Runtime MSAA changes require a private renderer method

**Open · API gap · 16 December 2026**  
Same engine and demo revisions as G-01.

- Mount a viewer with explicit 4× MSAA and custom render passes. Change the quality control to 1× while retaining the scene, then switch back. The public viewer exposes `getMsaaCount()`. The sample relies on `renderer._rebuildForMsaa()` and registers sample-count-specific custom pipelines again.
- A supported setter with an explicit pipeline invalidation contract would remove that dependency. The implementation currently resides in `src/gpu/renderer.mjs` and `rebuildForMsaaOp` in `renderer-ops.mjs`. This is an integration dependency, not evidence of an incorrect image.

## G-03 — Applications tracking completion request an extra queue promise

**Open · API request · 16 December 2026**  
Same revisions as G-01. Observed in source inspection.

- Run the custom frame graph with `force: true` and use `queue.onSubmittedWorkDone()` to bound outstanding frames. In `src/gpu/renderer.mjs`, Gelatin also requests queue completion to retire its internal frame count. The public render result is a boolean.
- The water timer and uncapped loop currently request a second completion promise for the same submission. This does not duplicate the submission. CPU impact is unmeasured. A public last-submission promise would allow sharing it. The demo now rejects a skipped frame during timing.

## E-01 — Headless Chrome terminates during Crashpad startup

**Workaround verified · 16 December 2026**  
Windows, Node 22.16.0, Gelatin `0ce78ac`, base `2f303ac`, GeForce RTX 3060, driver 610.88.

- Running `npm run verify:gpu -- --quick` from the restricted workspace failed in Chrome's Crashpad startup with `TransactNamedPipe ... 0x6D`. The process exited before navigation.
- Launching `Review-Water.cmd` once from the desktop gives Gelatin's test browser a normal Windows session. It serves the packaged page over loopback and captures the page's own output. The editor only needs the workspace. Each run records its HTML digest, images, validation diagnostics and separate throughput report.
- The first complete run (`e4d2e8715f`) produced 18 native WebGPU images and 12 quick measurements, with no failed readbacks. The original process restriction remains. The review script now waits up to two minutes for other Gelatin tests to release the GPU mutex.
- A quick run cannot establish sustained performance. It does not cover either full dive sequence, every throttle change or the continuous performance suite.

## E-02 — The linked engine changed between runs

**Recorded · 16 December 2026**  
Same Windows host as E-01. The npm dependency is a directory link to the sibling engine checkout.

- The initial page recorded engine `0ce78ac`. The later page with SHA-256 prefix `010d5c05e3` recorded `85d2c9c`. A different Gelatin job also held the GPU mutex during one launch. Discard that failed launch and avoid attributing the difference between versions to a specific optimization.
- The later page reported the WASM backend and nine meshlet levels. Both the WASM and JavaScript tests check winding, closed surfaces, offsets and hysteresis. The full test suite validates shader layouts. Vite reports a Node compression import in the optional streaming module during bundling. Streaming is unused here and the actual standalone WebGPU run reported no browser errors.
- Preserve the engine revision, packaged digest and adapter with future measurements. The engine timing snapshot is asynchronous and cannot be added to the custom timer as if it belonged to the same frame.

## A-06 — Custom pass allocations are outside the default memory estimate

**Resolved in demo · 17 December 2026**  
Gelatin `e24cc4f`, Ultra Water package `40a755cb58`, Windows, RTX 3060.

- Ultra Water creates textures and buffers through the device. The default renderer estimate omitted custom passes. Gelatin added a device ledger in `d02507f`. The viewer now enables `trackVram` and the reviewer reads `getTelemetry().vramLedger`. Its total includes tracked engine resources. Adding the ordinary renderer estimate would double-count them.
- Reproduce with `?memoryCheck&desktop` or `?memoryCheck&mobile`. The reviewer also samples after the timed suite. Exceeding the 512 MiB desktop or 256 MiB mobile peak limit, missing telemetry or any live byte difference from a warmed baseline fails review.
- The native desktop check at 1920 × 1080 and 4× MSAA measured 426.653 MiB live and 426.654 MiB peak. The mobile profile on the desktop GPU at 768 × 432 and 1× MSAA measured 180.074 MiB live and 181.064 MiB peak. Both returned the same live byte count after each of 28 scene switches and 16 colour changes. The mobile result exercises the settings on Windows. Phone hardware remains untested.
- The desktop sun and floating-object shadows reserve 64 and 4 MiB. Mobile drops the sun shadow to 16 MiB. Both profiles allocate the 64 MiB mipmapped sky and the 3.375 MiB RGBA8 cloud volume. Mobile disables bloom drawing but still creates the pyramid. The reflection and underwater buffers are sized even in shots which skip those passes.
- Check the first frame and a resize separately. At 1920 × 1080 the six active Gelatin HDR and depth targets use 142.38 MiB at 4× MSAA. The initial swap-format MSAA target can add 31.64 MiB until targets are rebuilt. Descriptor sizes do not report physical device residency, driver overhead or pending GPU releases.

## A-05 — Beach walk crests folded at the edge of a rock

**Reproduced and mitigated in the demo**  
Water revision `9569bde` on the Beach walk route. Watch the incoming crest between the two close stacks, particularly when the nearest face changes. Individual mesh vertices could snap past their neighbours as they were projected back out of the rocks.

- Keep the mesh section sharp for distance and filter the contact normals without amplifying vectors that cancel. Fade horizontal displacement over the final five metres, with a small tangential component at the edge. Precompute the wave's detour around solid cells and sample the delay when evaluating the breaker. Foam and spray follow the corrected contact. The problem was in the displacement shader, so this change adds no rigid-body solver.
- Run `node --test test/contact-motion.test.mjs` to compare signed areas on the seeded Beach walk field. At 20 cm spacing over 16 incident phases, 1,761 of 80,784 forward triangles inverted under the previous projection. None inverted in the revised model. The CPU comparison isolates the primary swell. It omits FFT chop, secondary waves, noise, wakes, variable mesh spacing and half-float rounding.
- Check Beach walk and Surf rock in motion after changes to the field, sea level or swell direction. The solver assumes fixed rocks and a mean waterline. A moving obstacle or a different swell bearing would require an updated travel field.

## A-04 — Multiple review windows could compete for the same output

**Guard added · 16 December 2026**  
Windows, Node 22.16.0, Gelatin `85d2c9c`. Launching the reviewer twice could send a second server to an alternate port while both processes still wrote the same latest report. The engine GPU lock protects measurements, but releases between builds.

- A separate Gelatin lock in the project's review directory now lasts for the watcher's lifetime. A duplicate launch reports the existing review and exits. The queue remains available during a run. A regression test checks both contention and restart after release.
- The in-app browser connected directly to the loopback page, rendered Jet ski chase and switched to Surf rock. The in-app readout was 60 FPS. The separate uncapped suite measures completed frame throughput. Opening the live page during that suite can compete for GPU time.

## A-03 — Waves crossed the nearshore boulders

**Improved in demo · 16 December 2026**  
Same host as E-01, verified with engine `85d2c9c` on top of water revision `2f303ac`. In Surf rock a crest could continue through the stack and appear in calm water behind it. In Beach walk, foam and the edge of the wet sand could separate.

- The offshore travel field has 3.52 m texels. The circular dome used for shelter differs from the actual section of the tilted mesh. Relying on it for close contact produced a visible gap.
- Two 25 cm fields now use the deformed rock sections at mean sea level. They supply normals, signed distance and shelter to the surface, spray, hull probes and immersion calculations. Uprush, wet sand and the foam history share one phase profile.
- Tests check the signed field against independent ray hits, overlapping meshes, lee orientation and the closed meshlet levels. Review the incoming wave in Surf rock, then track the exposed edge on Beach walk. The field is a shallow-water approximation. The waterline section is static and shelter assumes the preset swell bearings.

## A-01 — Reflection resizes retained mip dimension buffers

**Resolved in demo · 16 December 2026**  
Same revisions as G-01.

- Change the render resolution or planar reflection scale repeatedly. The demo mip generator kept six small dimension buffers per full-size rebuild until disposal.
- The shader now reads the storage view's dimensions. Resizing drops the old view references, plan and pending state. The resize regression test covers five target sizes with no new dimension buffers. This was in the application mip generator.

## A-02 — Failed water readbacks could retain frame metadata

**Resolved in demo · 16 December 2026**  
Same revisions as G-01.

- Simulate a failed GPU mapping or a rejected mapped range after an encoded copy. Metadata for that sequence could remain until the next successful read. Repeated failures could accumulate.
- The demo now retires the failed sequence and reports map failures separately from full-ring skips. Tests with Gelatin's readback ring cover failure, recovery, out-of-order completion, shot resets and disposal.
