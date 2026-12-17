import { aabbInFrustum } from '../engine/frustum.js';

// The two targets overlap across the 1.5–4 m crossfade in waveCaustic().
// Test the part of each receiver intersecting that depth interval. A single
// island AABB otherwise includes a large volume of empty air and open water.
export const SHALLOW = 1, DEEP = 2, BOTH = SHALLOW | DEEP;

function intersects(planes, b, bottom, top) {
  const lo = Math.max(bottom, b[1]), hi = Math.min(top, b[4]);
  return lo <= hi && aabbInFrustum(planes, b[0], lo, b[2], b[3], hi, b[5]);
}

function receivers(planes, boxes, mask) {
  for (let i = 0; i < boxes.length && mask !== BOTH; i++) {
    const b = boxes[i];
    if (!(mask & SHALLOW) && intersects(planes, b, -4, 0)) mask |= SHALLOW;
    if (!(mask & DEEP) && intersects(planes, b, -Infinity, -1.5)) mask |= DEEP;
  }
  return mask;
}

function reflected(planes, boxes) {
  for (let i = 0; i < boxes.length; i++) {
    if (intersects(planes, boxes[i], -.5, Infinity)) return true;
  }
  return false;
}

export class WaterVisibility {
  constructor(terrain) {
    this.land = [
      ...terrain.terTiles.map(tile => tile.aabb),
      ...terrain.rockPatches.map(patch => patch.bounds),
      ...(terrain.scenery.pebbles?.tiles ?? []).map(tile => tile.bounds),
      terrain.scenery.pierBounds,
      ...terrain.scenery.groups.map(group => group.bounds),
    ];
    this.receivers = [terrain.scenery.reefBounds, ...this.land.filter(b => b[1] <= 0)];
    this.bodies = [];
    this.reflects = planes => reflected(planes, this.bodies) || reflected(planes, this.land);
  }

  sync(bodies) {
    this.bodies.length = bodies.length;
    for (let i = 0; i < bodies.length; i++) {
      const body = bodies[i];
      const mat = body.matrix, center = body.desc.center, size = body.desc.size;
      // Include the rider and the bow, even in a steep bank. The model origin
      // sits near the waterline and is not necessarily the centre of the box.
      // The rider can tilt the helmet a few centimetres above its rest pose.
      // Leave the hydrodynamic dimensions (and therefore inertia) unchanged.
      const halfHeight = .5 * size[1] + (body.desc.kind === 'jetski' ? .05 : 0);
      const box = this.bodies[i] = body.waterBounds ??= new Float64Array(6);
      for (let axis = 0; axis < 3; axis++) {
        const x = mat[axis], y = mat[axis + 4], z = mat[axis + 8];
        const c = mat[axis + 12] + x * center[0] + y * center[1] + z * center[2];
        const r = .5 * (Math.abs(x) * size[0] + Math.abs(z) * size[2]) + Math.abs(y) * halfHeight;
        box[axis] = c - r;
        box[axis + 3] = c + r;
      }
    }
  }

  caustics(planes, shafts) {
    if (shafts) return BOTH;
    return receivers(planes, this.bodies, receivers(planes, this.receivers, 0));
  }
}
