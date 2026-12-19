// The rock and water shaders share one daylight volume, in cave metres.
export const shaftWGSL=/* wgsl */`
const cenoteTop=vec3f(.806,15.812,19.74);
const cenoteRadius=vec2f(9.362,9.73);
// Intersect the camera segment with four sun-parallel light shafts at
// once. Clipping both roots keeps the volume in front of the wall and
// above the water while looking down from the tree canopy or across it.
fn litColumns(o:vec2f,d:vec2f,inv:f32,lo:f32,hi:f32,y:f32,dy:f32,wind:f32,
              x:vec4f,z:vec4f,r:vec4f)->vec4f{
  let a=o.x-x;
  let b=o.y-z;
  let mid=-(a*d.x+b*d.y)*inv;
  let px=a+d.x*mid;
  let pz=b+d.y*mid;
  let edge=vec4f(1.)-(px*px+pz*pz)/(r*r);
  let width=r*sqrt(max(edge,vec4f(0.))*inv);
  let start=clamp(mid-width,vec4f(lo),vec4f(hi));
  let stop=clamp(mid+width,vec4f(lo),vec4f(hi));
  let chord=stop-start;
  let at=.5*(start+stop);
  let sx=a+d.x*at;
  let sz=b+d.y*at;
  // Integrate a radial penumbra over this clipped interval. Its second
  // moment is the square at the midpoint plus the interval variance.
  // This also covers a view straight up the sun ray, with d near zero.
  let moment=sx*sx+sz*sz+chord*chord*(dot(d,d)/12.);
  let penumbra=max(vec4f(0.),1.-moment/(r*r));
  // Vary the canopy transmission across the projected aperture in
  // metres. The two leaf scales drift together as the breeze shifts.
  let fringe=sin(6.7*sx+3.8*sz+x+wind);
  let leaves=sin(17.3*sx-9.5*sz+2.7*fringe+1.4*wind);
  let dapple=.72+.23*fringe+.17*leaves;
  let fade=.37+.63*smoothstep(vec4f(.3),vec4f(15.),y+dy*at);
  return chord*penumbra*dapple*fade;
}
fn shaftLight(p:vec3f,eye:vec3f,sunLocal:vec3f,sunRGB:vec3f)->vec3f{
  let ray=eye-p;
  if(sunLocal.y<=.06||max(eye.y,p.y)<=0.||min(p.y,eye.y)>=cenoteTop.y){return vec3f(0.);}
  let inverse=select(-1.,1.,ray.y>=0.)/max(.000001,abs(ray.y));
  let roof=(cenoteTop.y-p.y)*inverse;
  let pool=-p.y*inverse;
  let lo=max(0.,min(roof,pool));
  let hi=min(1.,max(roof,pool));
  if(hi<=lo){return vec3f(0.);}
  let slope=sunLocal.xz/sunLocal.y;
  let origin=p.xz-cenoteTop.xz+slope*(cenoteTop.y-p.y);
  let d=ray.xz-slope*ray.y;
  let inv=1./max(.000001,dot(d,d));
  let q=origin+d*clamp(-dot(origin,d)*inv,lo,hi);
  if(dot(q,q)>cenoteRadius.y*cenoteRadius.y){return vec3f(0.);}
  // Sky fills the opening. Smaller gaps between foliage near opposite
  // edges admit unscattered sunlight in irregular groups. Their apparent
  // overlap changes with viewpoint, unlike a screen-space light streak.
  let t=u_w.camPosTime.w;
  let wind=.35*sin(.89*t)+.14*sin(1.73*t);
  let openings=litColumns(origin,d,inv,lo,hi,p.y,ray.y,wind,
    vec4f(.0,-4.26,-3.01,3.89),vec4f(.0,-3.56,-3.72,2.86),
    vec4f(cenoteRadius.x,1.92,.58,2.33));
  let gaps=litColumns(origin,d,inv,lo,hi,p.y,ray.y,wind,
    vec4f(-5.94,-3.52,2.14,5.76),vec4f(-2.12,-4.28,2.32,3.13),
    vec4f(.51,1.06,.93,.74));
  let density=dot(openings,vec4f(.00048,.0028,.0092,.0024))
             +dot(gaps,vec4f(.0076,.0037,.0048,.0056));
  let dist=length(ray);
  let fwd=max(0.,-dot(ray,sunLocal)/max(.001,dist));
  // Preserve the narrow sunbeams while limiting backlit veiling glare
  // across the wet rock and the two falls on the turn inside the pool.
  let phase=.59+.84*fwd*fwd;
  return sunRGB*vec3f(.73,.95,1.)*(density*dist*phase*smoothstep(.06,.38,sunLocal.y));
}
`;
