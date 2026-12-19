// Independent soaring circuits in the open water off the eastern
// landing, strand, west cliffs, outer breakers and offshore sandbar.
// Midpoint XYZ, horizontal radii, signed angular rate, phase and speed
// bias, climb, flap cycle length and origin, wingbeat Hz, body scale.
const flights = [
  [24.02,8.13,161.03, 17.2,11.1, .386,Math.PI-.386*1.7,.96, .58,5.18,2.995,2.72,1.00],
  [-17,5.74,150, 19,11.4, -.425,3.85,.23, .58,4.78,.16,2.91,.94],
  [-5,12.25,158, 24,15.5, .372,-1.83,.21, .93,6.21,-1.18,2.63,1.02],
  [35,5.40,147, 9,8, .657,-1.68,.27, .25,4.31,2.13,2.93,.98],
  [-63,10.15,182, 18,13, -.438,1.34,.37, .72,6.03,3.81,2.74,1.01],
  [55,7.12,196, 15.2,20.4, .471,-1.18,.25, .74,5.32,.43,2.64,.96],
  [3,6.53,363, 32,14, .349,-2.6,.25, .71,5.51,1.74,2.63,1.02],
  [-54,9.22,372, 21,14, -.415,1.08,.20, .87,5.14,-.83,2.83,.97],
  [56,10.14,405, 14.8,18, .468,2.18,.22, .93,5.77,3.46,2.77,.94],
];
export const gullCount=flights.length;

// Records are position/scale, forward/phase, up/power and lateral/bank.
// X is beak-first. Positive roll dips the +Z wing into a turn. Closed
// forms keep bank and gait continuous even over a long frame or seek.
export function writeGulls(time,out){
  const tau=2*Math.PI;
  for(let i=0;i<gullCount;i++){
    const p=flights[i],k=i*16;
    // Near the landing a gull can hang almost stationary over the
    // updraft, then gather ground speed as it turns downwind.
    const t=p[5]*time+p[6];
    const a=t+p[7]*Math.sin(t);
    const rate=p[5]*(1+p[7]*Math.cos(t));
    const s=Math.sin(a),c=Math.cos(a);
    const vx=p[3]*c*rate,vz=-p[4]*s*rate;
    const speed=Math.sqrt(vx*vx+vz*vz);
    const cycle=tau*(time-p[10])/p[9];
    const breath=Math.sin(cycle),effort=Math.cos(cycle);
    const u=Math.min(1,Math.max(0,(effort-.32)*1.82));
    const power=u*u*(3-2*u);
    // A small gain in altitude during each burst is given up while
    // gliding. Differentiate the same height for the actual pitch.
    const lift=a+1.31*i;
    const climb=.093*(1-.91*p[7]**6);
    const y=p[1]+p[8]*Math.sin(lift)+climb*(breath+1);
    const vy=p[8]*rate*Math.cos(lift)+climb*effort*tau/p[9];
    const length=Math.sqrt(speed*speed+vy*vy);
    const flatX=vx/speed,flatZ=vz/speed;
    const fy=vy/length,upY=speed/length;
    // Centripetal acceleration projected on the horizontal right
    // vector, divided by g. A little tip trim in gusts survives a glide.
    const turn=-p[3]*p[4]*rate*rate*rate/speed;
    const bank=Math.atan(turn/9.81)+.026*Math.sin(1.62*time+3.47*i);
    const roll=Math.sin(bank),level=Math.cos(bank);
    out[k]=p[0]+p[3]*s;
    out[k+1]=y;
    out[k+2]=p[2]+p[4]*c;
    out[k+3]=p[12];
    out[k+4]=vx/length;
    out[k+5]=fy;
    out[k+6]=vz/length;
    out[k+7]=tau*(p[11]*time+.196+i*.391)+.17*breath;
    out[k+8]=-flatX*fy*level-flatZ*roll;
    out[k+9]=upY*level;
    out[k+10]=-flatZ*fy*level+flatX*roll;
    out[k+11]=power;
    out[k+12]=-flatZ*level+flatX*fy*roll;
    out[k+13]=-upY*roll;
    out[k+14]=flatX*level+flatZ*fy*roll;
    out[k+15]=bank;
  }
  return out;
}
