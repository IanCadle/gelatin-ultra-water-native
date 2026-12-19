import {valueNoise as noise} from '../../src/scene/noise.js';

const add3=(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]];
const mul=(a,t)=>[a[0]*t,a[1]*t,a[2]*t];
const dot=(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const unit=a=>mul(a,1/Math.hypot(...a));
const clamp=x=>Math.min(1,Math.max(0,x));
const bell=(x,width)=>Math.exp(-(x*x)/(width*width));
const up=[0,1,0], tau=2*Math.PI;

// Local sea cave coordinates, metres. The bank and all the stones below
// the strand line form a single support surface for the next size class.
// No per-frame work, instance buffers or runtime random decisions.
export function caveTalus(add) {
  let seed=87379,count=0;
  function rand(a=0,b=1){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return a+(b-a)*(seed/4294967296);
  }
  function vertex(p,n,light,kind){
    add(p[0],p[1],p[2],n[0],n[1],n[2],Math.min(1,Math.max(.1,light)),kind);
  }
  // Keep exact triangle heights. In particular a tilted cap on a narrow
  // splinter can project further towards the water than the base below it.
  const bins=new Map();
  function support(a,b,c,n,kind){
    if(n[1]<.04)return;
    const e=sub(b,a),f=sub(c,a),det=e[0]*f[2]-e[2]*f[0];
    const x0=Math.min(a[0],b[0],c[0]),x1=Math.max(a[0],b[0],c[0]);
    const face={a,e,f,det,n,x0,x1,kind};
    for(let k=Math.floor(Math.min(a[2],b[2],c[2]));k<=Math.floor(Math.max(a[2],b[2],c[2]));k++){
      if(!bins.has(k))bins.set(k,[]);
      bins.get(k).push(face);
    }
  }
  function top(x,z) {
    let y=-Infinity,face;
    for(const tri of bins.get(Math.floor(z))??[]){
      if(x<tri.x0||x>tri.x1)continue;
      const {a,e,f,det}=tri,s=x-a[0],t=z-a[2];
      const u=(s*f[2]-t*f[0])/det,v=(t*e[0]-s*e[2])/det;
      if(u<0||v<0||u+v>1)continue;
      const h=a[1]+u*e[1]+v*f[1];
      if(h>y){face=tri;y=h;}
    }
    return face&&{p:[x,y,z],n:face.n,kind:face.kind};
  }
  const clear=(x,z,r)=>Math.abs(x)>3.06+r && Math.hypot(x+2,z-13)>3.38+r;
  // Jointed ledges retain some sharp faces while the swash stones have
  // rolled edges. The smoothing normal comes from the same mesh as AO.
  function solid(kind,smooth,build){
    const faces=[];
    function point(p,ao){return {p,ao,sum:[0,0,0]};}
    function tri(a,b,c,facing){
      let normal=unit(cross(sub(b.p,a.p),sub(c.p,a.p)));
      if(dot(normal,facing)<0){[b,c]=[c,b];normal=mul(normal,-1);}
      for(const v of [a,b,c])v.sum=add3(v.sum,normal);
      faces.push({a,b,c,normal});
    }
    build(point,tri);
    for(const {a,b,c,normal} of faces){
      for(const v of [a,b,c]){
        const m=unit(v.sum);
        const weight=dot(m,normal)>.08?smooth:.17;
        vertex(v.p,unit(add3(mul(normal,1-weight),mul(m,weight))),v.ao,kind);
      }
      support(a.p,b.p,c.p,normal,kind);
    }
    count+=faces.length;
  }

  // Irregular rockfalls on opposite bends. The toe and ends go well
  // below the submerged passage. The raised shoulders bury into the wall.
  const lobes=[[[.9,1.9,1.4],[5,1.7,1.08],[10.6,2.6,1.21],[20,2.1,1.09]],
               [[2.8,2.6,1.1],[8,2,1.2],[15.6,3.1,1.26],[22.9,1.8,1.04]]];
  function toe(side,z) {
    const pocket=3.95+.48*noise(z*.35,side,421)+.25*noise(z*1.14,side,501);
    return side<0?Math.max(pocket,2+Math.sqrt(Math.max(0,3.61**2-(z-13)**2))):pocket;
  }
  function cliff(side,z){
    return 6.25+1.74*clamp(z/7)-.87*bell(z-(side>0?9:4),2.6)-.45*bell(z-18,2);
  }
  for(const side of [-1,1]){
    solid(0,.64,(point,tri)=>{
      let previous;
      for(let i=0;i<=66;i++){
        const z=-1.85+i*.425;
        const left=toe(side,z),right=cliff(side,z)+1.9;
        const pile=lobes[side>0?1:0].reduce((a,[at,w,h])=>a+h*bell(z-at,w),0);
        const emerge=clamp(i/3)*clamp((66-i)/4);
        const row=[0,.11,.21,.31,.44,.61,.81,1].map(t=>{
          const x=side*(left+t*(right-left));
          const rough=.23*noise(x*1.59,z*1.18,723)+.30*noise(x*.83,z*.57,161);
          const crown=-1.03+pile+rough+1.45*(t-.38);
          const y=-3.45+emerge*clamp(t/.32)*(3.45+crown);
          return point([x,y,z],.38+.32*clamp((y+1.1)*.7)-.24*t+.17*rough);
        });
        if(previous)for(let j=1;j<row.length;j++){
          tri(previous[j-1],row[j-1],previous[j],up);
          tri(previous[j],row[j-1],row[j],up);
        }
        previous=row;
      }
    });
  }

  // A shared bedding direction gives neighbouring blocks compatible
  // fracture angles. Each outline and the depth of its broken shoulders
  // vary independently. Opposite edges meet inclined cleavage planes.
  const placed=[];
  function drop(side,z,r,grade){
    const inner=toe(side,z),wall=cliff(side,z);
    const x=side*(inner+(wall-inner)*rand(.16,1.04));
    if(!clear(x,z,r*1.2)||z<r-1.72||z>24.7-r)return;
    const ground=top(x,z);
    if(!ground||ground.p[1]<-1.18||ground.p[1]>1.6||ground.n[1]<.52)return;
    for(const q of placed){
      const dist=(q.r+r)*(q.grade===grade?.85:.57);
      if((x-q.x)**2+(z-q.z)**2<dist*dist)return;
    }
    const wave=ground.p[1]<.38;
    const round=grade>=2&&wave;
    const width=rand(.48,.96),h=r*rand(.40,.94);
    const y=ground.p[1]+h*rand(.10,.56);
    const direction=.53*side+.32*noise(x*.24,z*.32,291)+rand(-.57,.57)+(rand()<.28?1.46:0);
    const cos=Math.cos(direction),sin=Math.sin(direction);
    const dip=rand(-.45,.45),strike=rand(-.35,.35);
    const n=grade===0?8:grade===1?7:grade===2?6:5;
    const ring=grade<2?[[.61,-.90],[.97,-.37],[1,.55],[.76,.94]]:
      grade===2?[[.77,-.84],[1,.09],[.72,.77]]:[[.95,-.44],[.82,.60]];
    const tint=rand(.79,1.);
    const kind=wave||grade>1?1:0;
    solid(kind,round?.93:grade===0?.36:.54,(point,tri)=>{
      const base=point([x,y-h,z],.21);
      const cap=point([x,y+h,z],tint);
      const sides=[];
      for(let i=0;i<n;i++){
        const a=tau*(i+rand(-.21,.21))/n;
        const radius=rand(round?.87:.71,1.04);
        const u=Math.cos(a)*radius,v=Math.sin(a)*radius*width;
        const axis=[r*(cos*u-sin*v),0,r*(sin*u+cos*v)];
        const pitch=dip*u+strike*v;
        const band=ring.map(([scale,e])=>{
          const reach=scale*rand(.89,1.09);
          const height=e+pitch*reach+rand(-.075,.075);
          return point([x+axis[0]*reach,y+h*height,z+axis[2]*reach],
            tint*(.57+.36*e+.09*height));
        });
        sides.push({axis,band});
      }
      for(let i=0;i<n;i++){
        const {axis,band:a}=sides[i],next=sides[(i+1)%n],b=next.band;
        const out=add3(axis,next.axis);
        tri(base,a[0],b[0],[0,-1,0]);
        tri(cap,a.at(-1),b.at(-1),up);
        for(let k=1;k<a.length;k++){
          tri(a[k-1],a[k],b[k],out);
          tri(a[k-1],b[k],b[k-1],out);
        }
      }
    });
    placed.push({x,z,r,grade});
    return true;
  }
  // Graded scree settles in fans below the large spalls. The next grade
  // has to fit the space left between and along the previous shoulders.
  for(const [grade,limit,small,large] of [[0,32,.60,1.47],[1,84,.23,.62],[2,151,.088,.26],[3,360,.027,.095]]){
    let used=0;
    for(let i=0;i<limit*10&&used<limit;i++){
      const side=rand()<.51?1:-1;
      const fans=lobes[side>0?1:0];
      const [centre,spread]=fans[Math.floor(rand()*fans.length)];
      const z=rand()<.31?rand(-.5,24.3):centre+spread*(rand(-1,1)+rand(-1,1));
      if(drop(side,z,rand(small,large),grade))used++;
    }
  }

  // Wet microhabitats. Seat each shell on the upper envelope of the
  // completed talus, including exposed facets of neighbouring stones.
  const adults=[];
  function shell({p,n},r){
    const t=unit([n[1],-n[0],0]),b=cross(n,t);
    const lip=rand(.48,.91),phase=rand(0,tau);
    const hole=add3(p,mul(n,.11*r));
    let first,prev;
    for(let i=0;i<=5;i++){
      const a=phase+i*tau/5;
      const d=add3(mul(t,Math.cos(a)),mul(b,Math.sin(a)));
      const pt=(w,h)=>add3(p,add3(mul(d,r*w),mul(n,r*h)));
      const crown=lip+rand(-.08,.08);
      const edge=i===5?first:{
        base:pt(rand(.90,1.07),-.36),cap:pt(.54,crown),inner:pt(.26,crown-.065),
        side:unit(add3(d,mul(n,.49))),
      };
      if(i===0)first=edge;
      if(prev){
        const put=(v,k,ao)=>vertex(v,k,ao,2);
        put(prev.base,prev.side,.34);put(edge.base,edge.side,.34);put(prev.cap,prev.side,.91);
        put(prev.cap,prev.side,.91);put(edge.base,edge.side,.34);put(edge.cap,edge.side,.91);
        put(prev.cap,n,.93);put(edge.cap,n,.93);put(prev.inner,n,.59);
        put(prev.inner,n,.59);put(edge.cap,n,.93);put(edge.inner,n,.59);
        put(hole,n,.1);put(prev.inner,n,.38);put(edge.inner,n,.38);
        count+=5;
      }
      prev=edge;
    }
  }
  function crust({p,n},r){
    // Lay the pink crust across a small area of the host face. Reject
    // jumps over a crevice and curl the perimeter back into the stone.
    const t=unit([n[1],-n[0],0]),b=cross(n,t);
    const centre=add3(p,mul(n,.007));
    const loop=[];
    for(let j=0;j<9;j++){
      const a=tau*j/9;
      const q=add3(p,mul(add3(mul(t,Math.cos(a)),mul(b,Math.sin(a))),r*rand(.5,1.27)));
      const hit=top(q[0],q[2]);
      if(!hit||Math.abs(hit.p[1]-q[1])>.014)return;
      loop.push(add3(hit.p,mul(n,-.002)));
    }
    for(let k=0;k<9;k++){
      vertex(centre,n,.83,3);vertex(loop[k],n,.51,3);vertex(loop[(k+1)%9],n,.51,3);
      count++;
    }
  }
  const hosts=placed.filter(q=>q.grade<2&&q.z<14);
  for(let i=0;i<960&&adults.length<288;i++){
    const rock=hosts[Math.floor(rand()*hosts.length)];
    const x=rock.x+rand(-.86,.86)*rock.r,z=rock.z+rand(-.86,.86)*rock.r;
    const patch=top(x,z);
    if(!patch||patch.p[1]<-.27||patch.p[1]>.47||patch.n[1]<.39||!clear(x,z,.19))continue;
    const reach=rand(.08,.24);
    for(let j=0;j<16&&adults.length<288;j++){
      const s=x+rand(-reach,reach),v=z+rand(-reach,reach),r=rand(.011,.035);
      const h=top(s,v);
      if(!h||Math.abs(patch.p[1]-h.p[1])>.13||h.n[1]<.39||!clear(s,v,.16))continue;
      if(h.p[1]<.19&&rand()<.49){
        if(count<32600)crust(h,rand(.027,.102));
      }else if(!adults.some(a=>(s-a.s)**2+(v-a.v)**2<(.87*(a.r+r))**2)){
        if(count+25>33980)return;
        shell(h,r);adults.push({s,v,r});
      }
    }
  }
}

// Each outcrop is a continuous volume rising from the submerged sill.
// Samples give the coastline and the broken top of the cliff in metres.
// A forested upper bench feeds a nearly sheer wall. Across the opening,
// a fault has dropped the other spur into a strip of tidal shelves.
const spurs=[
  [[7.69,.42,-2.2],[8.58,5.71,-3.77],[10.38,11.3,-5.82],[12.8,13.37,-7.6],
   [16.6,12.2,-10.8],[19.4,11.9,-10.5],[20.6,7.23,-8.4],[22.4,8.31,-8.56],
   [25,8.6,-10.3],[28.8,6.4,-14.5],[30.3,4.12,-14.3],[31.5,3.85,-12.03],
   [35.5,2.9,-10.7],[36.9,1.38,-9.53],[38.3,1.82,-8.9],[39.9,1.2,-11.7],
   [42.1,2.21,-12.3],[43.7,1.4,-9.3],[46,.27,-4.1]],
  [[7.24,.35,-2.2],[8.97,11.73,-4.9],[11.1,16.75,-7.12],[13.3,18.51,-8.7],
   [16.5,19.37,-12.3],[18.8,24.61,-13.41],[21.36,25.1,-12.13],[22.6,22.82,-12.7],
   [24.3,25.81,-14.18],[29,25.67,-15.5],[31.6,27.97,-14.03],[33.5,26.45,-12.4],
   [34.1,24.6,-12.85],[35.7,27.51,-14.3],[38.9,27.3,-14.61],[40.54,24.67,-11.76],
   [42.9,22.03,-10.33],[44.4,15.62,-9.91],[46.7,13.23,-6.52],[48.73,.38,-2.31]]
];
const shoulders=[
  [[7.1,.59,-.32],[8.2,5.7,-.74],[10.5,8.1,-2.68],[12.6,7.72,-3.81],
   [15.6,10.13,-3.5],[17.8,10.29,-3.3],[19.1,7.12,-2.86],[22.6,8.3,-2.8],[25.46,.41,-.63]],
  [[7.3,.32,-.52],[8.2,6.91,-2.5],[11.3,8.23,-3.41],[12.68,9.21,-3.17],
   [14.35,9.98,-5.22],[17.55,9.31,-4.95],[18.46,5.06,-3.1],[21.35,5.57,-3.21],
   [22.3,6.73,-2.36],[24.18,4.32,-1.9],[25.4,.25,-1.1]]
];
const ramp=(lo,hi,x)=>{const t=clamp((x-lo)/(hi-lo));return t*t*(3-2*t);};

// Intersected joints erode back along steep fractures and shallower
// bedding. Measure all faults in rock space. Scaling them by the height
// of each column would bend every crack to follow the skyline.
function erosion(x,y){
  const rust=noise(.74*x-.21*y,1.03*y+.31*x,307);
  const tilt=noise(.091*x+.23*y,.069*y-.123*x,191);
  const pitch=.13*x+.041*y+.057*rust+.094*tilt;
  const bed=.172*y-.038*x+.115*tilt;
  const broken=noise(.227*x-.054*y,.162*y+.043*x,439);
  const gap=1-ramp(.013,.099,Math.abs(noise(pitch,.052*y+.042*x,1919)));
  const plate=noise(bed,.157*x+.026*y,888);
  const chip=(1-ramp(.02,.21,Math.abs(plate)))*ramp(-.46,.61,broken);
  const seam=1-ramp(.026,.235,Math.abs(noise(.24*x+.099*y,.16*y+.031*x,243)));
  const fold=Math.max(-.72,Math.min(.78,2.3*plate));
  const face=Math.max(-.72,Math.min(.65,broken*1.51));
  const shade=Math.max(gap,chip,seam*.71);
  const depth=.94*face+.43*fold+.83*gap+.57*chip+.53*seam+.32*rust+.58*tilt;
  return {depth,shade};
}

function foreland(emit,side,outer){
  const n=outer?101:56,levels=outer?27:20;
  const section=(outer?spurs:shoulders)[side>0?1:0];
  const rows=[],faces=[],nodes=[];
  function node(p,ao){
    const v={p,ao,corners:[]};nodes.push(v);return v;
  }
  function face(a,b,c){
    if(side<0)[b,c]=[c,b];
    const normal=unit(cross(sub(b.p,a.p),sub(c.p,a.p)));
    const tri=[a,b,c];
    for(let j=0;j<3;j++){
      const v=tri[j],next=tri[(j+1)%3],prev=tri[(j+2)%3];
      const u=sub(next.p,v.p),w=sub(prev.p,v.p);
      // The angle at this corner gives each quad the same influence
      // regardless of which diagonal the two triangles share.
      const angle=Math.atan2(Math.hypot(...cross(u,w)),dot(u,w));
      const corner={v,next,prev,normal,angle};
      v.corners.push(corner);faces.push(corner);
    }
  }
  for(let i=0,k=1;i<=n;i++){
    const jitter=i&&i<n ? .21*noise(i,.3,33) : 0;
    const f=(i+jitter)/n;
    const u=section[0][0]*(1-f)+section.at(-1)[0]*f;
    while(section[k][0]<u)k++;
    const [u0,h0,d0]=section[k-1],[u1,h1,d1]=section[k];
    const t=(u-u0)/(u1-u0),x=side*u;
    const edge=ramp(0,.089,f)*ramp(1,.917,f);
    const bend=noise(x*.147,side,531);
    const chip=noise(.91*x,side,371);
    const tilt=noise(.317*x,3.5,1591);
    const toe=d0+(d1-d0)*t+edge*(.78*bend+.43*tilt+.15*chip);
    const summit=Math.min(outer?30:10.68,Math.max(.23,
      h0+(h1-h0)*t+edge*(.86*tilt+.26*chip+.41*bend)));
    const lee=outer?7.21+1.17*bend:5.01+.31*tilt;
    const scale=outer?1:.77;
    const lip=outer?1.36:.69;
    const deep=outer?-4.09:-3.44;
    const row=[];
    function put(y,z,ao){row.push(node([x,y,z],ao));}
    put(deep,toe+.96,.23);
    put(-1.24,toe+.12,.55);
    put(-.39,toe+.39+.22*tilt,.53);
    for(let j=0;j<levels;j++){
      const offset=j&&j<levels-1 ? .16*noise(x*1.53,j,17) : 0;
      const step=(j+offset)/(levels-1);
      const y=-.1+(summit+.1)*step;
      const {depth,shade}=erosion(x,y);
      // Slump and wave-cut notch occur at different elevations. Sparse
      // fault lines carry past both. Recess the top towards the forest.
      const height=step*(.99+.32*tilt);
      const slump=.59*step+lip*height*height;
      const notch=.42*bell(y-.39-.17*tilt,.61)-.26*bell(y-1.3,.56);
      const escarpment=outer&&side>0 ? 1.51 : 1;
      const z=toe+scale*(slump+edge*(depth*escarpment+notch));
      put(y,z,.94-edge*(.26*shade+.12*Math.max(0,tilt)));
    }
    const top=row.at(-1).p[2];
    const cap=(a,b)=>put(summit*(1-a*edge),top+(lee-top)*b,.91);
    cap(.061-.045*chip,.12);
    cap(.085+.076*tilt,.36);
    cap(.077+.068*bend,.73);
    put(summit*(.78+.091*tilt),lee,.72);
    put(deep,lee+.18,.25);
    rows.push(row);
    if(i)for(let j=0;j<row.length;j++){
      const a=rows[i-1],k=(j+1)%row.length;
      face(a[j],a[k],row[j]);
      face(row[j],a[k],row[k]);
    }
  }
  for(const i of [0,n]){
    const row=rows[i];
    const middle=node([row[0].p[0],-1.51,(row[0].p[2]+row.at(-1).p[2])*.5],.31);
    for(let j=0;j<row.length;j++){
      const k=(j+1)%row.length;
      if(i)face(middle,row[j],row[k]);else face(middle,row[k],row[j]);
    }
  }
  // Split only along real creases. Every corner in a smooth fan must
  // receive exactly the same normal before the sky and AO bake. Even a
  // small per-face blend changes the moss pattern on every grid cell.
  for(const {corners} of nodes)for(const start of corners){
    if(start.seen)continue;
    const fan=[start];start.seen=true;
    let sum=[0,0,0];
    for(const c of fan){
      sum=add3(sum,mul(c.normal,c.angle));
      for(const other of corners){
        if(other.seen||!(c.next===other.prev||c.prev===other.next))continue;
        if(dot(c.normal,other.normal)<.42)continue;
        other.seen=true;fan.push(other);
      }
    }
    const normal=unit(sum);
    for(const c of fan){
      // A fan can wrap around the very end of a narrow projecting lip.
      // Keep its back-facing corners on their own side of the edge.
      c.smooth=dot(normal,c.normal)>.08?normal:c.normal;
    }
  }
  for(const {v,smooth} of faces)emit(...v.p,...smooth,v.ao,0);
}

// Smaller fallen slabs settle into the wave-cut platform at its foot.
export function caveApron(add,shoulders=add,scree){
  let seed=0xab138;
  function rand(a=0,b=1){
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    return a+(b-a)*(seed/4294967296);
  }
  // x, z, cross-shore radii, elevation at summit
  const ribs=[
    [-9.1,-.73,2.64,2.45,2.9],[-7.26,-2.2,1.54,1.37,1.13],
    [-11.6,-2.1,2.14,1.65,1.66],[-10.1,-3.9,1.29,1.16,.67],
    [-14.65,-.22,2.91,2.57,1.85],[-16.5,-1.9,1.64,1.23,.93],
    [-15.81,-3.6,1.53,.85,.31],[-8.3,-4.65,1.06,.82,.42],
    [8.82,-.3,2.33,1.9,1.77],[7.15,-1.48,1.26,1.39,.56],
    [12.28,-.83,2.7,2.55,2.44],[13.47,-3.36,2.12,1.15,1.48],
    [10.69,-3.15,1.3,1.75,.84],[11.73,-5.01,1.23,.91,.37],
    [15.87,-1.14,1.74,2.35,.92],[16.5,-3.73,.88,.65,.47]
  ];
  function block(x,z,rx,rz,h,kind,emit=add){
    const sides=kind?7:10, turn=rand(0,tau), dip=rand(0,tau);
    const shoulder=rand(.61,.79), bevel=rand(.59,.81);
    const columns=Array.from({length:sides},(_,i)=>{
      const a=turn+(i+rand(-.29,.29))*tau/sides, r=rand(.8,1.07);
      const u=Math.cos(a),v=Math.sin(a),pitch=.5+.5*Math.cos(a-dip);
      const ring=(scale,y,ny,ao)=>{
        const k=scale*r*rand(.93,1.04);
        return [[x+rx*u*k,y,z+rz*v*k],unit([u*rz,ny*Math.sqrt(rx*rz),v*rx]),ao];
      };
      return [
        ring(.31,-3.39,-.76,.19),
        ring(.88,-rand(.62,.93),-.34,.4),
        ring(rand(.86,1),h*.26-.41+pitch*.19,.16,.61),
        ring(shoulder+.18,h*(.42+.22*pitch)-.13,.38,.76),
        ring(bevel,h*(.82+.17*pitch)-.031,1.31,.94)
      ];
    });
    const apex=[[x+rx*.23*Math.cos(dip),h,z+rz*.23*Math.sin(dip)],up,1];
    const foot=[[x,-3.46,z],[0,-1,0],.12];
    function face(a,b,c){
      const n=unit(cross(sub(b[0],a[0]),sub(c[0],a[0])));
      for(const [p,s,ao] of [a,b,c]){
        const mix=dot(n,s)>0?(kind?.72:.33):0;
        const normal=unit(add3(mul(n,1-mix),mul(s,mix)));
        emit(...p,...normal,ao,kind);
      }
    }
    columns.forEach((a,i)=>{
      const b=columns[(i+1)%sides];
      face(foot,a[0],b[0]);
      for(let j=0;j<4;j++){
        face(a[j],a[j+1],b[j]);
        face(b[j],a[j+1],b[j+1]);
      }
      face(apex,b[4],a[4]);
    });
  }
  for(const rib of ribs)block(...rib,0);
  for(const [x,z,rx,rz,h] of ribs){
    for(let j=0;j<3;j++){
      const a=rand(-2.89,-.23),r=rand(.21,.82);
      const u=x+(rx+r*.46)*Math.cos(a),v=z+(rz+r*.64)*Math.sin(a);
      if(Math.abs(u)<5.2+1.12*r||u<-19+1.12*r||u>18-1.12*r)continue;
      block(u,v,r,r*rand(.61,1.14),Math.min(h*.76,r*rand(.3,1.12)),1);
    }
  }
  for(const side of [-1,1])foreland(shoulders,side,false);
  if(!scree)return;
  for(const side of [-1,1])foreland(scree,side,true);
  // Debris fans spread outwards from the joints, grading in size with
  // distance from the toe. Sink every cap through the bed.
  for(const side of [-1,1]){
    for(const [axis,dip] of [[12.8,8.3],[18.4,11.1],[24.1,11.3],[30.9,10.9],[38.35,11.79],[43.4,10.1]]){
      for(let i=0;i<3;i++){
        const x=side*(axis+rand(-3.7,3.3));
        const spread=rand(-1.75,3.47);
        const z=-dip-spread+(side<0?-2.54:0);
        const size=rand(.6,2.33)*(1-.16*spread);
        block(x,z,size,size*rand(.56,1.12),size*rand(.34,.79),1,scree);
      }
    }
  }
  // Resistant remnant beside the cleft. The smaller spalls bury the
  // exposed foot of the rib and trail into the water around it.
  const remnants=[
    [-6.46,-4.67,.81,1.56,4.36],[-6.83,-4.37,1.17,1.32,2.41],
    [-7.46,-6.13,1.28,1.74,1.35],[-6.19,-6.37,.78,.86,.69],
    [-8.87,-5.94,1.21,1,.88],[-7.65,-7.94,.49,.67,.34]
  ];
  for(const rock of remnants)block(...rock,1,scree);
}
