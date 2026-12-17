// Only the standalone review build enables these extra readbacks. Capture
// every shot endpoint too, even if a review uses a different frame list.
export function replaySample(view, frame) {
  if (view === 'Falls sweep') return frame % 5 === 0 || Math.abs(frame - 60) <= 4 || Math.abs(frame - 210) <= 4;
  if (view === 'Pier dive') {
    // A waterline gap can open and close between the named stills. Inspect
    // both submersions, the slow resurfacing and the post-dive lens.
    return frame % 12 === 0 || (frame >= 240 && frame <= 264) ||
      (frame >= 420 && frame <= 468) || Math.abs(frame - 534) <= 4 ||
      (frame >= 620 && frame <= 670 && frame % 3 === 0) ||
      (frame >= 860 && frame <= 972 && frame % 3 === 0);
  }
  if (view === 'Jet ski chase' || view === 'Beach walk' || view === 'Surf run' || view === 'Surf rock') {
    return frame % 12 === 0;
  }
  return frame === 30;
}

// This is a deterministic image check, separate from real-time pacing.
// At 24 steps/s even the shortest shot has time to prepare all 128 bands.
export async function compareTourCuts(canvas, tour, { renderFrame, view, copies, synchronized, restart, fence }) {
  const { width, height } = canvas;
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  const read = () => {
    ctx.drawImage(canvas, 0, 0);
    return ctx.getImageData(0, 0, width, height).data;
  };
  const results = [];
  for (let i = 0; i < tour.length; i++) {
    const [current, seconds] = tour[i], next = tour[(i + 1) % tour.length][0];
    const before = copies();
    let frames = 0, staged;
    while (view() === current && frames < Math.ceil(seconds * 24) + 2) {
      frames++;
      const water = renderFrame(1 / 24);
      if (view() === next) staged = read();
      await water;
      // Inland frames have no map to wait for. Bound their queue too.
      if (frames % 3 === 0) await fence();
    }
    if (!staged || !synchronized() || copies() !== before + 1) {
      throw new Error('Incomplete or desynchronised tour cut to ' + next);
    }
    restart(next);
    const water = renderFrame(0);
    const direct = read();
    await water;
    if (copies() !== before + 1 || !synchronized()) throw new Error('Invalid reference bake for ' + next);
    let changed = 0, peak = 0;
    for (let j = 0; j < direct.length; j += 4) {
      const delta = Math.max(Math.abs(staged[j] - direct[j]), Math.abs(staged[j + 1] - direct[j + 1]),
        Math.abs(staged[j + 2] - direct[j + 2]), Math.abs(staged[j + 3] - direct[j + 3]));
      if (delta) changed++;
      peak = Math.max(peak, delta);
    }
    results.push({ view: next, frames, changed, peak });
  }
  return results;
}

// Copy the presented image before yielding to the browser. The GPU canvas
// can be cleared before a readback fence or an animation callback resolves.
export function createReplaySampler(canvas) {
  const { width, height } = canvas;
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  // Let reviewers inspect the motion between the full-size PNGs. The hash
  // below is always taken at native resolution before any JPEG conversion.
  const preview = document.createElement('canvas');
  preview.width = 384;
  preview.height = Math.round(height * preview.width / width);
  const small = preview.getContext('2d', { alpha: false });
  small.imageSmoothingQuality = 'high';
  return async frame => {
    if (canvas.width !== width || canvas.height !== height) throw new Error('Canvas resized during replay');
    ctx.drawImage(canvas, 0, 0);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', pixels));
    small.drawImage(ctx.canvas, 0, 0, preview.width, preview.height);
    return { frame, sha256: Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(''),
      preview: preview.toDataURL('image/jpeg', 0.85) };
  };
}
