// The deck and piles occlude shoreline foliage on the dive approach.
// Write their depth first so covered fragments can fail early. Keep
// the original shadow, mirror (proxy geometry) and inland draw order.
export function transform(source,id) {
  if (id !== 'scene/terrain.js') return source;
  let code = source.replaceAll('\r\n','\n');
  function edit(anchor, replacement) {
    if (code.split(anchor).length !== 2) throw Error('Check pier draw hook near ' + anchor);
    code = code.replace(anchor, () => replacement);
  }
  const buffers = `    pass.setVertexBuffer(0, scene.vb);
    pass.setIndexBuffer(scene.ib, 'uint32');`;
  edit(buffers + '\n', '');
  const start = '    if (!valley && !showReef && !visible(planes, reflection ? this.aboveAabb : this.worldAabb)) return;';
  edit(start, `${start}
${buffers}
    const earlyPier = !valley && !reflection && !shadow;
    if (earlyPier && visible(planes, scene.pierBounds)) {
      pass.setPipeline(this.getPipeline(msaa, false, 5));
      pass.setBindGroup(0, bg0);
      pass.setBindGroup(1, this.pierDraw.bg);
      const p = scene.pier;
      pass.drawIndexed(p.count, 1, p.firstIndex, p.baseVertex);
    }`);
  edit('const showPier = visible(planes, scene.pierBounds);',
       'const showPier = !earlyPier && visible(planes, scene.pierBounds);');
  return code;
}
