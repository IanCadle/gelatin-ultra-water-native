// Shared geometry. Form actual split silhouettes through all passes,
// including the low detail trees used by the shadows and the water mirror.
function replace(code, from, to) {
  if (code.split(from).length !== 2) throw new Error('Check photo grove hook: ' + from);
  return code.replace(from, () => to);
}

// A shared centre line carries narrow pinnae in alternating groups. Keep a
// few larger split leaflets among them so each crown has a broken profile.
// All points follow the same rachis arc in both mesh resolutions.
function palmBlade(geo, blade, detailed, origin, age, dx, dz, size, lift, curl, twist, sweep, folded, width, green) {
  // Spend three triangles on a fork every five intervals. The folded new
  // spears have fewer visible leaflets than the longer, older fronds.
  const count = detailed ? 30 - 5 * Math.round(2 * folded) : 8;
  const phase = 8.2 * age + 3.7 * dx;
  const fall = .18 + age * .71;
  const yellow = Math.max(0, age - .59);
  const bone = [green[0] * 1.27, green[1] * 1.04, green[2] * .74];
  const widthScale = width * ((detailed ? .946 : 1.01) + .09 * dz + .13 * age);
  const downturn = .5 - age * .19;
  function joint(t, side, sag, light, tip) {
    const fold = folded * (1 - .36 * t);
    const bow = Math.sin(t * Math.PI);
    const cross = side + sweep * t * t + .19 * bow * dz;
    const roll = twist * t + .17 * Math.sin(5 * t + phase);
    const height = 11.14 - age * .43 + lift * t - curl * t * t
      - age * t ** 4 * .51 + side * roll + .37 * fold * Math.abs(side) - sag;
    const sy = Math.sign(side) * (.53 + .8 * fall - .93 * fold) - roll;
    const slope = (2 * curl * t + 2.04 * age * t ** 3 - lift -
      (2 * sweep * t + .19 * Math.PI * dz * Math.cos(Math.PI*t)) * sy) / size;
    const dry = yellow * t * t * (.35 + .65 * tip);
    const tint = !tip ? bone : [green[0] + .145 * dry, green[1] * (1 - dry * .5), green[2] * (1 - .6 * dry)];
    const ao = (.24 + .91 * Math.sqrt(t)) * (1 - .24 * age * (1 - t));
    return geo.point(origin + dx * size * t - dz * cross, height, dz * size * t + dx * cross,
      slope * dx - dz * sy, 1, slope * dz + dx * sy, tint, ao * light);
  }
  let prev = joint(0, 0, 0, .56, 0), start = 0;
  for (let k=1; k<=count; k++) {
    const t=k===count ? 1 : (k+(blade()-.5)*(detailed ? .56 : .23))/count;
    const u=(start+t)*.5;
    const rib=joint(t,0,0,.82+.19*blade(),0);
    const span = widthScale * Math.sin(Math.PI * u) ** (.59 + .43 * folded);
    const axis = Math.sin(u * 16 + phase);
    for (const sign of [-1,1]) {
      // Neighbouring pinnae move in tufts. A rolled shoulder can part into
      // two tips, while torn outer blades leave short gaps in the silhouette.
      const tuft = Math.sin(u * 43 + phase + sign * 1.37);
      const split = detailed && k % 5 === (sign < 0 ? 2 : 4);
      const fraction = (.87 + .24 * blade()) * (1 + .065 * axis * sign + .069 * tuft);
      const torn = detailed && age > .36 && blade() < age * .12;
      const w = span * fraction * (torn ? .31 + .32 * blade() : 1);
      const reach = Math.min(1.018-u, w*(.044 + .19*u + .032*axis*sign + .022*tuft + .027*blade()));
      const droop = w * (downturn + .48 * fall + .18 * axis * sign + .31 * blade() + .071 * tuft) * (1 - folded);
      const value = .74 + .39 * blade() + .088 * tuft;
      const a = sign < 0 ? rib : prev, b = sign < 0 ? prev : rib;
      if (split) {
        const f = .36 + .16 * blade();
        const half = (t - start) * (.26 + .19 * blade());
        const fork = joint(u + reach*f, sign*w*f, droop*f*.87, value, f);
        const first = joint(u + reach - half, sign*w*.91, droop*.92, value*.89, 1);
        const last = joint(u + reach + half, sign*w, droop*1.04, value, 1);
        geo.cap(a,b,fork);
        geo.cap(a,fork,sign < 0 ? last : first);
        geo.cap(fork,b,sign < 0 ? first : last);
      } else {
        geo.cap(a,b,joint(u + reach, sign*w, droop, value, 1));
      }
    }
    prev = rib;
    start = t;
  }
}

// Six split fans per plant. Each near fan has a continuous folded core
// and eight tapered lobes. The low mesh shares the petiole and end points.
function thicket(detailed) {
  const geo=plant(), stems=randomStream(132), tips=randomStream(963);
  const colours=[[.041,.115,.027],[.105,.179,.037],[.023,.074,.034]];
  for(let j=0; j<3; j++) {
    const dx=Math.cos(j*2.4)*.37,dz=Math.sin(j*2.4)*.37;
    const root=geo.point(dx,-.27,dz,dx,.5,dz,colours[2],.13);
    for(let i=0;i<2;i++) {
      const a=j*2.4+i*2.69+.7*stems(), nx=Math.cos(a), nz=Math.sin(a);
      const h=1.81-.31*j-1.03*i+.52*stems(), arch=.63+.29*stems();
      const size=1.14+.31*i+.81*stems(), spread=.31+.18*stems();
      const bend=(stems()-.5)*.65, twist=(stems()-.5)*1.04;
      const col=colours[(i+2*j)%3];
      function point(t,w,light) {
        const across=w+bend*t*t;
        const y=-.27+(h+.27)*t + 4*t*(1-t)*arch - Math.abs(w)*(.35+.45*t)+w*twist*t;
        const tilt=2*w-twist*t;
        const rise=((8*t-4)*arch-h-.27-2*t*bend*tilt)/size;
        return geo.point(dx+nx*t*size-nz*across,y,dz+nz*t*size+nx*across,
          nx*rise-nz*tilt,1,nz*rise+nx*tilt,leafTint(col,t,w/spread,.18*j+.27*i),light);
      }
      let l=root,r=root;
      for(let s=1;s<=4;s++) {
        const t=s/4;
        const w=spread*Math.sin(Math.PI*t)*(s===1 ? .19 : detailed ? .22 : .84);
        const left=point(t,-w,.36+.61*t);
        const right=s===4?left:point(t,w,.47+.66*t);
        if(s===1) geo.cap(root,left,right);
        else if(s===4) geo.cap(l,left,r);
        else geo.quad(l,left,right,r);
        if(detailed) for(const sign of [-1,1]) {
          const u=t-.125;
          const span=spread*Math.sin(Math.PI*u)**.78*(.79+tips()*.43);
          const edge=point(Math.min(.998,u+span*(.38+.37*tips())), sign*span,.43+.39*u+.27*tips());
          if(sign<0) geo.cap(l,edge,left); else geo.cap(r,right,edge);
        }
        l=left;r=right;
      }
    }
  }
  return geo.mesh();
}

// Spread a low apron of fans, folded waxy leaves and wind-pruned grasses
// along the high sand line. The existing soil, slope, rock and pier tests
// run after planting, keeping these colonies attached to the rendered mesh.
function coastalLayers(heightAt,clear,palms,scrub,grass) {
  const rand=randomStream(9126);
  const original=scrub.length;
  for(let i=0;i<original;i++) {
    const p=scrub[i];
    if(p.bracken) continue;
    const habitat=valueNoise(.114*p.x,.116*p.z,427);
    p.bracken=habitat + rand()*.92 > .54;
    if(p.size>1.3) {
      p.size *= .79 + .14*rand();
      p.height *= .74 + .32*rand();
    }
  }
  for(const palm of palms) {
    if(palm.z<95 || palm.z>138 || palm.x < -93 || palm.x>126) continue;
    const exposed = Math.max(0,Math.min(1,(palm.z-114)*.115));
    palm.height *= .94 + .21*rand() - .11*exposed;
    palm.yaw += .25*(rand()-.5);
    palm.size *= 1 + exposed*.15;
    const density=2+Math.floor(4*rand());
    for(let j=0;j<density;j++) {
      const a=2.4*j+.68*rand(),d=.56+rand()*2.46;
      const x=palm.x+d*Math.cos(a),z=palm.z+d*Math.sin(a);
      const y=heightAt(x,z);
      if(y<1.23 || y>12 || !clear(x,z)) continue;
      const size=.34+.66*rand();
      scrub.push({x,y:y-.12*size,z,yaw:6.28*rand(),size,height:size*(.55+.42*rand()),bracken:rand()<.45});
      if(y<3.5 && rand()<.49) grass.push({x,y,z,yaw:6.28*rand(),size:.79+rand(),height:.51+.68*rand()});
    }
  }
  // Short, wind-shaped palms lean from the eroding dune towards open
  // water. Follow the soil contour and leave the pier approach clear.
  for (const [x,size,height,yaw] of [[-16.7,.96,.56,-1.49],[2.6,.72,.60,-1.22]]) {
    let z=127;
    while(z>120 && heightAt(x,z)<1.65) z-=.12;
    if(z<=120 || !clear(x,z) || palms.some(p=>Math.hypot(p.x-x,p.z-z)<3.6)) continue;
    const y=heightAt(x,z);
    palms.push({x,y,z,yaw,size,height});
    for(let j=0;j<6;j++) {
      const a=2.4*j+.33*rand(),d=.7+.89*rand();
      const u=x+d*Math.cos(a),v=z+d*Math.sin(a);
      const ground=heightAt(u,v);
      if(ground<1.27||!clear(u,v)) continue;
      const r=.28+.49*rand();
      scrub.push({x:u,z:v,y:ground-.09*r,yaw:a,size:r,height:r*(.5+.28*rand()),bracken:j%3===0});
    }
  }
}

export function transform(code,id) {
  if(id!=='scene/groves.js') return code;
  const block=(a,b,repl)=>{
    const start=code.indexOf(a),end=code.indexOf(b,start);
    if(start<0 || end<=start) throw new Error('Missing grove shape '+a);
    code=code.slice(0,start)+repl+'\n\n'+code.slice(end);
  };
  block('function palmBlade(', 'function palm(detailed)',palmBlade.toString());
  block('function thicket(detailed) {','function marram() {',thicket.toString());
  code=replace(code,'width = .21 + random() * .24;', 'width = .15 + random() * .16;');
  // The coarse shrub's fold runs between its shoulders. The root-to-tip
  // diagonal made each arched leaf a pair of large upright sails.
  code=replace(code,'geo.cap(root, l, tip);\n        geo.cap(root, tip, r);',
    'geo.cap(root, l, r);\n        geo.cap(l, tip, r);');
  code=replace(code,'const arch = reach + .08 - .5 * (tipY - .27);',
    'const arch = .72 * reach + .11 - .4 * (tipY - .27);');
  code=replace(code,'const width = (.6 + random() * .26) * (1 - .41 * folded);',
    'const width = (.64 + random() * .27) * (1 - .6 * folded);');
  code=replace(code,'const lift = 5.4 - 4.95 * age + random() * .58;',
    'const lift = 5.02 - 4.75 * age + random() * .93;');
  code=replace(code,'const curl = 1.65 + 2.78 * age + random() * .48;',
    'const curl = 1.45 + 2.72 * age + random() * .85;');
  code=replace(code,'const bend = t => 3.45 * t - 1.34 * t * t + 0.31 * Math.sin(t * Math.PI);',
    'const bend = t => 3.45 * t - 1.34 * t * t + .43 * Math.sin(t * Math.PI) - .078 * Math.sin(t * Math.PI * 2);');
  code=replace(code,'(.85 * Math.cos(t * Math.PI) + 3.45 - 2.68 * t) / 11.5',
    '(1.35 * Math.cos(t * Math.PI) - .49 * Math.cos(t * 2 * Math.PI) + 3.45 - 2.68 * t) / 11.5');
  const edge='  windwardGroves(heightAt, palms, scrub, grass);';
  return replace(code,edge,edge+'\n  coastalLayers(heightAt,clear,palms,scrub,grass);')+'\n'+coastalLayers.toString()+'\n';
}
