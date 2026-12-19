// The stem has its own cylindrical unwrap. A projected X + .73Z coordinate
// collapsed two sides of the bole, and perturbing it with the rock noise
// stretched every leaf scar into a marbled streak at close range.
function palmStem(geo, bend, detailed) {
  const sides = detailed ? 14 : 5;
  const heights = detailed
    ? [-.59, .117, .432, .729, .773, 1.184, 1.23, 1.735, 1.778,
       2.491, 2.534, 3.024, 3.065, 3.818, 3.866, 4.904, 6.19,
       7.605, 8.945, 10.06, 10.654, 11.]
    : [-.59,.36,2.85,5.97,9.35,11.];
  const tone = [.243,.189,.147], uv = [];
  function point(x,y,z,nx,ny,nz,light,u,v) {
    const vertex = geo.point(x,y,z,nx,ny,nz,tone,light);
    uv[2*vertex]=u;
    uv[2*vertex+1]=v;
    return vertex;
  }
  // The lowest broad flutes follow the fibre axis. A few older leaf scars
  // still stand proud of the shaft. Finer rings come from the bark plate.
  let prior = 0;
  for(let j=0; j<heights.length; j++) {
    const h = heights[j];
    const t = Math.max(0,(h+.5)/11.5);
    const old = detailed && j>=3 && j<=14;
    const scar = old ? Math.floor((j-1)/2) : j;
    const groove = old && j%2===1;
    const lip = old && !groove;
    const radius = .245-.118*t+.20*(1-t)**10+.19*t**13;
    const taper = (.118+2*(1-t)**9-2.47*t**12)/11.5;
    const axis = (3.45-2.68*t+1.351*Math.cos(t*Math.PI)-.49*Math.cos(t*2*Math.PI))/11.5;
    const light = j ? .82+.177*Math.min(1,h*.95)-.36*t**7 : .28;
    // Carry a dense, continuous skirt through the sand. A staggered fan
    // left sharp points wherever a sloping dune intersected the triangles.
    const count = detailed && j<2 ? 2*sides : sides;
    const start = uv.length/2;
    for(let i=0; i<=count; i++) {
      // Duplicate the seam exactly. Only the UV differs across it.
      const a = 2*Math.PI*(i%count)/count;
      const x = Math.cos(a), z = Math.sin(a);
      const swell = .039*Math.cos(a*2+.28*h)+.024*Math.sin(3*a-.59*h);
      const flutes = Math.cos(5*a+.38*h) * (.009+.028*(1-t)**12);
      const chip = .60 + .25*Math.sin(a*2+scar*1.87) + .14*Math.cos(a*5-scar*1.56);
      const r = radius*(1+swell+flutes) + chip*(lip ? .006 : groove ? -.005 : 0);
      const waviness = .024*Math.sin(a+scar*1.79) + .008*Math.cos(3*a-.7*scar);
      const y = h + (j===0 || j===heights.length-1 ? 0 : waviness);
      const center = bend(Math.max(0,(y+.5)/11.5));
      const ny = taper-x*axis + chip*(groove ? -.128 : lip ? .048 : 0);
      const k = light*(1-.26*chip*Number(groove)+.06*chip*Number(lip)+.038*Math.cos(a*4-.5*h));
      const p = point(center+x*r,y,z*r,x,ny,z,k,
        i/count+.009*Math.sin(.83*h)+.002*Math.sin(3*a+1.4*h),
        -h-.009*Math.cos(2*a+.67*h)-.008*Math.sin(a));
      if(i && j) {
        if(detailed && j===2) {
          const mid = prior+2*i-1;
          geo.cap(mid-1,p-1,mid);
          geo.cap(p-1,p,mid);
          geo.cap(mid,p,mid+1);
        } else geo.quad(prior+i-1,p-1,p,prior+i);
      }
    }
    prior = start;
  }
  // The ordinary mesh keeps its linear colours for headless checks. UV
  // packing happens once during scenery upload, before the buffers exist.
  const finish=geo.mesh;
  geo.mesh=()=>Object.assign(finish(),{barkUV:new Float32Array(uv)});
}

// Build both tangent directions directly from the interpolated UV. This
// follows the true trunk lean, per-tree scale, yaw and wind deformation.
const barkShading = `
fn barkNormal(world: vec3f, n: vec3f, p: vec3f, plant: PlantTissue) -> vec4f {
  let stemDX = dpdx(plant.uv);
  let stemDY = dpdy(plant.uv);
  let tx = dpdx(world);
  let ty = dpdy(world);
  if (!plant.bark) { return vec4f(n,1.); }
  let geom = textureSampleGrad(sandTex,linRepSmp,plant.uv,17,stemDX,stemDY);
  var xy = 2.*geom.rg-1.;
  var cavity = geom.b;
  // Resolve the narrow fibre splits at inspection distance. Keep the U
  // multiplier integral so both sides of the longitudinal seam agree.
  let footprint = max(dot(stemDX,stemDX),dot(stemDY,stemDY));
  if (footprint < .000013) {
    let weight = 1.-smoothstep(.000001,.000013,footprint);
    let freq = vec2f(6.,4.13);
    let micro = textureSampleGrad(sandTex,linRepSmp,plant.uv*freq + vec2f(.17,p.z),17,
                                  stemDX*freq,stemDY*freq);
    xy += (.59*weight)*(2.*micro.rg-1.);
    // Alpha is local height with the broad illumination removed. Colour
    // the individual splinters even on the unlit side of the trunk.
    let splits = 1.83*(micro.a-.489)-.38*(1.-micro.b);
    cavity *= 1.+weight*clamp(splits,-.44,.33);
  }
  let a = cross(ty,n);
  let b = cross(n,tx);
  let tu = a*stemDX.x + b*stemDY.x;
  let tv = a*stemDX.y + b*stemDY.y;
  let scale = sign(dot(tx,a))*inverseSqrt(max(1.e-18,max(dot(tu,tu),dot(tv,tv))));
  let tilt = (tu*xy.x + tv*xy.y)*scale;
  let normal = normalize(n+tilt*(.94*inverseSqrt(1.+1.4*dot(tilt,tilt))));
  return vec4f(normal,cavity);
}
`;

export function transform(code,id) {
  if(id!=='scene/groves.js' && id!=='scene/terrain.js') return code;
  code=code.replaceAll('\r\n','\n');
  function edit(a,b) {
    if(code.split(a).length!==2) throw Error('Check bark adapter in '+id+' near '+a.slice(0,60));
    code=code.replace(a,()=>b);
  }
  function block(a,b,value) {
    const first=code.indexOf(a),end=code.indexOf(b,first);
    if(first<0||end<=first) throw Error('Check palm section '+a);
    edit(code.slice(first,end),value);
  }
  if(id==='scene/groves.js') {
    edit('function palm(detailed) {',palmStem.toString()+'\n\nfunction palm(detailed) {');
    edit('blade = randomStream(239), scar = randomStream(591);','blade = randomStream(239);');
    block('  const sides = detailed ? 8 : 5;', '  const bend = t =>','');
    block('  for (let j = 0; j <= levels; j++) {','  // Keep the same crown',
      '  palmStem(geo,bend,detailed);\n\n');
    return code;
  }
  // Offline visibility only asks for transformed geometry.
  if(!code.includes('let stemDX = dpdx(plant.uv);')) return code;
  const indices='    indices.set(mesh.indices, firstIndex);';
  edit(indices,`    if (mesh.barkUV) {
      const coords = mesh.barkUV;
      for (let i=0; i<coords.length/2; i++) {
        const at = 9*(baseVertex+i)+6;
        vertices[at] = 1+coords[2*i];
        vertices[at+1] = coords[2*i+1];
        vertices[at+2] = -mesh.colors[3*i]/.243;
      }
    }
`+indices);
  const warmth='      materialPoint.y += (.19 * v.pos.y + 1.07) * warmth;';
  edit(warmth,warmth+`
      if (v.col.b < 0.) {
        // A whole number of wraps plus a per-tree origin keeps the seam
        // continuous. V follows real growth height rather than model XZ.
        let pitch = mix(.98,1.14,fract(phase*1.776));
        materialPoint = vec3f(v.col.r + warmth, v.col.g*pitch+fract(phase*2.739), -16.+.0625*v.pos.y);
        col = (vec3f(.243,.189,.147)+warmth*vec3f(.035,.006,-.014)) * (-v.col.b);
      }`);
  edit('let bark = c.r > c.g && c.b > 0.60 * c.g;', 'let bark = p.z < -15.;');
  block('  let plantUV = select(', '  let plate = textureSample(sandTex,linRepSmp,plantUV,',
    '  let plantUV = select(vec2f(blade.x*.43,blade.y*1.2),p.xy,bark);\n');
  edit('let stem = linearPlate(plate.rgb) * grain * vec3f(.97,1.02,1.10);',`
  let rootDamp = 1.-smoothstep(-.07,.33,16.*(p.z+16.));
  let stemTone = clamp(c / vec3f(.243,.189,.147),vec3f(.14),vec3f(1.29));
  let stem = linearPlate(plate.rgb) * stemTone * vec3f(1.04,.99,.94)
           * (1.-rootDamp*vec3f(.48,.42,.46));`);
  edit('mix(wood, stem, .56)','stem');
  block('    let stemDX = dpdx(plant.uv);','    rough = mix(select(.68,.82,plant.bark)',`
    let bole = barkNormal(i.wPos,N,i.jetLocal,plant);
    N= bole.xyz;
    albedo *= bole.w;
`);
  edit('rough = mix(select(.68,.82,plant.bark), plant.roughness, .42);',
    'rough = select(mix(.68,plant.roughness,.42),clamp(plant.roughness,.56,.94),plant.bark);');
  edit('color = plant.pigment * vec3f(0.83, 0.78, 0.69);',`
    let bole = barkNormal(p,N,i.jetLocal,plant);
    N = bole.xyz;
    color = plant.pigment * vec3f(0.83,0.78,0.69)*bole.w;`);
  const hook='fn plantTissue(p: vec3f, c: vec3f) -> PlantTissue {';
  edit(hook,barkShading+'\n'+hook);
  return code;
}
