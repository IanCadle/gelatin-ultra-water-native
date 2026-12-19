// Metres in the headland frame. The sea enters along +Z. Both the drowned
// inlet and the collapse shaft cut the same solid, including their reveals.
const {abs, min, max, floor, sqrt} = Math;
const sat = t => max(0, min(t, 1));
const ramp = t => t * t * (3 - 2 * t);
const mix = (a,b,t) => a + (b - a) * t;
const cut = (a,b,r) => min(a,b) - .25 / r * max(0, r - abs(a-b)) ** 2;
// In the local rock field before headlandScale. The exposed throat is
// wider at the chamber ceiling and narrows to a broken rim at the surface.
export const cenote=Object.freeze({x:.65,z:14.1,y:11.8,rx:7.55,rz:6.95});

// Plant roots need the first solid surface under the sky, never a shelf
// or the floor of the pool seen through the opening. Build-time only.
export function roofHeight(x,z) {
  for(let top=14.2;top>7;top-=.25){
    if(basalt(x,top,z)<=0)continue;
    let bottom=top,sky=top+.25;
    for(let i=0;i<6;i++){
      const test=(bottom+sky)*.5;
      if(basalt(x,test,z)>0)bottom=test;
      else sky=test;
    }
    return (bottom+sky)*.5;
  }
  return null;
}

function hash(i) {
  i = Math.imul(i ^ (i >>> 16), 0x7feb352d);
  i = Math.imul(i ^ (i >>> 15), 0x846ca68b);
  return (i ^ (i >>> 16)) * (1 / 2147483648);
}
function stone(x,y,z) {
  const a=floor(x), b=floor(y), c=floor(z), i=a+523*b+25103*c;
  const u=ramp(x-a), v=ramp(y-b), w=ramp(z-c);
  return mix(mix(mix(hash(i),hash(i+1),u),mix(hash(i+523),hash(i+524),u),v),
             mix(mix(hash(i+25103),hash(i+25104),u),mix(hash(i+25626),hash(i+25627),u),v),w);
}

// Column joints dip into the headland. Project into the cooling plane, then
// measure distance to the nearest pair of displaced crystal centres. The
// bordering sides share their fracture but lose different amounts of stone.
function joints(u,v) {
  const a=floor(u), b=floor(v);
  let first=10, second=10, height=0;
  for(let j=b-1;j<=b+1;j++)for(let i=a-1;i<=a+1;i++){
    const key=i+j*319;
    const x=i+.5+.43*hash(key)-u, z=j+.5+.44*hash(key+179)-v;
    const d=x*x+z*z;
    if(d<first){
      second=first;
      first=d;
      height=hash(key-734);
    }else second=min(second,d);
  }
  const margin=sqrt(second)-sqrt(first);
  return .32*height+.42*min(.57,margin)-.31*sat(1-margin*4.6);
}

function basalt(x,y,z) {
  // Positive in stone. Cap the underside and stop cutting just above it.
  if(y< -3.5)return y+3.5;
  const broad=stone(.16*x,.17*y,.148*z);
  const seam=stone(.28*x+.12*z,.41*y-.13*x,.25*z);
  const chip=stone(.94*x+.27*y,.87*y-.12*z,1.12*z);
  const tide=sat(1-abs(y-.42+.39*seam)*.56);
  const undercut=tide*(.72+.45*broad);
  const joint=joints(.36*x+.115*y+.08*z+.09*seam,.32*z-.08*y-.12*x+.12*broad);
  // Inclined, lens-shaped seams of softer material between successive flows.
  const bed=stone(.129*x,.54*y+.153*x-.083*z+.19*seam,.167*z);
  const breakage=.68*broad+.4*seam+.17*chip+1.06*joint+
    .26*max(-1,min(1,5*bed))-.17*sat(1-abs(bed)*6);

  // The seaward face is split into two unequal spurs. The western spur
  // climbs above the mouth while the other breaks back along a diagonal.
  const front=max(-1.64, .38*x-.97, -.40*x-1.35) -
    min(3.64, .48*abs(x+1.8-.27*y)) +
    max(0,.84*(y-7.4)+.19*x,1.46*(y-10.4)-.16*x);
  const flank=min(15.39-abs(x-.34*broad)+1.3*stone(.08*x,.1*y,.13*z+7),
    17.2-abs(x)+.84*z-.39*max(0,y-3),19.6-abs(x)-.77*max(0,y-6));
  const ridge=min(13.56,12.39+.12*z-.16*abs(x+2))+1.02*broad-.12*max(0,z-25);
  const fault=max(0,2.1-1.7*abs(x+9.7-.26*y),2.45-1.05*abs(x-9.1+.22*y),
    1.44-1.6*abs(.31*y-.02*z-1.6))+.46*max(-1,min(1,4*bed))-.79*sat((4-y)*.5);
  const notch=max(0,2.2-.54*abs(x+8.6+.36*z),1.95-.72*abs(x+.34*z-5),.165*abs(x-.42*z)-1.72);
  const chute=ramp(sat((3.26-abs(x-3.55-.2*seam))*.94))*ramp(sat(z-18.65));
  const spring=mix(ridge-notch,12.52+.045*(z-20.3)+.055*seam,chute);
  const outer=cut(cut(flank,min(z-front-fault,35.24-z),.76),spring-y,.53);

  // A wave-cut neck opens into a taller chamber where the fault widens.
  // The two sides meet the sloping soffit at different angles. Resistant
  // buttresses remain where the fracture crosses the entrance and alcoves.
  const room=ramp(sat((z-3)*.17)), rear=max(0,z-20);
  const left=6.67+2.1*room-max(0,2.05-abs(z-4+.21*y)*.66,4.57-abs(z-17.54-.22*y)*.9);
  const right=5.84+2.39*room-max(0,2.64-abs(z-9-.23*y)*.73);
  const wall=min(left+x-.137*y,right-x+.059*y)-.56*rear;
  const apex=x+1.18-.178*z+.14*y;
  const arch=max(.34*apex,-.16*apex,.89*abs(apex)-3.37);
  const vault=7.58+1.88*room-.45*rear-y-arch+.23*seam+.46*broad;
  const tunnel=cut(cut(wall,vault,1.3),26.25-z-.21*x,1.42);

  // A broad collapse follows the fault along the coast. The chamber
  // belies the smaller opening above it: erosion has taken out the
  // underside first, leaving one high shoulder and an oblique return
  // over the entrance. A low observer sees sky all the way to the lip.
  const below=cenote.y-y;
  const bell=ramp(sat((below-.34)*.205)), backcut=ramp(sat(-below*.46));
  const dx=(x-cenote.x+.08*below+.19*seam-.31*broad)/cenote.rx;
  const dz=(z-cenote.z+.72*bell-.49*dx+.29*broad)/cenote.rz;
  const radius=sqrt(dx*dx+dz*dz);
  const recess=max(0,1.06-abs(x+.54*z-3.52)*.72,.68-abs(z-.35*x-15.5)*.64);
  const throatWall=(1.-radius)*cenote.rz+.82*bell+.39*backcut+.35*recess+.19*bed;
  // The spring cleaves the eave independently of the collapse. Its
  // stream must stay on the rear ledge and clear the entire overhang.
  const channel=min(3.02-abs(x-3.5),z-15.56);
  const ledge=20.31+.07*seam+.33*max(0,abs(x-3.5)-1.8)+.21*max(0,11.96-y);
  const shaft=min(-cut(-throatWall,-channel,1.22),y-4.4,ledge-z);
  // A second, narrow shaft opens onto an ochre vein behind a strut.
  // The short gallery is accessible through its low keyhole undercut.
  const axis=x+6.04+.39*(z-16.46)+.14*y;
  const neck=ramp(sat((z-18.6)*.46));
  const throat=2.16+.99*neck-.69*max(0,y-2.25);
  const gallery=min(throat-abs(axis),4.27+neck-y-.22*abs(axis),
    y+1.68+.29*neck,z-14.3,26.6-z);
  const vent=min(1.35-abs(x+10.11+.158*(y-6)),1.64-abs(z-22.53+.16*(y-6)),y-2.);
  const passage=cut(cut(-tunnel,-shaft,1.12),cut(-gallery,-vent,.51),.69);
  const floorRock=-2.68-y+.22*broad+.09*chip;
  const skin=breakage*(1-.95*chute*ramp(sat((y-9.5)*.52)))-undercut;
  // A resistant seam continues out of the left wall toward the spring.
  // The overhang is carved in the same field. Its shelf is nearly level
  // at the point of impact and coarsens to fractured rock on both flanks.
  const wet=sat(1.19-.73*abs(x-5.12)-.28*abs(z-19.47));
  const lipZ=18.60-.37*max(0,x-5.55)+.14*seam+.22*bed;
  const edge=4.27+.15*abs(z-19.87)+.18*chip;
  const mantle=4.54+.054*(x-5.14)+.048*(z-19.4)+.09*chip+.044*seam+.46*(1-wet)*breakage;
  const shelf=min(x-edge,z-lipZ,mantle-y,y-3.67+.36*(x-5)+.35*(z-19.1)+.12*breakage);
  const field=cut(outer+skin,max(-cut(-(passage+skin),-shelf,.31),floorRock),.8);
  return min(field,y+3.5,16.28-abs(x),z+2.12,36.05-z,14.2-y);
}

// Split existing faces along oblique fracture planes. Both sides share
// every cut vertex. Offsetting tangentially across the plane makes a
// narrow re-entrant corner and a wide tilted flank on the opposite side.
function fracture(vertices,triangles){
  for(let i=0;i<vertices.length;i++)vertices[i].id=i;
  function shear(axis,tilt,offset,reach,depth,width,mode){
    const edges=new Map();
    for(const v of vertices){
      const {x,y,z}=v;
      const distance=axis==='x'?(mode==='bed'?y+z*tilt:z+y*tilt):axis==='y'?x+z*tilt:
        mode==='bed'?y+x*tilt:x+y*tilt;
      v.h=distance-offset;
      v.weight=reach(v)*sat((y+1.68)*.62);
      // Snap cuts within 6 cm of an endpoint to avoid slivers when
      // the web mesh is packed at 1/1024 m.
      if(abs(v.h)<.058)v.h=0;
    }
    function split(a,b){
      if(a.h*b.h>=0||!(a.weight||b.weight))return null;
      const id=min(a.id,b.id)*65536+max(a.id,b.id);
      if(edges.has(id))return edges.get(id);
      const t=a.h/(a.h-b.h);
      const v={x:mix(a.x,b.x,t),y:mix(a.y,b.y,t),z:mix(a.z,b.z,t),
        nx:0,ny:0,nz:0,ao:mix(a.ao,b.ao,t),id:vertices.length,h:0,weight:mix(a.weight,b.weight,t)};
      vertices.push(v);edges.set(id,v);
      return v;
    }
    const count=triangles.length;
    for(let i=0;i<count;i++){
      const {p,q,r}=triangles[i];
      const a=split(p,q), b=split(q,r), c=split(r,p);
      if(!(a||b||c))continue;
      if(a&&b)divide(p,q,r,a,b);
      else if(b&&c)divide(q,r,p,b,c);
      else if(c&&a)divide(r,p,q,c,a);
      else if(a)divide(p,q,r,a);
      else if(b)divide(q,r,p,b);
      else divide(r,p,q,c);
      function divide(p,q,r,a,b){
        if(!b){
          triangles[i]={p,q:a,r}; triangles.push({p:a,q,r});
        }else{
          triangles[i]={p:a,q,r:b};
          triangles.push({p,q:a,r:b},{p,q:b,r});
        }
      }
    }
    for(const v of vertices){
      if(!v.weight)continue;
      const t=v.h/width;
      const notch=t<0?sat(1+2.38*t):sat(1-t);
      const bench=sat(1-abs(t)*.52);
      v[axis]+=depth*v.weight*(.58*notch-.18*bench);
      v.ao*=1-.44*abs(v.weight)*sat(1-abs(t)*3.3);
    }
  }
  // Three localised systems meet at the lip, rear wall and soffit.
  // Keep the crown of the collapse clear of the vault shears.
  const lip=v=>sat((5-v.z)*.32)*(.56+.44*sat((v.y-.5)*.6));
  const shelf=v=>sat((abs(v.x-5.18)+.82*abs(v.y-4.5)+.31*abs(v.z-19.55)-1.49)*.8);
  const inside=v=>sat((v.z-18)*.23)*sat((28-v.z)*.56)*shelf(v);
  const wall=v=>Math.sign(v.x)*sat((abs(v.x)-2.5)*.42)*sat((12-abs(v.x))*.38)*sat((9.65-v.y)*.39)*sat((27-v.z)*.7)*shelf(v);
  const roof=v=>sat((v.y-3)*.4)*sat((11.3-v.y)*.8)*sat((10-abs(v.x))*.34)*sat((Math.hypot(v.x-cenote.x,v.z-cenote.z)-8.05)*.65);
  for(const [a,b,d,w] of [
    [-.31,-12,.63,2.5],[-.24,-9.85,.95,1.2],[-.32,-7.46,.71,1.81],[.55,-5.1,.57,1],
    [.41,-2.72,1.27,1.64],[-.29,-3.83,.79,1.2],[-.34,-1.1,.72,1.3],
    [.53,5.1,.73,1.4],[.40,6.47,1.2,1.64],[-.27,4.3,1.03,1.63],[-.33,6.51,.84,1.52],
    [-.34,9.7,1.18,2.14],[.4,13,.94,1.4],[.51,15,.49,1.7]
  ])shear('z',a,b,lip,d,w);
  for(const [a,b,d,w] of [[.26,1.62,.86,1.91],[-.19,4.04,.73,1.22],[.29,5.73,.7,1.68],
    [.23,7.11,1.17,1.65],[.23,8.96,.51,1.05],[-.16,10.32,.85,2]])
    shear('z',a,b,lip,d,w,'bed');
  for(const [a,b] of [[.24,-2.21],[.26,1.13],[.18,5.3],[-.43,2.1],[-.31,-5.3]])
    shear('z',a,b,inside,-1.16,1.85);
  for(const [a,b,d] of [[-.28,1.25,.75],[.49,4.43,.86],[.47,6.09,.63],[-.28,5.74,.9],
    [-.27,8.44,.64],[.46,11.23,.68],[.53,13.17,.7],[-.41,12.1,1.16],[-.33,15.73,.84],
    [.54,19.32,.82],[.49,21.3,1.08],[-.26,22.16,.69],[.53,26.4,1.14]])
    shear('x',a,b,wall,d,1.45);
  for(const [a,b,d] of [[-.22,2.55,1.4],[-.26,.74,1.14],[.33,5.18,.74],
    [.31,7.38,1.24],[.29,10.42,.91],[-.15,5.05,.88]])
    shear('x',a,b,wall,d,1.36,'bed');
  for(const [a,b] of [[.65,-4.44],[.73,.29],[.51,3.19],[-.28,-5.37],[-.27,-2.12],
    [-.33,1.7],[.46,6.9],[.53,9.13],[.56,12.15],[-.34,-8.43]])
    shear('y',a,b,roof,.85,1.65);
}

// Surface nets. Share a vertex across the three families of crossed grid
// edges, so the inside, outside and perforated roof meet without seams.
export function caveRock(add) {
  const step=.47, nx=75, ny=43, nz=87, layer=nx*ny;
  const X=i=>step*i-17.4, Y=j=>step*j-4.36, Z=k=>step*k-3.54;
  const grid=new Float32Array(layer*nz);
  const index=new Int32Array(grid.length);
  const vertices=[], triangles=[];
  for(let k=0,p=0;k<nz;k++)for(let j=0;j<ny;j++)for(let i=0;i<nx;i++)
    grid[p++]=basalt(X(i),Y(j),Z(k));
  // Heal aliases where thin flakes and fissures pinch down to a single
  // grid sample. An isolated diagonal crossing would make a four-way edge.
  const around=[-1,1,-nx,nx,-layer,layer];
  for(let pass=0;pass<4;pass++)for(let p=layer+nx+1;p<grid.length-layer-nx-1;p++){
    const inside=grid[p]>0;
    let score=0,total=0;
    for(const d of around){
      if((grid[p+d]>0)!==inside)score++;
      total+=grid[p+d];
    }
    if(score>=4||score===3&&(total>0)!==inside)grid[p]=(inside?-1:1)*max(.05,abs(total)/6);
  }
  const stride=[1,nx,layer], corners=[0,1,nx,nx+1,layer,layer+1,layer+nx,layer+nx+1];
  function triangle(a,b,c){
    const p=vertices[a], q=vertices[b], r=vertices[c];
    const ux=q.x-p.x, uy=q.y-p.y, uz=q.z-p.z, vx=r.x-p.x, vy=r.y-p.y, vz=r.z-p.z;
    const x=uy*vz-uz*vy, y=uz*vx-ux*vz, z=ux*vy-uy*vx, d=1/sqrt(x*x+y*y+z*z);
    for(const v of [p,q,r]){v.nx+=x;v.ny+=y;v.nz+=z;}
    triangles.push({p,q,r,x:x*d,y:y*d,z:z*d});
  }
  const dist=(p,q)=>(p.x-q.x)**2+(p.y-q.y)**2+(p.z-q.z)**2;
  for(let k=0;k<nz-1;k++)for(let j=0;j<ny-1;j++)for(let i=0;i<nx-1;i++){
    const p=i+nx*j+layer*k;
    let mask=0;
    for(let c=0;c<8;c++)if(grid[p+corners[c]]>0)mask|=1<<c;
    if(mask===0||mask===255)continue;
    let x=0,y=0,z=0,count=0;
    for(let axis=0;axis<3;axis++)for(let c=0;c<8;c++){
      const bit=1<<axis;
      if(c&bit||!(((mask>>c)^(mask>>(c+bit)))&1))continue;
      const a=p+corners[c], t=grid[a]/(grid[a]-grid[a+stride[axis]]);
      x+=axis===0?t:c&1;
      y+=axis===1?t:(c>>1)&1;
      z+=axis===2?t:c>>2;
      count++;
    }
    const a=vertices.length;
    index[p]=a;
    // Keep a few sharp column joints across the lip. A single-valued
    // displacement along Z preserves continuity across the overhang.
    const vx=X(i+.035+.93*x/count),vy=Y(j+.035+.93*y/count),vz=Z(k+.035+.93*z/count);
    const fault=vx-.31*vy, seam=vx+.35*vy, bed=vy+.32*vx;
    const cuts=max(0,.51-.95*abs(fault+10.4),.62-1.25*abs(fault+4.3),.57-1.03*abs(fault-7.2),
      .52-1.24*abs(seam-4),.36-.9*abs(seam+2.2),.4-.79*abs(bed-6.3),.46-.89*abs(bed-10.01));
    const reach=sat((5-vz)*.24)*sat((vy+3.1)*.8);
    vertices.push({x:vx,y:vy,z:vz+reach*cuts,nx:0,ny:0,nz:0,ao:0});
    for(let axis=0;axis<3;axis++){
      if(!((mask^(mask>>(1<<axis)))&1))continue;
      const u=stride[(axis+1)%3],v=stride[(axis+2)%3];
      const b=index[p-((mask&1)?u:v)],c=index[p-u-v],d=index[p-((mask&1)?v:u)];
      if(dist(vertices[a],vertices[c])<dist(vertices[b],vertices[d])){
        triangle(a,b,c);triangle(a,c,d);
      }else{
        triangle(a,b,d);triangle(b,c,d);
      }
    }
  }
  // Bake short-range cosine-weighted visibility from the same solid.
  // Long-range skylight and reflected ocean light belong to the scene.
  const rays=Array.from({length:64},(_,i)=>{
    const y=(i+.5)/32-1, r=sqrt(1-y*y), a=i*2.39996323;
    return {x:r*Math.cos(a),y,z:r*Math.sin(a)};
  });
  for(const v of vertices){
    const m=1/sqrt(v.nx*v.nx+v.ny*v.ny+v.nz*v.nz);
    v.nx*=m; v.ny*=m; v.nz*=m;
    const gx=(v.x-X(0))/step+.45*v.nx,gy=(v.y-Y(0))/step+.45*v.ny,gz=(v.z-Z(0))/step+.45*v.nz;
    let blocked=0,sum=0;
    for(const {x,y,z} of rays){
      const w=x*v.nx+y*v.ny+z*v.nz;
      if(w<=0)continue;
      sum+=w;
      for(let t=1;t<13;t++){
        const i=Math.round(gx+x*t),j=Math.round(gy+y*t),k=Math.round(gz+z*t);
        if(i<0||j<0||k<0||i>=nx||j>=ny||k>=nz)break;
        if(grid[i+j*nx+k*layer]>0){blocked+=w*(1-t/14);break;}
      }
    }
    v.ao=max(.14,1-1.32*blocked/sum);
  }
  fracture(vertices,triangles);
  for(const v of vertices)v.faces=[];
  for(const face of triangles){
    const {p,q,r}=face;
    const ux=q.x-p.x, uy=q.y-p.y, uz=q.z-p.z, vx=r.x-p.x, vy=r.y-p.y, vz=r.z-p.z;
    const x=uy*vz-uz*vy, y=uz*vx-ux*vz, z=ux*vy-uy*vx, d=1/sqrt(x*x+y*y+z*z);
    for(const v of [p,q,r])v.faces.push(face);
    face.x=x*d;face.y=y*d;face.z=z*d;face.w=sqrt(1/d);
  }
  // Smooth chip bevels within a face while keeping the two sides of
  // each sharp recess optically distinct. Weight by linear size.
  for(const {p,q,r,x,y,z} of triangles)for(const v of [p,q,r]){
    let a=0,b=0,c=0;
    for(const f of v.faces){
      const w=f.w*sat((x*f.x+y*f.y+z*f.z-.39)*2.75);
      a+=f.x*w;b+=f.y*w;c+=f.z*w;
    }
    const d=1/sqrt(a*a+b*b+c*c);
    add(v.x,v.y,v.z,a*d,b*d,c*d,v.ao,0);
  }
}
