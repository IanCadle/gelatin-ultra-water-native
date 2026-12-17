// Conservative eight-sided footprints for vegetation. Shoreline radii are
// cross sections at water level and entirely omit rocks higher on the bank.
// Project the actual tilted mesh once. Each face lies within its vertices'
// extrema, including triangles that span a root without a vertex inside it.
export function rockClearance(base, models, meshes) {
  const bounds = [];
  for (let m = 0; m < models.length; m += 16) {
    const positions = meshes ? meshes[m / 16].positions : base;
    let west = Infinity, bottom = Infinity, south = Infinity, loSum = Infinity, loDiff = Infinity;
    let east = -Infinity, top = -Infinity, north = -Infinity, hiSum = -Infinity, hiDiff = -Infinity;
    for (let i = 0; i < positions.length; i += 3) {
      const a = positions[i], b = positions[i + 1], c = positions[i + 2];
      const x = models[m + 12] + a * models[m] + b * models[m + 4] + c * models[m + 8];
      const y = models[m + 13] + a * models[m + 1] + b * models[m + 5] + c * models[m + 9];
      const z = models[m + 14] + a * models[m + 2] + b * models[m + 6] + c * models[m + 10];
      west = Math.min(west, x); east = Math.max(east, x);
      bottom = Math.min(bottom, y); top = Math.max(top, y);
      south = Math.min(south, z); north = Math.max(north, z);
      loSum = Math.min(loSum, x + z); hiSum = Math.max(hiSum, x + z);
      loDiff = Math.min(loDiff, x - z); hiDiff = Math.max(hiDiff, x - z);
    }
    bounds.push({ west, east, bottom, top, south, north, loSum, hiSum, loDiff, hiDiff });
  }
  return ({ x, y, z }, radius, height, dx = 0, dz = 0) => {
    // Expand the full projected segment, so a leaning trunk cannot emerge
    // through a boulder even when its root and its crown are both clear.
    const west = Math.min(x, x + dx) - radius, east = Math.max(x, x + dx) + radius;
    const south = Math.min(z, z + dz) - radius, north = Math.max(z, z + dz) + radius;
    const r = radius * Math.SQRT2;
    for (const b of bounds) {
      if (east < b.west || west > b.east || south > b.north || north < b.south) continue;
      if (y - .05 > b.top || y + height < b.bottom) continue;
      if (x + z + Math.max(0, dx + dz) + r < b.loSum || x + z + Math.min(0, dx + dz) - r > b.hiSum) continue;
      if (x - z + Math.max(0, dx - dz) + r < b.loDiff || x - z + Math.min(0, dx - dz) - r > b.hiDiff) continue;
      return false;
    }
    return true;
  };
}
