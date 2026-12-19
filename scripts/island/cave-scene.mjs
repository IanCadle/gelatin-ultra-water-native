import {poses} from './inspect.mjs';
import {world,west,north,inletHeight,headlandGroves,inletWater} from './cave-site.mjs';
import {crustWGSL} from './cave-outcrop.mjs';

// Web-only selectable camera. Keep the original tour, chapter lengths
// and comparison frames stable. Other cameras can see the same headland.
export const caveViews={
  'Sea cave':[[-.14,.97,1.22],[.72,7.62,20.2]],
  'Cave mouth':[[17.81,4.28,-34.9],[.76,7.09,6.05]],
  'Cave pool':[[-3.82,.72,31.6],[1.51,4.8,17.9]],
  'Cave vault':[[-1.2,.95,6.1],[.8,5.35,21.4]],
};
export function transform(source,id){
  if(!['main.js','scene/islandHeight.js','scene/terrainGeometry.js','scene/terrain.js'].includes(id))return source;
  let code=source.replaceAll('\r\n','\n');
  function edit(from,to){
    if(code.split(from).length!==2)throw Error('Missing cave anchor '+from);
    code=code.replace(from,()=>to);
  }
  if(id==='scene/terrainGeometry.js'){
    const horn='if (horn || rim) {';
    edit(horn,`if (horn || rim || (x<${west+21} && x>${west-64} && Math.abs(z-${north})<57 && y>1.45)) {`);
    const cliff='const p = id * 3;\n        return +(positions[p] > -195';
    edit(cliff,`const p = id * 3;
        if(positions[p]<${west+13} && positions[p]>${west-28} &&
           Math.abs(positions[p+2]-${north})<47 && positions[p+1]>5)return 1;
        return +(positions[p] > -195`);
    return code;
  }
  if(id==='scene/terrain.js'){
    edit('fn linearPlate(c: vec3f)',crustWGSL+'\nfn linearPlate(c: vec3f)');
    const plant='const groves = buildGroves(ter.heightAt, covePiles.concat(coveRocks));';
    edit(plant,plant+`\n    headlandGroves(groves,ter.heightAt,${west},${north});`);
    // Continue the lava beds through the skirt and all the way to the
    // waterline. A height-only sand blend leaves a pale stripe around a
    // sheer face. Use the same projection frame as the arch and fade to
    // the island material along the broken outer edge of this flow.
    const rock='tc = mix(tc, rock, smoothstep(69.0, 100.0, hgt + n1 * 13.0));';
    edit(rock,rock+`
      let head=vec3f(i.wPos.z-${north}.,i.wPos.y,${west}.-i.wPos.x);
      let apron=smoothstep(-28.,-18.,head.z)*(1.-smoothstep(28.,59.,head.z));
      let rim=apron*(1.-smoothstep(31.,59.,abs(head.x)+6.*(n3-.5)))
                   *smoothstep(-2.8,-.65,head.y)
                   *(1.-smoothstep(20.,48.,head.y+3.*(n1-.5)));
      let faceDX=dpdx(head);
      let faceDY=dpdy(head);
      let wall=rim*max(1.-smoothstep(.57,.92,flat_),smoothstep(.08,1.2,hgt));`);
    const inland='let inland = smoothstep(sandLine, sandLine + 2.4, hgt);';
    // Keep the full inland material until it is hidden. Weighting it by
    // (1-wall) twice let the underlying beach bleed across dry hills.
    edit(inland,'let inland = smoothstep(sandLine, sandLine + 2.4, hgt)*(1.-smoothstep(.84,1.,wall));');
    edit('      albedo = tc;',`      if(wall>.001){
        let G=vec3f(Ng.z,Ng.y,-Ng.x);
        grainShadow=cliffShadow(i.wPos,Ng);
        let W=cliffWeights(G);
        let bend=cliffFlow(head);
        let base=CLIFF_BASE*head+vec3f(2.3,-.7,1.1)+bend;
        let dx=CLIFF_BASE*faceDX*1.14;
        let dy=CLIFF_BASE*faceDY*1.14;
        let slab=shotStone(base,W,6,dx,dy).rgb;
        let shale=shotStone(CLIFF_BED*head,W,21,CLIFF_BED*faceDX,CLIFF_BED*faceDY).rgb;
        let mineral=shotStone(head*CLIFF_WASH,W,8,faceDX*CLIFF_WASH,faceDY*CLIFF_WASH).rgb;
        let detail=shotStone(head*CLIFF_PORE,W,12,faceDX*CLIFF_PORE,faceDY*CLIFF_PORE).g;
        let relief=surfaceSlope(base,W,7,dx,dy);
        let gradient=vec3f(-relief.offset.z,relief.offset.y,relief.offset.x);
        let stoneN=normalize(Ng+.85*(gradient-Ng*dot(gradient,Ng)));
        N=normalize(mix(N,stoneN,wall));
        let fracture=smoothstep(.095,.256,min(shale.g*1.17,slab.g));
        let deposit=smoothstep(.43,.66,mineral.r+.12*slab.r-.08*shale.b);
        let wet=cliffWater(hgt,slab,shale,mineral);
        let opening=clamp(.39+.61*G.y,0.,1.);
        let skin=seaCliff(head,G,bend,slab,shale,mineral,detail,wet,deposit,fracture,opening);
        tc=mix(tc,skin*(.45+.55*relief.occlusion),wall);
      }
      albedo = tc;`);
    const sandMask='let sandMask = (1.0 - smoothstep(sandLine - 0.5, sandLine + 0.5, hgt))';
    edit(sandMask,sandMask+'*(1.-wall)');
    return code+'\n'+headlandGroves+'\n';
  }
  if(id==='scene/islandHeight.js'){
    const header='export function islandHeight(x, z) {';
    edit(header,`${inletHeight}
${header}
  return inletHeight(z-${north},${west}-x,continentalHeight(x,z));
}
function continentalHeight(x,z){`);
    return code;
  }
  code="import {createGrotto} from '../scripts/island/cave-render.mjs';\n"+code;
  const camera=name=>caveViews[name].map(v=>JSON.stringify(world(v))).join(',');
  edit('let river, falls;',`const grotto = await createGrotto(device,tex.sand,samplers,__CAVE_MESH__,shadows,sky,sharedBuf);
let river, falls;`);
  const bounds='const waterVisibility = new WaterVisibility(terrain);';
  const box=[west-52,-5,north-50,west+23,37,north+50];
  edit(bounds,bounds+`
const grottoBox=[${box}];
waterVisibility.land.push(grottoBox);
waterVisibility.receivers.push(grottoBox);
let grottoVisible=false;
// A clear ray through the entrance can still see the cascade beyond
// the local cave-water volume. Bound its cone by projecting onto the lip.
function seesCascade(eye) {
  if(surface.inCave)return true;
  const range=eye[0]-(${west});
  if(range<0)return false;
  const t=26.5/(range+26.5);
  return Math.abs((eye[2]-${north})*t+4.4*(1-t))<12.6&&eye[1]*t<10.4;
}`);
  edit('(pass) => terrain.drawStaticShadow(pass)',`(pass) => {
          terrain.drawStaticShadow(pass);
          if(!terrain.inland)grotto.shadow(pass);
        }`);
  const main='      terrain.drawMain(pass, ctx.msaa, _activeCam.viewProjReversedZ, curH, _activeCam.eye, reflection.colorView);';
  edit(main,`      grottoVisible=!terrain.inland && aabbInFrustum(_mainPlanes,${box});
      if(grottoVisible)grotto.draw(pass,_activeCam.viewProjReversedZ,_activeCam.eye,sky,elapsed,ctx.msaa);
${main}`);
  const reflected='        terrain.drawReflection(pass, reflCamBuf, reflVP, reflection.height, seaClip, reflection.reflEye);';
  edit(reflected,`        const reflectCave=!terrain.inland && aabbInFrustum(_mainPlanes,${[box[0],-box[4],box[2],box[3],-box[1],box[5]]});
        if(reflectCave)grotto.mirror(pass,reflection.reflViewProj,reflection.reflEye,sky,elapsed,1);
${reflected}
        if(reflectCave && seesCascade(reflection.reflEye))grotto.falls.mirror(pass);`);
  edit('      snow.draw(pass);',`      snow.draw(pass);
      if(grottoVisible && seesCascade(_activeCam.eye))grotto.falls.draw(pass);
      if(grottoVisible && surface.inCave)grotto.drips(pass);`);
  // Keep the spray from open surf from blowing through the arch.
  edit('f[208] = spray.params.amount;',`f[208] = spray.params.amount *
    (surface.inCave ? Math.min(1,Math.max(.034,(cam.eye[0]-(${west})+1)/14)) : 1);`);
  edit('  _activeCam = cam;',`  _activeCam = cam;
  surface.inCave=!terrain.inland && Math.abs(cam.eye[0]-(${west-14}))<63 && Math.abs(cam.eye[2]-${north})<54;
  surface.caveApproach=cam.eye[0]>${inletWater.back} && cam.eye[0]<${inletWater.sea} &&
    Math.abs(cam.eye[2]-${north})<${inletWater.side};`);
  edit('const sceneSun = {',`const sceneSun = {
  'Sea cave': [75, 130, .245],`);
  edit('const presets = {',`const presets = {
  'Sea cave': () => setCameraPose(${camera('Sea cave')}),`);
  // Open the lens only inside the chamber. Every route change restores
  // the original focal length, including the exterior comparison camera.
  const parentView='  const parent = inspection[name] ?? name;';
  edit(parentView,parentView+`
  controls.fovY=(name==='Sea cave'?84:name==='Cave pool'?73:name==='Cave vault'?79:50)*Math.PI/180;`);
  edit('const views = Object.fromEntries(releaseScenes.map',`const webCameras=[...releaseScenes,'Sea cave'];
const views = Object.fromEntries(webCameras.map`);
  edit("gui.add(ui, 'view', releaseScenes)","gui.add(ui, 'view', webCameras)");
  edit('names: releaseScenes, gui','names: webCameras, gui');
  // First draw can still trigger deferred pipeline work on desktop.
  // Retire the coastal readbacks before selecting another wave field.
  // Keep the profiling, memory test and mobile paths cold.
  edit('let warmReadback;',`if (desktopBoot) {
  await setBootProgress(78, 'Warming sea cave and shoreline.', true);
  selectView('Sea cave');
  const caveReadback=renderFrame(0);
  await retireFrame(timer.submitted(),caveReadback);
  setCameraPose(...${JSON.stringify(poses['Grain ridge'])});
  const strandReadback=renderFrame(0);
  await retireFrame(timer.submitted(),strandReadback);
}
let warmReadback;`);
  edit("fSun.add(sky.params, 'elevation', -2, 70,", "fSun.add(sky.params, 'elevation', -2, 85,");
  // Stop down toward daylight outside the portal, preserve shadow detail
  // when facing the illuminated pool. Vary smoothly on a free-camera turn.
  edit("ui.exposure * uwComp *",`ui.exposure * uwComp *
    ((inspection[ui.view] ?? ui.view) === 'Sea cave'
      ? .31 + .24 * Math.max(0,-cam.forward[0]) + .46 * Math.min(1,Math.max(0,(cam.eye[0]-(${west})-2)/13))
      : 1) *`);
  const anchor="  inspect('Gorge overlook',";
  edit(anchor,Object.keys(caveViews).slice(1).map(name=>"  inspect('"+name+"','Sea cave',"+camera(name)+");").join('\n')+'\n'+anchor);
  const lagoon='  // An enclosed morning lagoon';
  edit(lagoon,"  const sheltered = parent === 'Lagoon' || parent === 'Sea cave';\n"+lagoon);
  code=code.replaceAll("parent === 'Lagoon' ?","sheltered ?")
    .replace("parent === 'Lagoon' || inland ?","sheltered || inland ?");
  return code;
}
