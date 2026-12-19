import {roofHeight,cenote} from './cave-rock.mjs';
import {headlandScale} from './cave-site.mjs';
import {caveApron} from './cave-talus.mjs';

// Only the generated anchors enter the browser. Resolve the roots against
// the exact upper surface before applying the same bend as the stone.
export function rimAnchors(){
  const out=[];
  let seed=471311;
  const rng=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  let hit;
  const anchor=headlandScale((x,y,z)=>{hit=[x,y,z];},true);
  function place(x,z,kind,size){
    const h=roofHeight(x,z);
    if(h===null||h<9.3)return false;
    const w=kind===2?.24:.12*size;
    for(const [a,b] of [[w,0],[-w,0],[0,w],[0,-w]]){
      const y=roofHeight(x+a,z+b);
      if(!y||Math.abs(y-h)>.42)return false;
    }
    anchor(x,h,z,0,1,0,1,0);
    out.push(...hit.map(v=>Math.round(v*100)),kind,Math.round(size*100));
    return true;
  }
  const {x,z,rx,rz}=cenote;
  // Frame the far banks with back-lit palm fronds. Keep a clear sector
  // over the cascade and allow light through the centre of the aperture.
  for(const angle of [.55,2.4,3.52]){
    for(let k=0;k<6;k++){
      const r=1.13+.061*k;
      if(place(x+rx*r*Math.cos(angle),z+rz*r*Math.sin(angle),2,.44+.12*rng()))break;
    }
  }
  for(let i=0;i<63;i++){
    const a=2.4*i+.24*rng(),r=1.039+.096*rng();
    const u=x+rx*r*Math.cos(a),v=z+rz*r*Math.sin(a);
    if(v>18&&u>1.65&&u<5.4)continue;
    const span=.33+.47*rng();
    for(let j=0;j<3;j++){
      place(u+.66*(rng()-.5),v+.66*(rng()-.5),j===2?3:0,span*(.53+.76*rng()));
    }
    if(i%3===0)place(x+(u-x)*1.13,z+(v-z)*1.13,1,.75+.69*rng());
  }
  // Keep the lip carrying water open. Dense hardwoods grow farther
  // back, with small tufts along the breaks between the larger roots.
  for(let k=0;k<47;k++){
    const u=-4.8+11.9*rng(),v=21.21+1.72*rng();
    place(u,v,k%5===0?1:0,(k%5===0?1.16:.48)+.59*rng());
  }
  // Colonise the arch itself, between the sky opening and the sea.
  for(let k=0;k<103;k++){
    const u=-8.4+18.7*rng(),v=2.16+4.26*rng();
    const size=.52+1.29*rng()*(u<0?.57:1);
    place(u,v,k%6===0?1:0,size);
  }
  // The hanging seaward terrace is above the main terrain. Use the
  // actual upper triangles of the outer mesh to root bushes right on
  // the broken silhouette, including sloping shelves below the skyline.
  const patches=[],triangle=[];
  function ledge(x,y,z){
    triangle.push([x,y,z]);
    if(triangle.length<3)return;
    const [a,b,c]=triangle;triangle.length=0;
    if(y<11||x<10||z>2)return;
    const ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2];
    const vx=c[0]-a[0],vy=c[1]-a[1],vz=c[2]-a[2];
    const ny=uz*vx-ux*vz;
    if(ny<=.015)return;
    const slope=ny/Math.hypot(uy*vz-uz*vy,ny,ux*vy-uy*vx);
    if(slope<.24)return;
    const u=(a[0]+b[0]+x)/3,h=(a[1]+b[1]+y)/3,v=(a[2]+b[2]+z)/3;
    const crown=h>19&&slope>.65&&rng()<.24;
    if(h<17&&rng()<.78) return;
    const size=(crown?1.09:.38)+rng()*(crown?1.21:.97);
    if(patches.some(([p,q,r,s])=>(p-u)**2+(q-h)**2+(r-v)**2<.29*(size+s)**2))return;
    patches.push([u,h,v,size]);
    out.push(Math.round(u*100),Math.round(h*100),Math.round(v*100),
      crown?1:rng()<.84?0:3,Math.round(size*100));
  }
  caveApron(()=>{},()=>{},ledge);
  return out;
}

// Sea hibiscus scrub. Short sloping limbs support uneven tiers of
// leaf rosettes above the shadowed stems, each with its own bent tips.
export function coastalTree(near){
  const geo=plant(),rng=randomStream(11021);
  const bark=[.094,.064,.043],stem=[];
  function ring(x,y,z,r,axis,light){
    const start=geo.point(x+r,y,z,1,0,0,bark,light);
    for(let i=1;i<5;i++){
      const a=i*1.256637,dx=Math.cos(a),dz=Math.sin(a);
      geo.point(x+dx*r,y,z+dz*r,dx,.12,dz,bark,light);
    }
    if(axis!==null)for(let i=0;i<5;i++){
      const j=(i+1)%5;
      geo.quad(axis+i,axis+j,start+j,start+i);
    }
    return start;
  }
  stem.push(ring(0,-.47,0,.186,null,.37));
  stem.push(ring(.138,.49,.061,.116,stem[0],.57));
  stem.push(ring(.047,1.07,.139,.071,stem[1],.72));
  for(let k=0;k<9;k++){
    const angle=k*2.4,reach=.48+.66*rng(),size=.63+.39*rng();
    const x=.18+reach*Math.cos(angle),z=reach*Math.sin(angle);
    const y=1.42+.74*rng()-.42*reach;
    const limb=near?ring(.38*x+.16,.93,.51*z,.059,stem[1],.43):stem[1];
    ring(x,y,z,.035,limb,.67);
    const green=[[.017,.071,.023],[.063,.128,.026],[.024,.090,.033],[.048,.099,.017]][k%4];
    const base=geo.point(x,y-.093,z,0,1,0,green,.17,0,0,.45);
    for(let t=0;t<(near?16:7);t++){
      const a=angle+2.4*t;
      const dx=Math.cos(a),dz=Math.sin(a),seed=.5+.5*Math.cos(a*4.73);
      const h=(.31+.31*seed)*size,length=(.62+.41*(1.-seed))*size;
      const width=near?.264:.377, light=.51+.4*seed;
      const leaf=(s,w,rise,c)=>geo.point(x+dx*length*s-dz*width*w,y+h*rise,z+dz*length*s+dx*width*w,
        dx*(s-.35)-dz*w*.51,.74,dz*(s-.35)+dx*w*.51,green,c,s,w,seed);
      const left=leaf(.59,-1,.62,light),right=leaf(.68,1,.51,light*.78);
      const tip=leaf(1.,.17,.82*seed-.32,light*.85);
      if(near){
        const mid=leaf(.66,0,1,light+.31);
        geo.quad(base,left,mid,right);geo.quad(mid,left,tip,right);
      }else geo.quad(base,left,tip,right);
    }
  }
  return geo.mesh();
}
