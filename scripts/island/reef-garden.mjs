// A second contiguous geometry range protects the original visibility bake
// and keeps both parts of the reef under the 16-bit index limit.
function extendReef(){
  const gardenRoots=[];
  const firstVertex=positions.length/3, firstIndex=indices.length;
  let seed=407771;
  const r=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const mix=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
  // Choose the uppermost *triangle*, including limestone ledges and
  // rubble, so the skirt of each mass intersects its supporting surface.
  function rockAt(x,z){
    let top=heightAt(x,z);
    for(const o of outcrops){
      if((o.x-x)**2+(o.z-z)**2>3.3*o.radius**2)continue;
      const h=o.surface(x,z);
      if(h!==null&&h>top)top=h;
    }
    return top;
  }
  // Massive brain coral. The winding walls are ridges in the dome itself.
  // Branch the meanders by bending the long arc around radial lobes.
  function brain(x,y,z,size,phase,close){
    const stone=mix([.124,.242,.217],[.615,.278,.087],r());
    const wall=mix(stone,[.94,.764,.349],.83);
    const n=close?54:26, rows=close?20:10;
    const eccentric=.58+.33*r();
    let last;
    for(let j=0;j<rows;j++){
      const a=-1.24+(Math.PI/2+1.24)*(j/rows)**.78;
      const dy=Math.sin(a),span=Math.cos(a);
      const first=positions.length/3;
      for(let i=0;i<n;i++){
        const u=TAU*i/n,c=Math.cos(u),s=Math.sin(u);
        const px=span*s,pz=span*c;
        const offset=.41*Math.sin(7*px-2*pz+phase)+.33*Math.sin(7*pz+4*dy);
        const groove=Math.cos((close?22:12)*px+5.8*dy+3.1*Math.sin(6*pz+phase)+4.5*offset);
        const ridge=.5+.5*groove;
        const scale=size*(.92+.104*ridge+.082*Math.sin(4*u+phase)*span+.05*offset);
        const col=mix(stone,wall,ridge*ridge);
        const light=(.56+.44*(dy+.32))*(.42+.62*ridge);
        const fold=.12*px+.046*Math.cos(3*u+phase)*span;
        vertex(x+px*scale,y+(dy*.58+fold)*scale,z+pz*scale*eccentric,tint(col,light));
      }
      if(j)join(last,first,n);
      last=first;
    }
    join(last,vertex(x,y+.544*size,z,tint(wall,.89)),n,true);
  }
  // Turbinaria forms nested, folded scrolls. Each whorl has a shaded
  // underside, a contrasting rounded growing lip and a hollow interior.
  function scroll(x,y,z,size,phase,close){
    const apricot=Math.cos(phase)>.15;
    const color=apricot?mix([.85,.234,.078],[.72,.16,.156],r()):mix([.21,.34,.292],[.517,.263,.376],r());
    const edge=mix(color,apricot?[.97,.69,.38]:[.78,.679,.584],.44);
    const n=close?48:26;
    const profile=[[.15,-.24,.22],[.29,.06,.38],[.66,.21,.68],[.963,.345,.89],
      [1.013,.397,1.08],[1.03,.431,1.17],[1.011,.451,1.02],[.949,.428,.96],
      [.81,.355,.87],[.52,.287,.66],[.21,.22,.37]];
    const tiers=close?3:2;
    const sweep=.48+.21*Math.sin(phase);
    let px=x,pz=z,py=y-.08*size;
    for(let l=0;l<tiers;l++){
      const radius=size*(1-.16*l),rot=phase+l*2.23;
      let last;
      for(let k=0;k<profile.length;k++){
        const [radiusScale,v,light]=profile[k],first=positions.length/3;
        for(let i=0;i<n;i++){
          const a=TAU*i/n;
          const fold=.068*Math.sin(4*a+rot)+.031*Math.sin(9*a+.48*l)
             +.042*Math.sin(2*a+phase+.38*v)+.012*Math.sin(14*a+rot);
          const rise=v+radiusScale*(.141*Math.sin(a+phase)+fold);
          const rr=radius*radiusScale*(.88+.72*fold+sweep*.69*Math.cos(a-rot));
          const col=(k===5||k===6)?edge:color;
          vertex(px+rr*Math.sin(a),py+radius*rise,pz+rr*.80*Math.cos(a),
            tint(col,light*(.86+.15*Math.cos(7*a+rot)+.062*Math.sin(13*a+.22*k))));
        }
        if(k)join(last,first,n);
        last=first;
      }
      join(last,vertex(px,py+.174*radius,pz,tint(color,.27)),n,true);
      px+=.34*radius*Math.sin(rot);pz+=.27*radius*Math.cos(rot);
      py+=.227*radius;
    }
  }
  // Colonies of sun polyps. Staggered calyces open at different heights.
  // Every corallite has a dark central pit under its luminous rim.
  function stars(x,y,z,size,phase,close){
    const n=close?8:6,count=close?20:12;
    const stem=mix([.66,.116,.034],[.47,.068,.091],r());
    const yellow=mix([.89,.36,.057],[.977,.78,.287],r());
    for(let j=0;j<count;j++){
      const az=phase+2.39996*j,d=Math.sqrt(j/count);
      const dx=d*Math.sin(az),dz=d*Math.cos(az);
      const h=(.74-.34*d*d+.16*r())*size,rad=(.139+.095*r())*size;
      const origin=[x+.74*size*dx,y-.15*size,z+.74*size*dz];
      const end=[x+.95*size*dx,y+h,z+.95*size*dz];
      let last;
      for(let k=0;k<4;k++){
        const t=[0,.69,.92,1][k],rr=[.92,.81,1.12,.83][k]*rad;
        const [u,v,w]=mix(origin,end,t);
        const col=k>1?tint(yellow,k===3?1.14:.89):tint(stem,k?.84:.34);
        const first=positions.length/3;
        for(let i=0;i<n;i++){
          const a=TAU*i/n;
          vertex(u+rr*Math.sin(a),v+rr*(.11*Math.cos(a+az)+.094*(i%2)),w+rr*Math.cos(a),col);
        }
        if(k)join(last,first,n);
        last=first;
      }
      join(last,vertex(end[0],end[1]-.65*rad,end[2],tint(stem,.48)),n,true);
    }
  }
  // Elkhorn: flattened beams and pale, antler-like tines, unlike the
  // circular shoots of the original staghorn. The limbs share a dark foot.
  function elk(x,y,z,size,phase,close){
    const bark=mix([.283,.145,.081],[.476,.274,.13],r());
    const tip=mix([.858,.724,.459],[.792,.619,.524],r());
    function limb(p,q,a,w,h,young){
      const c=Math.cos(a),s=Math.sin(a);
      const rise=q[1]-p[1], run=Math.hypot(q[0]-p[0],q[2]-p[2]);
      const inv=1/Math.hypot(rise,run);
      let last;
      for(let k=0;k<3;k++){
        const t=k===2?.96:k*.61,rad=[.79,1,.67][k];
        const [u,v,b]=mix(p,q,t),first=positions.length/3;
        for(let j=0;j<6;j++){
          const az=j*TAU/6,side=Math.cos(az)*w*rad;
          const up=Math.sin(az)*h*rad;
          const stain=young?Math.pow(t,3):0;
          vertex(u+c*side-s*up*rise*inv,v+up*run*inv,b-s*side-c*up*rise*inv,
            tint(mix(bark,tip,stain),(.66+.29*Math.sin(az))*(young?1.05:.62+.39*t)));
        }
        if(k)join(last,first,6);
        last=first;
      }
      join(last,vertex(...q,young?tip:bark),6,true);
    }
    for(let i=0;i<(close?6:4);i++){
      const a=phase+i*2.4,span=size*(.52+.46*r());
      const q=[x+span*Math.sin(a),y+size*(.33+.34*r()),z+span*Math.cos(a)];
      limb([x,y-.13*size,z],q,a,.193*size,.073*size,false);
      for(let k=-1;k<=1;k++){
        const dir=a+k*(.47+.24*r()),length=size*(.23+.21*r());
        const p=mix([x,y-.13*size,z],q,1-.114*Math.abs(k));
        const t=[p[0]+length*Math.sin(dir),p[1]+size*(.23+.39*r()),p[2]+length*Math.cos(dir)];
        limb(p,t,dir,.084*size,.046*size,true);
      }
    }
  }
  // Whip gorgonians carried in a common current with independent, finer
  // bends near their tips. Deep plum interiors pick up lavender light.
  function whip(x,y,z,size,phase,close){
    const body=mix([.29,.059,.15],[.146,.083,.26],r());
    const edge=mix(body,[.683,.491,.604],.68);
    for(let j=0;j<(close?10:6);j++){
      const a=phase+j*2.4, reach=.22+.49*r(),h=(.89+.68*r())*size;
      let p=[x,y-.052*size,z];
      const segments=close?6:4;
      for(let k=1;k<=segments;k++){
        const t=k/segments,len=size*reach*t*(1.47-.47*t);
        const u=x+Math.cos(a)*len+size*(.136*t*t+.068*Math.sin(6*t+a)*t);
        const v=y+h*t,w=z+len*Math.sin(a)+.07*size*Math.cos(4*t+a)*t;
        const q=[u,v,w],radius=size*(.044-.024*t);
        branch(p,q,radius+.004,radius,mix(body,edge,t*.51),mix(body,edge,t*t),4);
        p=q;
      }
    }
  }
  // Grow in groups along either edge of the channel. Keep the large
  // colonies behind the fish lane and the smaller cushions in front.
  const groups=[
    [-2.89,245.96,.41,brain],[-2.33,246.37,.431,scroll],[-3.17,245.52,.23,stars],
    [-1.57,245.24,.29,stars],[-1.04,244.67,.56,brain],[-3.73,244.19,.86,whip],
    [1.16,244.48,.44,brain],[1.87,245.135,.24,scroll],[2.53,245.81,.31,stars],
    [3.77,245.48,.56,brain],[3.76,244.07,.23,stars],[3.49,243.14,.66,whip],
    [-2.16,242.07,.76,scroll],[-4.33,242.39,.98,elk],[-5.33,242.26,.70,brain],
    [.57,242.24,.71,whip],[1.32,241.715,.45,scroll],[6.86,246.1,1.33,elk],
    [-6.7,244.16,1.44,whip],[-7.93,241.2,1.16,scroll],[-8.61,240.66,.61,stars],
    [-4.98,238.51,1.22,whip],[-3.35,237.82,.95,scroll],[-2.51,236.94,.58,brain],
    [3.36,236.24,.84,scroll],[1.79,235.6,1.29,elk],[4.91,238.2,1.22,brain],
    [6.45,239.32,1.37,whip],[.32,233.7,.88,brain],[-.6,231.18,1.4,elk],
    [-2.29,229.58,1.27,whip],[3.35,230.2,1.03,scroll],[-11.8,238.19,1.16,elk],
    [11.72,238.53,1.45,whip],[-10.02,245.72,.89,brain],[7.39,234.91,1.54,elk]
  ];
  for(const [x,z,span,grow] of groups){
    const y=rockAt(x,z);
    const rise=grow===scroll?1.02:grow===whip?1.65:grow===elk?1.39:.95;
    const ceiling=Math.abs(x)<6&&z>=243?-5.01:-1.1;
    const size=Math.min(span,(ceiling-y)/rise);
    if(size<.116||y< -9.4)continue;
    const start=positions.length;
    grow(x,y,z,size,r()*TAU,Math.abs(x)<4.5&&z>243);
    // Foot occlusion is baked only into the new living tissue. The old
    // reef keeps its precomputed hemisphere samples bit-for-bit.
    for(let k=start;k<positions.length;k+=3){
      const h=(positions[k+1]-y)/size;
      const light=.47+.53*Math.min(1,Math.max(0,h*2.4));
      colors[k]*=light;colors[k+1]*=light;colors[k+2]*=light;
    }
    gardenRoots.push({x,z,y,radius:size*(grow===elk?1.42:1.)});
  }
  {
    // Additional reef substrate
  }
  const xyz=new Float32Array(positions.slice(3*firstVertex));
  const local=new Uint32Array(indices.length-firstIndex);
  for(let j=0;j<local.length;j++)local[j]=indices[firstIndex+j]-firstVertex;
  if(xyz.length>65536*3||local.some(i=>i>=xyz.length/3))throw Error('Invalid reef extension range');
  return {positions:xyz,indices:local,normals:computeVertexNormals(xyz,local),
    colors:new Float32Array(colors.slice(3*firstVertex))};
}

function packReef(reef){
  const range={...pack(reef),tiles:reefRuns(reef)};
  if(reef.garden){
    const extra=pack(reef.garden);
    for(const tile of reefRuns(reef.garden))range.tiles.push({
      ...tile,firstIndex:tile.firstIndex+range.count,baseVertex:extra.baseVertex
    });
    range.count+=extra.count;
  }
  return range;
}

export function transform(source,id) {
  let code=source;
  function edit(a,b) {
    if(code.split(a).length!==2)throw Error('Check reef near '+a);
    code=code.replace(a,()=>b);
  }
  if(id==='scene/reef.js'){
    const start='  return { positions: new Float32Array(positions), indices: new Uint32Array(indices),';
    const end='    colors: new Float32Array(colors), normals: new Float32Array(normals) };';
    edit(start,extendReef.toString()+'\n'+start.replace('return {','const reef = {'));
    edit(end,end+'\n  if(fine)reef.garden=extendReef();\n  return reef;');
  }
  if(id==='scene/terrain.js'){
    // An oblique XZ projection stretched the pores into lines at the
    // sides of every spur. Reconstruct the normal from the same filtered
    // three planes as pigmentation, without differentiating mip levels.
    const a=code.indexOf('    N = materialNormal(p, Ng, relief);\n\n    let reefUV');
    const b=code.indexOf('    // The reef is fully submerged.',a);
    if(a<0||b<a)throw Error('Missing submerged stone material');
    edit(code.slice(a,b),`    let shelfDX=dpdx(p)*.81;
    let shelfDY=dpdy(p)*.81;
    let sq=Ng*Ng;
    let axis=sq*sq/max(dot(sq,sq),.00001);
    let lime=shotStone(p*.81,axis,12,shelfDX,shelfDY);
    let pores=surfaceSlope(p*.81,axis,13,shelfDX,shelfDY);
    let limeHue=linearPlate(lime.rgb);
    albedo=mix(albedo,limeHue,select(.52,.048,living))*(.51+.49*pores.occlusion);
    let poreSlope=pores.offset-Ng*dot(pores.offset,Ng);
    N=normalize(Ng+select(1.08,.71,living)*poreSlope);
`);
    edit('let cavities = .63+.33*porosity.b;','let cavities = .63+.33*pores.occlusion;');
    edit('    marram, reef, pier, pierProxy,','    marram, reef, reef?.garden, pier, pierProxy,');
    edit('  function reefRuns(mesh) {',packReef.toString()+'\n  function reefRuns(mesh) {');
    edit('reef: reef && {...pack(reef),tiles:reefRuns(reef)}','reef: reef && packReef(reef)');
  }
  return code;
}
