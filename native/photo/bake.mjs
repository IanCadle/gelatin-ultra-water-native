// Shared material compiler. All six original sources are RGB PNGs
// generated specifically for this project. No remote runtime requests.
// Derive tileable colour, tangent normal, roughness and cavity channels
// from their actual texels. Relief is an estimate, not measured scan data.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {inflateSync} from 'node:zlib';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

function decode(file) {
  const png=readFileSync(new URL('sources/'+file+'.png',import.meta.url));
  const w=png.readUInt32BE(16),h=png.readUInt32BE(20),stride=w*3;
  assert.equal(png.readUInt32BE(0),0x89504e47);
  assert.deepEqual([...png.subarray(24,29)],[8,2,0,0,0]);
  const chunks=[];
  for(let i=8;i+12<=png.length;){
    const n=png.readUInt32BE(i);
    if(png.toString('ascii',i+4,i+8)==='IDAT')chunks.push(png.subarray(i+8,i+8+n));
    i+=n+12;
  }
  const raw=inflateSync(Buffer.concat(chunks)),pixels=Buffer.alloc(h*stride);
  assert.equal(raw.length,(stride+1)*h);
  for(let y=0,i=0,j=0;y<h;y++){
    const filter=raw[i++];
    if(filter>4)throw Error('Unsupported PNG row filter');
    for(let x=0;x<stride;x++,j++){
      const a=x>2?pixels[j-3]:0,b=y?pixels[j-stride]:0,c=x>2&&y?pixels[j-stride-3]:0;
      const pa=Math.abs(b-c),pb=Math.abs(a-c),pc=Math.abs(a+b-2*c);
      const d=pa<=pb&&pa<=pc?a:pb<=pc?b:c;
      pixels[j]=raw[i++] + (filter===0?0:filter===1?a:filter===2?b:filter===3?(a+b)>>1:d);
    }
  }
  return {w,h,pixels};
}
const sat=x=>Math.min(1,Math.max(0,x));
const byte=x=>Math.round(sat(x)*255);
const cubic=x=>x*x*(3-2*x);
// Fold an overscan border onto the opposite edge before fitting relief.
// Only blend a small strip. Grain in the centre retains its native frequency.
function tile(image,quadrant,size){
  const {w,h,pixels:p}=image;
  const startX=quadrant<0?0:(quadrant%2)*(w>>1),startY=quadrant<2?0:h>>1;
  const margin=quadrant<0?8:11;
  const border=Math.floor(((quadrant<0?w:w>>1)-size)/2)-margin;
  assert.ok(border>0 && w===h);
  const rgb=Buffer.alloc(size*size*4),lum=new Float32Array(size*size);
  for(let y=0;y<size;y++) for(let x=0;x<size;x++){
    const i=y*size+x, j=((startY+margin+border+y)*w+startX+margin+border+x)*3;
    const dx=x<border?size*3:x>=size-border?-size*3:0;
    const dy=y<border?size*3*w:y>=size-border?-size*3*w:0;
    const u=.5*cubic(sat(1-Math.min(x+.5,size-x-.5)/border));
    const v=.5*cubic(sat(1-Math.min(y+.5,size-y-.5)/border));
    for(let c=0;c<3;c++) {
      const k=j+c;
      rgb[4*i+c]=Math.round((1-v)*((1-u)*p[k]+u*p[k+dx])+v*((1-u)*p[k+dy]+u*p[k+dx+dy]));
    }
    lum[i]=(.2126*rgb[4*i]+.7152*rgb[4*i+1]+.0722*rgb[4*i+2])/255;
    rgb[4*i+3]=255;
  }
  return {rgb,lum};
}
function blur(field,n,r) {
  const mask=n-1;
  const tmp=new Float32Array(n*n),dst=new Float32Array(n*n);
  for(let j=0;j<n;j++){
    let v=0;
    for(let x=-r;x<=r;x++)v+=field[j*n+(x&mask)];
    for(let x=0;x<n;x++){
      tmp[j*n+x]=v/(r+r+1);
      v+=field[j*n+((x+r+1)&mask)]-field[j*n+((x-r)&mask)];
    }
  }
  for(let x=0;x<n;x++){
    let v=0;
    for(let y=-r;y<=r;y++)v+=tmp[(y&mask)*n+x];
    for(let y=0;y<n;y++){
      dst[y*n+x]=v/(r+r+1);
      v+=tmp[((y+r+1)&mask)*n+x]-tmp[((y-r)&mask)*n+x];
    }
  }
  return dst;
}
// A whole metre of the unwrapped bark fits around a trunk. Filter its
// source before deriving surface slopes so fine fibres can't alias to
// deep grooves. Unlike an atlas quadrant this is a complete 1024² tile.
function trunkTile(image) {
  const fine=tile(image,-1,1024);
  const rgb=Buffer.alloc(512*512*4),lum=new Float32Array(512*512);
  for(let i=0;i<lum.length;i++){
    const j=(i>>9)*2048+2*(i&511);
    const mean=(v,k,s)=>.25*(v[k]+v[k+s]+v[k+s*1024]+v[k+s*1025]);
    lum[i]=mean(fine.lum,j,1);
    for(let c=0;c<3;c++)rgb[4*i+c]=Math.round(mean(fine.rgb,4*j+c,4));
  }
  return {rgb,lum};
}
function physical(image,quadrant,relief,rough) {
  const n=512,{rgb,lum}=quadrant<0?trunkTile(image):tile(image,quadrant,n),orm=Buffer.alloc(rgb.length);
  const fine=blur(lum,n,1), body=blur(lum,n,5), field=blur(lum,n,23);
  const height=new Float32Array(n*n);
  for(let i=0;i<height.length;i++){
    // Keep both individual grains and broad changes in stone bedding.
    height[i]=relief*(.53*lum[i]+.81*fine[i]+1.55*body[i]-2.89*field[i]);
  }
  for (let i=0;i<height.length;i++){
    const x=i&511, row=i-x;
    const dx=height[row+((x-1)&511)]-height[row+((x+1)&511)];
    const dy=height[(i-n)&0x3ffff]-height[(i+n)&0x3ffff];
    const l=.5/Math.sqrt(1+dx*dx+dy*dy);
    const pits=Math.max(0,field[i]-fine[i])+.45*Math.max(0,body[i]-lum[i]);
    const ao=sat(1-1.15*pits);
    const grit=rough+.29*(field[i]-lum[i])+.14*(1-2*l);
    rgb[i*4+3]=byte(grit);
    orm[i*4]=byte(.5+dx*l);orm[i*4+1]=byte(.5+dy*l);
    orm[i*4+2]=byte(ao);orm[i*4+3]=byte(.5+.34*height[i]);
  }
  return [rgb,orm];
}
function surf(image){
  const n=1024,{lum}=tile(image,-1,n),p=Buffer.alloc(n*n*4);
  for(let i=0;i<lum.length;i++)lum[i]=sat((lum[i]-.09)/.79);
  const depth=blur(lum,n,5),ridge=blur(lum,n,1);
  for(let j=0;j<lum.length;j++){
    const x=j&1023,row=j-x;
    const dx=ridge[row+((x-1)&1023)]-ridge[row+((x+1)&1023)];
    const dy=ridge[(j-n)&0xfffff]-ridge[(j+n)&0xfffff];
    p[j*4]=byte(lum[j]); p[j*4+1]=byte(depth[j]);
    p[j*4+2]=byte(.5+dx*.85);p[j*4+3]=byte(.5+dy*.85);
  }
  let small=Buffer.alloc(512*512*4);
  for(let i=0;i<small.length;i++) {
    const x=(i>>2)&511,y=i>>11,j=(2*y*n+2*x)*4+(i&3);
    small[i]=Math.round(.25*(p[j]+p[j+4]+p[j+n*4]+p[j+n*4+4]));
  }
  const mean=lum.reduce((a,b)=>a+b)/lum.length;
  assert.ok(mean>.25 && mean<.8);
  lum.sort();
  console.log('Foam mean',mean,'quartiles',...[.25,.5,.75].map(v=>lum[Math.floor(v*lum.length)]));
  return [p,small];
}
export function compileMaterials(){
  const sky=decode('Sky'),rgba=Buffer.alloc(sky.w*sky.h*4,255);
  for(let k=0;k<sky.w*sky.h;k++)for(let c=0;c<3;c++)rgba[k*4+c]=sky.pixels[k*3+c];
  const [foam,swash]=surf(decode('Foam'));
  const g=decode('Geology'),o=decode('Organic'),s=decode('Shore');
  const layers=[swash, ...physical(s,0,1.08,.86),...physical(s,1,.81,.47),
    ...physical(s,2,1.57,.76),...physical(s,3,1.26,.49),...physical(g,0,1.12,.85),
    ...physical(g,3,1.25,.77),...physical(o,0,1.06,.70),...physical(decode('Palm'),-1,1.32,.78),
    physical(o,1,.95,.56)[0],physical(o,2,1.6,.57)[0],physical(g,2,1.14,.62)[0],physical(g,1,1.2,.72)[0]];
  // The cliff colour shader only needs RGB. Its spare alpha channel holds
  // a separate field in cove coordinates, mipmapped with the other plates.
  const visibility=readFileSync(new URL('sources/Cove.visibility',import.meta.url));
  assert.equal(visibility.length,512*512);
  for(let i=0;i<visibility.length;i++)layers[20][4*i+3]=visibility[i];
  const header=Buffer.alloc(32);
  header.write('UWPHOTO1');header.writeUInt32LE(sky.w,8);header.writeUInt32LE(sky.h,12);
  header.writeUInt32LE(layers.length,16);
  assert.equal(layers.length,21);
  return Buffer.concat([header,rgba,foam,...layers]);
}
export function bake(){
  mkdirSync('.vite/native-build',{recursive:true});
  writeFileSync('.vite/native-build/materials.bin',compileMaterials());
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) bake();
