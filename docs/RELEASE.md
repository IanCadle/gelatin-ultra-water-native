# Ultra Water 2.0.3 · Safari 26 & cross-browser WebGPU

This browser update fixes WebGPU startup across Safari 26 (macOS 26 Tahoe, iOS 26 and iPadOS 26) and includes the half-float rounding fix from PR #2.

- Fixed `"Fragment library could not be created"` in Safari 26 by passing only the statically referenced `COAST_MIRROR` override constant to the `fs_crown` and `fs_crown_single` fragment pipelines.
- Fixed Safari 18 (macOS 15 / iOS 18 / iPadOS 18, where WebGPU is disabled by default) hanging on `"Mounting WebGPU viewer… 8%"` so it now displays the WebGPU requirement message cleanly.
- Included the half-float rounding carry fix in `src/engine/mipgen.js` (#2).
- Verified live across Chrome, Edge, Firefox, Safari 26/27 (macOS, iPhone and iPad), and Android Chrome & Samsung Internet.

## Exploring the island

Open the [live HTTPS demo](https://iancadle.github.io/gelatin-ultra-water-native/) or download **Ultra-Water.html** and open it in a current WebGPU browser (Chrome, Edge, Firefox, Safari 26+, or Android Chrome / Samsung Internet). On Safari, use the HTTPS link or a local `localhost` server, as Safari does not expose `navigator.gpu` on `file://` URLs.

- Follow the drone from the surf to the pier in the opening three seconds. The continuous 6 minute 36 second flight passes 71 viewpoints across one island.
- Take over with **WASD** and the mouse. **Space** climbs, **Q** descends and **Shift** boosts. Press **J** to drive the jet ski or return to flight.
- Explore the tidal cave, highland waterfalls, reef fish, squid and seabirds. Look closely at wave crests, sand grains and foam bubbles.
- Press **M** or select **Sound** to hear the shoreline, moving water, birds and jet ski shift with the camera.

See the [benchmark methodology and build instructions](https://github.com/IanCadle/gelatin-ultra-water-native#measuring-performance). Startup time depends on the browser, system load and shader cache.

This is the browser release. Native executables and the large local promo videos are excluded.
