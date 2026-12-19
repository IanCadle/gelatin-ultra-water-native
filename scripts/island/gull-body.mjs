// Adult gull in flight, local +X forward, +Y dorsal, +Z lateral.
// Anatomical stations in millimetres, exported to the renderer in metres.
// Station columns give fore/aft position, centre height and two radii.
const body=[
  [-218,1,1,2],[-207,1,6,14],[-187,1,12,25],[-161,0,19,34],
  [-135,-1,29,42],[-109,-2,42,51],[-88,-3,53,59],[-62,-5,63,65],
  [-31,-6,70,69],[0,-7,73,71],[28,-8,72,69],[52,-9,69,65],
  [73,-9,64,60],[87,-8,59,55],[100,-4,53,49],[112,5,46,43],
  [121,16,43,39],[130,27,42,37.5],[141,35,42.5,39],[152,41,42.6,40],
  [164,44,41,39],[176,45,38,35.5],[187,45,32,30],[197,45,24,23],
  [205,44,16,15],[210,43,8,7],[212,43,1,1]
];
const upper=[
  [191,43,10,12],[202,42.8,8.6,10.7],[210,42.6,7.7,9.8],
  [220,41.5,6,8.4],[232,40.9,5.6,7.3],[241,40,5.7,6.6],
  [247,38.6,6,5.6],[252,36,6.4,4.3],[255,32.5,6.4,3.3],
  [257.2,29.2,5.1,2.1],[258,27,2.8,1],[258.2,26.2,.7,.43]
];
const lower=[
  [192,29,6.1,11.6],[204,29.5,5.4,10.4],[215,30.5,4.8,9.3],
  [227,30.1,4.9,7.8],[234,28.4,6.1,7.4],[240,27.7,6.4,6.5],
  [245,28,5.2,5.8],[250,28.5,3.4,4.2],[254,28.7,1.1,2]
];
const seam=[
  [193,34,.81,11.8],[205,34.5,.84,10.7],[216,35.4,.81,9.36],
  [228,35.14,.76,7.94],[237,34.4,.73,7.22],[244,33.55,.68,6.27],
  [250,31.79,.67,4.68],[254,29.6,.39,2.45]
];
const {sin,cos,PI}=Math, tau=2*PI;
const clamp=v=>Math.max(0,Math.min(1,v));
const add=(a,b,k=1)=>[a[0]+k*b[0],a[1]+k*b[1],a[2]+k*b[2]];
const sub=(a,b)=>add(a,b,-1);
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=v=>{const m=Math.hypot(...v);return v.map(x=>x/m);};

// Local cubic Hermite interpolation of the head, neck and mantle. Sample
// the same loft for attached plumage and small anatomical surface markings.
function section(rows,x){
  let k=1;
  while(k<rows.length-1&&rows[k][0]<x)k++;
  const a=rows[k-1],b=rows[k],l=rows[Math.max(0,k-2)],r=rows[Math.min(k+1,rows.length-1)];
  const h=b[0]-a[0],t=clamp((x-a[0])/h),s=1-t;
  return [1,2,3].map(i=>a[i]+(b[i]-a[i])*t*t*(3-2*t)
    +h*t*s*((b[i]-l[i])*s/(b[0]-l[0])-(r[i]-a[i])*t/(r[0]-a[0])));
}
function surface(rows,x,a){
  const [y,ry,rz]=section(rows,x);
  return [x,y+ry*cos(a),rz*sin(a)];
}
function skin(rows,x,a){
  const [,ry,rz]=section(rows,x);
  const v=[0,-ry*sin(a),rz*cos(a)];
  const u=sub(surface(rows,Math.min(rows.at(-1)[0],x+.12),a),surface(rows,Math.max(rows[0][0],x-.12),a));
  return [surface(rows,x,a),unit(cross(v,u))];
}
function profile(rows,x,y,side){
  const [cy,h]=section(rows,x);
  return skin(rows,x,side*Math.acos(Math.max(-1,Math.min(1,(y-cy)/h))));
}

export function buildGullBody(vertex,triangle){
  let seed=0xa0641;
  const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  function emit(p,n,id,u,v,tone){
    return vertex(p[0]*.001,p[1]*.001,p[2]*.001,...n,id,clamp(u),clamp(v),tone);
  }
  function quad(a,b,c,d){triangle(a,b,c);triangle(a,c,d);}
  function loft(rows,count,id){
    const cache=new Map(),first=rows[0][0],last=rows.at(-1)[0],tone=rand();
    function point(i,j,material){
      const key=(i*64+j)*32+material;
      if(cache.has(key))return cache.get(key);
      const x=rows[i][0];
      let a=tau*j/count;
      if(rows===body){
        // Scapular grey narrows to a point behind the white nape.
        const reach=.23+1.22*clamp((107-x)/52)*clamp((x+206)/60);
        const k=Math.min(j,count-j);
        a=(j>count/2?-1:1)*(k<=6?reach*k/6:reach+(PI-reach)*(k-6)/(count/2-6));
      }
      const [p,n]=skin(rows,x,a);
      const u=(x-first)/(last-first);
      const index=emit(p,n,material,rows===body?1-u:u,j/count,tone);
      cache.set(key,index);
      return index;
    }
    for(let i=1;i<rows.length;i++)for(let j=0;j<count;j++){
      const x=rows[i][0],mantle=x> -187&&x<=100&&(j<6||j>=count-6);
      const m=rows===body?(mantle?1:x>100?12:0):id;
      quad(point(i-1,j,m),point(i-1,j+1,m),point(i,j+1,m),point(i,j,m));
    }
    for(const i of [0,rows.length-1]){
      const [x,y]=rows[i],m=rows===body?(i?12:0):id;
      const cap=emit([x,y,0],[i?1:-1,0,0],m,i?1:0,.5,tone);
      for(let j=0;j<count;j++){
        const a=point(i,j,m),b=point(i,j+1,m);
        if(i)triangle(cap,a,b);else triangle(cap,b,a);
      }
    }
  }
  loft(body,32,0);
  loft(upper,16,6);
  loft(lower,14,6);
  loft(seam,10,5);

  // Use surface-following ovals. On the moving bird, the iris and the
  // orbital rim must remain visible even near a tangential view.
  function oval(rows,side,x,y,w,h,tilt,material,r0,r1,lift,bulge,count=16){
    const tone=rand();
    function sample(a,r){
      const dx=w*r*cos(a),dy=h*r*sin(a);
      const [p,n]=profile(rows,x+dx,y+dy+tilt*dx,side);
      const normal=unit(add(n,[r*cos(a),r*sin(a),0],bulge*.32));
      return emit(add(p,n,lift+bulge*(1-r*r)),normal,material,.5+.5*r*cos(a),.5+.5*r*sin(a),tone);
    }
    const inside=r0?Array.from({length:count},(_,j)=>sample(side*tau*j/count,r0)):null;
    const outside=Array.from({length:count},(_,j)=>sample(side*tau*j/count,r1));
    const centre=inside?null:sample(0,0);
    for(let i=0;i<count;i++){
      const k=(i+1)%count;
      if(inside)quad(inside[i],outside[i],outside[k],inside[k]);
      else triangle(centre,outside[i],outside[k]);
    }
  }
  for(const side of [-1,1]){
    const eye=(m,r0,r1)=>oval(body,side,173.6,53.2,7.46,6.77,-.018,m,r0,r1,.74,1.51,20);
    eye(5,.91,1);
    eye(3,.763,.91);
    eye(2,.453,.763);
    eye(4,0,.453);
    oval(body,side,174.72,54.83,.96,1.16,0,9,0,1,2.56,.23,9);
    oval(upper,side,215.9,42.3,4.27,1.13,-.077,5,0,1,.24,.11);
    oval(lower,side,240.9,26.19,6.51,3.44,.14,7,0,1,.31,.38);
  }

  // Rows run from base to tip. Keep true profile normals on both sides of
  // the shaft, and do not fan all the tip vertices into one tiny point.
  function sheet(stops,across,material,sample){
    const tone=rand();
    const points=stops.map(t=>Array.from({length:across+1},(_,j)=>sample(t,2*j/across-1)));
    const grid=points.map((row,i)=>row.map((p,j)=>{
      const along=sub(points[Math.min(stops.length-1,i+1)][j],points[Math.max(i-1,0)][j]);
      const span=sub(row[Math.min(j+1,across)],row[Math.max(j-1,0)]);
      return emit(p,unit(cross(along,span)),material,stops[i],j/across,tone);
    }));
    for(let i=1;i<grid.length;i++)for(let j=1;j<=across;j++){
      quad(grid[i-1][j-1],grid[i][j-1],grid[i][j],grid[i-1][j]);
    }
  }
  // Twelve overlapping white rectrices. The central pair project a
  // little farther aft. Each feather cups upwards at the outer margin.
  for(let i=0;i<12;i++){
    const span=(i-5.5)/5.5,outer=Math.abs(span);
    const width=10.78+1.28*rand(),reach=181-21*outer**1.65+2.62*rand();
    const rise=3.05*rand()-1.24;
    sheet([0,.19,.46,.71,.87,.946,.986,1],6,10,(u,v)=>{
      const shaft=span*(16+u*(71+2.61*sin(PI*u)));
      const shape=.48+.52*Math.sin(.23+1.94*u)-.60*clamp((u-.94)/.06);
      const edge=v*width*shape;
      const x=-149-reach*u+.23*edge*span;
      const y=3.6-6.4*outer-7.13*u+4.2*outer*u*u+rise*u+
        (1.15-1.92*v*v+.53*v*span)*u;
      return [x,y,shaft+edge];
    });
  }
  // White rump and upper tail coverts hide the bases of the long
  // feathers. Tier the small feathers over the underside as well.
  for(const face of [-1,1])for(let i=-4;i<=4;i++){
    const span=i/4,outer=Math.abs(span);
    const reach=112+14*rand()-17*outer;
    sheet([0,.43,.76,.93,1],4,14,(u,v)=>{
      const z=span*(23+23*u)+face*v*(7+2.4*sin(u*PI)-5*clamp((u-.86)/.14));
      const y=face*(16+6.4*(1-u)-11*u+1.9*(1-v*v)-4.1*outer)-1.1;
      return [-132-u*reach,y,z];
    });
  }
  // Scapulars and the feathered sides follow the surface of the body.
  // Feather tips lift slightly off the next course and bury at the base.
  for(const side of [-1,1]){
    for(let layer=0;layer<5;layer++){
      const root=76-41*layer;
      for(let j=0;j<10;j++){
        const angle=.105+.259*j+.042*(rand()-.5);
        const start=root-12.6*rand()+7.4*sin(j*1.53+layer);
        const length=48+19*rand()+9*(1-j/10);
        const span=.161+.041*rand();
        const material=j<5&&layer<4?13:14;
        sheet([0,.54,.86,1],3,material,(u,v)=>{
          const w=span*(.66+.34*sin(u*PI)-.37*clamp((u-.82)/.18));
          // Along the flank, increasing transverse angle with the
          // feather width keeps the exposed face away from the body.
          const a=side*(angle+.058*u-.084*u*u)+w*v;
          const [p,n]=skin(body,start-length*u,a);
          const nap=j<5?1:.45;
          return add(p,n,-1.96*(1-u)+nap*u*(1.13+.83*(1-v*v)));
        });
      }
    }
  }

  // Legs trail under the belly. Use a transported frame for each set of
  // tapered toes, then connect the toes with folded webs at the ankles.
  function toe(path,material,count=6){
    const tone=rand();
    const rings=path.map(([x,y,z,r],i)=>{
      const axis=unit(sub(path[Math.min(i+1,path.length-1)],path[Math.max(i-1,0)]));
      const s=unit(cross(axis,[0,1,0])),t=cross(axis,s);
      return Array.from({length:count},(_,j)=>{
        const a=tau*j/count;
        const n=add(s.map(v=>v*cos(a)),t,sin(a));
        return emit(add([x,y,z],n,r),n,material,i/(path.length-1),j/count,tone);
      });
    });
    for(let i=1;i<rings.length;i++)for(let j=0;j<count;j++){
      const k=(j+1)%count;
      quad(rings[i-1][j],rings[i-1][k],rings[i][k],rings[i][j]);
    }
  }
  for(const side of [-1,1]){
    toe([[-78,-33,side*25,7.5],[-111,-40,side*24,5.4],
      [-127,-38,side*23,4.45],[-155,-32,side*21,3.49],[-168,-29,side*20,4.08]],8,8);
    const tips=[];
    for(let j=-1;j<=1;j++){
      const end=-213+7*Math.abs(j)+2*j;
      const p=[-164,-29.3,side*20,2.49];
      const q=[-186,-27.4,side*(20+6.6*j),1.97];
      const r=[end,-24+j,side*(20+10.5*j),1.42];
      toe([p,q,r],8);
      toe([[end+1.8,r[1],r[2],1.29],[end-2,r[1]-.48,r[2],.87],
        [end-4.1,r[1]-2.04,r[2],.26]],11,5);
      tips.push(r);
    }
    for(let j=0;j<2;j++){
      sheet([0,.51,1],3,15,(u,v)=>{
        const f=.5+.5*side*v;
        const x=tips[j][0]*(1-f)+f*tips[j+1][0]+3+4*(1-v*v);
        return [-169+(x+169)*u,-29.4+u*(4.35+j+f-2*(1-v*v)),
          side*(20+(j-1+f)*(1.55+8.63*u))];
      });
    }
  }
}
