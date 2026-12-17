// Static transforms for the weathered unit basalt from buildRockGeometry.
// Sample a single stream in world space. Changing the trial size can only
// append to the field, never move a stone from a smaller run.
export function coastOutcrops(terrain, count) {
  if (!Number.isSafeInteger(count) || count < 0) throw new RangeError('Invalid basalt count');
  if (!count) return [];
  const { heightAt, _modelData: models, rockCount, floaterBaseSlot } = terrain;
  const stones = [], cells = new Map();
  let seed = 0x45ca31;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);

  // Index each footprint in all cells it touches. Allow some interlocking
  // within the new talus, but leave the original rocks and trunks clear.
  function reserve(x, z, r, fixed) {
    const item = { x, z, r, fixed };
    for (let j = Math.floor((z - r) / 8); j <= (z + r) / 8; j++) {
      for (let i = Math.floor((x - r) / 8); i <= (x + r) / 8; i++) {
        const key = j * 1024 + i;
        if (!cells.has(key)) cells.set(key, []);
        cells.get(key).push(item);
      }
    }
  }
  // TerrainSystem packs [identity, rocks, settled groves, floaters].
  const firstScrub = terrain.scenery?.groups.find(g => g.template.baseVertex !== 0)?.first ?? floaterBaseSlot;
  for (let slot = 1; slot < floaterBaseSlot; slot++) {
    const k = slot * 16;
    const span = i => Math.hypot(models[k + i], models[k + i + 1], models[k + i + 2]);
    const r = slot <= rockCount ? 1.6 * Math.max(span(0), span(4), span(8))
      : .25 + (slot < firstScrub ? 2.55 : .9) * span(0); // palm lean or scrub roots
    reserve(models[k + 12], models[k + 14], r, true);
  }

  function clear(x, z, r) {
    const reach = 1.5 * r;
    // Preserve the pier, the dune path and the cove contact field.
    if (Math.abs(x) < 54 + reach && z + reach > 112) return false;
    for (let j = Math.floor((z - reach) / 8); j <= (z + reach) / 8; j++) {
      for (let i = Math.floor((x - reach) / 8); i <= (x + reach) / 8; i++) {
        const bucket = cells.get(j * 1024 + i);
        if (!bucket) continue;
        for (const b of bucket) {
          const gap = b.r + (b.fixed ? reach : .76 * r);
          if ((x - b.x) ** 2 + (z - b.z) ** 2 < gap * gap) return false;
        }
      }
    }
    return true;
  }

  function place(x, z, radius, yaw) {
    const h = heightAt(x, z);
    if (h < 2.05 + 1.6 * radius || !clear(x, z, radius)) return false;
    const sy = Math.max(.3, radius * (.57 + .43 * random()));
    const sz = Math.max(.3, radius * (.55 + .43 * random()));
    // Sink through the exact rendered triangle and check the inner bearing
    // surface. Reject overhangs that would bury most of the visible crest.
    const d = .32 * sz;
    const low = Math.min(heightAt(x - d, z), heightAt(x + d, z),
      heightAt(x, z - d), heightAt(x, z + d));
    const y = Math.min(h - (.12 + .16 * random()) * sy, low + .13 * sy);
    if (y < h - .44 * sy) return false;
    const tilt = () => (random() - .5) * .44;
    stones.push({ pos: [x, y, z], scale: [radius, sy, sz], rot: [tilt(), yaw, tilt()] });
    reserve(x, z, .76 * radius, false);
    return true;
  }

  // Weight the inner faces of the east and west headlands and the low
  // ridge above the lagoon. Extend onto the outer rim in the aerial shot.
  for (let attempt = 0; stones.length < count; attempt++) {
    if (attempt > 1000 + 80 * count) throw new RangeError('Insufficient dry basalt sites');
    const region = random();
    let x, z;
    if (region < .61) {
      z = 85 + random() * 203;
      x = (region < .41 ? 1 : -1) * (115 + .23 * (z - 122) + random() * 102);
    } else if (region < .73) {
      x = 53 + random() * 80;
      z = 96 + random() * 43;
    } else if (region < .89) {
      x = -109 + random() * 227;
      z = 56 + random() * 59;
    } else {
      x = -315 + random() * 620;
      z = -212 + random() * 432;
    }
    const h = heightAt(x, z);
    if (h < 4) continue;
    const dx = heightAt(x + 2, z) - heightAt(x - 2, z);
    const dz = heightAt(x, z + 2) - heightAt(x, z - 2);
    // Orient the longest axis along the contour. A fractured rib gives
    // way to smaller, more freely rotated fragments on its downhill side.
    const yaw = Math.atan2(dx, dz) + (random() - .5) * .68;
    const radius = (.75 + random() * 3.25) * Math.min(1, .38 + .035 * h);
    if (!place(x, z, radius, yaw)) continue;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const n = 5 + Math.floor(random() * 11);
    for (let i = 0; i < n && stones.length < count; i++) {
      const t = i / n;
      const along = (random() - .5) * radius * (3.8 + 3 * t);
      const down = (random() - .22) * radius * (2.5 + 3 * t);
      const size = Math.max(.3, radius * (.52 + .37 * random()) * (1 - .73 * t));
      const spin = (random() - .5) * (.82 + 4 * t) + (random() < .5 ? Math.PI : 0);
      place(x + c * along - s * down, z - s * along - c * down, size, yaw + spin);
    }
  }
  return stones;
}
