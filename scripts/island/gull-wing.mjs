// Adult herring gull, in metres. The bill points down +X, the mantle is
// above +Y, and the mirrored half-spans extend along Z. Geometry is baked
// once. The shader animates both wings in the same body draw.
const {PI,sin,cos,min,max,hypot,sqrt,abs}=Math;
const clamp=x=>min(1,max(0,x));
const mix=(a,b,t)=>a+(b-a)*t;

// z, leading edge, trailing edge of the arm, section half-thickness.
// The radius sweeps forward from the elbow, then the hand sweeps back.
// Flight feathers extend the chord well beyond this load-bearing section.
const bones=[
  [.024,.095,-.095,.021],[.064,.089,-.088,.021],
  [.114,.074,-.079,.020],[.163,.066,-.071,.018],
  [.204,.070,-.062,.016],[.255,.087,-.053,.014],
  [.316,.116,-.039,.013],[.365,.135,-.026,.011],
  [.401,.141,-.012,.010],[.442,.132,-.004,.008],
  [.487,.112,.002,.006],[.534,.083,.007,.004],
  [.578,.049,.010,.0022],[.609,.018,.013,.001],
];
function chord(z){
  let i=1;
  while(i<bones.length-1&&z>bones[i][0])i++;
  const a=bones[i-1],b=bones[i],t=clamp((z-a[0])/(b[0]-a[0]));
  return [mix(a[1],b[1],t),mix(a[2],b[2],t),mix(a[3],b[3],t)];
}
function arch(x,z,side){
  const rise=.020+.056*sin(PI*z/.756);
  const twist=.089-.17*clamp((z-.37)*3.05);
  return rise+twist*x+side*.0031*sin(6.39*z)+.008*sin(2*PI*z/.79);
}
function thickness(t,h){
  return .0003+h*sqrt(max(0,4*t*(1-t)))*(1.18-.46*t);
}

// Root x,z and exposed tips x,z of P1 through P10. The second outermost
// primary is longest. P9 and P10 carry the large paired white mirrors.
const hands=[
  [-.015,.328,-.127,.423],[.006,.341,-.133,.452],
  [.022,.353,-.142,.486],[.038,.365,-.149,.522],
  [.054,.377,-.153,.565],[.070,.390,-.152,.611],
  [.087,.401,-.144,.657],[.103,.412,-.122,.696],
  [.115,.424,-.087,.714],[.124,.436,-.048,.703],
];

function cross(a,b,c,d){
  const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2];
  const i=d[0]-c[0],j=d[1]-c[1],k=d[2]-c[2];
  return [y*k-z*j,z*i-x*k,x*j-y*i];
}

export function buildGullWings(vertex,triangle){
  // Each vane is a closed volume. Duplicate the upper and lower skins
  // along the rim to preserve their opposing normals through the turn.
  function shell(mat,seed,nu,nv,sample){
    const faces=[];
    // Spend more of the existing rows near the rounded end of a
    // feather. Preserve physical distance along the shaft in the UVs.
    const along=j=>{
      const t=j/(nv-1);
      return mat===16?t:t*(2-t);
    };
    let reversed=false;
    for(const top of [1,-1]){
      const pts=[],idx=[];
      for(let j=0;j<nv;j++)for(let i=0;i<nu;i++)pts.push(sample(i/(nu-1),along(j),top));
      for(let j=0;j<nv;j++)for(let i=0;i<nu;i++){
        const k=j*nu+i;
        const n=cross(pts[i?k-1:k],pts[i===nu-1?k:k+1],
                      pts[j?k-nu:k],pts[j===nv-1?k:k+nu]);
        if(!i&&!j&&top===1)reversed=n[1]<0;
        const s=(n[1]<0?-top:top)/hypot(...n);
        idx.push(vertex(...pts[k],n[0]*s,n[1]*s,n[2]*s,mat,i/(nu-1),along(j),seed));
      }
      faces.push(idx);
    }
    const [a,b]=faces;
    function quad(i,j,k,l){
      if(reversed){triangle(i,k,j);triangle(i,l,k);}
      else{triangle(i,j,k);triangle(i,k,l);}
    }
    for(let j=0;j<nv;j++)for(let i=0;i<nu;i++){
      const k=j*nu+i;
      if(i&&j){
        quad(a[k-nu-1],a[k-nu],a[k],a[k-1]);
        quad(b[k-nu-1],b[k-1],b[k],b[k-nu]);
      }
      if(i&&j===0)quad(a[k],a[k-1],b[k-1],b[k]);
      if(i&&j===nv-1)quad(a[k-1],a[k],b[k],b[k-1]);
      if(j&&i===0)quad(a[k-nu],a[k],b[k],b[k-nu]);
      if(j&&i===nu-1)quad(a[k],a[k-nu],b[k-nu],b[k]);
    }
  }

  for(const side of [-1,1]){
    shell(16,.5,9,23,(u,v,top)=>{
      const z=mix(.024,.609,v),[front,rear,h]=chord(z);
      const t=.5-.5*cos(PI*u),x=mix(front,rear,t);
      return [x,arch(x,z,side)+top*thickness(t,h),side*z];
    });

    // Rachis-aligned UVs run across the vane (u) and root-to-tip (v).
    // A narrow leading vane and a broader overlapping trailing vane
    // become separate rounded tips just past the edge of the next quill.
    function feather(mat,seed,x0,z0,x1,z1,width,curve,layer,steps){
      const length=hypot(x1-x0,z1-z0);
      const dx=(z1-z0)/length,dz=(x0-x1)/length;
      const nick=.0017*sin(seed*53.8+side*2.1);
      const hand=mat===19, covert=mat===18||mat===20;
      // The inner remiges overlap almost all the way to their broad,
      // pale ends. Only the outer fingers separate distinctly in air.
      const outer=hand?clamp((seed-.3)*1.45):0;
      const wear=sin(34.3*seed+.63*side);
      const blunt=mix(covert ? .15 : .275,.086,outer)+.045*wear;
      const tipShape=mix(9.7,6.9,outer)+1.14*wear;
      shell(mat,seed,3,steps,(u,v,top)=>{
        const span=2*u-1;
        const tip=blunt+(1-blunt)*sqrt(max(0,1-v**tipShape));
        const breadth=(.63+.37*min(1,3*v))*tip;
        const offset=width*breadth*span*(1.-span*(hand ? .18 : .09));
        const x=mix(x0,x1,v)+4*curve*v*(1-v)+dx*offset;
        const z=mix(z0,z1,v)+nick*v*v+dz*offset;
        let y=arch(x,z,side)+layer+nick*v*v;
        if(covert){
          const [f,r,h]=chord(z);
          y+=thickness(clamp((f-x)/(f-r)),h)-(layer+.005)*(1-v)*(1-v);
        }
        const archRib=(1-span*span)*(.0018+.0014*(1-v));
        const shaft=.00023+.00091*(1-abs(span))*(1-v*v);
        return [x,y+archRib+shaft*top,side*z];
      });
    }

    for(const [i,[x,z,a,b]] of hands.entries()){
      const t=i/9;
      feather(19,t,x,z,a,b,.025-.004*t,.005+.035*t*t,.0018*t,10);
    }
    for(let i=0;i<14;i++){
      const t=i/13,z=.045+.278*t,[front,rear]=chord(z);
      const wear=cos(i*2.11+.33*side);
      const endZ=.053+.348*t+.0028*sin(i*1.76+.48*side);
      const back=-.161-.022*sin(PI*t)+.037*t*t+.0018*wear;
      feather(17,t,mix(front,rear,.36),z,back,endZ,.025+.0014*wear,-.002,.0015*(1-t),7);
    }
    // Greater coverts mask the quill roots. A second staggered row of
    // shorter, rounder feathers wraps the leading edge toward the wrist.
    for(let i=0;i<21;i++){
      const t=i/20,z=.041+.411*t,[front,rear]=chord(z);
      const sweep=clamp((z-.275)/.17);
      feather(18,t,mix(front,rear,.23),z,rear-.022-.009*sweep,
        z+.012+.053*sweep,.019,.002,.0017,6);
    }
    for(let i=0;i<15;i++){
      const t=i/14,z=.041+.399*t,[front,rear]=chord(z);
      feather(18,t,mix(front,rear,.043),z,mix(front,rear,.63),z+.016,
        .0195,.001,.0038,5);
    }
    // The alula lies folded against the outer front edge in free flight.
    for(let i=0;i<3;i++)feather(20,i/2,.134-.009*i,.382,.104-.015*i,.469+.012*i,
      .011,.009,.0037+i*.0008,6);
  }
}

// Joint rotations preserve bone lengths. Start at the wrist and carry
// its result through the elbow to the shoulder. In a glide only slight
// torsion remains at the outer primaries. Keep the root inside the mantle.
export const gullWingWGSL=/* wgsl */`
fn gullRotate(v:vec2f,c:f32,s:f32)->vec2f{
  return vec2f(c*v.x+s*v.y,c*v.y-s*v.x);
}
fn bendGullWing(p:vec3f,n:vec3f,phase:f32,power:f32,bank:f32)->mat2x3f{
  let side=sign(p.z);
  let z=abs(p.z);
  let wing=smoothstep(.039,.087,z);
  let hand=smoothstep(.355,.477,z);
  let stroke=sin(phase);
  let velocity=cos(phase);
  let trim=clamp(bank,-.87,.87)*side;
  let a=wing*power*(.59*stroke+.095);
  let b=smoothstep(.154,.248,z)*power*(.092*stroke-.18*velocity);
  let c=hand*(power*(-.23*stroke-.39*velocity-.09)-.094*trim+.027*sin(.47*phase+side));
  let twist=wing*(power*(.063+.22*hand)*velocity+.074*hand*trim);
  let angles=vec4f(a,b,c,twist);
  let cs=cos(angles);
  let sn=sin(angles);
  let axis=vec2f(.026+.044*hand,.073);
  let section=axis+gullRotate(p.xy-axis,cs.w,sn.w);
  let normal=gullRotate(n.xy,cs.w,sn.w);
  let wrist=vec2f(.075,.40);
  let elbow=vec2f(.067,.193);
  let shoulder=vec2f(.032,.047);
  let fore=wrist+gullRotate(vec2f(section.y,z)-wrist,cs.z,sn.z);
  let upper=elbow+gullRotate(fore-elbow,cs.y,sn.y);
  let end=shoulder+gullRotate(upper-shoulder,cs.x,sn.x);
  let foreN=gullRotate(vec2f(normal.y,n.z*side),cs.z,sn.z);
  let upperN=gullRotate(foreN,cs.y,sn.y);
  let endN=gullRotate(upperN,cs.x,sn.x);
  return mat2x3f(vec3f(section.x,end.x,end.y*side),vec3f(normal.x,endN.x,endN.y*side));
}`;
