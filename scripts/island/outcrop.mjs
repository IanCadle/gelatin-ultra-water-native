// Geometry for the river gorge. Keep the actual bed, fall opening, plant
// support tests and tile culling from the terrain generator.
import {readFileSync,existsSync,mkdirSync,renameSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {transform as coastalFlora} from './flora.mjs';

// Joint spacing is in metres. A tall exposed slab can have several distinct
// benches. Displace across the flow rather than repeating one cap per block.
const cutFace = `const end = Math.min(u, 1 - u) / cleft, lip = Math.min(1 - v, v * .77) / shelf;
        const grain = noise(.38*x + .21*y, .72*y - .19*x, 521);
        const rib = noise(.97*x + .27*y, .23*y - .12*x, 468);
        const seamY = y - .24*x + .29*grain + .057*chip;
        // Successive beds dip together. Two intersecting, non-periodic
        // fracture fields control both missing chunks and cavity shading.
        const bedding = noise(.21*x, .88*seamY, 519) + .37*noise(.62*x, 1.84*seamY, 187);
        const crack = saturate(1 - Math.abs(rib + .22*grain + .09*chip) * 4.5);
        const bench = saturate(1 - Math.abs(bedding + .11) * 4.1);
        const fracture = crack * (.45 + .23*weather) + bench * (.62 + .24*rib);
        const shoulder = roundedMin(.17 + end + .24*grain, .25 + lip + .17*rib, .24);
        const cut = roundedMin(1, roundedMin(shoulder, -.086 + .77*end + .78*lip + .14*grain, .25), .28);
        const tip = saturate(cut + .032*chip + .08*weather + .055*grain);
        const pitch = dip * (u - .5) * width + cant * (v - .43) * height;
        const foot = saturate((y - .8 - 1.55 * noise(x * .35, 0, 213)) * .47);
        // Oblique fault planes are continuous through the contact between
        // plates. The opposing shoulders break back along a second set
        // of joints. Subdued short-range variation leaves broad faces.
        const fault = noise(.51*(x-.54*y), .12*seamY, 825)+.15*grain;
        const layer = noise(.16*x,.69*(y+.41*x+.16*grain),452);
        const face = roundedMin(.42*fault+.15,.42*layer+.24,.11);
        const gouge = saturate(1.0-4.7*Math.abs(fault-.11));
        const peel = .193 * Math.tanh(bedding * 5) - .217 * fracture * fracture
                   + face - .22*gouge + .17*Math.tanh(layer*6);
        // Undercut the foot of exposed layers, preserving a longer upper lip.
        const runoff = .38 + .37*noise(.27*x,.21*y,351);
        const undercut = runoff * (.49 * (v-.61) - .57*saturate(1-Math.abs(v-.22)*5));
        // Where a horizontal crack is closely followed by another,
        // thin remnants lose their cantilever first, preferentially at
        // the weaker end of the bedding plane. The remnant has a
        // sloping edge rather than another uniform horizontal ledge.
        const weakEnd = (u-.5)*Math.tanh(5*split);
        const spall = saturate(1.53 - 1.73*height/width) * saturate((26-y)*.19);
        const support = saturate(1. - spall*(.94+1.35*weakEnd-.62*grain));
        const depth = foot * (.62 + .38 * saturate((r - 4.4) / 3)) *
          Math.max(.04, (support*(1.07*thickness + .86*pitch + undercut + peel + .17*rib))*tip + .17*weather + .055*chip) - .25 * (1 - foot);
        const join = u === 0 || v === 0 || u === 1 || v === 1;
        const ao = cap * (.54 + .40*tip + .05*chip + .075*v) * (1 - .23*fracture) * (1-.18*gouge);
        `;

function geometry(source) {
  let code=source.replaceAll('\r\n','\n');
  function edit(from,to){
    const parts=code.split(from);
    if(parts.length!==2)throw Error('Unexpected crag generator: '+from);
    code=parts.join(to);
  }
  // Spend vertices near the cataract. Keep small plates and distant walls
  // on the original grid. Denser rims catch the light on worn edges.
  edit('const cells = [], ledges = [], cols = across.length;',`const near = start < 15 && bottom < 33 && bottom+height > 2;
    const across = near && width > 1.15
      ? [0,.039,.081,.14,.208,.295,.39,.496,.614,.718,.806,.882,.939,.973,1]
      : coarseAcross;
    const up = near && height > 2
      ? [0,.037,.072,.117,.144,.171,.226,.29,.353,.415,.491,.56,.622,.694,.76,.819,.875,.901,.928,.971,1]
      : coarseUp;
    const cells = [], ledges = [], cols = across.length;`);
  edit('const across = [','const coarseAcross = [');
  edit('const up = [','const coarseUp = [');
  // Overlap exposed beds and vary joint direction. The buried perimeter
  // still returns to the exact contours of the supporting valley.
  edit('const r = start + width * mix(left, 1 - right, u);',`const reach = saturate((start - 4) * .78);
        const split = noise(side*start*.61, bottom*.53, 178);
        const shift = .12*noise(start*.71, bottom*.39, 804) + reach*(.28*split-.16*side);
        const overrun = reach*(.064+.121*wear);
        const r = start + width * (mix(left-.09-overrun, 1.085+overrun-right, u) + shift*(v-.5) + reach*.35*split);`);
  edit('const h = bottom + height * v;', `const baseH = bottom + height*v;
        // Inclined partings cut through several neighbouring beds. Leave
        // the lip of the falls clear. Splay successive columns so that the
        // vertical joints do not trace out courses of stacked masonry.
        const inland = saturate((r-4.24)*.41)*saturate((22-r)*.17);
        const flex = inland*(1.04*Math.sin(.27*baseH+side*.21*r)
                          +.62*noise(.32*r,.34*baseH,781));
        const h = baseH + Math.min(.35,height*(.12-.075*wear))*(2*v-1)
                  +inland*(.56*noise(.57*r,.22*baseH,665)
                          +1.04*Math.sin(.53*r+.18*baseH));`);
  edit('const x = side * (r + bend', 'const x = side * (r + flex + bend');
  // Larger eroded faces span a joint while a nearby column can be
  // recessed almost to the underlying bed. A common plane of weakness
  // supplies the change of depth rather than independent block noise.
  edit('const thickness = column * range(.35, 1.22);',`const wear = noise(side*start*.26, bottom*.24,614);
    const thickness = column * range(.35, 1.22) * (near ? 1.01 + .24*wear : 1);`);
  const a=code.indexOf('const end = Math.min(u, 1 - u) / cleft'), b=code.indexOf('cells.push({ x, y, z:',a);
  if(a<0||b<a)throw Error('Missing sloped bed cut');
  edit(code.slice(a,b),cutFace);
  edit('nx * f.x + ny * f.y + nz * f.z < .51','nx * f.x + ny * f.y + nz * f.z < .36');
  // Relax exposed peaks before recomputing the wave-facing normals. Use
  // edge lengths for the centre estimate so uneven sampling on a plane
  // never rounds the whole plane. Leave the submerged rim fixed.
  edit('for (let j = 1; j < up.length; j++) {',`function chord(p,a,b) {
      const da=Math.hypot(p.x-a.x,p.y-a.y), db=Math.hypot(p.x-b.x,p.y-b.y);
      return (db*a.z+da*b.z)/Math.max(.00001,da+db);
    }
    for(let k=0;k<(width>height && near ? 4 : 2);k++){
      for(let i=0;i<cells.length;i++){
        const p=cells[i];
        if(!p || p.join)continue;
        const along=chord(p,cells[i-1],cells[i+1]);
        const acrossBed=chord(p,cells[i-cols],cells[i+cols]);
        const d=.5*(along+acrossBed)-p.z;
        p.relaxed=p.z+d*(.12+.58*saturate(Math.abs(d)*4.5));
      }
      for(const p of cells)if(p&&!p.join)p.z=p.relaxed;
    }
    for (let j = 1; j < up.length; j++) {`);
  // Limit horizontal projections where the contour jumps to a distant
  // fold. Cap the physical separation as well as the face slope.
  edit('q.z + .08 + rise', 'q.z + Math.min(1.48,.065 + .82*rise)');
  edit('for (const step of [1, -1])','for (const step of [1, -1, 1, -1])');
  edit('length > .07','length > .029');
  edit('plant(0, 1) < .76','plant(0, 1) < .56');
  return code;
}

// Surface visibility is indexed by vertex. Rebuild both halves of the
// reciprocal shadow bake when either mesh changes. Only the baked bytes
// enter the browser, and no generated data is needed in source control.
function visibility(){
  const digest=createHash('sha256');
  digest.update(cutFace).update(geometry.toString());
  for(const name of ['bake-outcrop.mjs','../surface-visibility.mjs',
    '../../native/realism/rocks.mjs',...['crags','valley','headwaters','noise','terrainGeometry'].map(n=>'../../src/scene/'+n+'.js')]){
    digest.update(readFileSync(new URL(name,import.meta.url)));
  }
  const dir=fileURLToPath(new URL('../../.vite/',import.meta.url));
  const file=dir+'outcrop-'+digest.digest('hex')+'.js';
  if(!existsSync(file)){
    const data=execFileSync(process.execPath,[fileURLToPath(new URL('bake-outcrop.mjs',import.meta.url))]);
    mkdirSync(dir,{recursive:true});
    const tmp=file+'.'+process.pid+'.tmp';
    writeFileSync(tmp,data);
    renameSync(tmp,file);
  }
  return readFileSync(file,'utf8');
}

// Riparian rosettes share a buried root. Keep a folded keel and a rolled
// edge on both LODs so the thin leaves cast a curved shadow on the wall.
function foliage(source){
  const code=source.replaceAll('\r\n','\n');
  const a=code.indexOf('function riverFern(detailed) {');
  const b=code.indexOf('  return geo.mesh();',a);
  if(a<0||b<a)throw Error('Missing river fern');
  const fern=`function riverFern(detailed) {
  const geo=plant(), rand=randomStream(707);
  const colors=[[.033,.089,.026],[.026,.074,.029],[.017,.058,.025],[.042,.091,.026]];
  const root=geo.point(0,-.20,0,0,1,0,colors[2],.07,0,0,.5);
  const steps=detailed?[.16,.33,.49,.64,.78,.91]:[.27,.54,.80];
  for(let i=0;i<9;i++){
    const age=i/8, a=i*2.4+.77*rand(), dx=Math.cos(a), dz=Math.sin(a);
    const reach=.47+.98*Math.sin(age*2.02)+.27*rand();
    const lift=1.42-age*1.69+.32*rand(), arch=.32+.29*rand();
    const bend=.64*(rand()-.5), twist=.78*(rand()-.5), width=.053+.054*rand();
    function point(t,w){
      const s=Math.sin(Math.PI*t), r=t*reach, fold=.48*Math.abs(w);
      const swing=bend*t*t+twist*t*w, u=swing+w;
      const h=-.2+lift*t+arch*s-fold+.82*twist*w*t;
      const tilt=.56*Math.sign(w)-.82*twist*t;
      const incline=-(lift+arch*Math.PI*Math.cos(Math.PI*t)+.82*twist*w+2*bend*t*tilt)/reach;
      const shade=(.24+.63*Math.min(1,t*1.65))*(1-.27*Math.abs(w/width))*(1-.19*age);
      return geo.point(dx*r-dz*u,h,dz*r+dx*u,dx*incline-dz*tilt,1,dz*incline+dx*tilt,
        leafTint(colors[i%4],t,w/width,age),shade,t,w/width,age);
    }
    let l=root,m=root,r=root;
    for(const t of steps){
      const w=width*Math.sin(Math.PI*t)*(.36+1.15*t);
      const left=point(t,-w), mid=point(t,0), right=point(t,w);
      if(m===root){geo.cap(root,left,mid);geo.cap(root,mid,right);}
      else{geo.quad(l,left,mid,m);geo.quad(m,mid,right,r);}
      l=left;m=mid;r=right;
    }
    const tip=point(1,0);
    geo.cap(l,tip,m);geo.cap(m,tip,r);
  }
`;
  return code.slice(0,a)+fern+code.slice(b);
}

export function transform(source,id){
  if(id==='scene/crags.js')return geometry(source);
  if(id==='scene/groves.js')return coastalFlora(foliage(source),id);
  if(id==='scene/terrain.js')return coastalFlora(source,id);
  if(id==='scene/valleyVisibilityData.js')return visibility();
  return source;
}
