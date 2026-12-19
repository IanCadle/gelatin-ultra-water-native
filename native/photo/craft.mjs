// Contact lighting is evaluated in ski space. No new draw or history texture.
// The material stays on the moving hull, including when its keel clears the sea.
export function transform(code,id) {
  if (!['scene/jetSkiMesh.js','scene/jetSkiFinish.js','scene/terrain.js','water/OceanSurface.js'].includes(id)) return code;
  code=code.replaceAll('\r\n','\n');
  const edit=(from,to)=>{
    if(code.split(from).length!==2)throw Error('Check craft transform '+id+' at '+from.slice(0,64));
    code=code.replace(from,()=>to);
  };
  if (id==='scene/jetSkiMesh.js') {
    // Round off the two running surfaces and stem. Keep the spray rails,
    // keel and rubbing strake as creases. Topology and baked AO are unchanged.
    edit('[carbon, ink], true, true);', `[carbon, ink], (edge,z) =>
    edge===0 ? .79-.57*Math.max(0, Math.min(1,(z-.96)/.66)) :
    edge===6||edge===7 ? .21 : edge<7 ? .77 : .96, true);`);
  }
  if (id==='scene/jetSkiFinish.js') {
    // Glass and gelcoat pick up small spray beads. The droplet normal uses
    // continuous local coordinates, keeping derivatives off cell boundaries.
    edit('  let change = (dpdxFine(relief)', `  let filmUV = vec2f(p.z-.48*p.x, p.y+.47*p.x+.08*p.z);
  let uvx = dpdxFine(filmUV);
  let uvy = dpdyFine(filmUV);
  let beadUV = filmUV*42.+vec2f(.36,-.27)*folds;
  let cell = floor(beadUV);
  var hsh = fract(vec3f(cell.xyx)*vec3f(.1031,.1030,.0973));
  hsh += dot(hsh, hsh.yzx+33.33);
  let rng = fract((hsh.xxy+hsh.yzz)*hsh.zyx);
  let offset = (fract(beadUV)-.5-(rng.xy-.5)*.62)*vec2f(1.,.83);
  let extent = .035 + .114*rng.z*rng.z;
  let footprint = max(length(uvx),length(uvy))*42.;
  let cap = 1.-smoothstep(.25,1.,dot(offset,offset)/(extent*extent));
  let beads = cap*(1.-smoothstep(.108,.39,footprint))*smoothstep(.16,.54,rng.z+.38*grain)*
              select(.0,1.,glass||paint||(!fabric&&p.y<.165));
  let filmGrad = -.91*beads/extent*offset;
  let streak = smoothstep(-.066,.115,grain+.23*folds);
  if (cloth) {
    let soaked = (.14+.46*damp+.22*streak)*(.31+.69*max(wet,grip));
    rough -= .18*soaked;
    base *= 1.-.29*soaked;
    sheen *= 1.-.63*soaked;
  } else {
    let film = clamp(.11+.57*wet+.31*streak,0.,1.);
    base *= 1.-film*(.044+.081*streak);
    coat = mix(coat,1.,max(beads,.39*film*(1.-saddle)));
    rough = max(.075,rough-.075*film-.13*beads);
  }
  let ripples = dot(filmGrad,uvx)*u + dot(filmGrad,uvy)*v;
  let change = sign(det)*ripples + (dpdxFine(relief)`);
  }
  if(id==='scene/terrain.js') {
    // Caustics sample the wave entry point. Penumbra on the bed expands
    // with depth because the overhead refracting facets span many angles.
    for (const name of ['direct','shade']) edit('let '+name+' = sampleCombinedShadow(vec3f(entry.x, 0.05, entry.y));',
      'let '+name+' = bedLightAt(vec3f(entry.x, 0.05, entry.y),wdepth);');
    edit('fn materialNormal(',`fn bedLightAt(at: vec3f, depth: f32) -> f32 {
  let sun = sampleSunShadowOnly(at);
  let movable = sampleFloatShadow(at);
  let mixLight = smoothstep(.18,4.9,depth);
  return min(sun,mix(movable,1.,mixLight*.86));
}

fn materialNormal(`);
  }
  if(id==='water/OceanSurface.js') {
    edit('  let shadow = sampleCombinedShadow(i.worldPos);',`
  let coastShadow = sampleSunShadowOnly(i.worldPos);
  let mobileShadow = sampleFloatShadow(i.worldPos);
  let shadow = min(coastShadow,mobileShadow);
  var volumeLight = shadow;
  var hullShade = 0.;
  var churn = 0.;
  if (!SKIP_WAKE && u_w.jet.x > .5) {
    let dp = i.worldPos.xz-u_w.jetTrack[0].xy;
    if (dot(dp,dp)<49.) {
      // Approximate a shallow optical integral down the view ray. Project
      // toward the surface along the transmitted sun direction. Keep the
      // real surface silhouette for direct glints, crest light and foam.
      let tv = refract(-V,vec3f(0.,1.,0.),.75019);
      let ts = refract(-sunDir,vec3f(0.,1.,0.),.75019);
      let slope = tv.xz/max(.36,-tv.y)-ts.xz/max(.36,-ts.y);
      let stepSun = vec3f(slope.x,0.,slope.y);
      let s1 = sampleFloatShadow(i.worldPos+.41*stepSun);
      let s2 = sampleFloatShadow(i.worldPos+1.24*stepSun);
      let part = .23*mobileShadow+.26*s1+.17*s2+.34;
      volumeLight = min(coastShadow,mix(part,mobileShadow,smoothstep(22.,49.,dot(dp,dp))));
      // Solve for the inclined keel and the nearest chine. z is measured
      // forward from the saddle, x to starboard, in metres.
      let attitude = u_w.jetAttitude[0];
      let z = dot(dp,attitude.xy);
      let x = dot(dp,vec2f(attitude.y,-attitude.x));
      let nose = max(0.,z-.65);
      let tail = max(0.,-z-.88);
      let beam = max(.035,.612-.061*z*z-.33*nose*nose-.108*tail*tail);
      let section = min(1.,abs(x)/beam);
      let forward = z+.84;
      let keel = -.303+.045*forward*forward+.251*nose*nose+.205*tail*tail;
      let baseY = u_w.jetNozzle[0].z-.018+(z+1.675)*attitude.z+x*attitude.w;
      let bottom = baseY+keel+(.15+.212*section)*section*(1.-.52*nose);
      let gap = bottom-i.worldPos.y;
      let side = max(abs(x)-beam,0.);
      let end = max(0.,abs(z-.0375)-1.6375);
      let r2 = side*side+end*end;
      let dist2 = r2 + max(gap,0.)*max(gap,0.);
      hullShade = exp(-dist2*7.3)*(1.-smoothstep(.38,.94,-gap));
      let pressure = clamp(u_w.jetWater[0].w,0.,1.);
      churn = exp(-r2*6.4)*(1.-smoothstep(.16,.57,gap))*(1.-smoothstep(.26,.85,-gap))*
               smoothstep(-.06,.54,1.-z)*pressure;
    }
  }`);
    edit('(.13 + .87*shadow)', '(.13 + .87*volumeLight)');
    edit(' * scatterCol * sun;', ' * scatterCol * sunColor * volumeLight;');
    edit('let beam = sun * exp(-absorption * chord);',
         'let beam = sunColor * volumeLight * exp(-absorption * chord);');
    edit('T = exp(-(extinction + .063 * aeration) * opticalPath);',
         'T = exp(-(extinction + .063 * aeration) * opticalPath - vec3f(2.22,1.66,1.32)*churn*min(opticalPath,.74));');
    edit('  // Aerial perspective into horizon sky',`
  // The nearby hull blocks a progressively larger part of the sky
  // hemisphere as the gap closes. No fixed dark footprint during a jump.
  col *= 1.-hullShade*vec3f(.42,.34,.29);
  // Aerial perspective into horizon sky`);
  }
  return code;
}
