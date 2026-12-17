// Count every placement of every highest-detail template exactly once.
// Index counts here are in indices, including for non-terrain scenery.
// Alternate index ranges for LODs, backface cuts and mirrors are excluded.
export function sceneCounts(terrain, valley = null) {
  const scene = (valley || terrain).scenery;
  const counts = {
    ground: (valley ? valley.tiles.reduce((n, tile) => n + tile.indexCount, 0) : terrain.terIndexCount) / 3,
    rocks: (valley ? valley.patches.length * terrain.rockLevels[0].count
      : terrain.rockPatches.reduce((n, patch) => n + patch.count * patch.range.count, 0)) / 3,
    plants: scene.groups.reduce((n, patch) => n + patch.count * patch.template.count, 0) / 3,
  };
  for (const key of ['pebbles', 'pier', 'reef', 'crags']) {
    if (scene[key]) counts[key] = scene[key].count / 3;
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (!Number.isSafeInteger(total) || total <= 0) throw new Error('Invalid source geometry totals');
  return { ...counts, total };
}

export function densityCount(base, factor, templateSize) {
  if (![base, factor, templateSize].every(n => Number.isSafeInteger(n) && n > 0)) {
    throw new Error('Invalid density comparison');
  }
  return Math.round(base * (factor - 1) / templateSize);
}
