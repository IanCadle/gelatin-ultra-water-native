export function surfaceVisibility(world, { reach, bias, count = 128 }) {
  // Reuse one Fibonacci sphere in world space. Cosine weights smoothly vanish
  // for directions below each vertex's local tangent plane.
  const batch = 128;
  const sphere = Array.from({ length: count }, (_, j) => {
    const y = 1 - (2 * j + 1) / count, r = Math.sqrt(1 - y * y);
    const angle = j * Math.PI * (3 - Math.sqrt(5));
    return [r * Math.cos(angle), y, r * Math.sin(angle)];
  });
  const origins = new Float32Array(batch * count * 3);
  const rays = new Float32Array(origins.length);
  const weights = new Float32Array(batch * count);
  const ends = new Uint32Array(batch);
  let cast = 0;

  function bake({ positions: p, normals: n }) {
    const packed = Buffer.alloc(Math.ceil(p.length / 6));
    for (let start = 0; start < p.length / 3; start += batch) {
      const size = Math.min(batch, p.length / 3 - start);
      let next = 0;
      for (let v = 0; v < size; ++v) {
        const i = 3 * (start + v);
        for (const [x, y, z] of sphere) {
          const cosine = n[i] * x + n[i + 1] * y + n[i + 2] * z;
          if (cosine <= 0) continue;
          const k = 3 * next;
          // Bias slightly toward open space to avoid self-intersections.
          for (let c = 0; c < 3; c++) origins[k + c] = p[i + c] + bias * n[i + c];
          rays[k] = x; rays[k + 1] = y; rays[k + 2] = z;
          weights[next++] = cosine;
        }
        ends[v] = next;
      }
      const { hit, distances } = world.raycastBatch(origins.subarray(0, next * 3), rays.subarray(0, next * 3), reach);
      cast += next;
      let ray = 0;
      for (let v = 0; v < size; ++v) {
        let blocked = 0, total = 0;
        for (; ray < ends[v]; ++ray) {
          total += weights[ray];
          if (hit[ray]) {
            const t = distances[ray] / reach;
            blocked += weights[ray] * (1 - t * t * (3 - 2 * t));
          }
        }
        if (!(total > 0 && blocked >= 0 && blocked <= total)) throw new Error('Invalid visibility integral');
        // Four bits per vertex, stored in the same order as the source mesh.
        const id = start + v;
        packed[id >> 1] |= Math.round(15 * blocked / total) << ((id & 1) * 4);
      }
    }
    return packed.toString('base64').match(/.{1,120}/g).join('\n');
  }
  return { bake, get cast() { return cast; } };
}
