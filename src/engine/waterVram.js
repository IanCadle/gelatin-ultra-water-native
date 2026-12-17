// Gelatin reports descriptor bytes. The ledger does not include driver-side
// padding, compositor/swapchain memory or implementation-specific caches.
export const WATER_LIMIT_MIB = Object.freeze({ desktop: 512, mobile: 256 });
const MIB = 1024 * 1024;
const rounds = 2;

function readLedger(viewer) {
  const ledger = viewer.getTelemetry().vramLedger;
  if (!ledger) throw new Error('Missing Gelatin VRAM ledger. Use a Gelatin build supporting trackVram.');
  return ledger;
}

// Run outside the timing window and retire the GPU work before each sample.
// Warm the complete view set even for a benchmark of a single camera. Bind
// group caches, the valley and query rings must have reached steady state.
export async function measureWaterVram({ viewer, profile, views, render, restore, presets = [] }) {
  const checks = [], presetChecks = [];
  let baselineBytes;
  try {
    for (const view of views) await render(view);
    for (const preset of presets) await render(restore, preset);
    baselineBytes = readLedger(viewer).liveBytes;
    for (let cycle = 0; cycle < rounds; cycle++) {
      for (const view of views) {
        await render(view);
        const { liveBytes, peakBytes } = readLedger(viewer);
        checks.push({ view, liveBytes, peakBytes });
      }
      for (const preset of presets) {
        await render(restore, preset);
        const { liveBytes, peakBytes } = readLedger(viewer);
        presetChecks.push({ view: preset, liveBytes, peakBytes });
      }
    }
  } finally {
    await render(restore);
  }
  const ledger = readLedger(viewer);
  return { profile, limitMiB: WATER_LIMIT_MIB[profile], baselineBytes, checks, presets, presetChecks, ...ledger };
}

export function assertWaterVram(vram, views) {
  const limit = WATER_LIMIT_MIB[vram?.profile];
  if (!Number.isFinite(limit) || !Array.isArray(vram.byLabel) || !vram.byLabel.length ||
      !Number.isFinite(vram.liveMB) || !Number.isFinite(vram.peakMB) ||
      !Number.isSafeInteger(vram.baselineBytes) || vram.baselineBytes <= 0) {
    throw new Error('Missing or invalid Gelatin VRAM ledger');
  }
  const { checks, baselineBytes } = vram;
  if (!Array.isArray(checks)) throw new Error('Missing VRAM scene-switch checks');
  const order = views ?? checks.slice(0, checks.length / rounds).map(c => c.view);
  if (!order.length || checks.length !== order.length * rounds || new Set(order).size !== order.length ||
      checks.some((c, i) => !c.view || c.view !== order[i % order.length])) {
    throw new Error('Incomplete VRAM scene-switch checks');
  }
  const { presets = [], presetChecks = [] } = vram;
  if (presetChecks.length !== presets.length * rounds ||
      presetChecks.some((c, i) => !c.view || c.view !== presets[i % presets.length])) {
    throw new Error('Incomplete VRAM preset checks');
  }
  for (const { view = 'restored scene', liveBytes, peakBytes } of [...checks, ...presetChecks, vram]) {
    if (!Number.isSafeInteger(peakBytes) || !Number.isSafeInteger(liveBytes) || peakBytes < liveBytes || liveBytes <= 0)
      throw new Error('Invalid VRAM byte count at ' + view);
    if (peakBytes > limit * MIB)
      throw new Error('VRAM peak ' + (peakBytes / MIB).toFixed(3) + ' MiB exceeds ' + limit + ' MiB at ' + view);
    if (liveBytes !== baselineBytes)
      throw new Error('VRAM growth check failed at ' + view + ' (' + (liveBytes - baselineBytes) + ' bytes from warm baseline)');
  }
}
