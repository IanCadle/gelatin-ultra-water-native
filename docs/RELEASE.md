# Ultra Water 2.0.1 · Smoother startup

This browser update addresses the burst of CPU use when the island first loads.

- Ocean and terrain shaders now share a queue of up to six concurrent compilation jobs. The limit scales down with the number of logical processors available to the browser.
- A background worker builds the coast, valley and cliffs. The remaining scene work gives the browser regular opportunities to handle input and paint. Browsers that block workers use the same geometry generators in smaller batches.
- The loading screen shows completed shader jobs. The update preserves scene geometry, rendering settings, audio and controls.

## Exploring the island

Open **Ultra-Water.html** in a current WebGPU browser. The download includes the island, engine, materials, sound and notices. Allow a little time for the initial build, then press **M** to hear the island. Adjust the volume just below **Sound**.

- Follow the drone from the surf to the pier in the opening three seconds. The continuous 6 minute 36 second flight passes 71 viewpoints across one island.
- Take over with **WASD** and the mouse. **Space** climbs, **Q** descends and **Shift** boosts. Press **J** to drive the jet ski or return to flight.
- Explore the tidal cave, highland waterfalls, reef fish, squid and seabirds. Look closely at wave crests, sand grains and foam bubbles.
- Hear the shoreline, moving water, birds and jet ski shift with the camera. The underwater mix changes as the lens crosses the surface.

See the [benchmark methodology and build instructions](https://github.com/IanCadle/gelatin-ultra-water-native#measuring-performance). Startup time depends on the browser, system load and shader cache.

This is the browser release. Native executables and the large local promo videos are excluded.
