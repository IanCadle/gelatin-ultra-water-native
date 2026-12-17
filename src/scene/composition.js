import { LIP_LEVEL } from './headwaters.js';

// At the normal 50° vertical field of view, keep the pool and both steps
// in frame. On narrow screens move towards the channel centreline so the
// upstream bend stays visible. The interactive presets use the midpoint.
export function composeView(name, aspect = 16 / 9, progress = .5) {
  const narrow = Math.min(1, Math.max(0, (1 - aspect) / .55));
  const t = Math.min(1, Math.max(0, progress)) - .5;
  switch (name) {
    case 'River':
      // Look down over the partly submerged boulders into the long bend.
      return {
        eye: [-3.15 + 1.9 * narrow + .95 * t, 7.45 + .3 * narrow - .75 * t, 73.75 + .4 * narrow - 4.4 * t],
        target: [1.65 - 1.05 * narrow + .58 * t, 0, 54.5 - 3.9 * t],
      };
    case 'Waterfall':
      // A shallow arc broadside to the curtain, just under the sill.
      return {
        eye: [8.8 - 1.3 * narrow - 3.6 * t, LIP_LEVEL - .75 + .4 * narrow - 1.2 * t, 28.6 + 1.4 * narrow - 2 * t],
        target: [-.17 + .32 * narrow, 7.85, 0],
      };
    case 'Headwaters':
      // Follow the upper pools diagonally, keeping the main lip in front.
      return {
        eye: [-15.1 + 9 * narrow + 2.1 * t, 29.4 + 4.6 * narrow - 2.1 * t, 15.4 + 5.6 * narrow - 1.9 * t],
        target: [1.2 - .7 * narrow, 17.95 + .65 * narrow + .6 * t, -6 - 1.25 * t],
      };
    default:
      return null;
  }
}
