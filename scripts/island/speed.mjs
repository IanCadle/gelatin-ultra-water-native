// The draw list already knows these values. Specialise the existing material
// rather than maintaining a second set of lighting functions for mirrors.
export function transform(source, id) {
  if (!['scene/terrain.js','water/OceanSurface.js','water/waterWgsl.js','main.js'].includes(id)) return source;
  let code = source.replace(/\r\n/g, '\n');
  function edit(from, to, count = 1) {
    const parts = code.split(from);
    if (parts.length !== count + 1) throw Error(`island speed: ${id} expected ${count} occurrences of ${from}`);
    code = parts.join(to);
  }
  if (id === 'scene/terrain.js') {
    // The valley also draws a reflection. Keep it on the original dynamic
    // path. Only drawReflection -> _drawCulledStatic sets the coastal flag.
    edit('override COAST_MAIN: bool = false;', `override COAST_MAIN: bool = false;
override COAST_MIRROR: bool = false;`);
    edit('!COAST_MAIN && u_cam.eyeFlags.w > 0.5', '(COAST_MIRROR || (!COAST_MAIN && u_cam.eyeFlags.w > 0.5))', 2);
    edit('!COAST_MAIN && u_w.rockParams.w < 0.0', '!COAST_MIRROR && !COAST_MAIN && u_w.rockParams.w < 0.0', 3);
    edit('(COAST_MAIN || u_cam.eyeFlags.w < 0.5)', '!COAST_MIRROR && (COAST_MAIN || u_cam.eyeFlags.w < 0.5)');
    edit('coastMain = false) {','coastMain = false, coastMirror = false) {');
    edit('(coastMain ? 4096 : 0)', '(coastMain ? 4096 : coastMirror ? 8192 : 0)');
    edit('COAST_MAIN: Number(coastMain)', 'COAST_MAIN: Number(coastMain), COAST_MIRROR: Number(coastMirror)');
    edit('this.getPipeline(1, mode === 3, mode, true);', `this.getPipeline(1, mode === 3, mode, true);
      this.getPipeline(1, mode === 3, mode, false, true);`);
    edit('!aboveOnly));', '!aboveOnly, aboveOnly));', 2);
    edit('3, !reflection && !valley)', '3, !reflection && !valley, reflection && !valley)');

    // Floater groups are homogeneous. Compile the two material variants up
    // front, preserve instance order and bind the shared camera just once.
    edit('for (const mode of [0, 1, 4, 5, 7])', 'for (const mode of [0, 1, 2, 4, 5, 6, 7])');
    edit("fm.draw = mkDraw(kind === 'jetski' ? 6 : 2,", `fm.mode = kind === 'jetski' ? 6 : 2;
      fm.draw = mkDraw(fm.mode,`);
    edit(`      if (!bound) {
        renderPass.setPipeline(this.getPipeline(msaa));
        renderPass.setBindGroup(0, bg0);
        bound = true;
      }`, `      if (bound !== fm.mode) {
        renderPass.setPipeline(this.getPipeline(msaa, false, fm.mode));
        if (!bound) renderPass.setBindGroup(0, bg0);
        bound = fm.mode;
      }`);
  }

  // The existing coastal flag's positive values encode a high-water mark.
  // Do not compact the array: slot i still selects its original impact size
  // and summation order. Negative values still mean inland.
  if (id === 'main.js') edit('if (amp > 0) hasImpacts = 1;', 'if (amp > 0) hasImpacts = i + 1;');
  if (id === 'water/waterWgsl.js') {
    edit(`  for (var i = 0u; i < 8u; i++) {
    let e = u_w.impacts[i];`, `  let end = min(u32(u_w.rockParams.w), 8u);
  for (var i = 0u; i < end; i++) {
    let e = u_w.impacts[i];`);
  }

  if (id === 'water/OceanSurface.js') {
    // The polar mesh is larger than 64k, each draw is not. Use a separate
    // base vertex per sector. A duplicated boundary retains identical f32
    // coordinates, winding and indexed triangle order for both sides.
    edit("return { verts, indices, coreCount, sectors };", "return { verts, indices, coreCount, sectors, angular };");
    edit('export function buildPolarGrid(angular) {', `export function packPolarGrid({verts, indices, coreCount, sectors, angular}) {
  const packed = new Uint16Array(indices.length);
  const remap = new Uint32Array(verts.length / 2);
  // A sector boundary shares at most one vertex per ring. Add room for
  // the first ring (also used by the core draw) and each radial seam.
  const rings = (verts.length / 2 - 1) / angular;
  const vertices = new Float32Array(verts.length + 2 * (angular + sectors.length * rings));
  let size = 0;
  function section(first, count) {
    const base = size;
    for (let i = first; i < first + count; i++) {
      const old = indices[i];
      if (remap[old] <= base) {
        vertices[size * 2] = verts[old * 2];
        vertices[size * 2 + 1] = verts[old * 2 + 1];
        remap[old] = ++size;
      }
      packed[i] = remap[old] - base - 1;
    }
    if (size - base > 65536 || size * 2 > vertices.length) throw Error('Ocean grid sector exceeds buffer capacity');
    return base;
  }
  section(0, coreCount);
  const draws = sectors.map(s => ({...s, baseVertex: section(s.firstIndex, s.count)}));
  return {verts: vertices.subarray(0, size * 2), indices: packed, coreCount, sectors: draws};
}

export function buildPolarGrid(angular) {`);
    edit('const uploadGrid = (g) => {', `const uploadGrid = (grid) => {
      const g = packPolarGrid(grid);`);
    edit("renderPass.setIndexBuffer(grid.ib, 'uint32');", "renderPass.setIndexBuffer(grid.ib, 'uint16');");
    edit("renderPass.drawIndexed(grid.count);", `renderPass.drawIndexed(grid.coreCount);
      for (const s of grid.sectors) renderPass.drawIndexed(s.count, 1, s.firstIndex, s.baseVertex);
      // afterPolarGrid`);
    edit(`renderPass.drawIndexed(count, 1, s.firstIndex);
    }`, `renderPass.drawIndexed(count, 1, s.firstIndex, s.baseVertex);
    }
    // afterPolarGrid`);

    // Finish reducing 4 x RGBA slope moments before the analytic waves and
    // wake detail. Keep the order of every sum, including the variance.
    const variance = code.match(/  let variance = max\(s0\.zw[^;]+;/)?.[0];
    const jac = code.match(/  let jac = mix\(1\.0, t0,[^;]+;/)?.[0];
    if (!variance || !jac) throw Error('island speed: missing spectral moments');
    edit(variance + '\n','');
    edit(jac + '\n','');
    edit('var slope = s0.xy + s1.xy + s2.xy + s3.xy + localSlope', 'var slope = spectrumSlope + localSlope');
    edit('  let shore = shoreWavesFrag(', `  let spectrumSlope = s0.xy + s1.xy + s2.xy + s3.xy;
${variance}
${jac}
  let shore = shoreWavesFrag(`);
  }
  return code;
}
