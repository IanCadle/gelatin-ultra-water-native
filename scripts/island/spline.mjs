// One cyclic, time-parameterised rail in world metres. Use a monotone cubic
// in each component so slow moves through the shaft and the narrow stream
// don't overshoot when the adjoining approach is much faster.
export function makeSpline(rows){
  const tau=2*Math.PI, end=rows.length-1, duration=rows[end][0];
  const wrap=a=>a-tau*Math.round(a/tau);
  let previous=0,chapter;
  const keys=rows.map(([t,label,x,y,z,tx,ty,tz,fov])=>{
    const heading=Math.atan2(tx-x,z-tz);
    previous+=wrap(heading-previous);
    const pitch=Math.atan2(ty-y,Math.hypot(tx-x,tz-z));
    if(label)chapter=label;
    return {t,chapter,p:[x,y,z,previous,pitch,fov*Math.PI/180]};
  });
  // Secants include the closing leg. Only differences enter the tangents,
  // so heading can make full revolutions without winding back at the seam.
  for(let i=0;i<end;i++){
    const before=keys[i||end],a=keys[i?i-1:end-1],b=keys[i],c=keys[i+1];
    const h=before.t-a.t,k=c.t-b.t;
    b.v=b.p.map((p,j)=>{
      const u=(before.p[j]-a.p[j])/h,v=(c.p[j]-p)/k;
      return u*v<=0?0:3*(h+k)/((h+2*k)/u+(2*h+k)/v);
    });
  }
  keys[end].v=keys[0].v;
  const eye=[0,0,0],target=[0,0,0],pose={eye,target},p=new Float64Array(6);
  let i=0;
  return function sample(seconds){
    const t=seconds%duration;
    while(i>0&&keys[i].t>t)i--;
    while(i+1<end&&t>=keys[i+1].t)i++;
    const a=keys[i],b=keys[i+1],dt=b.t-a.t,u=(t-a.t)/dt;
    const blend=u*u*(3-2*u),left=dt*u*(1-u)*(1-u),right=dt*u*u*(u-1);
    for(let j=0;j<6;j++)p[j]=a.p[j]+(b.p[j]-a.p[j])*blend+a.v[j]*left+b.v[j]*right;
    eye[0]=p[0];eye[1]=p[1];eye[2]=p[2];
    const planar=6*Math.cos(p[4]);
    target[0]=eye[0]+planar*Math.sin(p[3]);
    target[1]=eye[1]+6*Math.sin(p[4]);
    target[2]=eye[2]-planar*Math.cos(p[3]);
    pose.fov=p[5];pose.chapter=a.chapter;
    return pose;
  };
}
