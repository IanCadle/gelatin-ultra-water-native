// Web-only substrate for the second, separately indexed reef range. The
// original reef keeps its positions and visibility data. This pass has its
// own random stream and bakes the new crevice shading into vertex colour.
function reefRock(){
  let seed=72879;
  function rand(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}
  const unit=v=>Math.max(0,Math.min(1,v));
  const bell=x=>Math.exp(-x*x);
  const {sin,cos,abs}=Math;
  const power=(x,k)=>Math.sign(x)*abs(x)**k;
  const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
  const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const norm=a=>{const len=Math.hypot(...a);return a.map(t=>t/len);};
  const at=id=>positions.slice(3*id,3*id+3);
  const occupied=(x,z,r)=>gardenRoots.some(q=>(x-q.x)**2+(z-q.z)**2<(r+q.radius)**2);
  const patches=[],startIndex=indices.length;
  // Integrate a shallow coralline growth across its host triangle. A
  // submerged skirt and low raised lip keep the living cups seated even
  // on steep walls. Each cluster follows its local frame into the stone.
  function colonyPatch(a,b,c,r){
    const p=at(a),q=at(b),s=at(c);
    const u=norm(sub(q,p)),n=norm(cross(sub(q,p),sub(s,p))),v=cross(n,u);
    if(n[1]<-.24)return;
    const mid=p.map((x,i)=>(x+q[i]+s[i])/3);
    if(occupied(mid[0],mid[2],r)||mid[1]-heightAt(mid[0],mid[2])<.085)return;
    if(patches.some(t=>(mid[0]-t[0])**2+(mid[1]-t[1])**2+(mid[2]-t[2])**2<(r+t[3])**2))return;
    patches.push([...mid,r]);
    const pigment=rand()<.42?[.491,.131,.096]:rand()<.68?[.473,.185,.234]:[.272,.335,.097];
    const phase=rand()*6.28;
    const point=(x,y,h,k)=>vertex(...mid.map((w,i)=>w+r*(u[i]*x+v[i]*y+n[i]*h)),tint(pigment,k));
    const start=positions.length/3;
    for(let j=0;j<6;j++){
      const angle=j*TAU/6+phase,scale=.74+.31*rand();
      const dx=cos(angle)*scale,dz=sin(angle)*scale;
      point(dx,dz,-.24,.37);
      point(dx*.82,dz*.74,.13+.14*rand(),1.23+.31*rand());
    }
    const centre=point(0,0,.41*rand(),.84);
    for(let j=0;j<6;j++){
      const x=start+2*j,y=start+2*((j+1)%6);
      indices.push(x,y,y+1,x,y+1,x+1,x+1,y+1,centre);
    }
  }
  // Sweep a broken section along the strike, with separate erosive
  // fronts at the top and below the tide channels. The large limestone
  // buttress is undercut all the way through. Both feet reach the bed.
  function shelf(x,z,yaw,half,width,height,basalt,columns,ring,portal=false){
    const dx=cos(yaw),dz=sin(yaw),phase=TAU*rand();
    const base=positions.length/3, first=indices.length;
    const rock=basalt?[.151,.161,.157]:[.48,.394,.286];
    const y=heightAt(x,z);
    for(let i=0;i<=columns;i++){
      const t=2*i/columns-1,along=half*t;
      const u=x+dx*along,w=z+dz*along;
      const floor=heightAt(u,w);
      const skew=.44*sin(3*t+phase)+.23*cos(8*t-phase);
      const rim=Math.sqrt(1-.956*abs(t)**(basalt?6:4));
      const fissure=bell((t-.47)/.105)+.71*bell((t+.67)/.071);
      const toe=floor-Math.min(.31,height*.37);
      const arch=portal?unit(Math.min((t+.617)*4.1,(.44-t)*6.37)):0;
      const gap=arch*(1.72-.53*t+.13*cos(11*t)+.078*sin(26*t)-.31*bell((t-.176)/.077));
      const relief=1+.19*skew-.085*fissure+.039*cos(21*t+phase);
      const fault=portal ? .53*bell((t+.62)/.33)-.31*bell((t-.1)/.26)+.18*bell((t-.62)/.23) : 0;
      const peak=y+height*(relief+(.18+sin(phase)*.11)*t)+fault;
      const upper=toe+Math.max(.15,peak-toe)*(.29+.71*rim);
      const bottom=Math.min(upper-.17*height,toe+gap);
      const scale=width*(.91+.14*cos(5*t+phase)-.091*fissure)*rim;
      for(let j=0;j<ring;j++){
        const a=TAU*j/ring;
        const v=.5+.5*power(sin(a),basalt?.6:.77);
        const b=power(cos(a),basalt?.59:.68);
        const shank=bottom+(upper-bottom)*v;
        const strike=shank+.17*u+.08*w;
        const fault=.24*sin(2.11*strike+phase)+.09*sin(4.13*u-1.42*w);
        const pocket=bell((v-.34-.21*skew-.09*sin(6*t+phase))/.094);
        const crack=bell(7.9*sin(4.53*along+fault+.21*shank));
        const grain=(rand()-.5)*.085;
        const flow=basalt?.12*sin(8.4*strike+fault):.11*cos(11.61*strike+1.08*u);
        const polish=portal ? .57 : 1;
        const lip=1+polish*(-.19*pocket-.14*crack+flow+.73*grain+.06*cos(5*a+phase+8*t));
        const lateral=b*scale*lip+width*(.37*skew+(v-.5)*.34);
        const px=u-dz*lateral,pz=w+dx*lateral;
        // Shear the whole section. Independent offsets at opposite
        // lips would fold the thin centre of a weathered overhang.
        const py=shank+height*(.075*lateral/width+.029*sin(12*t+phase));
        // Sky occlusion, burial and mineral colour all follow the same
        // local geometry. The lower recess favours dark algal growth.
        const open=unit(.5+.51*sin(a));
        const depth=unit((py-floor+.035)/(.35*height+.06));
        const crust=unit(1.73*(sin(6.1*px+5.4*py)+.68*cos(8.17*pz-3.1*px)-.58));
        const algae=unit(.51+.59*sin(5.91*pz+.41*px-3.61*py));
        const shade=(.41+.64*open)*(.51+.49*depth)*(1-.38*pocket-.24*crack-.23*fissure+grain);
        const tinting=[rock[0]*(1-.29*algae)+.159*crust,
          rock[1]*(1-.36*crust)+.031*algae,rock[2]*(1-.17*algae)+.062*crust];
        vertex(px,py,pz,tint(tinting,shade),true);
      }
      if(!i)continue;
      for(let j=0;j<ring;j++){
        const k=base+(i-1)*ring,l=k+j,r=k+(j+1)%ring;
        indices.push(l,l+ring,r,r,l+ring,r+ring);
      }
    }
    for(const atEnd of [0,1]){
      const start=base+atEnd*columns*ring;
      const centre=[0,0,0];
      for(let j=0;j<ring;j++)for(let k=0;k<3;k++)centre[k]+=positions[3*(start+j)+k]/ring;
      const p=vertex(...centre,tint(rock,.43),true);
      for(let j=0;j<ring;j++){
        const l=start+j,r=start+(j+1)%ring;
        if(atEnd)indices.push(p,r,l);else indices.push(p,l,r);
      }
    }
    const end=indices.length;
    if(columns>=20)for(let i=first;i<end&&patches.length<161;i+=3){
      if(rand()<.037)colonyPatch(indices[i],indices[i+1],indices[i+2],.024+.067*rand());
    }
  }
  // Keep the shoal's swimming lane clear. The tall features sit beyond
  // its far edge and the broken fore-reef pieces stay close to the bed.
  shelf(3.51,240.43,-.065,1.996,.617,2.51,false,58,32,true);
  shelf(-1.37,239.93,1.76,1.32,.481,1.92,true,37,24);
  shelf(-1.9,240.75,.84,.79,.503,1.16,true,21,18);
  shelf(4.94,240.75,-.61,.86,.459,1.12,false,22,16);
  const blocks=[
    [-1.76,247.42,.38,.73,.37,.50,1],[-3.12,248.45,-.69,1.28,.417,.62,1],
    [2.37,247.96,-.19,1.3,.57,.71,0],[3.61,247.64,.63,.73,.42,.46,0],
    [1.21,240.26,-1.47,.78,.39,.87,0],[-2.53,240.6,1.43,1.03,.49,.87,1],
    [-6.82,246.46,.39,1.32,.48,1.72,1],[6.81,246.06,-.53,1.05,.65,1.25,0]
  ];
  for(const [x,z,angle,half,width,h,basalt] of blocks){
    if(occupied(x,z,half*.73))continue;
    shelf(x,z,angle,half,width,h,basalt,21,15);
  }
  // Aprons of detached chips follow the foot of each larger slab.
  for(const [x,z,span,basalt] of [[3.4,241.33,2.23,0],[-1.53,241.59,.96,1],
    [2.27,248.36,1.02,0],[-2.08,247.81,1.34,1]]){
    for(let i=0;i<7;i++){
      const u=x+span*(rand()*2-1),w=z+rand()*.59-.12;
      const r=.091+.231*rand();
      if(occupied(u,w,r)||abs(u)<.86||outcrops.some(q=>(q.x-u)**2+(q.z-w)**2<(.74*q.radius+r)**2))continue;
      shelf(u,w,rand()*2.96,r,r*(.41+.37*rand()),r*(.36+.46*rand()),basalt,10,8);
    }
  }
  // The north end faulted outwards, leaving the older, harder core
  // visible through the softer material across the channel.
  shelf(1.94,240.84,.58,.64,.51,1.82,false,20,16);
  shelf(4.94,240.74,-.79,.63,.37,1.56,true,18,14);
  // Sample the upper envelope after all the pieces have settled. Only
  // minerals can support the plates and tubes, never another coral.
  const stop=indices.length;
  function surface(x,z){
    let top=-Infinity;
    for(let i=startIndex;i<stop;i+=3){
      const a=indices[i]*3,b=indices[i+1]*3,c=indices[i+2]*3;
      if(colors[a+1]<0)continue;
      const dx=x-positions[a],dz=z-positions[a+2];
      const bx=positions[b]-positions[a],bz=positions[b+2]-positions[a+2];
      const cx=positions[c]-positions[a],cz=positions[c+2]-positions[a+2];
      const d=bx*cz-bz*cx;
      if(d>=-1e-8)continue;
      const u=(dx*cz-dz*cx)/d,v=(dz*bx-dx*bz)/d;
      if(u<0||v<0||u+v>1)continue;
      top=Math.max(top,positions[a+1]*(1-u-v)+positions[b+1]*u+positions[c+1]*v);
    }
    return top;
  }
  for(const [x,z,r] of [[1.97,241.1,.31],[2.19,240.8,.24],[3.05,240.37,.18],
    [4.75,240.21,.38],[-1.18,240.3,.24],[-1.16,239.96,.2]]){
    const y=surface(x,z);
    if(!Number.isFinite(y)||occupied(x,z,r))continue;
    const pigment=x<0?[.54,.25,.109]:[.627,.239,.139];
    colony(x,y+.03*r,z,r,r,pigment,table,12);
  }
  for(const [x,z] of [[2.48,240.6],[2.61,240.55],[2.65,240.42],[4.27,240.31],[4.38,240.29]]){
    const y=surface(x,z);
    if(!Number.isFinite(y)||occupied(x,z,.1))continue;
    colony(x,y,z,.046+.024*rand(),.23+.21*rand(),[.78,.28,.068],sponge,8,TAU*rand());
  }
}

export function transform(source,id){
  if(id!=='scene/reef.js')return source;
  const anchor='    // Additional reef substrate';
  if(source.split(anchor).length!==2)throw Error('Missing reef garden attachment point');
  return source.replace(anchor,()=>reefRock.toString()+'\n    reefRock();');
}
