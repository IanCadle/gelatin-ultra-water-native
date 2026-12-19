// Build-time spatial partition of the already lit cave. A vertex is shared
// only if all twelve bytes agree, including creases and irradiance. Split at
// triangle boundaries, so the draw order within a face never changes.
export function indexBasalt(raw) {
  if(!raw.length || raw.length%36) throw Error('Expected basalt triangle soup');
  const n=raw.length/36, order=Uint32Array.from({length:n},(_,i)=>i);
  const centroids=new Uint32Array(n*3);
  for(let i=0;i<n;i++) for(let a=0;a<3;a++){
    const k=i*36+a*2;
    centroids[i*3+a]=raw.readUInt16LE(k)+raw.readUInt16LE(k+12)+raw.readUInt16LE(k+24);
  }
  const vertices=Buffer.allocUnsafe(raw.length),indices=Buffer.alloc(raw.length/6+2);
  const cells=[];
  let count=0;
  function split(lo,hi) {
    if(hi-lo>1850){
      const span=[0,0,0];
      for(let a=0;a<3;a++){
        let min=Infinity,max=-Infinity;
        for(let j=lo;j<hi;j++){
          const coord=centroids[order[j]*3+a];
          min=Math.min(min,coord);max=Math.max(max,coord);
        }
        span[a]=max-min;
      }
      const axis=span.indexOf(Math.max(...span));
      order.subarray(lo,hi).sort((i,j)=>centroids[i*3+axis]-centroids[j*3+axis]);
      const middle=(lo+hi)>>1;
      split(lo,middle);split(middle,hi);
      return;
    }
    const lookup=new Map(),base=count;
    const lower=[65535,65535,65535],upper=[0,0,0];
    for(let j=lo;j<hi;j++){
      for(let c=0;c<3;c++){
        const k=order[j]*36+c*12;
        const value=raw.toString('latin1',k,k+12);
        let idx=lookup.get(value);
        if(idx===undefined){
          idx=count-base;
          lookup.set(value,idx);
          raw.copy(vertices,count*12,k,k+12);
          for(let a=0;a<3;a++){
            const x=raw.readUInt16LE(k+2*a);
            lower[a]=Math.min(lower[a],x);upper[a]=Math.max(upper[a],x);
          }
          count++;
        }
        indices.writeUInt16LE(idx,j*6+c*2);
      }
    }
    cells.push([lo*3,(hi-lo)*3,base,...lower,...upper]);
  }
  split(0,n);
  const header=new Uint32Array([0x31545747,count,n*3,cells.length,...cells.flat()]);
  return Buffer.concat([Buffer.from(header.buffer),vertices.subarray(0,count*12),
    indices.subarray(0,(6*n+3)&~3)]);
}
