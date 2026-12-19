// Shared frame for the cut in the western headland, both GPU cameras
// and the workers that bake the coast. +Z enters the cliff from the sea.
export const west=-104,north=186;
// Water is visible from much farther offshore than spray or drips.
// Share the outside limits between pipeline selection and the optical
// falloff so the ocean and cave shaders agree at the switch.
export const inletWater={back:west-77,sea:west+99,side:54};
export function world([x,y,z]){
  return [west-z,y,north+x].map(v=>+v.toFixed(5));
}

// Leave the millimetre lattice intact for every interior position.
// A wider step beyond the outer buttresses lets the sea stacks and
// their skirts share this mesh, including shadow and reflection passes.
export function storeAxis(v,k){
  if(k===0&&Math.abs(v)>24)return Math.sign(v)*(24+.25*(Math.abs(v)-24));
  if(k===2&&v< -8)return -8+.25*(v+8);
  return v;
}
export function expandAxis(v,k){
  if(k===0&&Math.abs(v)>24)return Math.sign(v)*(24+4*(Math.abs(v)-24));
  if(k===2&&v< -8)return -8+4*(v+8);
  return v;
}
export const cavePositionWGSL=`
fn rockPosition(p:vec3u)->vec3f{
  let q=vec3f(p)/1024.-vec3f(32.,24.,12.);
  return q+vec3f(3.*sign(q.x)*max(0.,abs(q.x)-24.),0.,3.*min(0.,q.z+8.));
}`;

// Expand the original volcanic field in metres, keeping the same number
// of joints. Transform shading normals by inverse transpose before baking.
// Carry the weathered outer flows down into the sloping shore. Keep
// the throat and vaulted chamber fixed. Two unequal flanks, intersected
// by dipping lines of joint failure, taper into the higher ground.
function buttress(x,y,z){
  const side=x<0?-1:1;
  const u=Math.abs(x);
  // The collapse vent and its daylight corridor are already hollowed
  // in the solid. Keep the original position basis through their rims.
  if(z>=5.5&&u<=9)return [x,y,z];
  const t=Math.max(0,Math.min(1,(z+2.1)*.137,(21.7-z)*.154));
  const a=Math.max(0,u-9.16);
  const seam=Math.sin(.41*z+.16*y+side*.74)+.38*Math.sin(.96*z-.28*y);
  const uplift=Math.min(1,Math.max(0,(y+2)*.15));
  const flank=a*t*(.52+.134*side+.14*seam);
  const brow=Math.min(1,a*.32)*t*uplift;
  const joint=1.4*Math.sin(.69*z+.5*side)+.64*Math.sin(1.83*z-.23*y);
  // The plateau dips towards the ocean instead of following the arch.
  // Bend down the wave-cut lip and recess it under the overburden.
  // The broad ridge behind it runs across both shoulders and drops
  // into the collapsed skylight. Leave the vault and spring in place.
  const s=(lo,hi,v)=>{
    const q=Math.max(0,Math.min(1,(v-lo)/(hi-lo)));
    return q*q*(3-2*q);
  };
  const shelf=s(-3.1,2.7,z-.12*x+.31*Math.sin(.32*x));
  const ridge=shelf*(1-s(9.2,13.46,z));
  const rise=s(9.87,12.52,y);
  const rock=Math.max(.21,1.91+.36*x+.43*Math.sin(.31*x+.14*z)+.21*Math.cos(.49*z+.21*x));
  // Subdue the relief of the upper lava flow. Stretching individual
  // roof facets into a ridge would leave pinnacles above the skylight.
  const crown=ridge*rise*(rock-.74*(y-12.35));
  const entry=(1-s(1.,6.34,z))*(1-s(6.8,13.8,u));
  const cutback=entry*s(2.1,8.9,y)*(.17-.049*x+.14*Math.sin(.47*x));
  // Undercut one side of the throat. Keep the other wider at the base
  // so horizontal cleavage doesn't mirror itself across the channel.
  const lip=entry*s(1.7,5.5,u)*(1-s(4.8,10.4,y));
  const riseOfBed=side>0?-.29*y+.24:.12-.23*y;
  const scallop=lip*(riseOfBed+.33*Math.sin(.89*y-.52*z+.33*x));
  // The steepest cleavage continues up through the lintel. It is
  // narrower and offset from the submerged slot at the foot.
  const slot=entry*s(2.44,6.92,y)*(1-s(8.43,12.82,y));
  const vault=slot*Math.max(0,2.89-.76*Math.abs(x+.89-.15*y));
  const top=y-cutback+vault+crown+brow*(.41+.58*joint+.09*a)+.31*lip*Math.sin(1.26*x+.41*y);
  // Run diagonal tension cracks through the ridge above the entrance.
  // A small spall off one side of each fracture leaves an asymmetric
  // step in the lip. Work above the soffit and fade before the skylight.
  const rim=s(8.42,14.2,top)*(1-s(5.1,9.7,u))*(1-s(7.3,11.74,z));
  const cut=x+.36*z+.21*Math.sin(1.47*z);
  const shear=x-.31*z+.17*Math.sin(1.15*x);
  const opening=Math.max(0,1.53-1.62*Math.abs(cut+1.39),
    .96-1.33*Math.abs(shear+6.21),1.07-1.51*Math.abs(shear-1.73));
  const worn=.28*Math.sin(.91*x+.38*z)+.19*Math.sin(2.52*cut+.51*z)
    -.44*s(-1.45,-.95,cut)-opening;
  const deform=1-s(1.05,5.5,z)*(1-s(9,13.8,u));
  return [x+deform*(side*(flank+.215*a*t*(1-uplift)+scallop)-.37*slot),
    y+deform*(top+rim*worn-y),
    z+deform*(-.53*flank-.17*brow*joint+1.41*entry+.31*rim*opening)];
}
export function headlandScale(emit,extend=false){
  return (x,y,z,nx,ny,nz,ao,kind)=>{
    if(extend&&z<22){
      const q=buttress(x,y,z),d=.002;
      const u=buttress(x+d,y,z),v=buttress(x,y+d,z),w=buttress(x,y,z+d);
      for(let i=0;i<3;i++){u[i]-=q[i];v[i]-=q[i];w[i]-=q[i];}
      function component(j,k){
        return nx*(v[j]*w[k]-v[k]*w[j])+ny*(w[j]*u[k]-w[k]*u[j])+nz*(u[j]*v[k]-u[k]*v[j]);
      }
      [x,y,z]=q;
      [nx,ny,nz]=[component(1,2),component(2,0),component(0,1)];
    }
    const a=nx/1.24,b=ny/1.34,c=nz/1.4,m=1/Math.hypot(a,b,c);
    emit(x*1.24,y*1.34,z*1.4,a*m,b*m,c*m,ao,kind);
  };
}

// One continuous level field for the terrain, wave travel map and camera
// support. The lower bench sits inside the basalt shell, below its floor.
// Graded shoulders overlap both flanks and rise into the existing ridge.
// Emitted verbatim, with the global frame translated by the build stage.
export function inletHeight(across,depth,h){
  if(depth< -76||depth>77||Math.abs(across)>63)return h;
  const s=(a,b,x)=>{
    const q=Math.max(0,Math.min(1,(x-a)/(b-a)));
    return q*q*(3-2*q);
  };
  const offset=across+1.06*Math.sin(.28*depth+.09*across);
  const flank=Math.abs(offset);
  const behind=depth+.14*across;
  const spur=s(-21,23,across);
  // The old eleven-metre ramp formed a submerged lip. At grazing angles
  // its crest hid the channel floor and drew a straight line across the
  // bay. Carry the channel out over the sandy shelf, tapering it away
  // before dry ground and keeping the original cliff and beach heights.
  const sweep=4.6*Math.sin(.13*across)+2.4*Math.sin(.35*across+.7);
  const shelf=s(-74+sweep,-20,depth)*(1-s(19,49,flank))*(1-s(-.72,-.05,h));
  const apron=s(-29,-18,depth);
  const coast=(apron+(1-apron)*shelf)*(1-s(48,77,depth))*(1-s(42,63,flank));
  const pitch=.21*depth+.38*across;
  const joint=1.08*Math.sin(pitch)+.74*Math.sin(.68*depth-.31*across);
  const cleft=Math.abs(Math.sin(.37*depth-.181*across+.5*joint));
  const bed=Math.sin(.74*depth+.29*across+.59*joint);
  const folded=1.48*joint+.94*bed+.66*Math.sin(.75*across+.54*depth)-1.46*(1-s(.1,.75,cleft));
  // A sloping sequence of ledges rises inland. One shoulder runs on
  // into the forest, the other descends through wave-eroded benches.
  const crest=s(5,48,depth-.12*across);
  const roll=2.4*Math.sin(.128*across+.19*depth)+1.33*Math.cos(.27*across-.08*depth);
  const high=12.94+14.3*spur+3.7*s(25,39,across)
    +(12.2-12.9*spur)*crest+.34*folded+.49*roll;
  // The north spur has a forested cap. A lower, broken platform on
  // the opposite side descends below the swash. Pull the sandy base
  // down to the submerged sill in front of both faces.
  const shoulder=1-s(29,48,flank+2.8*joint)*(1-crest)*(.33+ .49*(1-spur));
  const toe=-5.4-6.34*spur+1.36*Math.sin(.29*across)+1.14*joint+4.7*s(38,51,flank);
  // Set the coarse terrain back inside the steep overhang. Otherwise
  // an interpolated triangle of dry sand can reach through at the toe.
  const notch=s(9,14,across)*(1-s(17.5,23,across));
  const limit=Math.max(toe,-11.83+3.18*notch);
  const front=s(limit,Math.max(limit+7.4,toe+14.5-6.2*spur),depth);
  const waterbed=-3.73+(.036+.224*s(-22,-9,depth))*joint;
  const recede=s(39,50,across)*(1-s(-1,31,depth));
  const terrace=high*shoulder*(1-.94*recede);
  const seam=front*(1-front)*4;
  const cliff=waterbed+front*(terrace-waterbed)+.6*seam*folded;
  const natural=h+coast*(Math.max(h*crest+(1-crest)*waterbed,cliff)-h);
  const back=s(40,50,behind);
  // Keep the bank behind the amber side passage. The heightfield uses
  // broad triangles, so leave a margin wider than the interpolation cell.
  const alcove=s(18,28,depth)*(1.-s(41,46,depth))*s(2,10,-across);
  const recess=1-s(1,8,depth);
  const banks=s(12.64-3.08*recess+6.6*alcove,20.28-2.5*recess+7.2*alcove,flank);
  const channel=s(-29,-9,depth)*(1-banks)*(1-back);
  return natural+channel*(Math.min(natural,-3.87+.17*joint)-natural);
}

// Deterministically anchor palms and understory to the finished coastal
// triangles. Keep the original random streams for the beach and jungle.
export function headlandGroves(groves,heightAt,west,north,roof=[]){
  let seed=937;
  const r=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  // Groups of wind-pruned trees on the high western shelf, with broken
  // patches of low growth on the exposed side. The trunk reaches through
  // the local triangulation, even when the foot lies across a step.
  const trees=[];
  function plant(u,d,size,kind){
    if(Math.abs(u)<17.15)return;
    const x=west-d,z=north+u;
    const base=heightAt(x,z);
    if(base<2.5||base>45)return;
    const w=kind===2?.47:.21*size;
    const foot=Math.min(base,heightAt(x+w,z),heightAt(x-w,z),heightAt(x,z+w),heightAt(x,z-w));
    const step=base-foot;
    if(foot<1.8||step>(kind===2?.42:kind===1?.71:.82*size))return;
    const yaw=r()*6.283;
    if(kind===2){
      if(groves.palms.some(p=>(p.x-x)**2+(p.z-z)**2<17))return;
      groves.palms.push({x,y:foot-.07,z,yaw,size,height:size*(.81+.38*r())});
    }else if(kind===1){
      if(trees.some(p=>(p.x-x)**2+(p.z-z)**2<.89*(size+p.size)**2))return;
      const p={x,y:foot-.16,z,yaw,size,height:size*(.77+.48*r()),canopy:true};
      trees.push(p);
      groves.scrub.push(p);
    }else{
      const upland=r()<.76;
      groves.scrub.push({x,y:base-.24*size-.35*step,z,yaw,size,
        height:size*(.47+.58*r()),upland,bracken:!upland&&r()>.38});
    }
  }
  for(const side of [1,-1]){
    const lush=side>0;
    for(let k=0;k<(lush?52:13);k++){
      const u=side*(19+25*r());
      const d=(lush?-2:1)+20*r();
      plant(u,d,(lush?.65:.49)+.41*r(),2);
    }
    for(let k=0;k<(lush?152:36);k++){
      const u=side*(18+29*r()),d=(lush?-3:-1)+21*r()**1.48;
      plant(u,d,(lush?1.06:.71)+1.24*r(),1);
    }
    // Several sizes of overlapping understory. Colonies can reach the
    // edge of the shelf while the taller stems stay back from the lip.
    for(let k=0;k<(lush?100:43);k++){
      const u=side*(17.4+32*r()),d=-3.8+25*r()**1.86;
      const size=.56+1.31*r();
      for(let j=0;j<4;j++){
        const a=j*2.4+r(),rad=r()*2.41;
        plant(u+rad*Math.sin(a),d+rad*Math.cos(a),size*(.53+.61*r()),0);
      }
    }
  }
  // The gallery ceiling is a separate overhanging surface, far above
  // heightAt. These centimetre anchors come from its actual rock field.
  for(let j=0;j<roof.length;j+=5){
    const x=west-roof[j+2]*.01,z=north+roof[j]*.01;
    const y=roof[j+1]*.01,kind=roof[j+3],size=roof[j+4]*.01;
    if(heightAt(x,z)>y+.32)continue;
    const yaw=r()*6.283;
    if(kind===2){
      groves.palms.push({x,y:y-.14,z,yaw,size,height:size*(.86+.23*r())});
    }else{
      groves.scrub.push({x,y:y-.14-.13*size,z,yaw,size,height:size*(.68+.49*r()),
        canopy:kind===1,upland:kind===0,bracken:kind===3});
    }
  }
}
