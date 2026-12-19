// Height queries close over typed arrays and cannot be sent to a worker.
// Factor the existing functions into reusable factories so the renderer
// samples exactly the mesh generated in either environment.
export function transform(source,id){
  if(!['scene/terrainGeometry.js','scene/valley.js','scene/terrain.js','main.js'].includes(id))return source;
  let code=source.replaceAll('\r\n','\n');
  function edit(from,to){
    if(code.split(from).length!==2)throw Error('Check island transfer in '+id+' near '+from);
    code=code.replace(from,()=>to);
  }
  if(id==='scene/terrainGeometry.js'){
    edit('function* buildTerrainSteps(segments = 320)','function* buildTerrainSteps(segments = 320, transfer = false)');
    const start=code.indexOf('  function lower(axis, v) {');
    const end=code.indexOf('  return {',code.indexOf('  heightAt.upperBound =',start));
    if(start<0||end<start)throw Error('Check terrain sampler');
    const sampler=code.slice(start,end);
    edit(sampler,'  const grid={east,north,refined,ceiling};\n'+
      '  const heightAt=transfer?undefined:islandGround({positions,indices},grid);\n');
    edit('aabb: worldAabb, aboveAabb, heightAt };','aabb: worldAabb, aboveAabb, heightAt, ...(transfer?{grid}:{}) };');
    code+='\nexport function restoreIslandGround(land){\n'+
      '  land.heightAt=islandGround(land,land.grid);\n  delete land.grid;\n}\n'+
      'function islandGround({positions,indices},{east,north,refined,ceiling}){\n'+
      '  const cols=east.length,segments=cols-1,half=ISLAND_SIZE*.5;\n'+sampler+'  return heightAt;\n}\n';
  }
  if(id==='scene/valley.js'){
    const start=code.indexOf('  function heightAt(x, z) {');
    const end=code.indexOf('  return { east, north, positions, normals, colors, indices, heightAt, tiles,',start);
    if(start<0||end<start)throw Error('Check valley sampler');
    const sampler=code.slice(start,end);
    edit(sampler,'  const heightAt=valleyGround({east,north,positions});\n');
    code+='\nexport function valleyGround({east,north,positions}){\n'+
      '  const cols=east.length,rows=north.length;\n'+sampler+'  return heightAt;\n}\n';
  }
  if(id==='scene/terrain.js'){
    edit('strata, shingle, prepared = null) {','strata, shingle, prepared = null, ground = null) {');
    edit('const ter = yield* buildTerrainSteps();','const ter = ground ? ground.land : yield* buildTerrainSteps();');
    edit('const drainage = yield* buildValleySteps();','const drainage = ground ? ground.drainage : yield* buildValleySteps();');
    edit('this.bankPlates=yield* buildCragsSteps(drainage.heightAt);',
      'this.bankPlates=ground ? ground.bankPlates : yield* buildCragsSteps(drainage.heightAt);');
  }
  if(id==='main.js'){
    const start='const shoreBake = bakeShoreMapAsync(';
    edit(start,"import {startIslandGround} from '../scripts/island/terrain-job.mjs';\n"+
      'const groundJob=showBootPaint?startIslandGround():null;\n'+start);
    edit('tex.shingle, landPipelines)\n  : new TerrainSystem','tex.shingle, landPipelines, await groundJob)\n  : new TerrainSystem');
  }
  return code;
}
