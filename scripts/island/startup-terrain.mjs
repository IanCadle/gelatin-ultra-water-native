// Keep one deterministic mesh recipe. At interactive startup the browser can
// service input and paint between batches. A synchronous caller (including
// capture or an isolated builder test) runs the same steps to completion.
function finishTerrain(steps){
  let step=steps.next();
  while(!step.done)step=steps.next();
  return step.value;
}

async function paceTerrain(steps,pause){
  // Group cheap checkpoints. The expensive operations between checkpoints
  // determine the longest slice, so this is a target, not a time limit.
  let start=performance.now();
  for(const _ of steps){
    if(performance.now()-start<8)continue;
    await pause();
    start=performance.now();
  }
}

const builders={
  'scene/terrainGeometry.js':'buildTerrain',
  'scene/valley.js':'buildValley',
  'scene/crags.js':'buildCrags',
  'scene/pebbles.js':'buildPebbles',
  'scene/reef.js':'buildReef',
  'scene/groves.js':'settleGroves',
  'water/rockField.js':'bakeRockField',
};

export function transform(source,id){
  if(id!=='main.js' && id!=='scene/terrain.js' && !Object.hasOwn(builders,id))return source;
  let code=source.replaceAll('\r\n','\n');
  function edit(needle,replacement){
    if(code.split(needle).length!==2)throw Error('Check terrain startup in '+id+' at '+needle);
    code=code.replace(needle,()=>replacement);
  }
  if(id==='main.js'){
    const build='const terrain = new TerrainSystem(device, sharedBuf, shore, sky, caustics, shadows, samplers, quality.msaa, tex.sand, tex.strata, tex.shingle, landPipelines);';
    const args=build.slice(build.indexOf('(')+1,-2);
    edit(build,`const terrain = showBootPaint
  ? await TerrainSystem.createPaced(yieldIslandBoot, ${args})
  : new TerrainSystem(${args});`);
    // setInland initializes the connected valley on the very first view, even
    // for a coastal start. Finish it cooperatively before the first camera cut.
    const first='const desktopBoot = !mobile';
    edit(first,'if(showBootPaint)await terrain.prepareValley(yieldIslandBoot);\n'+first);
    return code;
  }
  code+='\n'+finishTerrain.toString()+'\n';
  const name=builders[id];
  if(name){
    edit('export function '+name+'(',`export function ${name}(...args){
  return finishTerrain(${name}Steps(...args));
}
export function* ${name}Steps(`);
    function batch(loop,condition){
      edit(loop,loop+'\n    '+(condition?'if('+condition+')':'')+'yield;');
    }
    if(name==='buildTerrain'){
      batch('for (let j = 0; j < cols; j++) {','(j & 7)===0');
      batch('for (let ti = 0; ti < TILE_N; ti++) {');
      edit('const indices = new Uint32Array(keep);','yield;\n  const indices = new Uint32Array(keep);');
    }else if(name==='buildValley'){
      batch('for (let j = 0; j < rows; j++) {','(j & 15)===0');
    }else if(name==='buildCrags'){
      batch('while (x < 28) {');
    }else if(name==='buildPebbles'){
      const loop='for (const stone of stones) {';
      edit(loop,'let batch=0;\n  '+loop+'\n    if((batch++ & 127)===0)yield;');
    }else if(name==='buildReef'){
      batch('for (const [x, z, scale, grow] of patches) {');
      batch('for (const [start, end] of limestone) for (let i = start; i < end; i += 3) {','i===start');
    }else if(name==='settleGroves'){
      // Close leaves sample the actual terrain under each rib. Yield between
      // plants rather than interrupting the root-placement solver itself.
      edit('function fitLeaves(groves,heightAt) {','function* fitLeaves(groves,heightAt) {');
      edit('    fitLeaves(groves,heightAt);','    yield* fitLeaves(groves,heightAt);');
      const scrub='for(const p of groves.scrub) ';
      edit(scrub,`let batch=0;
  for(const p of groves.scrub){
    if((batch++ & 63)===0)yield;
    `);
      const grass='for(const p of groves.grass) fit(';
      edit(grass,'}\n  yield;\n  '+grass);
    }else if(name==='bakeRockField'){
      batch('for (let s = 0; s < spots.length; s++) {','(s & 15)===0');
      edit('const edges = exposedEdges(rocks);','yield;\n    const edges = exposedEdges(rocks);');
    }
    return code;
  }

  code+='\n'+paceTerrain.toString()+'\n';
  for(const builder of Object.values(builders)){
    const prefix=builder==='settleGroves'?', buildRiverGroves, ':'import { ';
    edit(prefix+builder,prefix+builder+'Steps');
  }
  const constructor='constructor(device, sharedBuf, shore, sky, caustics, shadows, samplers, msaa, sand, strata, shingle, prepared = null) {';
  edit(constructor,`constructor(...args) {
    finishTerrain(this._buildTerrain(...args));
  }

  static async createPaced(pause,...args) {
    const terrain=Object.create(this.prototype);
    await paceTerrain(terrain._buildTerrain(...args),pause);
    return terrain;
  }

  *_buildTerrain${constructor.slice('constructor'.length)}`);
  edit('const ter = buildTerrain();','const ter = yield* buildTerrainSteps();');
  edit('const drainage = buildValley();','yield;\n    const drainage = yield* buildValleySteps();');
  edit('this.bankPlates=buildCrags(drainage.heightAt);','yield;\n    this.bankPlates=yield* buildCragsSteps(drainage.heightAt);');
  edit('const rockField = bakeWavePaths(bakeRockField({ ...rockMesh, models: this._modelData, spots, heroRock, meshes }), 256, 5);',
    `yield;
    const rawField = yield* bakeRockFieldSteps({ ...rockMesh, models: this._modelData, spots, heroRock, meshes });
    yield;
    const rockField = bakeWavePaths(rawField, 256, 5);`);

  edit('if (this.valley) return this.valley;',`if (this.valley) return this.valley;
    return finishTerrain(this._buildValley());
  }

  async prepareValley(pause) {
    if(!this.valley)await paceTerrain(this._buildValley(),pause);
  }

  *_buildValley() {`);
  edit('function uploadScenery(','function* uploadScenery(');
  edit('this.scenery = uploadScenery(','this.scenery = yield* uploadScenery(');
  edit('const scenery = uploadScenery(','const scenery = yield* uploadScenery(');
  edit('inland ? null : buildReef(heightAt)','inland ? null : yield* buildReefSteps(heightAt)');
  edit('const pebbles = buildPebbles(','const pebbles = yield* buildPebblesSteps(');

  // Rasterize shore contacts in chunks, preserving the original coverage
  // accumulation order at every texel and the same GPU upload boundaries.
  edit('function bakeContactStrip(meshes, heightAt) {','function* bakeContactStrip(meshes, heightAt) {');
  edit('nearContacts: inland ? null : bakeContactStrip(','nearContacts: inland ? null : yield* bakeContactStrip(');
  function split(loop,condition){
    edit(loop,loop+'\n      if('+condition+')yield;');
  }
  split('for (let k=0; k<p.length; k+=3) {','(k & 8191)===0');
  split('for (let j=0;j<indices.length;j+=3) {','(j & 16383)===0');
  split('for (let t=0;t<40;t++) {','(t & 7)===0');
  for(const point of [
    'this.drainage=mountGorge(ter,drainage);','this.hiddenByRidge=ridgeScreen(ter);',
    'bakeRidgeVisibility(ter, terInterleaved);','this.terVb = device.createBuffer(',
    'const groves = buildGroves(','const rockMesh = buildRockGeometry();','const high = buildForegroundRock();',
    'const highLods = buildRockLevels(','const rockPool = rockIndices(','settleGroves(groves, ter.heightAt,',
    'const colonies = buildIntertidal(','this.scenery = yield* uploadScenery(',
    'this.boundaryTex = device.createTexture(','uploadGroveContact(device, this.boundaryTex, groves, false,',
    'const rm = buildRockMaps(','const crags = this.bankPlates;', 'groves.scrub.push(...crags.anchors);',
    'settleGroves(groves, t.heightAt,','uploadGroveContact(device, this.boundaryTex, groves, true);',
    'const scenery = yield* uploadScenery(','const gpuModels = upload(models, GPUBufferUsage.STORAGE);',
    'const pierProxy = inland ? null : buildPier(','const wrack = inland ? null : buildWrack(',
    'const litter = inland ? null : fallLeaves(','const packedIndices=packSceneryIndices('
  ])edit(point,'yield;\n    '+point);
  edit('settleGroves(groves, ter.heightAt,','yield* settleGrovesSteps(groves, ter.heightAt,');
  edit('settleGroves(groves, t.heightAt,','yield* settleGrovesSteps(groves, t.heightAt,');
  return code;
}
