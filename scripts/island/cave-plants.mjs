// Tufts of salt-tolerant plants grow only from exposed, upward facing
// cracks at the two skylit rims. Anchor the stem below an existing vertex.
export function rimPlants(points,add){
  const lamp=[],gate=[],bank=[],wall=[],lip=[];
  for(let i=0;i<points.length;i+=8){
    const x=points[i],y=points[i+1],z=points[i+2],ny=points[i+4];
    if(ny<.3||y<4.25)continue;
    // Leave the wet apron below the upper fall bare. Blades rooted on
    // its edge used to poke through the spill and hide its rock contact.
    if(y<7.2&&x>4.8&&x<7.95&&z>25.2&&z<28.6)continue;
    const r=Math.hypot(x-.8,z-19.74);
    if(r>7.5&&r<12.45&&y>14.1&&z<29.4)lamp.push(i);
    if(y<7.84&&z>7.2&&z<26.4&&Math.abs(x)>4.9&&x*points[i+3]<-1.65)wall.push(i);
    if(z>3.8&&z<9.6&&y<7.2&&Math.abs(x)>4.8&&x*points[i+3]<-1.83)lip.push(i);
    if(z<3.4&&y>5.46&&y<12.7&&points[i+5]<-.16)gate.push(i);
    if((Math.abs(x)>13.5||y>14.4)&&z<14.1&&ny>.65&&points[i+5]<.12)bank.push(i);
  }
  let seed=16;
  const random=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  function stand(sites,limit,shaft){
    const roots=[];
    for(let trial=0;sites.length&&trial<180&&roots.length<limit;trial++){
      const j=sites[Math.floor(sites.length*random())];
      const x=points[j],y=points[j+1],z=points[j+2];
      if(roots.some(p=>Math.hypot(x-p[0],y-p[1],z-p[2])<.79))continue;
      // Cluster along seams instead of covering the whole circumference.
      if(shaft&&x<1.2&&z<22.5||!shaft&&x>2.2&&x<6.7)continue;
      roots.push([x,y,z]);
      const start=random()*6.28;
      const scale=(shaft?1.68:sites===bank?1.91:1.31)*(.62+random()*.72);
      const theta=sites===lip?Math.atan2(-.3,-x):shaft?Math.atan2(19.74-z,.8-x):-Math.PI/2;
      for(let blade=0;blade<11;blade++){
        const angle=start+blade*2.4+.17*random();
        const c=Math.cos(angle),s=Math.sin(angle);
        const length=scale*(.43+random()*.51),span=length*(.048+.034*random());
        const sag=(blade>6?.71:.25)+random()*.26;
        const leaning=Math.cos(theta-angle)*.15+.75;
        function vertex(t,edge){
          const side=edge*span*(.01+Math.sin(2.95*t)**.69);
          const u=length*t*(.45+.49*t),v=length*(1.43*t-sag*1.53*t*t);
          const slope=(1.43-3.06*sag*t)/(.45+.98*t);
          const nx=-c*slope+.48*edge*s,nz=-s*slope-.48*edge*c,d=Math.hypot(nx,1,nz);
          return [x+u*c*leaning-s*side,y-(sites===bank?.24:.081)+v+Math.abs(side)*.32,z+u*s*leaning+c*side,
            nx/d,1/d,nz/d,.43+.55*t,blade%3===0?5:4];
        }
        let l=vertex(0,-1),m=vertex(0,0),r=vertex(0,1);
        for(const t of [.29,.58,.86,1]){
          const a=vertex(t,-1),b=vertex(t,0),c=vertex(t,1);
          if(t>.3)for(const p of [l,m,a,m,r,b])add(...p);
          for(const p of [a,m,b,b,r,c])add(...p);
          l=a;m=b;r=c;
        }
      }
    }
  }
  stand(lamp,24,true);
  stand(wall,13,true);
  stand(gate,16,false);
  stand(bank,11,false);
  stand(lip,8,true);
  trailingRoots(points,add,random);
}

// Roots start on the fractured inner lip. Most stop just below the rim,
// a few older runners hang well into the chamber. Keep the source of
// the stream and the swimmer's path clear, including at high water.
function trailingRoots(points,add,r){
  const sites=new Array(32);
  for(let i=0;i<points.length;i+=8){
    const x=points[i]-.806,y=points[i+1],z=points[i+2]-19.74;
    if(points[i+7]!==0||y<9.2||y>16.38||z>7.64&&x>1&&x<7)continue;
    const radius=Math.hypot(x,z);
    if(radius<6.6||radius>11.35)continue;
    const inward=-(x*points[i+3]+z*points[i+5])/radius;
    if(inward<.18||points[i+4]>.55)continue;
    const slot=Math.floor((Math.atan2(x,z)/6.28318531+.5)*sites.length);
    const weight=radius-.46*inward+.13*Math.abs(y-13.45);
    if(!sites[slot]||weight<sites[slot].weight)sites[slot]={i,weight};
  }
  for(const site of sites){
    if(!site||r()<.23)continue;
    const i=site.i,x=points[i],y=points[i+1],z=points[i+2];
    const span=Math.min(y-3.3,1.1+5.7*r()**2),twist=6.28*r();
    const a=Math.atan2(19.74-z,.806-x);
    const dx=Math.cos(a),dz=Math.sin(a);
    const runners=r()<.53?3:2;
    for(let k=0;k<runners;k++){
      const reach=span*(k===0?1:.23+.47*r()),drift=(r()-.5)*1.24;
      const width=(k===0?.041:.024)*(.71+.82*r());
      const color=k===1?5:4;
      let X=x,Y=y,Z=z;
      const cut=(x,y,z,t,j)=>{
        const b=j*2.094395+twist+t,coef=width*(1-.78*t);
        return [x+coef*Math.cos(b),y,z+coef*Math.sin(b),Math.cos(b),0,Math.sin(b),.39,color];
      };
      let base=[0,1,2].map(j=>cut(X,Y,Z,0,j));
      for(let j=1;j<=9;j++){
        const t=j/9;
        const side=drift*t+.054*Math.sin(t*11+twist+k);
        const away=(.62+.13*k)*Math.sqrt(t)+.092*Math.sin(8*t+twist);
        X=x+dx*away-dz*side;
        Y=y-reach*t;
        Z=z+dz*away+dx*side;
        const tip=[0,1,2].map(m=>cut(X,Y,Z,t,m));
        for(let m=0;m<3;m++){
          const n=(m+1)%3;
          for(const p of [base[m],base[n],tip[n],base[m],tip[n],tip[m]])add(...p);
        }
        base=tip;
        if(k===0&&t>.47||r()>.85-.46*t)continue;
        const ang=twist+2.4*j+k;
        const u=Math.cos(ang),v=Math.sin(ang),len=(.21+.34*r())*(1.-.51*t);
        const leaf=(q,s)=>[X+len*(q*u-.36*s*v),Y+len*q*(.28-.97*q),
          Z+len*(q*v+.36*s*u),u*.8,.6,v*.8,.62+.34*q,color];
        const b=leaf(0,0),c=leaf(.44,-1),d=leaf(.52,1),e=leaf(1,0);
        for(const p of [b,c,d,d,c,e])add(...p);
      }
    }
  }
}

// Resolve a small elevation map looking inland at the *finished* rock,
// including fallen slabs. A ledge can overhang a colony below it. A vine
// falls clear of a recess, then bends out over any projecting lower lip.
// This runs only in the offline bake, before shadow and contact integration.
export function cliffTrails(points,add){
  const width=368,height=176;
  const face=new Float32Array(width*height).fill(60);
  const candidates=[];
  for(let i=0;i<points.length;i+=24){
    if(points[i+7]!==0)continue;
    const x=points[i],y=points[i+1],z=points[i+2];
    if(z>11||y<2.2)continue;
    if(points[i+4]>.31&&points[i+5]<.04&&y>5&&y<19.6&&z<5&&Math.abs(x)<28)candidates.push(i);
    const a=points[i+8]-x,b=points[i+16]-x,c=points[i+9]-y,d=points[i+17]-y;
    const det=a*d-b*c;
    if(Math.abs(det)<1e-6)continue;
    const minX=Math.max(0,Math.ceil((x+Math.min(0,a,b))*6+184));
    const maxX=Math.min(width-1,Math.floor((x+Math.max(0,a,b))*6+184));
    const minY=Math.max(0,Math.ceil((y+Math.min(0,c,d))*6));
    const maxY=Math.min(height-1,Math.floor((y+Math.max(0,c,d))*6));
    for(let j=minY;j<=maxY;j++)for(let k=minX;k<=maxX;k++){
      const dx=(k-184)/6-x,dy=j/6-y;
      const u=(dx*d-dy*b)/det,v=(a*dy-c*dx)/det;
      if(u>=0&&v>=0&&u+v<=1){
        const idx=width*j+k;
        face[idx]=Math.min(face[idx],z+u*(points[i+10]-z)+v*(points[i+18]-z));
      }
    }
  }
  const depth=(x,y)=>face[Math.round(y*6)*width+184+Math.round(x*6)];
  let seed=17219;
  const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296);
  const roots=[];
  for(let t=0;t<640&&roots.length<16&&candidates.length;t++){
    const i=candidates[Math.floor(candidates.length*rand())];
    const x=points[i],y=points[i+1],z=points[i+2];
    if(z>depth(x,y)+.24||roots.some(p=>Math.hypot(p[0]-x,p[1]-y)<2.15))continue;
    roots.push([x,y]);
    const span=1.1+2.2*rand(),dir=rand()-.5;
    for(let vine=0;vine<4;vine++){
      const sway=(vine-1.6)*(.33+.46*rand()),reach=span*(.43+.55*rand());
      const turn=rand()*6.28;
      let X=x,Y=y,Z=z;
      const stalk=(a,b,c,s)=>[a+s*.014,b,c,0,0,-1,.42,4];
      for(let step=1;step<=8;step++){
        const q=step/8;
        const u=x+sway*Math.sqrt(q)+dir*q+.074*Math.sin(9*q+turn);
        const v=y+.32*Math.sin(3.14*Math.sqrt(q))-reach*q;
        const w=Math.min(z-.21-.26*Math.sqrt(q),Z,Math.max(Z-.47,depth(u,v)-.09));
        const L=stalk(X,Y,Z,-1),R=stalk(X,Y,Z,1),A=stalk(u,v,w,-1),B=stalk(u,v,w,1);
        for(const p of [L,R,A,A,R,B])add(...p);
        X=u;Y=v;Z=w;
        for(const sign of [-1,1]){
          const length=(.22+.21*rand())*(1.15-.65*q),a=turn+step*2.4;
          const dx=sign*(.69+.26*Math.cos(a)),dy=.63*rand()-.64*q;
          const size=length*(.23+.12*rand());
          const tone=rand()+.16*q>.81?5:4;
          const leaf=(f,s)=>[u+length*dx*f-size*dy*s,v+length*(dy*f-.46*f*f)+size*s,
            w-length*(.42+.19*Math.sin(a))*f,sign*.36,.48,-.8,.55+.42*f,tone];
          const base=leaf(0,0),tip=leaf(1,0),left=leaf(.38,-1),right=leaf(.44,1);
          for(const p of [base,left,right,right,left,tip])add(...p);
        }
      }
    }
  }
}
