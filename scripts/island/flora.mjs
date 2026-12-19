// Additional geometry is part of the nearest instanced mesh. Keep common
// roots, crowns, leaf trajectories and the random stream across all cuts.
// The same upload builds conservative bounds for the close and far palms.
function rootCollar(point, geo, bend) {
  // Stout roots emerge in clusters just above the sand, then turn down
  // into the bank. The lower tip is closed even on a steep dune. Curves
  // are in model space, so the local relief is stable in a moving camera.
  const sides = 6;
  for (let i = 0; i < 18; i++) {
    const angle = i * 2.39996 + .13 * Math.sin(i * 7.7);
    const dx = Math.cos(angle), dz = Math.sin(angle);
    const spread = .5 + .5 * Math.sin(7.99 * i);
    const curl = .049 * Math.cos(3.47 * i);
    const base = .063 + .03 * Math.cos(5.34 * i);
    const y0 = .068 + .103 * spread, reach = .204 + .168 * spread;
    const rootX = bend((y0 + .5) / 11.5);
    let start;
    for (const t of [0, .26, .51, .74, 1]) {
      const s = .213 + reach * (t * (2 - t));
      const lateral = curl * Math.sin(5 * t);
      const y = y0 * (1 - .67*t) - .74*t*t*t;
      const r = base * (1 - .87 * t);
      const rise = .67 * y0 + 2.22*t*t, run = 2*reach*(1-t);
      const inv = 1 / Math.hypot(run, rise);
      const bright = (.41 + .16*spread) * (1 - .75*t);
      let ring;
      for (let k = 0; k <= sides; k++) {
        const a = 2 * Math.PI * (k % sides) / sides;
        const cross = Math.sin(a), radial = Math.cos(a);
        const u = radial * rise * inv, ny = radial * run * inv;
        const nx = dx*u - dz*cross, nz = dz*u + dx*cross;
        // Place narrow strips of fibre along each root. The geometry
        // seam is hidden inside the trunk or on the buried side.
        const p = point(rootX + dx*s - dz*lateral + r*nx, y + r*ny,
          dz*s + dx*lateral + r*nz, nx, ny, nz,
          bright * (1 + .31*radial), .621*i + .073*cross, .317*i + t*.68);
        if (k === 0) ring = p;
        else if (start !== undefined) geo.quad(start+k-1,p-1,p,start+k);
      }
      start=ring;
    }
    for (let k = 1; k < sides - 1; k++) geo.cap(start,start+k,start+k+1);
  }
}

// Spent blades lie on the nearest dune, concentrated on the lee sides
// of palms and broad-leaved clusters. Fit each transverse section to
// the actual beach triangles. Curl the margin and tip above the bed.
function fallLeaves(groves,heightAt) {
  const mesh=plant(), rng=randomStream(632944);
  const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
  const shade=[];
  function lay(x,z,heading) {
    const seed=rng(), length=.17+.60*seed, curl=.009+.087*rng();
    const width=.012+.064*rng(), bend=(rng()-.5)*.26;
    const dx=Math.cos(heading),dz=Math.sin(heading);
    const rusty=rng();
    const colour=[.113+.19*rusty,.064+.059*rusty,.019+.036*rusty];
    function sample(t,k) {
      const arc=Math.sin(t*Math.PI), across=k*width*arc;
      const offset=across+bend*t*t;
      const u=x+dx*t*length-dz*offset, v=z+dz*t*length+dx*offset;
      const h=.003+curl*t**5+.006*arc+Math.abs(across)*(.24+.19*seed);
      const y=heightAt(u,v)+h;
      const a=-5*curl*t**4/length, b=-k*(.24+.19*seed);
      if (!k && h<.024) shade.push(u,v,Math.max(.03,.74*width*arc));
      const light=(.31+.66*arc)*(.86+.21*seed-.19*Math.abs(k));
      const i=mesh.point(u,y,v,dx*a-dz*b,1,dz*a+dx*b,colour,light,t,k*arc,seed);
      lo[0]=Math.min(lo[0],u); lo[1]=Math.min(lo[1],y); lo[2]=Math.min(lo[2],v);
      hi[0]=Math.max(hi[0],u); hi[1]=Math.max(hi[1],y); hi[2]=Math.max(hi[2],v);
      return i;
    }
    let m=sample(0,0), l=m, r=m;
    for (let j=1;j<=5;j++) {
      const t=.17*j, a=sample(t,-1), mid=sample(t,0), b=sample(t,1);
      if (j===1) {mesh.cap(m,a,mid);mesh.cap(m,mid,b);}
      else {mesh.quad(l,a,mid,m);mesh.quad(m,mid,b,r);}
      l=a; m=mid; r=b;
    }
    const tip=sample(1,0);
    mesh.cap(l,tip,m);mesh.cap(m,tip,r);
  }
  for (const tree of groves.palms) {
    if(tree.z<110||tree.z>130||tree.y>7||Math.abs(tree.x)>52)continue;
    const n=10+Math.floor(rng()*18), bend=rng()*6.28;
    for (let j=0;j<n;j++) {
      const theta=bend+2.4*j+.36*rng(), r=.33*tree.size+2.25*rng()**2;
      const x=tree.x+r*Math.cos(theta),z=tree.z+r*Math.sin(theta);
      if (z<112.45||z>130.4||Math.abs(x)>50.3||heightAt(x,z)<.75) continue;
      lay(x,z,theta+.92*(rng()-.5));
    }
  }
  if (!shade.length) return null;
  return {...mesh.mesh(),shade,
    bounds:[...lo.map(v=>v-.03),...hi.map(v=>v+.03)]};
}

const leafDamage = `
          // A wind split follows a lateral vein partway inwards. A
          // V-shaped notch has two independent folded edges instead of
          // pulling a single triangle all the way to the midrib.
          const tear=(side,from,to)=>{
            const open = !round && k>5 && k<rows.length-3
              && ((k*7+i*5+j*3+side+29)%19 === 0);
            if (!open) return false;
            const prev=rows[k-1], span=t-prev;
            const base=prev+span*.26, end=prev+span*.74;
            const cut=.18+.29*seed+.12*age;
            const a=point(base,side,.36);
            const b=point(prev+span*.43,side*(1-cut),.86);
            const c=point(end,side,.24);
            if(side<0) {
              geo.cap(from,a,m);geo.cap(a,b,m);geo.cap(b,mid,m);
              geo.cap(b,c,mid);geo.cap(c,to,mid);
            } else {
              geo.cap(m,a,from);geo.cap(m,b,a);geo.cap(m,mid,b);
              geo.cap(mid,c,b);geo.cap(mid,to,c);
            }
            return true;
          };
          if (!tear(-1,l,left)) geo.quad(l,left,mid,m);
          if (!tear(1,r,right)) geo.quad(m,mid,right,r);`;

export function transform(source,id) {
  if (id!=='scene/groves.js' && id!=='scene/terrain.js') return source;
  let code=source.replaceAll('\r\n','\n');
  function edit(anchor,next) {
    if(code.split(anchor).length!==2) throw Error('Check coastal flora near '+anchor);
    code=code.replace(anchor,()=>next);
  }
  if (id==='scene/groves.js') {
    edit('function palmStem(geo, bend, detailed) {',
      rootCollar.toString()+'\n\nfunction palmStem(geo, bend, detailed, close) {');
    edit('const finish=geo.mesh;', 'if (close) rootCollar(point,geo,bend);\n  const finish=geo.mesh;');
    edit('function palm(detailed) {', 'function palm(detailed,close=false) {');
    edit('  palmStem(geo,bend,detailed);','  palmStem(geo,bend,detailed,close);');
    // Keep the shared palm unmodified for river scenes.
    edit('    scrub, grass, close: palm(true), distant: palm(false),',
      '    scrub, grass, close: Object.assign(palm(true),{closeLeaves:palm(true,true)}), distant: palm(false),');
    edit('const flutes = Math.cos(5*a+.38*h) * (.009+.028*(1-t)**12);',
      `const flutes = Math.cos(5*a+.38*h) * (.009+.034*(1-t)**12)
        + .091 * Math.cos(7*a+.51*h)*Math.max(0,1-Math.abs(h-.02)*2.2);`);
    edit('const k = light*(1-.26*chip*Number(groove)+.06*chip*Number(lip)+.038*Math.cos(a*4-.5*h));',
      `const ageTone=.083*Math.sin(a*2.0+1.54*h)+.061*Math.cos(3*a-.82*h);
      const k=light*(1-.24*chip*Number(groove)+.073*chip*Number(lip)+ageTone);`);
    edit('function point(t,side) {', 'function point(t,side,torn=0) {');
    edit('const tilt=roll*t+.105*Math.sin(7*t+ripple);',
      `const tilt=roll*t+.105*Math.sin(7*t+ripple)
          + .115*Math.sin(13*t+ripple)*t + .19*torn;`);
    edit('const y=-.27+(tipY+.27)*t+4*t*(1-t)*arch + w*(tilt-camber*w/width);',
      `const hang=(.067+.24*age)*t**4;
        const y=-.27+(tipY+.27)*t+4*t*(1-t)*arch + w*(tilt-camber*w/width)-hang;`);
    edit('const slope=((8*t-4)*arch-tipY-.27 - w*(roll+.735*Math.cos(7*t+ripple))-2*t*sweep*across)/length;',
      `const slope=((8*t-4)*arch-tipY-.27 + 4*(.067+.24*age)*t**3
          - w*(roll+.735*Math.cos(7*t+ripple)+.115*Math.sin(13*t+ripple)
            +1.495*t*Math.cos(13*t+ripple))-2*t*sweep*across)/length;`);
    edit('const tint=[colour[0]+age*.048*t**5,colour[1]*(1-age*.27*t**5),colour[2]];',
      `const fray=Math.max(0,t-.65)*Math.abs(side)*(.63+age)+.91*torn;
        const tint=[colour[0]+age*.075*t**5+.105*fray,
          colour[1]*(1-age*.42*t**5-.26*fray),colour[2]*(1-.24*fray)];`);
    edit('            geo.quad(l,left,mid,m);geo.quad(m,mid,right,r);',leafDamage);
    edit('Math.max(.049*(1-t),fullness)', 'Math.max((.103+.055*seed)*(1-t),fullness)');
    edit('function fitLeaves(groves,heightAt) {', 'export '+fallLeaves.toString()+'\n\nfunction fitLeaves(groves,heightAt) {');
    return code;
  }
  // The material and culling system already accept a close template.
  // Keep this extra mesh out of distant views and the mirrored canopy.
  edit('for(const mesh of [thicket,groves.bracken,marram])',
    'for(const mesh of [close,thicket,groves.bracken,marram])');
  code="import {fallLeaves} from './groves.js';\n"+code;
  edit('const meshes = [close, distant, thicket,',`const litter = inland ? null : fallLeaves(groves,heightAt);
  const meshes = [litter, close, distant, thicket,`);
  const grass='place(groves.grass, pack(marram), null, 16, 0.65, 1, 80);';
  // All leaf coordinates have already been transformed to world space.
  // Use the identity in slot zero of the existing coast model buffer.
  edit(grass,grass+`
  if(litter){
    const template=pack(litter);
    groveBoxes.set(litter.bounds,0);
    groups.push({template,proxy:template,first:0,count:1,bounds:litter.bounds,limit:Infinity});
    groves.fallen=litter.shade;
  }`);
  edit('wp.x += gust * clamp(v.pos.y * 0.013, 0.0, 0.2);',
    'if(ii!=0u){wp.x += gust * clamp(v.pos.y * 0.013, 0.0, 0.2);}');
  edit('for(const p of groves.grass) stamp(p,groves.marram.closeLeaves,true);',
    `for(const p of groves.grass) stamp(p,groves.marram.closeLeaves,true);
  const fallen=groves.fallen;
  if (fallen) for(let j=0;j<fallen.length;j+=3){
    mark(fallen[j],fallen[j+1],fallen[j+2]);
  }
  // Match the palm's flared collar to the shadow strip. A footprint
  // about 4 cm across softens the individual roots at their contacts.
  for(const palm of groves.palms){
    if (palm.z<111 || palm.z>132 || Math.abs(palm.x)>52) continue;
    const x=palm.x+.16*palm.size*Math.cos(palm.yaw);
    const z=palm.z-.16*palm.size*Math.sin(palm.yaw);
    for(let j=0;j<36;j++){
      const a=j*Math.PI/18-palm.yaw, r=(.41+.057*Math.sin(5*a))*palm.size;
      mark(x+r*Math.cos(a),z+r*Math.sin(a),.061*palm.size);
    }
  }`);
  // Damp streaks darken the palm bases. Lichen islands cling to the
  // protected grooves between leaf scars. Reuse the two existing fields.
  edit('let stem = linearPlate(plate.rgb) * stemTone * vec3f(1.04,.99,.94)\n           * (1.-rootDamp*vec3f(.48,.42,.46));',
    `let streak=smoothstep(.44,.77,.70*a.r+.46*b.b-.15*a.g);
  let foot=1.-smoothstep(.14,1.78,16.*(p.z+16.)+.44*a.r);
  let encrusted=foot*smoothstep(.43,.73,b.g+.21*a.r)*smoothstep(.22,.57,plate.g);
  let cambium=mix(vec3f(.88,.85,.86),vec3f(1.14,1.08,1.01),streak);
  let stem = linearPlate(plate.rgb) * stemTone * cambium
           * (1.-rootDamp*vec3f(.52,.46,.49))
           * mix(vec3f(1.),vec3f(.63,.78,.42),encrusted);`);
  edit('let wear = smoothstep(.41,.75,b.r+.14*a.r) * margin;',
    `let wear = smoothstep(.43,.73,b.r+.19*a.r) * margin;
    let damage=smoothstep(.66,.85,b.a+.29*b.g+.15*leafSeed)
      *smoothstep(.60,1.,margin+.31*bladeT+.21*leafSeed);`);
  edit('      + flecks*vec3f(.29,-.32,-.35) + (b.r-.49)*.27;',
    `      + flecks*vec3f(.29,-.32,-.35) + (b.r-.49)*.35;
    // Windburn progresses inward from the margins of the blade.
    let healthy=leafHue*vec3f(.91,.945,.99);
    let dry=dot(leafHue,vec3f(.32,.73,.09))*vec3f(1.43,.79,.26);
    leafHue=mix(healthy,dry,damage);`);
  return code;
}
