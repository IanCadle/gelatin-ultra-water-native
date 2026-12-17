import { side, cellSize, runoff } from './ridgeRunoffData.js';

// Sample once per highland vertex, before the shared terrain buffer upload.
// Leave the entire first band of triangles adjoining the lowlands unchanged.
export function ridgeRunoffVisibility(x, y, z, sky) {
  if (y <= 12 || sky <= 0.5) return sky;
  const half = (side - 1) / 2;
  const u = x / cellSize + half;
  const v = z / cellSize + half;
  if (u < 0 || u >= side - 1 || v < 0 || v >= side - 1) return sky;
  const col = Math.floor(u), row = Math.floor(v);
  const fx = u - col, fz = v - row;
  const i = row * side + col;
  const a = runoff.charCodeAt(i) * (1 - fx) + runoff.charCodeAt(i + 1) * fx;
  const b = runoff.charCodeAt(i + side) * (1 - fx) + runoff.charCodeAt(i + side + 1) * fx;
  const moisture = (a * (1 - fz) + b * fz) / 255;
  const t = Math.min(1, (y - 12) / 8);
  // Only attenuate indirect diffuse light. Protect already occluded folds.
  return sky - (sky - 0.5) * 0.4 * moisture * (t * t * (3 - 2 * t));
}
