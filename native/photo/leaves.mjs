// Leaf meshes share the original instance buffers. Each plant keeps its
// buried stem positions, longitudinal curve and tip across the three cuts.
function littoralLeaves(round, detail) {
  const geo=plant(), random=randomStream(round ? 2481 : 132);
  const colours=round ? [[.034,.119,.046],[.024,.085,.035],[.071,.151,.051]]
    : [[.046,.136,.033],[.084,.172,.045],[.028,.088,.036]];
  const ribs=[], roots=[];
  for (let j=0;j<3;j++) {
    const x=.37*Math.cos(2.4*j), z=.37*Math.sin(2.4*j);
    const root=geo.point(x,-.27,z,x,.4,z,colours[2],.09,0,0,.5);
    roots.push(root);
    for(let i=0;i<(round?4:2);i++) {
      const age=(j+.66*i)/4;
      // Open the pair outwards from the buried stem. The previous wide
      // angles sent opposite blades through the middle of their neighbour.
      const a=round ? j*2.13 + (i-1.5)*.65 + random()*.22
        : j*2.13 + (i-.5)*1.09 + random()*.19;
      const dx=Math.cos(a),dz=Math.sin(a);
      // Short, broad seaside leaves form the lower skirt. The taller
      // blades unfurl above them, twist in the wind, then droop.
      const length = round ? 1.05+.78*random()+j*.12 : 1.22+.27*i+.77*random();
      const tipY = round ? .58+(1.12-.22*j)*random() : 1.63-.24*j-.77*i+.53*random();
      const arch = round ? .5+.27*random() : .64+.3*random();
      const width = round ? .162+.102*random() : .257+.137*random();
      const sweep = (random()-.5)*(round ? .38 : .61), roll=(random()-.5)*.93;
      const seed=random(), ripple=seed*6.28;
      const colour=colours[(i+2*j)%3];
      const camber = round ? .24 : .33;
      function point(t,side) {
        const v=Math.max(0,(t-.17)/.83);
        const fullness=Math.sin(Math.PI*v)**(round ? .54 : .76);
        const w=side*width*Math.max(.049*(1-t),fullness) *
          (1+.067*Math.sin(12*t+ripple+side*2.4)+.03*Math.sin(27*t-2.11*side));
        const offset=sweep*t*t+w;
        const tilt=roll*t+.105*Math.sin(7*t+ripple);
        const y=-.27+(tipY+.27)*t+4*t*(1-t)*arch + w*(tilt-camber*w/width);
        const across=2*camber*w/width-tilt;
        const slope=((8*t-4)*arch-tipY-.27 - w*(roll+.735*Math.cos(7*t+ripple))-2*t*sweep*across)/length;
        const base=.11+.89*Math.min(1,t*1.67);
        const occlusion=base*(.85+.21*seed)*(1-.19*age)*(1-.13*side*side);
        const tint=[colour[0]+age*.048*t**5,colour[1]*(1-age*.27*t**5),colour[2]];
        const idx=geo.point(x+dx*t*length-dz*offset,y,z+dz*t*length+dx*offset,
          dx*slope-dz*across,1,dz*slope+dx*across,tint,occlusion,t,w/width,seed);
        if (t>=.23) ribs.push(idx);
        return idx;
      }
      // Identical shoulders and tip on all cuts. The near cut spends
      // two curved wings per station and a narrow folded petiole.
      const tip=point(1,0);
      if (detail===2) {
        const rows=round ? [.18,.25,.36,.47,.58,.69,.79,.89,.953]
          : [.17,.2,.23,.265,.3,.35,.39,.435,.48,.525,.57,.616,.66,.705,.75,.795,.84,.88,.92,.95,.973,.987];
        let l=root,r=root,m=root;
        for (let k=0;k<rows.length;k++) {
          const t=rows[k], mid=point(t,0);
          const margin=sign=>{
            // Scallops along the outer edge from small wind tears. Keep
            // the torn lip attached to the midrib through both neighbours.
            const nick=!round && k>6 && k<18 && (j*4+i+k+sign)%13===0;
            return point(t,sign*(nick ? .805 : 1));
          };
          const left=margin(-1),right=margin(1);
          if (k===0) {
            geo.cap(root,left,mid);geo.cap(root,mid,right);
          } else {
            geo.quad(l,left,mid,m);geo.quad(m,mid,right,r);
          }
          l=left;r=right;m=mid;
        }
        geo.cap(l,tip,m);geo.cap(m,tip,r);
      } else if(round) {
        const l=point(.58,-1),r=point(.58,1);
        geo.cap(root,l,r);
        if(detail===0)geo.cap(l,tip,r);
        else {
          const a=point(.89,-1),b=point(.89,1);
          geo.quad(l,a,b,r);geo.cap(a,tip,b);
        }
      } else {
        // Restrict changes to the panel density. The silhouette has the
        // same sweep, twist and width in the mirror, shadow and main pass.
        const rows=detail?[.17,.3,.48,.57,.75,.84,.92]:[.3,.57,.84];
        let l=root,r=root;
        for(const t of rows) {
          const a=point(t,-1),b=point(t,1);
          if(l===root)geo.cap(root,a,b);else geo.quad(l,a,b,r);
          l=a;r=b;
        }
        geo.cap(l,tip,r);
      }
    }
  }
  const mesh=geo.mesh();
  if (detail===1) mesh.closeLeaves=littoralLeaves(round,2);
  if (detail===2) {mesh.ribs=ribs; mesh.roots=roots;}
  return mesh;
}

function duneGrass(near) {
  const geo=plant(), random=randomStream(773);
  const ribs=[], roots=[];
  for(let i=0;i<16;i++) {
    const age=i/15, a=i*2.39996+random()*.43;
    const dx=Math.cos(a), dz=Math.sin(a);
    const h=.54+random()*.29-.19*age, root=.067*age+.034*random();
    const bend=.054+.21*age+.096*random(), fall=.835*age*age;
    const colour=random()>age*.56?[.093,.174,.043]:[.258,.217,.086];
    const twist=1.44*(random()-.5), width=.006+.008*random(), seed=random();
    const rows=near?10:3;
    for(let j=0;j<=rows;j++) {
      const t=j/rows, r=root+bend*t*t, angle=a+t*twist;
      const hh=h*(t+fall*t*(.59-t))-.123;
      const w=width*(1-t**1.4);
      const x=dx*r+.082*t*t, z=dz*r, nx=Math.cos(angle), nz=Math.sin(angle);
      const rise=h*(1+fall*(.59-2*t));
      const sideSlope=-2*t*(nx*(dx*bend+.082)+nz*dz*bend);
      const light=(.81+.33*seed)*(.032+1.13*t*t*(2.-t));
      const left=geo.point(x+nz*w,hh,z-nx*w,nx*rise,sideSlope,nz*rise,colour,light,t,-w*6,seed);
      if(!j) roots.push(left,left+1);
      if(near && t>=.6) ribs.push(left);
      if(j===rows) {geo.cap(left-2,left-1,left);break;}
      geo.point(x-nz*w,hh,z+nx*w,nx*rise,sideSlope,nz*rise,colour,light*1.07,t,w*6,seed);
      if(j)geo.quad(left-2,left-1,left+1,left);
    }
  }
  const mesh=geo.mesh();
  if (!near) mesh.closeLeaves=duneGrass(true);
  else {mesh.ribs=ribs;mesh.roots=roots;}
  return mesh;
}

// Fit the leaf cluster to the same triangle height field as the ground.
// Only the low coastal apron needs this test. Tall clumps deep on the
// volcanic ridge have their own shelf constraints. Anchors remain buried.
function fitLeaves(groves,heightAt) {
  if (!groves.thicket?.closeLeaves) return;
  function fit(p,mesh,grass) {
    if (p.y>8) return;
    const v=mesh.positions;
    // A small number of plants spread across two steep triangles.
    // Reduce their footprint before lifting the crown off the soil.
    for(let attempt=0;attempt<=6;attempt++) {
      const c=Math.cos(p.yaw)*p.size, s=Math.sin(p.yaw)*p.size;
      let low=Infinity;
      for(const at of mesh.roots){
        const dx=v[3*at], dz=v[3*at+2];
        low=Math.min(low,heightAt(p.x+c*dx+s*dz,p.z-s*dx+c*dz));
      }
      const cap=low+(grass ? .073 : .14)*p.height;
      let lift=p.y, height=p.height;
      for(const k of mesh.ribs) {
        const x=v[3*k],y=v[3*k+1],z=v[3*k+2];
        const surface=heightAt(p.x+c*x+s*z,p.z-s*x+c*z)+(grass ? .009 : .035);
        lift=Math.max(lift,surface-p.height*y);
        height=Math.max(height,(surface-cap)/y);
      }
      if(height<=1.32*p.height || attempt===6) {
        p.y=Math.min(lift,cap);
        p.height=Math.min(p.height*1.32,height);
        return;
      }
      p.size*=.84;
    }
  }
  for(const p of groves.scrub) fit(p,(p.bracken?groves.bracken:groves.thicket).closeLeaves,false);
  for(const p of groves.grass) fit(p,groves.marram.closeLeaves,true);
}

function groves(edit,replace) {
  replace('function thicket(detailed) {','function marram() {',
    littoralLeaves.toString()+'\nfunction thicket(detailed) { return littoralLeaves(false,detailed?1:0); }');
  replace('function seaGrape(detailed) {','function windwardGroves(',
    'function seaGrape(detailed) { return littoralLeaves(true,detailed?1:0); }');
  replace('function marram() {','function rootGrass(',
    duneGrass.toString()+'\nfunction marram() { return duneGrass(false); }');
  edit('function plant() {','function plant() {\n  const leafUV=[];');
  edit('function point(x, y, z, nx, ny, nz, color, light) {',
    'function point(x, y, z, nx, ny, nz, color, light, t, side, seed) {');
  edit('    const i = positions.length / 3;',
    '    const i = positions.length / 3;\n    if(t!=null) leafUV.push(i,t,side,seed);');
  edit('  function mesh() {\n    return {','  function mesh() {\n    return { leafUV,');
  edit('  for (let i = 0; i < sedge.colors.length; i += 3) {',
    '  for (const blade of [sedge,sedge.closeLeaves]) for (let i = 0; i < blade.colors.length; i += 3) {');
  for(let channel=0; channel<3; channel++) {
    const key=channel ? 'i + '+channel : 'i';
    edit('sedge.colors['+key+']','blade.colors['+key+']');
  }
  // Split pinnae use the same coordinates as the broad blade. A seam at
  // the spine follows the actual rachis rather than a projection in XZ.
  edit('slope * dx - dz * sy, 1, slope * dz + dx * sy, tint, ao * light);',
    'slope * dx - dz * sy, 1, slope * dz + dx * sy, tint, ao * light, t, side/widthScale, age);');
  // Keep the runner coordinates continuous at their shared root too.
  for (const [tail,uv] of [
    ['palette[2], .095','0,0,.5'], ['colors[2], .09','0,0,.5'],
    ['z * slope + x * w * 2, color, light','t,w/spread,age'],
    ['leafTint(color, t, w / width, age), k','t,w/width,age'],
    ['palette[1], .51','(i+1)/3,-.08,.8'], ['palette[1], .81','(i+1)/3,.08,.8'],
    ['palette[0], .73','(i+.77)/3,.88*side,.8'],
    ['0, .43, 1, color, .57','(j+1)/4,-.08,.5'], ['0, .43, 1, color, .72','(j+1)/4,.08,.5'],
    ['side, 1, 1, color, .86','(j+.7)/4,.8*side,.5'],
  ]) edit(tail+');',tail+', '+uv+');');
  edit('    palms.sort(byCell(32));','    fitLeaves(groves,heightAt);\n    palms.sort(byCell(32));');
  edit('function randomStream(seed) {',fitLeaves.toString()+'\n\nfunction randomStream(seed) {');
  edit('shade(p.x, p.z, (inland ? .99 : 1.4) * p.size, inland ? .55 : .27);',
    'shade(p.x, p.z, (inland ? .99 : 1.24) * p.size, inland ? .55 : .36);');
  // The outer row of marram sits at z=127. The old drop-off ended at
  // z=128, so its roots lost occlusion just as they approached the camera.
  edit('DUNE = [-50.8, 112, 25.4, 16]', 'DUNE = [-50.8, 112, 25.4, 19]');
  edit('fn groveAO(p: vec2f, bank: bool) -> f32 {',`fn rootShade(bits: vec4u, sub: vec2u) -> f32 {
  let lane = sub.x/3u + 2u*(sub.y/3u);
  let bit = sub.x%3u + 3u*(sub.y%3u);
  return f32((bits[lane] >> bit) & 1u);
}
fn groveAO(p: vec2f, bank: bool) -> f32 {`);
  edit('  return 1.0 - textureSampleLevel(rockField, linClampSmp, uv, 5, 0.0)[u32(along.x)];',
    `  let layer = u32(along.x);
  if(bank) { return 1.0 - textureSampleLevel(rockField,linClampSmp,uv,5,0.)[layer]; }
  let pixel = uv*256.-.5;
  let ij = vec2i(pixel);
  let packed = bitcast<vec4u>(vec4f(
    textureLoad(rockField,ij,5,0)[layer],
    textureLoad(rockField,ij+vec2i(1,0),5,0)[layer],
    textureLoad(rockField,ij+vec2i(0,1),5,0)[layer],
    textureLoad(rockField,ij+vec2i(1,1),5,0)[layer]));
  let ao = (vec4f(packed >> vec4u(23u))-115.)*(1./32.);
  let uvf = fract(pixel);
  let broad = 1.-mix(mix(ao.x,ao.y,uvf.x),mix(ao.z,ao.w,uvf.x),uvf.y);
  let bits = (packed >> vec4u(13u)) & vec4u(511u);
  if (all(bits==vec4u(0u))) { return broad; }
  let sub = vec2u(uvf*3.+1.);
  let f = fract(uvf*3.);
  let a = mix(rootShade(bits,sub),rootShade(bits,sub+vec2u(1,0)),f.x);
  let b = mix(rootShade(bits,sub+vec2u(0,1)),rootShade(bits,sub+vec2u(1,1)),f.x);
  return broad*(1.-.63*mix(a,b,f.y));`);
  edit('shade(p.x, p.z, .18 + .25 * p.size, .54);',
    'shade(p.x, p.z, .18 + .22 * p.size, .82);');
  edit('groves.scrub.sort(byCell(64));','groves.scrub.sort(byCell(12));');
  edit('groves.grass.sort(byCell(16));','groves.grass.sort(byCell(12));');
}

// Reserve the exponent of each exact, positive half for broad occlusion.
// Its significand stores a 3x3 coverage mask at the actual blade/soil
// intersection. Generate both copies of each shared atlas border.
function packRootShade(mask,groves,heightAt) {
  const coverage=new Uint16Array(mask.length);
  function mark(x,z,radius) {
    if (x< -50.5 || x>50.5 || z<112.25 || z>130.75) return;
    const dz=19/378, dx=25.4/762;
    for (let layer=0;layer<4;layer++) {
      const u=3+(x+50.8-25.4*layer)/dx-.5;
      const v=3+(z-112)/dz-.5;
      if(u< -2 || u>769) continue;
      for (let y=Math.max(0,Math.floor(v)-1);y<=Math.min(383,Math.ceil(v)+1);y++) {
        for(let i=Math.max(0,Math.floor(u)-1);i<=Math.min(767,Math.ceil(u)+1);i++) {
          if (((i-u)*dx)**2+((y-v)*dz)**2>radius*radius) continue;
          const index=(Math.floor(y/3)*256+Math.floor(i/3))*4+layer;
          coverage[index]|=1<<((i%3)+3*(y%3));
        }
      }
    }
  }
  function stamp(p,mesh,grass) {
    if (p.z<110 || p.z>133 || Math.abs(p.x)>53 || p.y>8) return;
    const v=mesh.positions, uv=mesh.leafUV;
    const c=Math.cos(p.yaw)*p.size, s=Math.sin(p.yaw)*p.size;
    let x,z,d,rootX,rootZ,rootD;
    for (let j=0;j<uv.length;j+=4) {
      const at=uv[j]*3,t=uv[j+1];
      // Each broad blade writes its tip first, then walks out from a
      // common stem. Restart that walk for each attached blade.
      if(!grass && t===1) { x=rootX; z=rootZ; d=rootD; continue; }
      if(grass ? uv[j+2]>=0 || t>.6 : uv[j+2]!==0 || t>.39) continue;
      if(t>0 && d>=0) continue;
      const u=p.x+c*v[at]+s*v[at+2], w=p.z-s*v[at]+c*v[at+2];
      const h=p.y+v[at+1]*p.height-heightAt(u,w);
      if(t>0 && d<0 && h>=0) {
        const f=d/(d-h);
        mark(x+f*(u-x),z+f*(w-z),grass ? .033 : .055);
      }
      x=u; z=w; d=h;
      if(t===0) {rootX=x;rootZ=z;rootD=d;}
    }
  }
  for(const p of groves.grass) stamp(p,groves.marram.closeLeaves,true);
  for(const p of groves.scrub) stamp(p,(p.bracken?groves.bracken:groves.thicket).closeLeaves,false);
  for(let i=0;i<mask.length;i++) mask[i]=(1+coverage[i]/1024)*2**(Math.round(32*mask[i])-12);
  return mask;
}

// Put immutable parametric coordinates in the existing three colour
// floats only for blade vertices. The vertex stage recovers pigment and
// light before applying the usual per-instance warmth. Bark has its own
// disjoint tag. The packed blue field uses at most 24 integer bits.
function packLeaves(mesh,vertices,base) {
  if (!mesh.leafUV) return;
  const uv=mesh.leafUV;
  for(let j=0;j<uv.length;j+=4) {
    const d=9*(uv[j]+base)+6;
    const r=Math.min(1023,Math.round(1536*vertices[d]));
    const g=Math.min(1023,Math.round(1536*vertices[d+1]));
    const b=Math.min(1023,Math.round(1536*vertices[d+2]));
    const seed=Math.round(15*uv[j+3]);
    vertices[d]=-1-uv[j+1];
    vertices[d+1]=uv[j+2]+2+4*r;
    vertices[d+2]=g+1024*b+1048576*seed;
  }
}

function terrain(edit) {
  edit('function uploadGroveContact(device, texture, groves, inland) {',
    packRootShade.toString()+'\nfunction uploadGroveContact(device, texture, groves, inland,heightAt) {');
  edit('  const data = f32ToF16Array(groveContact(groves, inland));',
    '  const mask=groveContact(groves,inland);\n  const data=f32ToF16Array(inland ? mask : packRootShade(mask,groves,heightAt));');
  edit('uploadGroveContact(device, this.boundaryTex, groves, false);',
    'uploadGroveContact(device, this.boundaryTex, groves, false,ter.heightAt);');
  edit('function uploadScenery(device,',packLeaves.toString()+'\n\nfunction uploadScenery(device,');
  edit('  const vertices = new Float32Array(meshes.reduce(',`  for(const mesh of [thicket,groves.bracken,marram]) {
    if(mesh?.closeLeaves) meshes.push(mesh.closeLeaves);
  }
  const vertices = new Float32Array(meshes.reduce(`);
  const vertex='vertices.set(interleavePNCA(mesh.positions, mesh.normals, mesh.colors), baseVertex * 9);';
  edit(vertex,vertex+'\n    packLeaves(mesh,vertices,baseVertex);');
  edit('    firstIndex += mesh.indices.length;\n    return range;',
    '    firstIndex += mesh.indices.length;\n    if(mesh.closeLeaves) range.closeLeaves=pack(mesh.closeLeaves);\n    return range;');
  edit('for (const mesh of [template, proxy]) {','for (const mesh of [template, proxy, template.closeLeaves]) {');
  edit('const envelope = groveBoxes && groveEnvelope(vertices, indices, template, proxy);',
    'if (template.closeLeaves) cell = Math.min(cell, 12);\n    const envelope = groveBoxes && groveEnvelope(vertices, indices, template, proxy);');
  edit('const range = reflection || shadow || depth > 110 ? patch.proxy : patch.template;',`const range = reflection || shadow || depth > 110 ? patch.proxy :
        depth < 14 && patch.template.closeLeaves ? patch.template.closeLeaves : patch.template;`);
  const tint='let tint = select(vec3f(0.0), vec3f(0.48, 0.12, -0.29), col.g > col.r);';
  edit(tint,`if (v.col.r < 0. && v.col.b >= 0.) {
        let leafBits = u32(v.col.b);
        let red = floor(v.col.g*.25);
        let dye = f32(leafBits >> 20u) * (1./15.);
        materialPoint = vec3f(-1.-v.col.r, v.col.g-4.*red-2., -7.-dye-.11*warmth);
        col = vec3f(red, f32(leafBits & 1023u), f32((leafBits >> 10u) & 1023u))*(1./1536.);
      }
      `+tint);
  // All three leaf cuts map the rachis and side veins to leaf space.
  // The source has one horizontal rib across its centre, so confine one
  // blade to a single copy of that rib even as the canopy folds and moves.
  edit('let blade = p.xz + p.y * vec2f(0.67, -0.82);',`let mapped = p.z < -6.8 && p.z > -8.2;
  let sideLeaf = clamp(p.y,-1.11,1.11);
  let bladeT = clamp(p.x,0.,1.);
  let leafSeed = clamp(-7.-p.z,0.,1.);
  let acrossLeaf = abs(sideLeaf);
  let sampleUV = vec2f(.13 + .71*bladeT - .092*acrossLeaf + .11*leafSeed,
                       .496 + (.365+.047*leafSeed)*sideLeaf);
  let blade = select(p.xz + p.y * vec2f(.67,-.82), sampleUV / vec2f(.43,1.2), mapped);`);
  edit('let b = textureSample(strataTex, linRepSmp, fine + 0.025 * a.r);',
    `let leafGrain = vec2f(bladeT*4.81 - .33*acrossLeaf,sideLeaf*.97+leafSeed);
  let b = textureSample(strataTex, linRepSmp, select(fine,leafGrain,mapped) + 0.025 * a.r);`);
  // Reuse the per-pixel tangent frame already needed for bark, adding
  // filtered relief over the rib and the small asymmetric side veins.
  edit('if (!plant.bark) { return vec4f(n,1.); }',`if (!plant.bark) {
    let px = max(dot(stemDX,stemDX),dot(stemDY,stemDY));
    if(px>.00065) { return vec4f(n,1.); }
    let ribAt = abs(p.y);
    let ridge = sign(p.y) * smoothstep(.0,.016,ribAt)*(1.-smoothstep(.017,.077,ribAt));
    let phase = (p.x-.114*ribAt+.041*ribAt*ribAt)*(23.+11.*clamp(-7.-p.z,0.,1.));
    let vein = fract(phase)-.5;
    let flank = vein*(1.-smoothstep(.03,.26,abs(vein)));
    let across = cross(ty,n);
    let along = cross(n,tx);
    let u = across*stemDX.x+along*stemDY.x;
    let v = across*stemDX.y+along*stemDY.y;
    let scale = sign(dot(tx,across))*inverseSqrt(max(1.e-18,max(dot(u,u),dot(v,v))));
    let tilt = u*flank*.92 + v*(ridge*.135-.22*flank*sign(p.y));
    return vec4f(normalize(n+tilt*scale*(1.-smoothstep(.000013,.00065,px))),1.);
  }`);
  const hue='let leafHue = mix(tissue, leafPhoto * vec3f(.91,1.13,1.80), .33 * smoothstep(-.01,.046,c.g-c.r));';
  edit(hue,`var leafHue = mix(tissue, leafPhoto * vec3f(.91,1.13,1.80), .33 * smoothstep(-.01,.046,c.g-c.r));
  // Contour the veins along the blade. Suppress the finer line work as
  // the ribs approach a pixel wide, including grazing and mirror views.
  let veinPhase = (bladeT-.114*acrossLeaf+.041*acrossLeaf*acrossLeaf)*(23.+11.*leafSeed);
  let veinFilter = 1.-smoothstep(.15,.55,fwidth(veinPhase));
  let ribWidth = min(.16,fwidth(sideLeaf));
  if(mapped) {
    let margin = smoothstep(.67,1.07,acrossLeaf);
    let rib = 1.-smoothstep(.008, .057+ribWidth,acrossLeaf);
    let vein = max(0., 1. - 8.*abs(fract(veinPhase)-.5)) * veinFilter;
    let wear = smoothstep(.41,.75,b.r+.14*a.r) * margin;
    let flecks = smoothstep(.68,.83,b.a+.19*a.g) * (.37+.63*leafSeed);
    let fibres = mix(vec3f(1.), vec3f(.56,.62,.66) + leafPhoto*vec3f(3.9,2.45,2.7), .67);
    leafHue = c * fibres * (vec3f(1.,.98,.88) + vec3f(.45,.13,-.12)*rib);
    leafHue *= vec3f(1.) + (vein-.1)*vec3f(.31,.165,.065) + wear*vec3f(.53,-.09,-.19)
      + flecks*vec3f(.29,-.32,-.35) + (b.r-.49)*.27;
  }`);
  edit('through * vec3f(.355,.068,-.11)','through * vec3f(.31,.163,-.053)');
}

export function transform(source,id) {
  if(id!=='scene/groves.js' && id!=='scene/terrain.js') return source;
  let code=source.replaceAll('\r\n','\n');
  const edit=(a,b)=>{
    if(code.split(a).length!==2) throw Error('Check leaf hook in '+id+' near '+a);
    code=code.replace(a,()=>b);
  };
  const replace=(a,b,text)=>{
    const start=code.indexOf(a),end=code.indexOf(b,start);
    if(start<0||end<=start) throw Error('Missing leaf anchor in '+id+' near '+a);
    code=code.slice(0,start)+text+'\n\n'+code.slice(end);
  };
  if(id==='scene/groves.js') groves(edit,replace);
  // The offline visibility bake uses only the geometry transforms.
  else if(code.includes('let leafPhoto = linearPlate(plate.rgb);')) terrain(edit);
  return code;
}
