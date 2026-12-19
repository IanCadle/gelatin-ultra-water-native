// Web build only. The shell and all the loose rock cast shadows on one
// another. Integrate visibility from the sky and nearby rock separately.
// The result occupies 12 bytes per corner, including lighting and material.
import {caveRock} from './cave-rock.mjs';
import {indexBasalt} from './cave-index.mjs';
import {caveTalus,caveApron} from './cave-talus.mjs';
import {rimPlants,cliffTrails} from './cave-plants.mjs';
import {headlandScale,storeAxis} from './cave-site.mjs';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,existsSync,renameSync,mkdirSync} from 'node:fs';
import {gzipSync} from 'node:zlib';

function expose(points,n,directions=56){
  const res=1644,scale=res/136;
  const x=new Float32Array(n),y=new Float32Array(n),z=new Float32Array(n);
  const sky=new Float32Array(n),occlusion=new Float32Array(n),sun=new Float32Array(n);
  const weight=new Float32Array(n),map=new Float32Array(res*res);
  for(let dir=-5;dir<directions;dir++){
    const a=dir<0?(-50+(dir+3)*1.1)*Math.PI/180:dir*2.39996323;
    const up=dir<0?Math.sin((75+(dir+3)*.68)*Math.PI/180):(dir+.5)*2/directions-1;
    const h=Math.sqrt(1-up*up),s=Math.sin(a),c=Math.cos(a);
    // Local unit sun is [cos(azimuth)*h, up, -sin(azimuth)*h].
    const dx=dir<0?-c*h:c*h,dz=dir<0?s*h:s*h;
    const right=dx/h,forward=dz/h;
    map.fill(-100);
    for(let i=0;i<n;i++){
      const j=i*8,px=points[j],py=points[j+1]-7,pz=points[j+2]-21;
      x[i]=(forward*px-right*pz)*scale+res/2;
      y[i]=(h*py-up*(right*px+forward*pz))*scale+res/2;
      z[i]=dx*px+up*py+dz*pz;
    }
    for(let i=0;i<n;i+=3){
      const x0=x[i],y0=y[i],z0=z[i];
      const ax=x[i+1]-x0,bx=x[i+2]-x0,ay=y[i+1]-y0,by=y[i+2]-y0;
      const det=ax*by-bx*ay;
      if(Math.abs(det)<.0001)continue;
      const loX=Math.max(0,Math.ceil(Math.min(x0,x[i+1],x[i+2])));
      const hiX=Math.min(res-1,Math.floor(Math.max(x0,x[i+1],x[i+2])));
      const loY=Math.max(0,Math.ceil(Math.min(y0,y[i+1],y[i+2])));
      const hiY=Math.min(res-1,Math.floor(Math.max(y0,y[i+1],y[i+2])));
      const u=by/det,v=-ay/det,m=-bx/det,l=ax/det;
      for(let yy=loY;yy<=hiY;yy++){
        let b1=(loX-x0)*u+(yy-y0)*m,b2=(loX-x0)*v+(yy-y0)*l;
        for(let xx=loX;xx<=hiX;xx++,b1+=u,b2+=v){
          if(b1<0||b2<0||b1+b2>1)continue;
          const p=yy*res+xx;
          map[p]=Math.max(map[p],z0+(z[i+1]-z0)*b1+(z[i+2]-z0)*b2);
        }
      }
    }
    for(let i=0;i<n;i++){
      const j=i*8,cos=dx*points[j+3]+up*points[j+4]+dz*points[j+5];
      if(cos<=0&&dir>=0)continue;
      const index=Math.round(y[i])*res+Math.round(x[i]);
      const gap=map[index]-z[i]-.035/Math.max(.14,Math.abs(cos));
      if(dir<0){if(gap<=0)sun[i]+=.2;continue}
      weight[i]+=cos;
      if(up>0&&gap<=0)sky[i]+=cos;
      if(gap>0)occlusion[i]+=cos/(1+gap*.85);
    }
  }
  return {sky,occlusion,sun,weight};
}

export function bakeCave(){
  const points=[];
  function add(x,y,z,nx,ny,nz,ao,kind){
    if(!Number.isFinite(x+y+z+nx+ny+nz+ao+kind)||Math.abs(x)>50||y< -24||y>39.99||z< -23||z>51.99||
      Math.abs(Math.hypot(nx,ny,nz)-1)>.012||kind<0||kind>5)throw Error('Invalid cave vertex '+[x,y,z,nx,ny,nz,ao,kind]);
    points.push(x,y,z,nx,ny,nz,ao,kind);
  }
  const scaled=headlandScale(add);
  caveRock(headlandScale(add,true));
  rimPlants(points,add);
  caveTalus(scaled);
  caveApron(scaled,scaled,add);
  cliffTrails(points,add);
  const n=points.length/8;
  // Limit pre-index corner storage, including the faulted sea cliffs.
  // Actual VRAM is measured after welding and 16-bit index packing.
  if(n%3||n<3||n*12>5.25*1048576)throw Error('Unexpected cave vertex count '+n);
  const {sky,occlusion,sun,weight}=expose(points,n);
  const out=Buffer.alloc(n*12);
  const unit=x=>Math.min(1,Math.max(0,x));
  for(let i=0;i<n;i++){
    const j=8*i;
    for(let k=0;k<3;k++){
      out.writeUInt16LE(Math.round((storeAxis(points[j+k],k)+(k===0?32:k===2?12:24))*1024),12*i+2*k);
      out.writeInt8(Math.round(Math.min(1,Math.max(-1,points[j+k+3]))*127),12*i+8+k);
    }
    const visible=unit(sky[i]/weight[i]),contact=unit(1-occlusion[i]/weight[i])*unit(points[j+6]);
    out.writeUInt16LE(points[j+7]+8*Math.round(Math.sqrt(visible)*63)+512*Math.round(contact*127),12*i+6);
    out.writeInt8(Math.round(127*unit(sun[i])),12*i+11);
  }
  return out;
}

export function encodedCave(){
  const hash=createHash('sha256');
  hash.update(readFileSync(new URL('./cave-index.mjs',import.meta.url)));
  for(const f of ['cave-rock','cave-talus','cave-bake','cave-plants','cave-site'])hash.update(readFileSync(new URL('./'+f+'.mjs',import.meta.url)));
  hash.update(readFileSync(new URL('../../src/scene/noise.js',import.meta.url)));
  mkdirSync('.vite',{recursive:true});
  const file='.vite/grotto-'+hash.digest('hex')+'.gz';
  if(!existsSync(file)){
    const raw=indexBasalt(bakeCave());
    const tmp=file+'.'+process.pid+'.tmp';
    writeFileSync(tmp,gzipSync(raw,{level:4}));
    renameSync(tmp,file);
  }
  return readFileSync(file,'base64');
}
