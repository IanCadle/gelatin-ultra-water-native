// An undercut cannot be represented by the gorge height field. Build the
// vaulted spring throat and the broken flow above it into the cliff batch.
// Units below are metres from the centre of the outlet at mean water level.
export function springRock(crags,heightAt){
  const X=-2.1,Y=60.85,Z=-121.5;
  const pos=[],idx=[],col=[];
  let state=83314;
  const rand=()=>((state=Math.imul(1664525,state)+1013904223>>>0)/4294967296);
  const point=(x,y,z,light,kind=0)=>{
    const id=pos.length/3;
    pos.push(X+x,Y+y,Z+z);
    col.push(light,.28+.72*light,kind);
    return id;
  };
  const join=(a,b)=>{
    for(let i=0;i<a.length;i++){
      const j=(i+1)%a.length;
      idx.push(a[i],b[i],b[j],a[i],b[j],a[j]);
    }
  };
  const power=(x,n)=>Math.sign(x)*Math.pow(Math.abs(x),n);
  // Each ring turns progressively outwards from the blind end of the
  // passage, around the broken brow, and back under the hillside.
  let prev,lip;
  const cap=point(.03,.49,-5.48,.048);
  for(const [width,height,z,light] of [
    [1.21,.84,-5.34,.092],[2.14,1.39,-4.84,.18],[2.31,1.51,-4.27,.21],
    [2.34,1.54,-3.51,.29],[2.48,1.62,-2.79,.32],[2.43,1.66,-2.13,.39],
    [2.68,1.85,-1.77,.44],[2.71,2.11,-1.36,.56],[3.05,2.33,-1.59,.55],
    [3.5,2.62,-1.35,.63],[4.4,3.36,-1.79,.79],[5.9,4.54,-2.6,.77],
    [7.2,5.68,-4.5,.64],[8.1,6.1,-7,.52],[8.3,6.13,-10,.39]
  ]){
    const row=[];
    for(let i=0;i<64;i++){
      const a=Math.PI*i/32,u=power(Math.cos(a),.74),v=power(Math.sin(a),.73);
      const fault=Math.sin(7*a+.27*z)+.48*Math.sin(13*a+.9*z);
      const edge=.065*fault+.085*Math.sin(3*a-.39*z)+.058*(rand()-.5);
      const x=(width+edge)*u+.21*v+.06*Math.sin(z*2);
      let y=.41+(height+edge)*v+.103*x+.11*Math.sin(2.08*x+.38*z);
      const d=z+.14*fault+.125*Math.cos(2.2*x)+.1*(rand()-.5);
      if(z===-10)y=Math.min(y,heightAt(x+X,d+Z)-Y-.75);
      y-=.55*Math.max(0,-v-.55);
      if(v>0)y-=Math.max(0,1-Math.abs(z+2.3)/2.65)*v*
        (.28+.22*Math.cos(2.5*x+.4)+.14*Math.sin(6.1*x-.7)+.09*fault);
      row.push(point(x,y,d,light*(.87+.145*fault+.07*rand())));
    }
    if(prev)join(prev,row);
    else for(let i=0;i<64;i++)idx.push(cap,row[i],row[(i+1)%64]);
    prev=row;
    if(z===-1.36)lip=row;
  }
  // Fractured rock blocks inherit the same shallow dip as the roof.
  // Round the buried corners and shear the two sides independently.
  function block(x,y,z,rx,ry,rz,yaw,detail=14){
    const c=Math.cos(yaw),s=Math.sin(yaw),r=rand()*6.28;
    const cant=.35*rand()-.16,exponent=.31+.18*rand();
    const bottom=point(x,y-ry,z,.22);
    let last;
    for(const v of [-.94,-.77,-.53,-.21,.26,.69,.91,.986]){
      const row=[];
      const belt=Math.pow(1-v*v,.19);
      for(let j=0;j<detail;j++){
        const angle=j*Math.PI*2/detail;
        const scar=.106*Math.sin(3*angle+r+v)+.092*Math.cos(5*angle-2*v+r);
        const dr=belt*(1+scar+.106*(rand()-.5));
        const u=power(Math.cos(angle),exponent)*dr;
        const w=power(Math.sin(angle),exponent)*dr;
        const dx=u*rx*c-w*rz*s,dz=u*rx*s+w*rz*c;
        const dy=ry*(v+.075*scar+.07*(rand()-.5))+.086*dx-.07*dz;
        row.push(point(x+dx+v*rx*cant,y+dy,z+dz,.49+.27*v+.56*scar+.11*rand()));
      }
      if(last)join(last,row);
      else for(let j=0;j<detail;j++)idx.push(bottom,row[j],row[(j+1)%detail]);
      last=row;
    }
    const top=point(x+rx*cant,y+ry,z,.91);
    for(let j=0;j<detail;j++)idx.push(top,last[(j+1)%detail],last[j]);
  }
  // Bridge the seam above the aperture. Leave the metre and a half
  // plunge below it open all the way to the foaming pool.
  for(const b of [
    [-1.87,2.82,-3.04,3.44,.61,1.82,-.14],
    [2.16,3.28,-3.11,2.46,1.12,1.72,.21],
    [-.48,4.24,-4.97,4.21,1.35,2.78,.14],
    [-1.23,2.08,-2.31,.81,.76,.61,-.22],
    [.56,1.84,-3.72,1.22,.94,.54,.3],
    [1.82,1.56,-2.22,.8,1.08,.71,-.15],
    [-3.95,1.02,-2.1,1.45,2.33,2.31,.39],
    [4.25,.96,-2.32,1.79,2.85,2.24,-.24],
    [-4.97,-.87,-.26,1.72,1.91,1.91,.19],
    [5.57,-.81,.24,1.86,2.29,2.01,-.34]
  ])block(...b,22);
  // Continuous cliff skins. Follow the transverse terrain profile, with
  // fractured resistant beds stepping into the valley. All four edges
  // dive back below the terrain so the ledges cannot hang in mid-air.
  const sat=t=>Math.min(1,Math.max(0,t));
  const across=44,along=63,bankStart=pos.length;
  for(const side of [-1,1]){
    for(let i=0;i<=along;i++){
      const z0=-6.8+i*.28;
      for(let j=0;j<=across;j++){
        const z=z0+.095*(rand()-.5)+.085*Math.sin(.5*j);
        const x0=side*(2.8+j*.197)-.145*Math.max(z,0);
        const y=heightAt(X+x0,Z+z)-Y;
        const border=sat(Math.min(i,along-i,j,across-j)*.39);
        const bedding=y*.79+.28*z+.19*Math.sin(.78*z+side*.9);
        const phase=bedding-Math.floor(bedding);
        const ledge=Math.min(phase*4.2,1,(1-phase)*2.44);
        const seam=Math.abs(Math.sin(z*1.24+side+.27*y+.13*Math.sin(2.1*y)));
        const relief=.39+.38*ledge+.52*seam+.15*Math.sin(y+z)+.17*(rand()-.5);
        const amount=border*sat((y+2.85)*1.5)*sat((10.8-y)*.47);
        const x=x0-side*amount*relief;
        const h=y+.16*(rand()-.5)*amount-.83*(1-amount);
        const id=point(x,h,z,.38+.28*ledge+.24*seam+.07*rand());
        if(i&&j){
          const a=id-across-2,b=id-across-1,c=id-1;
          if(side<0)idx.push(a,b,c,b,id,c);else idx.push(a,c,b,c,id,b);
        }
      }
    }
  }
  // Tapered roots begin inside the actual vault. The long ones drape on
  // either side of the flow. Short fibrous tips cling to the lip.
  for(let i=0;i<34;i++){
    const at=lip[2+Math.floor(rand()*29)]*3;
    const x=pos[at]-X,y=pos[at+1]-Y,z=pos[at+2]-Z;
    const length=Math.min(y+.24,(.31+rand()**2*1.88)*(.65+.33*Math.abs(x)));
    const girth=.014+.032*rand(),bend=.23*(rand()-.5),phase=rand()*6;
    let last;
    for(let j=0;j<=10;j++){
      const v=j/10,dy=length*v,th=girth*(1.04-.94*v);
      const u=x+bend*v+.042*Math.sin(6*dy+phase);
      const w=z+.42*(1-Math.exp(-7*v))+.052*Math.cos(7*dy+phase);
      const row=[];
      for(let k=0;k<4;k++){
        const a=k*Math.PI/2;
        row.push(point(u+th*Math.cos(a),y+.082-dy,w+th*Math.sin(a),.48+.24*rand(),1));
      }
      if(last)join(row,last);
      last=row;
      if(j>1&&rand()<.4){
        const dir=(j%2?1:-1)*(.08+.11*rand());
        const a=point(u,y+.082-dy,w,.44,2);
        const b=point(u+dir*.51,y+.083-dy,w+.049,.74,2);
        const c=point(u+dir,y-.048-dy,w+.088,.74,2);
        const d=point(u+.29*dir,y-.016-dy,w+.044,.47,2);
        const e=point(u+.45*dir,y+.03-dy,w+.084,.63,2);
        idx.push(a,b,e,b,c,e,c,d,e,d,a,e);
      }
    }
  }
  // Root the streamside creepers in the outermost vertices of the sunlit
  // cracks. Each shoot arches away from the cliff before gravity takes
  // over. The youngest leaves are small and curl inwards near the tips.
  const leftEnd=bankStart+3*(across+1)*(along+1);
  for(const [where,level,count,drop] of [
    [-1.1,3.6,3,2.94],[-.57,1.14,3,1.02],[.46,6.89,7,4.9],
    [.73,2.34,6,2.13],[1.39,1.2,2,1.04],[1.8,4.61,2,1.08],
    [2.44,6.92,7,4.68],[2.84,1.6,3,1.88],[3.44,6.24,4,2.17],
    [4.86,1.28,2,1.31]
  ]){
    for(let n=0;n<count;n++){
      const tz=where+.7*(rand()-.5),ty=level+.55*(rand()-.5);
      let at,score=-Infinity;
      for(let k=bankStart;k<leftEnd;k+=3){
        const merit=pos[k]-11*(pos[k+2]-Z-tz)**2-4*(pos[k+1]-Y-ty)**2;
        if(merit>score){score=merit;at=k;}
      }
      const x=pos[at]-X,y=pos[at+1]-Y,z=pos[at+2]-Z;
      const size=.9+.63*rand(),length=drop*(.49+.61*rand());
      const arc=.36+.5*rand(),sweep=.89*(rand()-.47),phase=rand()*6;
      const steps=6+Math.floor(length*4.8);
      let last;
      for(let j=0;j<=steps;j++){
        const u=j/steps,dist=u*length,droop=1-Math.exp(-u*6);
        const px=x-.04+arc*droop+.29*dist+.042*Math.sin(6*dist+phase);
        const py=y+.26*droop-dist;
        const pz=z+sweep*u+.1*Math.sin(4*dist-phase);
        const r=.015-.009*u;
        const row=[point(px+r,py,pz,.56,1),point(px-r,py,pz+r,.4,1),point(px-r,py,pz-r,.38,1)];
        if(last)join(row,last);
        last=row;
        if(!j||rand()<.08)continue;
        const a=.39+(j%2?1:-1)*(.57+rand())+.19*Math.sin(phase+u*4);
        const c=Math.cos(a),s=Math.sin(a);
        const scale=size*(.24+.17*rand())*(1-.41*u);
        const roll=.4*(rand()-.5),vigor=.35+.39*rand();
        const width=.2+.18*rand();
        const blade=(t,w,light)=>point(px+scale*(c*t-s*w),
          py+scale*((.29+.22*Math.sin(phase))*t-.97*t*t+.37*Math.abs(w)+w*roll),
          pz+scale*(s*t+c*w),light*vigor,2);
        const a0=blade(0,0,.51),a1=blade(.19,.79*width,.69),a2=blade(.44,width,.99);
        const a3=blade(.77,.51*width,1.08),a4=blade(1,0,1.21),a5=blade(.72,-.59*width,.93);
        const a6=blade(.37,-width,.72),a7=blade(.15,-.71*width,.59);
        const mid=blade(.51,0,1.18);
        idx.push(a0,a1,mid,a1,a2,mid,a2,a3,mid,a3,a4,mid,a4,a5,mid,a5,a6,mid,a6,a7,mid,a7,a0,mid);
      }
    }
  }
  const norms=new Float32Array(pos.length);
  const bounds=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
  for(let k=0;k<idx.length;k+=3){
    const a=idx[k]*3,b=idx[k+1]*3,c=idx[k+2]*3;
    const x=pos[b]-pos[a],y=pos[b+1]-pos[a+1],z=pos[b+2]-pos[a+2];
    const r=pos[c]-pos[a],s=pos[c+1]-pos[a+1],t=pos[c+2]-pos[a+2];
    const nx=y*t-z*s,ny=z*r-x*t,nz=x*s-y*r;
    const len=Math.hypot(nx,ny,nz)||1;
    for(const h of [a,b,c]){
      norms[h]+=nx/len;norms[h+1]+=ny/len;norms[h+2]+=nz/len;
    }
  }
  for(let i=0;i<pos.length;i+=3){
    const l=Math.hypot(norms[i],norms[i+1],norms[i+2]);
    for(let j=0;j<3;j++){
      norms[i+j]/=l;
      bounds[j]=Math.min(bounds[j],pos[i+j]);
      bounds[j+3]=Math.max(bounds[j+3],pos[i+j]);
    }
  }
  const start=crags.positions.length/3;
  crags.tiles.push({firstIndex:crags.indices.length,indexCount:idx.length,bounds:bounds.map(Math.fround)});
  for(const [key,values] of [['positions',pos],['normals',norms],['colors',col],['indices',idx.map(i=>i+start)]]){
    const src=crags[key],dst=new src.constructor(src.length+values.length);
    dst.set(src);dst.set(values,src.length);crags[key]=dst;
  }
}

export function transform(source,id){
  if(id!=='scene/terrain.js')return source;
  let code=source.replaceAll('\r\n','\n');
  function edit(a,b){
    if(code.split(a).length!==2)throw Error('Check spring geometry near '+a);
    code=code.replace(a,()=>b);
  }
  const bake='applyValleyVisibility(t, crags);';
  edit(bake,bake+'\n    springRock(crags,t.heightAt);');
  // Prevent the mineral plate from stretching across the much steeper
  // returns of the upper cliff. Preserve the original blend elsewhere.
  const axes='let axes = weights / dot(weights,vec3f(1.));';
  edit(axes,`var axes = weights / dot(weights,vec3f(1.));
    if(surfaceMode()==8u && p.z < -110.) {
      axes=mix(axes,projected,.84);
    }`);
  const shade='if (surfaceMode() == 0u || surfaceMode() == 8u) { ambient *= i.vCol.g; }';
  edit(shade,shade+`
    if(surfaceMode()==8u && p.z < -110.) {
      let bore = i.vCol.r;
      let sprayFilm = 1.-smoothstep(.08,2.4,abs(p.y-mix(60.84,59.33,smoothstep(-121.6,-119.5,p.z)))+.27*blotch.b);
      let grow = smoothstep(.31,.62,.42*blotch.g+.28*base.g+.24*spores+.31*flat+.12*sprayFilm);
      let rind = mix(vec3f(.021,.047,.014),vec3f(.106,.159,.033),face.g);
      let wall = mix(linearPlate(face.rgb)*vec3f(1.16,1.07,.96),rind,grow*.85);
      color = wall * bore * (.52+.69*pores.occlusion)*(1.-.54*sprayFilm);
      specular *= bore*(1.+1.6*sprayFilm);
      let inside=(1.-smoothstep(-125.2,-122.,p.z))*(1.-smoothstep(1.7,3.,abs(p.x+2.1)));
      ambient=mix(ambient,.83,inside);
      color*=mix(vec3f(1.),vec3f(.56,.84,.95),inside);
      if(i.vCol.b>.5){
        color=select(vec3f(.076,.041,.022),rind*1.17,i.vCol.b>1.5)*bore;
        specular*=.24;
      }
    }`);
  return code+'\n'+springRock.toString()+'\n';
}
