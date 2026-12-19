// Metres, same axes as the viewer. Sparse sea-level contours from islandHeight,
// with the river outlet and cave apron from watershed and cave-site. The two
// detached cays have their own contours. The per-frame query needs no terrain
// readback, audio nodes, scene names or knowledge of the flight timeline.
const coast = [
  [-360,-100,-355,-160,-340,-206,-300,-253,-260,-296,-240,-314,-195,-312,
   -140,-306,-100,-284,-80,-272,-40,-274,0,-281,40,-281,80,-298,100,-328,
   140,-350,180,-345,200,-341,220,-308,238,-240,240,-210,280,-149,300,-118,
   320,-50,329,0,316,40,326,80,318,140,315,200,300,254,280,280,240,299,
   220,310,200,327,180,314,160,308,140,272,126,220,126,195,120,172,
   100,161,80,148,60,140,47,131,40,133,30,138,20,136,10,133,0,130,-10,135,
   -20,136,-30,135,-40,139,-60,141,-70,144,-80,153,-90,162,-104,184,
   -110,220,-120,241,-140,251,-180,269,-220,280,-240,283,-260,275,-280,263,
   -300,240,-320,196,-340,163,-355,120,-357,20,-363,-40],
  [333,140,360,125,380,152,407,180,400,200,380,240,360,252,335,220,317,180],
  [-180,309,-160,294,-140,294,-120,305,-94,320,-90,340,-120,346,-160,341]
];

// Channel centre XYZ from the stepped headwaters, 16.25 m lip, plunge pool
// and riverCenter with the downstream 54 m eastward bend. The free-falling
// curtain is a separate emitter between the two reaches.
const reaches = [
  [-2,60,-122,-5,59,-115,-3,59,-107,-3,54,-100,-2,47,-92,-9,47,-80,
   -11,47,-70,-12,42,-65,-9,39,-61,-5,39,-55,1,39,-45,5,39,-40,5,31,-34,
   6,30,-29,5,27,-23,-1,27,-16,1,20,-12,1,20,-8,0,16,-5,0,16,0],
  [0,0,12,0,0,20,3,0,24,8,0,31,9,0,38,7,0,45,3,0,52,-1,0,59,-3,0,66,
   0,0,73,8,0,80,19,0,87,29,0,94,36,0,101,41,0,108,43,0,115,47,0,131]
];

function ramp(a,b,v){
  const t=Math.min(1,Math.max(0,(v-a)/(b-a)));
  return t*t*(3-2*t);
}

// Treat each reach as a line source. Use the nearest point for attenuation,
// but a weighted field for azimuth so it never flips between opposing banks.
// Coast contours also supply a signed distance for the land/ocean crossfade.
function lineField(out,lines,stride,x,y,z,fx,fz){
  let nearest=Infinity,pan=0,sum=0,inside=false;
  const shore=stride===2,spread=shore?19:8;
  for(let k=0;k<lines.length;k++){
    const p=lines[k];
    for(let i=shore?0:stride;i<p.length;i+=stride){
      const j=i?i-stride:p.length-stride;
      const a=p[j]-x,b=shore?-y:p[j+1]-y,c=p[j+stride-1]-z;
      const u=p[i]-p[j],v=shore?0:p[i+1]-p[j+1],w=p[i+stride-1]-p[j+stride-1];
      if(shore&&(c>0)!==(p[i+1]>z)&&a>c*u/w)inside=!inside;
      const len=u*u+v*v+w*w;
      const t=Math.min(1,Math.max(0,-(a*u+b*v+c*w)/len));
      const dx=a+t*u,dy=b+t*v,dz=c+t*w;
      const d2=dx*dx+dy*dy+dz*dz;
      nearest=Math.min(nearest,shore?dx*dx+dz*dz:d2);
      const q=d2+spread*spread;
      const weight=Math.sqrt(len)/(q*q);
      pan+=weight*(dz*fx-dx*fz)/Math.sqrt(q);
      sum+=weight;
    }
  }
  if(shore)out.surfPan=.65*pan/sum;
  else out.riverPan=.69*pan/sum;
  return Math.sqrt(nearest)*(inside?-1:1);
}

function pointPan(dx,dz,fx,fz){
  return .76*(dz*fx-dx*fz)/Math.sqrt(dx*dx+dz*dz+36);
}

// Mutate the caller's reusable control frame. Positive pan means camera right.
// Submersion, vehicle noise and playback smoothing belong to the main mixer.
export function landscape(out,x,y,z,fx,fy,fz){
  const scale=1/Math.max(1,Math.sqrt(fx*fx+fy*fy+fz*fz));
  fx*=scale;fz*=scale;
  const shore=lineField(out,coast,2,x,y,z,fx,fz);
  const channel=lineField(out,reaches,3,x,y,z,fx,fz);
  const water=Math.max(0,y);
  const sea=ramp(-55,6,shore);
  const strand=Math.sqrt(shore*shore+water*water);
  const overhead=ramp(12,112,water);
  // In the western grotto, shield the listener behind the mouth and emerge
  // again through the skylight. The little waterfall lands at (-130,190).
  const throat=ramp(-90,-110,x)*ramp(-153,-135,x)*ramp(23,8,Math.abs(z-186));
  const cave=throat*ramp(27,10,water);
  const open=1-cave;
  const wall=Math.hypot(x,z-2,Math.max(0,y-16.25));
  const main=ramp(86,4,wall)/(1+wall*.019);
  const drip=Math.hypot(x+130,z-190,Math.max(0,y-16));
  const spring=.59*ramp(35,5,drip)*ramp(0,.5,throat);
  out.cave=cave;
  out.falls=main+spring;
  out.fallsPan=pointPan(-x,2-z,fx,fz)*ramp(88,55,wall)
    +pointPan(-130-x,190-z,fx,fz)*ramp(39,26,drip);
  out.river=ramp(44,3,channel)/(1+.032*channel);

  // Surf remains audible beyond the shore break. The windward reef east of
  // the caldera is far from dry land but carries the strongest whitewater.
  // heroRock in terrain.js sits on the 2.5 m isobath at a bearing of -15°.
  const rockX=364.15-x,rockZ=-97.57-z;
  const reef=ramp(80,18,Math.hypot(rockX,rockZ));
  out.surfPan+=.82*reef*(pointPan(rockX,rockZ,fx,fz)-out.surfPan);
  const breakers=Math.max(reef,ramp(-6,30,shore)*ramp(116,49,shore));
  const low=ramp(72,2,water);
  const coastal=sea*open;
  const edge=ramp(76,5,strand);
  out.surf=coastal*(.09+.18*low+.38*low*breakers+.29*edge+.14*reef*low*(1-edge));
  const cliff=ramp(54,17,Math.hypot(x+104,z-186));
  out.swash=open*ramp(21,1,strand)*ramp(14,1,water)*(1-.84*cliff);
  out.spray=open*sea*ramp(15,1,water)*(.12+.52*breakers+.24*ramp(18,1,strand))
    +.52*main*ramp(24,2,wall)+.16*spring;
  // Exposed headlands and the elevated spring carry forest sound higher
  // than the strand. In the valley the canopy increasingly screens wind.
  const inland=ramp(16,-24,shore);
  const canopy=inland*ramp(150,68,water)+(1-inland)*ramp(40,8,water);
  out.grove=open*ramp(33,-19,shore)*canopy*(.94-.31*main);
  out.wind=(.12+.18*sea+.43*overhead+.2*ramp(85,300,water))*(1-.92*cave);
  // Flight circles around the pier, west cliff and outer sandbar.
  const near=Math.hypot(x-5,z-158),west=Math.hypot(x+63,z-182);
  const outer=Math.hypot(x*.7,z-378);
  out.gull=open*ramp(70,13,water)*Math.max(ramp(96,25,near),.76*ramp(69,13,west),.7*ramp(85,19,outer));
  return out;
}
