import { ground, walls } from './valleyVisibilityData.js';

// Decode only on first valley construction. The existing vertex buffers
// carry the same indirect illumination through the main and mirror passes.
export function applyValleyVisibility(valley, crags) {
  function unpack(colors, data, strength) {
    const bytes = atob(data);
    if (Math.ceil(colors.length / 6) !== bytes.length) throw new Error('Rebake valley visibility after changing the meshes');
    for (let v = 0; v < colors.length / 3; ++v) {
      const blocked = (bytes.charCodeAt(v >> 1) >> ((v & 1) * 4)) & 15;
      colors[3 * v + 1] = 1 - blocked * (strength / 15);
    }
  }
  // The cliff plates already have a local tint for deep cracks. Leave
  // more diffuse bounce on them to avoid counting those crevices twice.
  unpack(valley.colors, ground, .44);
  unpack(crags.colors, walls, .32);
}
