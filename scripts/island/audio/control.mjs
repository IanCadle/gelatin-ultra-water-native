// Camera, sea query and boat telemetry are the only inputs. Manual flight,
// named cameras and the continuous route use the same acoustic field.
import {landscape} from './landscape.mjs';
const unit=x=>Math.max(0,Math.min(1,x));
export function soundField(){
  const p=new Float32Array(51),g={};
  p.fill(1,30,45);
  let px,py,pz,last=-1,lastBoat=-1,wet=false,velocity=0,cool=0,impact=0;
  function sample(time,eye,forward,submerged,height,boat,playing=true){
    const x=eye[0],y=eye[1],z=eye[2],fx=forward[0],fz=forward[2];
    const dt=time-last;
    const distance=Math.hypot(x-px,y-py,z-pz);
    const reset=last<0||dt<0||dt>.6||distance>Math.max(5,dt*240);
    if(reset){
      p[50]++;impact=velocity=cool=0;lastBoat=-1;
    }else if(dt>0){
      velocity+=(Math.min(60,distance/dt)-velocity)*(-Math.expm1(-dt*5));
      cool=Math.max(0,cool-dt);
      impact*=Math.exp(-dt*1.35);
      if(wet!==submerged&&cool<=0){
        p[submerged?46:47]++;
        impact=1;cool=.38;
      }
    }
    last=time;px=x;py=y;pz=z;wet=submerged;
    landscape(g,x,y,z,fx,forward[1],fz);
    const air=wet?.044:1,travel=unit(velocity/30);
    const d=Math.max(0,height-y),near=unit(1-Math.abs(y-height)/2.7);
    p[0]=air*(.37*g.wind+.125*travel*(1-g.cave));
    p[1]=air*g.surf*.68;
    p[2]=air*g.swash*.56;
    p[3]=air*g.spray*(.19+.13*near);
    p[4]=air*g.falls*1.02;
    p[5]=air*g.river*.71;
    p[6]=air*g.cave*.63;
    p[7]=wet?0:g.grove*(.34-.17*g.swash);
    p[8]=wet?0:g.gull*.195;
    p[16]=g.surfPan*.73;p[17]=g.surfPan;p[19]=g.fallsPan;p[20]=g.riverPan;
    p[9]=p[10]=p[24]=p[25]=0;p[39]=1;
    if(boat){
      const b=boat.body.pos,dx=b[0]-x,dz=b[2]-z;
      const range=Math.hypot(dx,b[1]-y,dz);
      const shift=lastBoat>=0&&dt>0?Math.min(25,Math.max(-25,(range-lastBoat)/dt)):0;
      lastBoat=range;
      const power=unit(boat.throttle||0),contact=unit(boat.contact??1);
      const flow=unit((boat.waterSpeed||0)/12);
      const audible=air*(1-g.cave*.9)*10/Math.hypot(10,range)*unit((148-range)/75);
      p[9]=audible*(.20+.75*power+.06*flow);
      p[10]=audible*flow*(.22+.51*contact);
      p[24]=.82*(fx*dz-fz*dx)/Math.hypot(4,dx,dz);
      p[25]=p[24]*.72;
      p[39]=(.36+.47*power+.53*unit((boat.speed||0)/14.8)+.1*power*(1-contact))*343/(343+shift);
    }else lastBoat=-1;
    p[11]=wet?.59+.07*unit(d/5):0;
    p[12]=wet?.079+.055*near+.10*impact+.03*travel:0;
    p[13]=.50;p[14]=.35;p[45]=wet?1:0;
    p[48]=time;p[49]=playing?1:0;
    return p;
  }
  return {sample};
}
