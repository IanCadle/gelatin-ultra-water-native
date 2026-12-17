import { coral } from './reefVisibilityData.js';

// Static contact shading in the existing colour attributes. The sign of
// green tags live tissue, and negative red marks the moving blade vertices.
export function applyReefVisibility({ colors }) {
  const bytes = atob(coral);
  if (Math.ceil(colors.length / 6) !== bytes.length) throw new Error('Rebake the reef after changing its geometry');
  for (let v = 0; v < colors.length / 3; v++) {
    const k = 3 * v;
    if (colors[k] < 0) continue;
    const blocked = (bytes.charCodeAt(v >> 1) >> ((v & 1) * 4)) & 15;
    // Leave diffuse water bounce deep in the thicket. The substrate
    // already has a weak contact tint at the larger colony roots.
    const scale = 1 - blocked * ((colors[k + 1] < 0 ? .53 : .33) / 15);
    colors[k] *= scale;
    colors[k + 1] *= scale;
    colors[k + 2] *= scale;
  }
}
