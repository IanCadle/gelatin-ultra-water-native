// The public menu, keyboard navigation and automatic tour share this order.
// Allow at least six seconds for the next sky to finish baking at 24 Hz.
export const releaseTour = [
  ['Beach walk', 9], ['Breakers', 6], ['Lagoon', 7], ['Underwater', 7],
  ['River', 7], ['Waterfall', 7], ['Headwaters', 7], ['Aerial', 6],
  ['Jet ski chase', 10], ['Surf run', 9], ['Pier dive', 10], ['Flotsam', 6],
  ['Surf rock', 6], ['Open ocean', 6], ['Golden hour', 6],
];

export const releaseScenes = releaseTour.map(([name]) => name);

// Keep the last scene running when the public tour finishes. The offline
// cut and endurance tests also exercise the transition back to the start.
export function nextTourIndex(index, repeat = false) {
  if (index + 1 < releaseTour.length) return index + 1;
  return repeat ? 0 : null;
}

