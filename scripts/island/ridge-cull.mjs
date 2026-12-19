// Build a lower bound on terrain height along each horizontal and
// vertical slice through the solid part of the island. Use the minimum
// of *all* triangles intersecting each interval, including subdivisions.
// Computing this once costs no GPU storage and avoids depth readback.
export function ridgeScreen({positions:p,indices:ix}){
  const step=4,width=128,mid=64;
  const bars=new Float32Array(width*width).fill(Infinity);
  for(let k=0;k<ix.length;k+=3){
    const a=3*ix[k],b=3*ix[k+1],c=3*ix[k+2];
    const lo=Math.max(0,mid+Math.floor(Math.min(p[a],p[b],p[c])/step));
    const hi=Math.min(width-1,mid+Math.floor(Math.max(p[a],p[b],p[c])/step));
    const front=Math.max(0,mid+Math.floor(Math.min(p[a+2],p[b+2],p[c+2])/step));
    const rear=Math.min(width-1,mid+Math.floor(Math.max(p[a+2],p[b+2],p[c+2])/step));
    const y=Math.min(p[a+1],p[b+1],p[c+1]);
    for(let i=front;i<=rear;i++)for(let j=lo;j<=hi;j++){
      const n=i*width+j;
      if(bars[n]>y)bars[n]=y;
    }
  }
  for(let k=0;k<bars.length;k++){
    // The sea cave is an opening in the solid height field. Exclude the
    // entire headland and tidal flats, even where the mesh has a roof.
    const x=(k%width-mid)*step,z=((k>>7)-mid)*step;
    if(bars[k]===Infinity||bars[k]<3||(x< -72&&z>94))bars[k]=-Infinity;
  }
  // At each transverse plane the four corners bound all rays from
  // the eye to the box. Only discard if the *highest* possible ray
  // clears none of the intersected cells. Never cull from below ground.
  return function hidden(eye,b){
    if(!eye||eye[1]<0||eye[1]>140||b[4]<0)return false;
    const dx=eye[0]-.5*(b[0]+b[3]),dz=eye[2]-.5*(b[2]+b[5]);
    const d=Math.abs(dz)>Math.abs(dx)?2:0,s=2-d;
    const sign=eye[d]>b[d+3]?-1:1;
    const near=sign*((sign<0?b[d+3]:b[d])-eye[d]);
    if(near<26)return false;
    const far=sign*((sign<0?b[d]:b[d+3])-eye[d]);
    const left=b[s]-eye[s],right=b[s+3]-eye[s];
    const dl=left/(left<0?near:far),dr=right/(right>0?near:far);
    const top=b[4]-eye[1],dy=top/(top>0?near:far);
    for(let t=near-6;t>9;t-=13){
      const u=Math.floor((eye[d]+sign*t)/step)+mid;
      const l=Math.floor((eye[s]+dl*t-.35)/step)+mid;
      const r=Math.floor((eye[s]+dr*t+.35)/step)+mid;
      if(u<0||u>=width||l<0||r>=width)continue;
      const y=eye[1]+dy*t+1;
      let i=l;
      while(i<=r&&bars[d===2?u*width+i:i*width+u]>y)i++;
      if(i>r)return true;
    }
    return false;
  };
}

export function transform(source,id){
  if(id!=='scene/terrain.js')return source;
  let code=source;
  function edit(a,b){
    if(code.split(a).length!==2)throw Error('Check ridge visibility near '+a);
    code=code.replace(a,()=>b);
  }
  edit('this.drainage=mountGorge(ter,drainage);','this.drainage=mountGorge(ter,drainage);\n    this.hiddenByRidge=ridgeScreen(ter);');
  edit('if (this.inland) this._drawValley(renderPass,','this.ridgeEye=eye;\n    if (this.inland) this._drawValley(renderPass,');
  // Reflections use an oblique clip plane. The primary ray bounds do
  // not apply to them, or to the shadow frustum.
  edit('this._drawValley(renderPass, 1, bg0,','this.ridgeEye=null;\n    this._drawValley(renderPass, 1, bg0,');
  edit('this._drawValley(renderPass, 1, this.shSunBg0,','this.ridgeEye=null;\n    this._drawValley(renderPass, 1, this.shSunBg0,');
  for(const bound of ['patch.bounds','tile.bounds','p.bounds']){
    const test='if (!visible(planes, '+bound+')) continue;';
    if(!code.includes(test))throw Error('Missing visibility check '+bound);
    code=code.replaceAll(test,'if (!visible(planes, '+bound+') || this.hiddenByRidge(this.ridgeEye,'+bound+')) continue;');
  }
  return code+'\n'+ridgeScreen.toString()+'\n';
}
