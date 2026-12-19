// The same planing track drives the ocean mesh, queries, foam and spray.
// The eight water-height probes already read by JetPilot feed a 1 s history
// on the nozzle clock. This adds 272 B to the existing shared uniform.
export function transform(code,id) {
  if (!['main.js','water/JetWake.js','water/Spray.js','water/OceanSurface.js'].includes(id)) return code;
  code=code.replaceAll('\r\n','\n');
  function edit(a,b) {
    if (code.split(a).length!==2) throw Error('Update wake transform for '+id+' near '+a.slice(0,72));
    code=code.replace(a,()=>b);
  }
  function block(a,b,text) {
    const i=code.indexOf(a),j=code.indexOf(b,i);
    if(i<0||j<=i) throw Error('Missing wake block in '+id+' at '+a);
    edit(code.slice(i,j),text);
  }
  if(id==='main.js') edit('pilot.waterSpeed, pilot.contact, pilot.throttle);',
    'pilot.waterSpeed, pilot.contact, pilot.throttle, pilot.body);');
  if(id==='water/JetWake.js') {
    edit('2 * (SPRAY_HZ + 1)', '3 * (SPRAY_HZ + 1)');
    edit('this.attitude = new Trail(SPRAY_HZ);', 'this.attitude = new Trail(SPRAY_HZ);\n    this.water = new Trail(SPRAY_HZ);');
    edit('speed, contact = 1, throttle = 1)', 'speed, contact = 1, throttle = 1, hull = null)');
    edit('    const dt = time - this.time;', `
    // Fit on paired hull stations, centred around the saddle. Use local
    // slopes, not world XZ slopes, because samples turn with the rider.
    let seaY = pos[1], along = 0, across = 0, pressure = sprayPower;
    if (hull) {
      const points = hull.desc.samples, water = hull.water;
      let zz = 0, xx = 0, rise = 0;
      seaY = 0;
      for (let i=0;i<points.length;i++) {
        const sx = points[i][0], sz = points[i][2], y = water[4*i];
        seaY += y; along += sz*y; across += sx*y;
        zz += sz*sz; xx += sx*sx; rise += water[4*i+2];
      }
      seaY /= points.length;
      along = Math.max(-.81,Math.min(.81,along/zz));
      across = Math.max(-.88,Math.min(.88,across/xx));
      // Incidence relative to the approaching face and the hull's heave.
      // Coasting still drives spray along the chines after a throttle cut.
      const closing = .63*along*speed + .37*rise/points.length - hull.vel[1];
      pressure = power * (1 + .51*Math.max(0,Math.min(1,closing*.31)));
    }
    const dt = time - this.time;`);
    edit('this.attitude.seed(fx, fz, matrix[9], matrix[1], 0, 0);', `this.attitude.seed(fx, fz, matrix[9], matrix[1], 0, 0);
      this.water.seed(seaY, along, across, running ? pressure : 0, 0, 0);`);
    edit('this.attitude.advance(dt * SPRAY_HZ, fx, fz, matrix[9], matrix[1]);', `this.attitude.advance(dt * SPRAY_HZ, fx, fz, matrix[9], matrix[1]);
      this.water.advance(dt * SPRAY_HZ, seaY, along, across, pressure);`);
    edit('if (sprayPower > 0.03)', 'if (Math.max(sprayPower,pressure) > 0.03)');
    edit('this.attitude.write(out, nozzle + this.nozzle.knots.length);', `this.attitude.write(out, nozzle + this.nozzle.knots.length);
    this.water.write(out, nozzle + this.nozzle.knots.length + this.attitude.knots.length);`);
    // Match the CPU packing order, keeping all pre-existing offsets.
    edit('  jetAttitude: array<vec4f, ${SPRAY_HZ + 1}>, // heading xz, forward.y, right.y',
         '  jetAttitude: array<vec4f, ${SPRAY_HZ + 1}>, // heading xz, forward.y, right.y\n  jetWater: array<vec4f, ${SPRAY_HZ + 1}>, // water y, slope along, slope across, pressure');
    // A fast pump leaves a depressed core between two raised, aerated
    // shoulders. This profile integrates to zero across a complete section.
    // Keep it behind the last probe so the craft never rides its own jet.
    block('  let jetWidth = 0.52', '  // Aeration is strongest', `
  let jetWidth = .32 + .082 * s;
  let jetQ = q.x / jetWidth;
  let q2 = jetQ * jetQ;
  let core = exp(-q2);
  let wash = core * smoothstep(.82, 1.76, s);
  var pump = vec3f(0.);
  if (s > 1.62 && s < 16. && q2 < 15.) {
    let t = min(1., (s-1.62)*1.25);
    let endJet = max(0., (s-12.)*.25);
    let a = t*t*(3.-2.*t)-endJet*endJet*(3.-2.*endJet);
    let da = 7.5*t*(1.-t)-1.5*endJet*(1.-endJet);
    let amplitude = .109 * wet * exp(-.26*(s-2.42)) * (1.-smoothstep(.5,1.62,cell/jetWidth));
    let section = (2.*q2-1.)*core;
    let dx = amplitude*a*(6.-4.*q2)*jetQ*core/jetWidth;
    let ds = amplitude*(da-.26*a)*section - .082*jetQ*dx;
    pump = vec3f(amplitude*a*section, side*dx-fwd*ds);
  }
`);
    edit('return vec4f(h, slope, foam);','return vec4f(vec3f(h, slope) + pump, foam);');
  }
  if(id==='water/Spray.js') jets(edit,block);
  if(id==='water/OceanSurface.js') foam(edit,block);
  return code;
}

function jets(edit,block) {
  // The pump and displaced sheets share the same instanced draw. Put
  // more samples into the first 40 cm of flight where the sheet is dense.
  edit('let period = select(select(0.55, 0.96, carried || central), 0.26, bow);',
    'let period = select(select(.51, .64, central), select(.22,.34,carried), bow || carried);');
  edit('  if (launch.w < 0.03) { return deadSpray(); }',`
  let hit = mix(u_w.jetWater[j], u_w.jetWater[j+1u], fract(p));
  let driving = select(hit.w, launch.w, central);
  if (!carried && driving < .03) { return deadSpray(); }`);
  block('  let kind = select(select(DROP, MIST, textureSeed', '  // A crest can stand', `
  // Share angular motion among successive particles launched in the same
  // ripple. Lifetime randomness only breaks up the terminating edge.
  let emitted = u_w.camPosTime.w-age;
  let packet = sin(23.1*emitted+1.92*side) * sin(8.31*emitted-.82*side);
  let station = select(select(.24+1.33*r2,1.31+1.10*r2,bow),0.,central);
  let beam = .583-.075*abs(station-1.62);
  let offset = select(side*(beam+.024+.049*r4),(r4-.5)*.151,central);
  let pitchCos = sqrt(max(1.-attitude.z*attitude.z,.01));
  let rollSin = clamp(attitude.w/pitchCos,-1.,1.);
  let rollCos = sqrt(max(0.,1.-rollSin*rollSin));
  let starboard = right*rollCos-forward*(rollSin*attitude.z);
  if (carried && textureSeed < .23) {
    // Water can still leave the two spray rails just after takeoff.
    // Read contact a quarter second back on the same history clock.
    // Carried lifetimes are <= .34 s, so this stays within the buffer.
    let filmAge = j+\${Math.round(SPRAY_HZ/4)}u;
    let film = mix(u_w.jetWater[filmAge].w,u_w.jetWater[filmAge+1u].w,fract(p));
    let wetRail = min(1.,mix(driving,film,.78));
    if (wetRail < .06) { return deadSpray(); }
    let outer = r4 > .47;
    // Rotate the vertical offset as well as the beam. On a hard bank
    // the bottom rail moves over ten centimetres in the lateral axis.
    let yRail = select(-.241,-.123,outer)+.049*abs(station-.91);
    let xRail = side*(beam+.03)*select(.45,.84,outer);
    let upXZ = -right*rollSin-forward*(rollCos*attitude.z);
    let rail = launch.xy+forward*(station*pitchCos)+starboard*xRail+upXZ*yRail;
    let y = launch.z+station*attitude.z+xRail*attitude.w+pitchCos*rollCos*yRail;
    let v = right*(side*(.17+.91*r3))+forward*(speed*(.74+.21*r4));
    let vy = clamp((a.z-b.z)*\${SPRAY_HZ}.,-1.21,1.14)-.34-.71*r3;
    return sprayFlight(vec3f(rail.x,y,rail.y),vec3f(v.x,vy,v.y),gust(),age,life,
                       .0022+.0029*r4,.53*wetRail,DROP,r4,vi,true,true);
  }
  let origin = launch.xy+forward*(station*pitchCos)+starboard*offset;
  let plane = hit.x+(station-1.675)*hit.y+offset*hit.z;
  let hull = launch.z+station*attitude.z+offset*attitude.w;
  // A bank can bury one rail while the other clears the water. Keep the
  // spray on the immersed side, close to the actual moving waterline.
  let head = plane-hull;
  let wet = smoothstep(-.20,.037,head);
  let drive = driving*select(wet,1.,central);
  if (drive < .035) { return deadSpray(); }
  let power = min(1.32, drive);
  let y0 = select(hull+clamp(head+.028,-.09,.29),launch.z+clamp(head+.04,.065,.27),central);
  let fan = select(select(3.9+2.86*r4,2.62+1.75*r4,bow),1.17+1.86*r4,carried);
  let spread = select(side*(fan+.64*packet),(r2-.5)*(1.87+2.18*r4),central);
  let slip = select(.38+.29*r3,.71+.20*r3,carried);
  let longitudinal = select(speed*slip,speed*.12-3.56-4.8*r4,central);
  let vel = right*spread*power+forward*longitudinal;
  let entry = clamp((hit.y-attitude.z)*.93,-.21,.46);
  let lift = select(select(1.56+2.31*r3*r3,.88+1.91*r3,bow),.49+1.27*r3,carried);
  // Atomised water is redirected upward when the V-bottom slaps a face.
  // Keep the response continuous at low power and limit its upper speed.
  let impulse = min(1.28,sqrt(power)*(.84+.32*smoothstep(.21,.77,power)));
  let up = select(lift*(1.09+entry+.26*packet),4.35+2.75*r3+.79*packet,central)*impulse;

  // Broad wisps are optically thin. Resolve grains and broken leading
  // edges at chase distance instead of floating round white sprites.
  let density = select(select(.42,.63,carried || bow),.38,central);
  let torn = select(SPINDRIFT,FILAMENT,textureSeed<.42*density);
  let kind = select(select(DROP,MIST,textureSeed<density),torn,textureSeed<.9*density);
  let grain = .0028+.0049*r4;
  let cloud = (.044+.098*age+.013*r2)*select(1.,.79,central);
  let radius = select(select(grain,.010+.023*age,kind==FILAMENT),cloud,kind>=MIST);
  let scale = select(1.,.89,carried);
  let opacity = select(select(.72,.134,kind==MIST),.57,kind==SPINDRIFT)
              * impulse * (1.-smoothstep(6400.,14400.,dot(toJet,toJet)));
`);
  edit('select(19.0, 1.35, drop)', 'select(11.5,1.22,drop)');
  edit('  let light = ambient + sunlight * (0.82 + 0.34 * seed + glint);',`
  let film = select(1., .61+.29*smoothstep(.0,.54,p.y-origin.y),jet && mist);
  let light = ambient + sunlight * ((.82+.34*seed+glint)*film);`);
}

function foam(edit,block) {
  // Share the wake's filtered height samples between the disturbed water,
  // bubble plume and final surf coverage. No new texture fetches.
  block('  // Short cross-ripples tear the long','  let variance = max(s0.zw',`
  var jetFilm = vec4f(0.);
  var jetSwirl = vec4f(0.);
  var jetOut = vec2f(0.);
  if (wake.w > .005) {
    let tangent = i.wake.zw / max(length(i.wake.zw),.001);
    let side = vec2f(tangent.y,-tangent.x);
    let spread = i.wake.x*inverseSqrt(.072+i.wake.x*i.wake.x);
    let s = max(i.wake.y,0.);
    let outflow = side*spread;
    let speed = 1./(1.+.114*s);
    let trace = i.vXZ-outflow*(.163*s*speed)+tangent*(.057*s*speed);
    let sw = textureSampleGrad(foamTex,linRepSmp,trace*.154,dxXZ*.154,dyXZ*.154);
    let shear = trace + (sw.ba-.5)*.14 - outflow*(.12*sw.g);
    let film = textureSampleGrad(foamPhoto,linRepSmp,shear*.426,dxXZ*.426,dyXZ*.426);
    let resolveJet = 1.-smoothstep(.016,.091,max(fwXZ.x,fwXZ.y));
    let roll = dot(i.worldPos.xz,vec2f(-13.,19.)) + 16.*tTime + sw.r*4.2;
    slope += resolveJet*wake.w*((film.ba-.5)*.32+(sw.ba-.5)*.39+outflow*.094*sin(roll));
    jetFilm = film;
    jetSwirl = sw;
    jetOut = outflow;
  }
`);
  block('  var bubbles = 0.0;', '  // --- Seen from below',`
  var bubbles = 0.;
  var wakeSkin = 0.;
  var wakeCover = 0.;
  if (wake.w > .005) {
    let age = smoothstep(1.3,17.,i.wake.y);
    let weight = .61*jetFilm.r+.39*jetFilm.g+.81*(jetSwirl.r-.5);
    // Air lingers under the wave as the whitewater is broken into
    // streaks. The skin drains faster than the submerged bubble cloud.
    let eddies = smoothstep(.26,.65,weight);
    bubbles = min(1.,wake.w*(.18+.34*jetSwirl.g+.48*eddies));
    let cap = wake.w*(1.-.52*age)*(.51+.55*eddies);
    let net = smoothstep(.74-.46*cap,1.04-.46*cap,weight);
    let solid = smoothstep(.62,1.25,cap)*(.26+.67*jetFilm.r);
    wakeSkin = min(1.,cap*(.42+.66*jetFilm.g+.35*jetSwirl.g));
    wakeCover = max(solid,net*min(1.,sqrt(cap)));
  }

`);
  edit('    let aerated = vec3f(0.17, 0.42, 0.43) * (ambient + sun * max(sunDir.y, 0.0));',`
    let aerated = mix(vec3f(.035,.18,.24),vec3f(.20,.46,.47),jetSwirl.g) * (ambient+sun*max(sunDir.y,0.));`);
  edit('  let shallow = smoothstep(-0.54, 0.025, sh.x);',`
  if (wakeCover > cover) {
    cover = wakeCover;
    pat = jetFilm.r;
    fh = clamp(jetFilm.g+.47*(jetSwirl.g-.5),0.,1.);
    fg = (.5-jetFilm.ba)*9.5+(.5-jetSwirl.ba)*3.7+jetOut*(.76-1.52*jetFilm.r);
    dens = wakeSkin;
  }
  let shallow = smoothstep(-0.54, 0.025, sh.x);`);
}
