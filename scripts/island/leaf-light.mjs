// A spray is a curved strip. Its coordinate system follows the stem, so
// each half of a paired frond carries a row of individually lit leaflets.
// No noise mask or projected texture determines where a leaf ends.
const leaflets = /* wgsl */ `
fn sprayLeaf(uv:vec2f) -> vec4f {
  let radius = abs(uv.y);
  let side = select(-1.,1.,uv.y>0.);
  let station = (uv.x-.18*radius+.036*radius*radius)*6.7-.45+.16*side;
  let node = floor(station+.5);
  let dye = fract(node*(.618+.173*side)+.314*side);
  let taper = node-2.27;
  let reach = clamp(.726+.286*dye-.037*taper*taper,.29,.99);
  let t = radius/reach;
  // A curved midrib carries each tip a little to either side. Keep the
  // broadest part of the blade inside its station to avoid straight cuts.
  let arc = (dye-.5)*t*(.43*t-.12);
  return vec4f(t,station-node+arc,node,dye);
}

fn sprayCoverage(uv:vec2f, footprint:vec2f) -> f32 {
  let leaf = sprayLeaf(uv);
  let edge = .018+min(.29,3.35*footprint.x+.65*footprint.y);
  let t = leaf.x;
  let shoulder = (.41+.054*leaf.w)+(leaf.w-.5)*.39*(saturate(t)-.5);
  let halfWidth = shoulder*4.*t*(1.-t);
  let opening = select(-1.,halfWidth-abs(leaf.y),leaf.z>=0. && leaf.z<6.);
  let stem = .033-.021*uv.x-abs(uv.y);
  let end = (uv.x-.794)*4.855;
  let terminal = .87*end*(1.-end)-abs(uv.y);
  let margin = max(opening,2.1*max(stem,terminal));
  let alpha = smoothstep(-edge,edge,margin);
  // As the individual blades shrink below a pixel, conserve their
  // approximate projected coverage without the periodic sparkle.
  let unresolved = smoothstep(.065,.202,footprint.x+.19*footprint.y);
  let envelope = .94-1.6*(uv.x-.49)*(uv.x-.49);
  return mix(alpha,.66*(1.-smoothstep(envelope-.23,envelope+.11,abs(uv.y))),unresolved);
}
`;

const foliage = /* wgsl */ `
fn sprayColor(i:TerOut) -> vec4f {
  let footprint = fwidth(i.jetLocal.xy);
  let lit = shadeTerrain(i,false).color;
  if(i.jetLocal.z<=39.) { return lit; }
  return vec4f(lit.rgb,sprayCoverage(i.jetLocal.xy,footprint));
}
@fragment fn fs_sprays(i:TerOut) -> @location(0) vec4f {
  return sprayColor(i);
}
@fragment fn fs_sprays_single(i:TerOut) -> @location(0) vec4f {
  let layer = sprayColor(i);
  if(layer.a<.45){discard;}
  return vec4f(layer.rgb,1.);
}
`;

export function transform(source,id){
  if(id!=='scene/terrain.js')return source;
  function edit(from,to){
    if(!source.includes(from))throw new Error('leaf-light: missing '+from.slice(0,64));
    source=source.replace(from,to);
  }
  function replaceBlock(start,end,replacement){
    const a=source.indexOf(start),b=source.indexOf(end,a);
    if(a<0||b<0)throw new Error('leaf-light: missing '+start);
    source=source.slice(0,a)+replacement+source.slice(b);
  }
  // A negative U on a woody vertex denotes fluted hardwood. Use the
  // longitudinal wood pair instead of the palm's horizontal leaf scars.
  edit('materialPoint = vec3f(v.col.r + warmth, v.col.g*pitch+fract(phase*2.739), -16.+.0625*v.pos.y);',`
        let hardwood = v.col.r<0.;
        let u = select(v.col.r,-1.-v.col.r,hardwood)+warmth;
        let lengthV = v.col.g*pitch+fract(phase*2.739);
        materialPoint = select(vec3f(u,lengthV,-16.+.0625*v.pos.y),
          vec3f(u,lengthV*1.27,-32.+.0625*v.pos.y),hardwood);`);
  edit('  let bark = p.z < -15.;','  let bark = p.z < -15.;\n  let hardwood = p.z < -28.;');
  // The wrap is integral around a branch. Existing filtered strata
  // samples gently turn the grain as it climbs past knots and forks.
  edit('  let a = textureSample(strataTex, linRepSmp, coarse);',`  let a = textureSample(strataTex, linRepSmp, select(coarse,p.xy*vec2f(1.,.43),hardwood));`);
  edit('select(fine,leafGrain,mapped) + 0.025 * a.r','select(select(fine,leafGrain,mapped),p.xy*vec2f(3.,.77),hardwood) + 0.025 * a.r');
  edit('  let plantUV = select(vec2f(blade.x*.43,blade.y*1.2),p.xy,bark);',`  let grainWarp = vec2f(.052*(a.r-.5)+.009*(b.b-.5),.031*(a.b-.5));
  let plantUV = select(vec2f(blade.x*.43,blade.y*1.2),select(p.xy,p.xy+grainWarp,hardwood),bark);`);
  edit('plantUV,select(18,16,bark)', 'plantUV,select(select(18,16,bark),14,hardwood)');
  edit('  let rootDamp = 1.-smoothstep(-.07,.33,16.*(p.z+16.));',`  let height = 16.*(p.z+select(16.,32.,hardwood));
  let rootDamp = 1.-smoothstep(-.07,.33,height);`);
  edit('16.*(p.z+16.)+.44*a.r','height+.44*a.r');
  edit('  let stem = linearPlate(plate.rgb) * stemTone * cambium',`  let tannin = mix(vec3f(.47,.34,.22),vec3f(.82,.79,.71),smoothstep(.26,.74,a.r+.38*b.b));
  let sapwood = linearPlate(plate.rgb);
  let hardwoodGrain = mix(sapwood,vec3f(.181,.157,.13),.29)*tannin;
  let stem = select(sapwood,hardwoodGrain,hardwood) * stemTone * cambium`);
  edit('  let geom = textureSampleGrad(sandTex,linRepSmp,plant.uv,17,stemDX,stemDY);',`  let barkLayer = select(17,15,p.z < -28.);
  let geom = textureSampleGrad(sandTex,linRepSmp,plant.uv,barkLayer,stemDX,stemDY);`);
  edit('plant.uv*freq + vec2f(.17,p.z),17,','plant.uv*freq + vec2f(.17,p.z),barkLayer,');
  replaceBlock('      if(v.col.g<0. && v.col.b>=0. && v.col.r>=0.){','      let tint = select(vec3f(0.0),',`
      if(v.col.g<0. && v.col.b>=0. && v.col.r>=0.){
        materialPoint = vec3f(v.col.r,v.col.g+2.,41.);
        materialPoint.y *= 1.09+.14*warmth+.09*materialPoint.y*(v.col.b-.81);
        let vigor = smoothstep(.41,1.42,v.col.b);
        col = mix(vec3f(.022,.080,.032),vec3f(.048,.132,.031),vigor)*v.col.b;
      }
`);
  edit('fn plantTissue(',leaflets+'fn plantTissue(');
  edit('p.xy*1.27,crownLeaf);',`sprayUV/vec2f(.43,1.2),crownLeaf);`);
  edit('  let crownLeaf = p.z>39.;',`  let crownLeaf = p.z>39.;
  let terminalT = (p.x-.794)*4.855;
  let terminal = .87*terminalT*(1.-terminalT)>abs(p.y);
  let leaflet = select(sprayLeaf(p.xy),vec4f(terminalT,p.y*2.15,6.,.41),terminal);
  let sprayUV = vec2f(.13+.73*leaflet.x+.06*leaflet.w,.496+.76*leaflet.y);
  let bladeWidth = min(.54,6.7*fwidth(p.x)+1.2*fwidth(p.y));`);
  replaceBlock('  if(crownLeaf) {','  if(mapped) {',`  if(crownLeaf) {
    let fold = abs(leaflet.y);
    let along = saturate(leaflet.x);
    let rib = (1.-smoothstep(.007,.032-.015*along+.5*bladeWidth,fold))*(1.-smoothstep(.039,.22,bladeWidth));
    let secondary = (along-fold*(.36+.17*leaflet.w-.28*fold))*(8.+5.*leaflet.w);
    let arc = abs(fract(secondary)-.5);
    let veins = (1.-smoothstep(.009,.083+bladeWidth,arc))*(1.-smoothstep(.036,.108,bladeWidth));
    let spots = smoothstep(.36,.69,b.b+.31*a.g-.23*a.r);
    let gold = leaflet.w*.36+.29*along+.32*spots;
    let hue = mix(vec3f(.49,.88,1.14),vec3f(1.84,1.23,.62),gold);
    let grainLight = .73+.41*smoothstep(.04,.26,leafPhoto.g)+.36*(a.r+b.b-.85);
    let roll = 1.+.21*clamp(leaflet.y*9.,-1.,1.)-.48*fold;
    let pigment = hue*grainLight*roll*(.82+.26*leaflet.w+.25*along);
    let sunlit = c*(pigment + vec3f(1.42,.61,.23)*(1.13*rib+.29*veins));
    let axis = 1.-smoothstep(.006,.026+.17*bladeWidth,abs(p.y));
    return PlantTissue(mix(sunlit,c*vec3f(1.98,1.,.51),axis),false,plantUV,.53);
  }
`);
  // The vein runs along U. Use its transverse surface gradient to turn
  // the light at each fold, even when branches bend or rotate in wind.
  edit('    if(px>.00065) { return vec4f(n,1.); }',`    if (p.z>39.) {
      if (px>.21) { return vec4f(n,1.); }
      let leaf = sprayLeaf(p.xy);
      let tangent = cross(ty,n);
      let axis = cross(n,tx);
      let across = tangent*stemDX.y+axis*stemDY.y;
      let scale = sign(dot(tx,tangent))*inverseSqrt(max(1.e-18,dot(across,across)));
      let curl = (.51-.34*leaf.w)*clamp(leaf.y*5.,-1.,1.)+.29*leaf.w-.14;
      let bend = curl*scale*(1.-smoothstep(.002,.21,px));
      return vec4f(normalize(n+across*bend),1.);
    }
    if(px>.00065) { return vec4f(n,1.); }`);
  const shadow='    if (shadow<0.) { shadow=sampleCombinedShadow(shadowAt); }';
  edit(shadow,shadow+`
    if (surfaceMode()==3u && i.jetLocal.z>39.) { shadow = .18+.82*shadow; }`);
  edit('@fragment\nfn fs_terrain(',foliage+'@fragment\nfn fs_terrain(');
  edit("entryPoint: grains ? 'fs_grains' : 'fs_terrain'", "entryPoint: grains ? 'fs_grains' : mode===3 ? (msaa>1?'fs_sprays':'fs_sprays_single') : 'fs_terrain'");
  edit('multisample: { count: msaa },','multisample: { count: msaa, alphaToCoverageEnabled: msaa>1 && mode===3 },');
  return source;
}
