// Optional web experiment, after speed.mjs. Entirely submerged coastal
// ranges can use the existing underwater return as their only lighting path.
// Keep the original order: neighbouring ranges can still share one draw.
export function transform(source,id) {
  if (id !== 'scene/terrain.js') return source;
  let code = source.replaceAll('\r\n','\n');
  function edit(from, to) {
    const parts = code.split(from);
    if (parts.length !== 2) throw Error('island submerged: expected one match for ' + from);
    code = parts.join(to);
  }
  edit('override COAST_MIRROR: bool = false;', `override COAST_MIRROR: bool = false;
override COAST_BED: bool = false;`);
  edit('if (surfaceMode() == 0u && wdepth >= 0.8) {',
       'if (COAST_BED || (surfaceMode() == 0u && wdepth >= 0.8)) {');
  edit('coastMirror = false) {','coastMirror = false, submerged = false) {');
  edit('const key = (coastMain ? 4096 : coastMirror ? 8192 : 0)',
       'const key = (submerged ? 16384 : 0) + (coastMain ? 4096 : coastMirror ? 8192 : 0)');
  edit("entryPoint: 'fs_terrain', constants,", "entryPoint: 'fs_terrain', constants: { ...constants, COAST_BED: Number(submerged) },");
  edit('for (const mode of [0, 1, 3]) {', `this.getPipeline(msaa, false, 0, true, false, true);
    this.getPipeline(1, false, 0, true, false, true);
    for (const mode of [0, 1, 3]) {`);

  edit('drawCoastRanges(pass, tiles, visibleTiles, planes) {', `drawCoastRanges(pass, tiles, visibleTiles, planes, sand, bed) {
  let current = sand;`);
  edit(`      if (r.first !== end) {
        if (end > first) pass.drawIndexed(end - first, 1, first);
        first = r.first;
      }`, `      // The upper bound contains every vertex in this index interval,
      // including its 2 cm padding. Keep an extra half metre of clearance
      // at the material transition for multisample edge extrapolation.
      const next = bed && r.bounds[4] < -1.3 ? bed : sand;
      if (r.first !== end || current !== next) {
        if (end > first) pass.drawIndexed(end - first, 1, first);
        if (current !== next) {
          pass.setPipeline(next);
          current = next;
        }
        first = r.first;
      }`);
  edit('renderPass.setPipeline(this.getPipeline(msaa, false, 0, !aboveOnly, aboveOnly));',
       `const sand = this.getPipeline(msaa, false, 0, !aboveOnly, aboveOnly);
      const bed = aboveOnly ? null : this.getPipeline(msaa, false, 0, true, false, true);
      renderPass.setPipeline(sand);`);
  edit('drawCoastRanges(renderPass, tiles, this.visibleTiles, rangePlanes);',
       'drawCoastRanges(renderPass, tiles, this.visibleTiles, rangePlanes, sand, bed);');
  return code;
}
