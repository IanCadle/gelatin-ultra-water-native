// Shared metre-space footprints for the contact tile, swash and visuals.
// Ten 4 m bays sweep away from the beach along a quadratic curve.
export function pierFrame(t) {
  const slope = (2 + 12 * t) / 39;
  const nx = 1 / Math.hypot(1, slope);
  return { x: 12 + 2 * t + 6 * t * t, z: 124 + 39 * t, nx, nz: -slope * nx };
}

export const covePiles = [];
for (let i = 0; i <= 10; i++) {
  const p = pierFrame(i / 10);
  for (const side of [-1, 1]) {
    covePiles.push({ x: p.x + side * 1.29 * p.nx, z: p.z + side * 1.29 * p.nz, r: 0.2 });
  }
}

export const coveRocks = [
  [-13.2, 137.4, 2.13], [-15.58, 136.3, 0.76], [-11.3, 136.4, 0.84],
  [-12.9, 139.45, 0.81], [-16.1, 137.8, 0.45], [-9.2, 136.95, 0.36],
  [-5.1, 145.25, 2.76], [-3.1, 143.4, 1.6], [-1.6, 144.6, 0.98],
  [-7.8, 146.3, 1.44], [-9.2, 147.9, 0.79], [-6.8, 142.15, 0.59],
  [23.7, 140.8, 1.52], [24.95, 142.3, 0.88], [22.2, 141.6, 0.7],
].map(([x, z, r]) => ({ x, z, r }));
