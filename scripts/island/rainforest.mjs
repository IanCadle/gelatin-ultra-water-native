// The three levels share fork points, branch angles and all the outer
// sprays. Near the camera the limbs have bark, fluted roots and individual
// folded leaves. No closed shells fill the air between the branches.
function cloudForest(detail){
  const g=plant(), close=detail===2, mid=detail>=1;
  const rand=randomStream(17175),botany=randomStream(11566);
  const tau=Math.PI*2;
  function wood(a,b,ra,rb,n,offset=0,flute=0){
    const vx=b[0]-a[0],vy=b[1]-a[1],vz=b[2]-a[2],length=Math.hypot(vx,vy,vz);
    const len=Math.hypot(vy,vx)||1,ux=vy/len,uy=-vx/len;
    const wx=uy*vz/length,wy=-ux*vz/length,wz=len/length;
    let prev;
    for(let j=0;j<=n;j++){
      const alpha=j*tau/n,s=Math.sin(alpha),c=Math.cos(alpha);
      const x=ux*c+wx*s,y=uy*c+wy*s,z=wz*s;
      const r=ra*(1+flute*(.5+.5*Math.cos(alpha*5)));
      const i=g.point(a[0]+r*x,a[1]+r*y,a[2]+r*z,x,y,z,[-1-j/n,offset,-.49],1);
      g.point(b[0]+rb*x,b[1]+rb*y,b[2]+rb*z,x,y,z,[-1-j/n,offset+length,-.68],1);
      if(j)g.quad(prev,i,i+1,prev+1);
      prev=i;
    }
    return prev+1-2*n;
  }
  // Fit a quadratic through the shoulder. Share rings across the bend so
  // looking up from underneath never reveals the end of an open tube.
  function bough(p,m,q){
    const sx=q[2]-p[2],sz=p[0]-q[0],s=Math.hypot(sx,sz)||1;
    const ux=sx/s,uz=sz/s;
    const c=m.map((v,j)=>2*v-.5*(p[j]+q[j]));
    const n=8,steps=6;
    let last=p,v=1.4,index;
    for(let k=0;k<=steps;k++){
      const t=k/steps,h=1-t;
      const pos=p.map((a,j)=>a*h*h+2*c[j]*t*h+q[j]*t*t);
      const [x,y,z]=p.map((a,j)=>h*(c[j]-a)+t*(q[j]-c[j]));
      const bx=y*uz,by=z*ux-x*uz,bz=-y*ux,norm=Math.hypot(bx,by,bz)||1;
      const r=.019+.037*h*(1+.28*h)+.004*Math.sin(t*Math.PI);
      v+=Math.hypot(...pos.map((a,j)=>a-last[j]));last=pos;
      for(let i=0;i<=n;i++){
        const angle=tau*i/n,ca=Math.cos(angle),sa=Math.sin(angle)/norm;
        const dx=ux*ca+bx*sa,dy=by*sa,dz=uz*ca+bz*sa;
        index=g.point(pos[0]+r*dx,pos[1]+r*dy,pos[2]+r*dz,
          dx,dy,dz,[-1-i/n,v,-.53-.14*t],1);
        if(i&&k)g.quad(index-n-2,index-n-1,index,index-1);
      }
    }
  }
  const root=[0,-.45,0],base=[.019,.28,.017],knuckle=[-.102,.84,.036],fork=[-.084,1.17,-.114];
  let trunk;
  if(!mid)trunk=wood(root,fork,.129,.072,3);
  else{
    const n=close?15:5;
    wood(root,base,.174,.124,n,0,.39);
    wood(base,knuckle,.124,.092,n,.72,.095);
    wood(knuckle,fork,.092,.075,n,1.29);
    if(close)for(let j=0;j<7;j++){
      const a=tau*j/7,dx=Math.cos(a),dz=Math.sin(a);
      wood([.07*dx,.36,.07*dz],[.47*dx,-.51,.47*dz],.075,.035,5,.07);
    }
  }
  function leaf(x,y,z,a,r,tan,light){
    const dx=Math.cos(a),dz=Math.sin(a),width=r*(.19+.095*botany());
    const droop=.39+.33*botany(),hue=[.018+.018*botany(),.071+.061*botany(),.021+.026*botany()];
    const seed=botany();
    function at(t,side){
      const bend=tan+droop*(.5-t);
      const u=width*side*(t<.5?.84:1);
      return g.point(x+r*dx*t-u*dz,y+r*(tan*t+droop*t*(1-t)-.038*Math.abs(side)),z+r*dz*t+u*dx,
        -dx*bend-.35*side*dz,1,-dz*bend+.35*side*dx,hue,light*(.73+.4*t),t,side,seed);
    }
    const start=at(0,0),l=at(.31,-1),m=at(.48,0),r0=at(.31,1),l1=at(.69,-.83),r1=at(.69,.83),tip=at(1,0);
    g.cap(start,l,m);g.cap(start,m,r0);
    g.cap(m,l,l1);g.cap(m,r1,r0);
    g.cap(m,l1,tip);g.cap(m,tip,r1);
  }
  // The central vein runs from 0 to 1. A signed transverse coordinate
  // follows the curl, so each leaflet pair has its own light and contour.
  function spray(origin,a,length,tilt,light,width,count){
    const [x,y,z]=origin,dx=Math.cos(a),dz=Math.sin(a);
    const slope=.35+.19*Math.cos(a*5),roll=.51*Math.sin(a*3.4);
    const rise=t=>length*t*(tilt+slope*(1-t));
    function at(t,side){
      const bend=tilt+slope*(1-2*t),w=width*side;
      return g.point(x+dx*length*t-dz*w,y+rise(t)+roll*w,
        z+dz*length*t+dx*w,dx*(.44-bend)-(.4*side-roll)*dz,.72,dz*(.44-bend)+(.4*side-roll)*dx,
        [t,side-2,light*(.57+.54*t)],1);
    }
    let left=at(0,-1),right=at(0,1);
    for(let i=1;i<=count;i++){
      const l=at(i/count,-1),r=at(i/count,1);
      g.quad(left,l,r,right);left=l;right=r;
    }
    if(close){
      for(let i=0;i<8;i++){
        const t=.09+.104*i+.073*botany();
        const u=a+((i&1)?1:-1)*(.49+.84*botany());
        // The central vein is piecewise linear after triangulation. Place
        // each petiole on that exact segment, even on a drooping frond.
        const f=t*count,at=Math.floor(f),a0=rise(at/count),a1=rise((at+1)/count);
        leaf(x+dx*length*t,y+a0+(a1-a0)*(f-at),z+dz*length*t,u,
          (.107+.103*botany())*length,-.64+.99*botany(),light*(.63+.45*t));
      }
    }
  }
  for(let i=0;i<6;i++){
    const a=i*2.39996+.47*rand(),reach=.19+.16*i+.16*rand();
    const x=reach*Math.cos(a),z=reach*Math.sin(a),y=2.55-.15*i+.24*rand();
    const shoulder=[x*.62-.117,y*.47+.44,z*.57-.12],crown=[x,y,z];
    const start=i>3?knuckle:fork;
    let end;
    if(close)bough(start,shoulder,crown);
    else if(mid){
      wood(start,shoulder,.056,.039,3,1.4);
      end=wood(shoulder,crown,.041,.019,3,2.08);
    }else{
      // At this distance a bough is about one pixel wide. Preserve its
      // elbow and taper while sharing the root with the trunk rim.
      const anchor=trunk+2*(i%3),dx=Math.sin(a),dz=-Math.cos(a);
      const edge=(p,r,v)=>g.point(p[0]+dx*r,p[1],p[2]+dz*r,dz,.23,-dx,[-1.5,v,-.53],1);
      const elbow=edge(shoulder,-.048,2.08);
      edge(shoulder,.048,2.08);
      end=edge(crown,-.022,2.65);
      edge(crown,.022,2.65);
      g.quad(anchor,anchor+2,elbow+1,elbow);
      g.quad(elbow,elbow+1,end+1,end);
    }
    for(let j=0;j<4;j++){
      const az=a+1.571*j+.49*rand(),d=.22+.29*rand();
      const point=[x+d*Math.cos(az),y+.54*rand()-.32,z+d*Math.sin(az)];
      if(close)wood(crown,point,.023,.009,4,2.4);
      else{
        // One additional vertex terminates a tapered twig at the
        // centreline of every cluster. Reuse two points on the bough.
        const k=mid?end+2*(j%3):end;
        const tip=g.point(...point,Math.cos(az),.5,Math.sin(az),[-1.5,3.4,-.57],1);
        g.cap(k,k+(mid?2:1),tip);
      }
      for(let k=0;k<7;k++){
        const phi=az+k*2.39996+.55*rand(),span=.57+.36*rand();
        const tilt=.83*rand()-.39+.42*Math.cos(4.53*k);
        const reachLight=Math.min(1,Math.hypot(point[0]+.6*Math.cos(phi),point[2]+.6*Math.sin(phi)));
        const exposure=Math.min(1.14,.33+.56*(point[1]-1.77)+.31*reachLight);
        const tone=(1.20-.051*i)*(.49+.77*rand())*(1+.37*tilt)*Math.max(.38,exposure);
        const width=span*(.28+.17*rand());
        // At the two farther levels keep three matching, single-quad
        // sprays per tip. A fourth arched spray fills the middle range.
        if(k<(close?7:mid?4:3))spray(point,phi,span,tilt,tone,width,close?3:k===3?2:1);
      }
    }
  }
  return g.mesh();
}

// The river-specific planting pass already fits ferns to each wet ledge.
// Keep the coastal scatter and trees outside that corridor even where
// the old sea-level test would classify the elevated river bed as land.
function riverRoom(p,woodland=false){
  const {x,z,size}=p;
  if(z< -151||z>140||x< -44||x>100)return true;
  const upper=z<0?channel(-z):null;
  const center=upper?upper.center:riverCenter(z);
  const width=upper?upper.width:riverHalfWidth(z);
  const margin=woodland?4.6+1.41*size:1.35+.68*size;
  return Math.abs(x-center)>width+margin;
}

// Plant from the joined world height field. Moist forest reaches up the
// sheltered ribs. Thin it out on high windswept rock and steep cliffs.
function growForest(heightAt,scrub){
  const rng=randomStream(771183);
  const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
  const cells=new Map();
  let total=0;
  for(let j=0;j<23500&&total<5800;j++){
    // Bias sampling towards the coast facing the beach and river valley.
    const inner=j%3===1;
    const x=(rng()-.5)*(inner?346:698), z=inner?132*rng()-26:569*rng()-300;
    const h=heightAt(x,z);
    if(h<6.15||h>141||(x>-174&&x< -70&&z>111&&z<259))continue;
    const moisture=valueNoise(x*.021,z*.026,1752)+.42*valueNoise(x*.073,z*.061,513);
    const cliff=smooth(79,143,h);
    if(moisture<-.68+cliff*.89)continue;
    const dx=heightAt(x+1.6,z)-heightAt(x-1.6,z);
    const dz=heightAt(x,z+1.6)-heightAt(x,z-1.6);
    const slope=Math.hypot(dx,dz)/3.2;
    if(slope>1.34+.34*moisture||rng()<cliff*.74)continue;
    const vigour=(1-.36*smooth(.57,1.54,slope))*(1-.29*cliff)
      *(.67+.33*smooth(6,15,h))*(1+.16*moisture);
    const size=(1.75+2.67*rng())*vigour,height=size*(.64+.58*rng());
    if(size<.98||!riverRoom({x,z,size},true))continue;
    // Minimum spacing in all three axes lets shorter trees grow directly
    // below an escarpment without duplicating any trunks on its lip.
    const key=Math.floor(x/9)+128*Math.floor(z/9);
    let crowded=false;
    for(let a=-1;a<=1&&!crowded;a++)for(let b=-1;b<=1;b++){
      const list=cells.get(key+a+b*128);if(!list)continue;
      for(const p of list)if((p.x-x)**2+(p.z-z)**2+.27*(p.y-h)**2<.72*(size+p.size)**2){
        crowded=true;break;
      }
    }
    if(crowded)continue;
    const tree={x,z,y:h-.095*height,size,height,yaw:rng()*6.283185,forest:true};
    if(!cells.has(key))cells.set(key,[]);
    cells.get(key).push(tree);total++;
    // A wide hillside sample admits narrow overhangs. Check the ground
    // once more at the actual root plate. Reserve the gap either way so
    // the seeded layout outside that one crevice remains unchanged.
    const foot=.195*size;
    const fall=Math.hypot(heightAt(x+foot,z)-heightAt(x-foot,z),heightAt(x,z+foot)-heightAt(x,z-foot));
    if(fall<=3.30*foot)scrub.push(tree);
  }
}

// Accumulate broad canopy occlusion only on the triangles beneath a crown.
// Keep the original layout and preserve the caustic and moisture channels.
export function forestContact(positions,packed,scrub){
  const cells=new Map();
  for(const p of scrub){
    if(!p.forest)continue;
    const r=2.14*p.size;
    for(let u=Math.floor((p.x-r)/12);u<=Math.floor((p.x+r)/12);u++)
      for(let v=Math.floor((p.z-r)/12);v<=Math.floor((p.z+r)/12);v++){
        const key=u+v*192;
        if(!cells.has(key))cells.set(key,[]);
        cells.get(key).push(p);
      }
  }
  for(let i=0;i<positions.length;i+=3){
    const y=positions[i+1];if(y<5)continue;
    const x=positions[i],z=positions[i+2];
    const list=cells.get(Math.floor(x/12)+192*Math.floor(z/12));
    if(!list)continue;
    let light=1;
    for(const p of list){
      const t=1-((p.x-x)**2+(p.z-z)**2+.52*(p.y-y)**2)/(2.14*p.size)**2;
      if(t>0)light*=1-.53*t*t;
    }
    packed[3*i+6]*=Math.max(.33,light);
  }
}

export function transform(source,id){
  if(id!=='scene/groves.js'&&id!=='scene/terrain.js')return source;
  // The baseline comparison deliberately omits all upland vegetation.
  if(!source.includes(id==='scene/groves.js'?'function uplandBrush(':'groves.lowBrush'))return source;
  let code=source;
  function edit(anchor,text){
    if(code.split(anchor).length!==2)throw Error('Check forest in '+id+' near '+anchor);
    code=code.replace(anchor,()=>text);
  }
  if(id==='scene/groves.js'){
    code="import {riverCenter,riverHalfWidth} from './valley.js';\n"+code;
    edit('export function buildGroves(',cloudForest.toString()+'\n'+riverRoom.toString()+'\n'+growForest.toString()+'\nexport function buildGroves(');
    edit('  scrub.length = kept;',`  scrub.length = kept;
  for(const layer of [palms,scrub,grass]){
    let n=0;
    for(const p of layer)if(riverRoom(p))layer[n++]=p;
    layer.length=n;
  }
  growForest(heightAt,scrub);`);
    edit('      if (!fits(moved)', '      if (!inland&&!riverRoom(moved))continue;\n      if (!fits(moved)');
    edit('    brush:uplandBrush(true),','    forest:{...cloudForest(1),closeLeaves:cloudForest(2)},lowForest:cloudForest(0),\n    brush:uplandBrush(true),');
    edit('for(const p of groves.scrub) fit(p,','for(const p of groves.scrub) if(!p.forest)fit(p,');
  } else {
    edit('const meshes = [groves.canopy,','const meshes = [groves.forest,groves.forest?.closeLeaves,groves.lowForest,groves.canopy,');
    edit('!p.bracken && !p.upland && !p.canopy','!p.bracken && !p.upland && !p.canopy && !p.forest');
    // Accumulate each transformed, wind-padded box rather than a radius.
    // Neighbouring 12m patches still coalesce into a single instance run.
    const store='        if (groveBoxes) storeGroveBox(groveBoxes, models, slot - 1, envelope);';
    edit(store,store+`
        if(p.forest && groveBoxes){
          const j=(slot-1)*6;
          for(let d=0;d<3;d++){
            b[d]=Math.min(b[d],groveBoxes[j+d]);
            b[d+3]=Math.max(b[d+3],groveBoxes[j+d+3]);
          }
          continue;
        }`);
    edit('  if(groves.brush)place(',`  // settleGroves bins scrub southward. Draw the beach-side trees
  // first so their opaque leaves can occlude the more distant crowns.
  if(groves.forest){
    const trees=groves.scrub.filter(p=>p.forest).reverse();
    const tree=pack(groves.forest);
    tree.leafRange=22;
    place(trees,tree,pack(groves.lowForest),12,3,4,Infinity);
  }
  if(groves.brush)place(`);
    edit('depth < 14 && patch.template.closeLeaves','depth < (patch.template.leafRange??14) && patch.template.closeLeaves');
    edit('function bakeRidgeVisibility(',forestContact.toString()+'\nfunction bakeRidgeVisibility(');
    const upload='    device.queue.writeBuffer(this.terVb, 0, terInterleaved);';
    edit(upload,'');
    edit('    this.scenery = uploadScenery(',`    forestContact(ter.positions,terInterleaved,groves.scrub);
${upload}
    this.scenery = uploadScenery(`);
    edit('      let tint = select(vec3f(0.0),',`      if(v.col.g<0. && v.col.b>=0. && v.col.r>=0.){
        col.g=-v.col.g;
        materialPoint = vec3f(v.pos.xz+v.pos.y*vec2f(.72,-.87)+warmth,41.);
      }
      let tint = select(vec3f(0.0),`);
    edit('  let blade = select(p.xz + p.y * vec2f(.67,-.82), sampleUV / vec2f(.43,1.2), mapped);',
      `  let crownLeaf = p.z>39.;
  let blade = select(select(p.xz + p.y * vec2f(.67,-.82),sampleUV/vec2f(.43,1.2),mapped),p.xy*1.27,crownLeaf);`);
    // All lanes must evaluate the original vein derivatives before the
    // crown-specific early return, including silhouettes against palms.
    const rib='  let ribWidth = min(.16,fwidth(sideLeaf));';
    edit(rib,rib+`
  if(crownLeaf) {
    // Narrow occluded gaps between the sprays and small patches of sun
    // penetrating the outer leaves. The proxy uses the same filtered UVs.
    let sunfleck = smoothstep(.39,.57,.61*a.r+.39*b.b);
    let gap = smoothstep(.29,.53,.55*a.b+.45*plate.g-.39*a.g);
    let tone = (.29+1.71*sunfleck)*(.36+.87*gap);
    return PlantTissue(c*tone*vec3f(.84+.31*sunfleck,1.,1.06-.12*gap),false,plantUV,.91);
  }`);
  }
  return code;
}
