// One waterline clock for the polar mesh, buoyancy queries, sand, spray
// and fixed-step cove history. A quarter sine followed by a quarter cosine
// reversed the flow instantly at low water. Roll onto the beach over the
// first eighth of a stroke, coast, then decelerate over the final 3/8.
// The return follows the same distance curve in reverse over a longer
// interval. Both velocity and displacement agree at the wrap and the turn.
const stroke=`
const RUN_FRACTION = .41;
const RUN_SCALE = .75*RUN_FRACTION;
const EBB_SCALE = .75*(1.-RUN_FRACTION);
fn swashStroke(s:f32)->vec2f {
  let speed=select(-1./(1.-RUN_FRACTION),1./RUN_FRACTION,s<RUN_FRACTION);
  let x=clamp(1.+(s-RUN_FRACTION)*speed,0.,1.);
  let toe=max(.125-x,0.);
  let crest=max(x-.625,0.);
  let distance=(4./3.)*(x-.0625+4.*toe*toe-(4./3.)*crest*crest);
  let rate=(4./3.)*(1.-8.*toe-(8./3.)*crest)*speed;
  return vec2f(distance,rate);
}
fn swashLevel(s:f32)->f32 { return swashStroke(s).x; }

// Invert the two parabolic ends and the linear centre. The local bed
// height gives a physical arrival/departure time for spray and moisture.
fn swashCrossing(depthRatio:f32)->f32 {
  let d=clamp(depthRatio,0.,1.);
  if(d>.75){return 1.-.75*sqrt(1.-d);}
  if(d<1./12.){return sqrt(.1875*d);}
  return .0625+.75*d;
}
fn swashExcursion()->f32 {return min(1.9,2.6*u_w.shoreWave.x);}
`;

export function swash(source,id){
  if(!['water/waterWgsl.js','water/OceanSurface.js','water/CoastalMemory.js','water/Spray.js','scene/terrain.js'].includes(id))return source;
  let code=source.replaceAll('\r\n','\n');
  function edit(a,b){
    if(code.split(a).length!==2)throw Error('Check web swash '+id+' near '+a.slice(0,60));
    code=code.replace(a,()=>b);
  }
  function span(start,end,b){
    const a=code.indexOf(start),stop=code.indexOf(end,a);
    if(a<0||stop<=a)throw Error('Missing swash block '+start);
    edit(code.slice(a,stop),b);
  }
  if(id==='water/waterWgsl.js'){
    // Short fingers at the toe are smaller than the long shore lobes.
    // Keep the dominant crest tied to the incident period as the run-up
    // widens from 30 to 41 percent of the cycle.
    edit('let ribs = vnoise(xz * 1.73 + 0.88 * band);',
      `let direction=u_w.shoreParams.zw;
  let rills=xz-.84*dot(direction,xz)*direction;
  let ribs=vnoise(rills*1.73+.88*band);`);
    edit('let reach = amp * (0.39 + 0.42 * band + 0.21 * ribs);',
      'let reach = amp * (.455 + .352 * band + .102 * ribs);');
    edit('let s = fract(phase / TWO_PI + 0.066 * (band - 0.5) + 0.019 * (ribs - 0.5));',
      'let s = fract(phase / TWO_PI + .086 + .048 * (band - .5) + .013 * (ribs - .5));');
    span('fn swashLevel(s: f32)', 'fn swashWeight(',stroke+'\n');
    edit('  orbitScale: f32,\n};','  orbitScale: f32,\n  stroke: vec2f,\n};');
    edit('BoundaryWave(base, vec4f(0.0), noisePhase, vec2f(0.0), 0.0, 1.0)',
      'BoundaryWave(base, vec4f(0.0), noisePhase, vec2f(0.0), 0.0, 1.0, vec2f(.5,0.))');
    edit('let reach = wave.x * swashLevel(wave.y) * (1.0 - 0.87 * lee);',
      `out.stroke=swashStroke(wave.y);
    let reach=wave.x*out.stroke.x*(1.-.87*lee);`);
    // The crest piles a little water behind its nose. As momentum ebbs
    // the mound vanishes and the layer thins towards a reflective film.
    // Keep the dry geometry buried and transition to deeper water offshore.
    edit('h = mix(h, bed + clamp(sheet * 0.62, -0.22, 0.135), weight);',
      `let push=clamp(RUN_SCALE*out.stroke.y,0.,1.);
    let intake=smoothstep(-.21,.023,bed);
    let filling=mix(.62,.29+.29*push,intake);
    let head=max(sheet,0.)*filling;
    let skin=head/(1.+4.1*head*intake);
    let mound=push*smoothstep(.0,.034,sheet)*(1.-smoothstep(.034,.116,sheet));
    let layer=clamp(min(0.,sheet)*.62+skin+.010*mound,-.22,.135);
    h=mix(h,bed+layer,weight);`);
    edit('let slope = dir * weight * (0.031 + 0.046 * smoothstep(0.15, 0.28, sheet));',
      `let slope=dir*weight*(.033+.041*smoothstep(.072,.28,sheet)
             +intake*(.024*(1.-push)+.021*mound-.026*push*(1.-smoothstep(.0,.034,sheet))));`);
    edit('out.contact.z = edge * weight * (1.0 - 0.62 * smoothstep(0.17, 0.74, wave.y)) * smoothstep(0.025, 0.13, wave.x);',
      `let airSupply=.17+.41*out.stroke.x+.51*push;
    out.contact.z=edge*weight*min(1.,airSupply)*smoothstep(.025,.13,wave.x);`);
  }
  if(id==='water/CoastalMemory.js'){
    edit('let level = sw.R * (1.0 - 0.87 * lee) * swashLevel(sw.s);',
      'let stroke=swashStroke(sw.s);\n  let level=sw.R*(1.-.87*lee)*stroke.x;');
    edit('collision * 0.9 + edge * 0.45','collision * 0.9 + edge * (.115+.39*clamp(RUN_SCALE*stroke.y,0.,1.))');
    span('  let speedScale = omega * min(1.3,','  let speed = mix(shoreSpeed,',
      `  let runSpeed=clamp(omega*swashExcursion()*stroke.y/TWO_PI,-1.77,1.77)*film;
`);
  }
  if(id==='water/Spray.js'){
    edit('let arrival = 0.3 * asin(h / runup) / 1.5708;',
      'let arrival=RUN_FRACTION*swashCrossing(h/runup);');
  }
  if(id==='scene/terrain.js'){
    // Capillary rise is a narrow band just above the high-water mark.
    // Keep the same limit on both sides of the dry/wet branch.
    edit('max(0.036, 0.5 * reach), hgt - reach','max(.034,.19*reach), hgt - reach');
    edit('0.5 * wick * supply, contact);','.31 * wick * supply, contact);');
    edit('let retained = mix(0.5, moisture, smoothstep(0.0, 0.033, reach - hgt));',
      'let retained=mix(.31,moisture,smoothstep(.0,.033,reach-hgt));');
    edit('let darkening = select(vec3f(.64,.57,.51),',
      'let darkening = select(vec3f(.525,.453,.381),');
    // A line of stranded foam can outlive the sheet by a fraction of a
    // second. Dark moisture persists much longer. Blend continuously as
    // the crest slows, to avoid switching an entire ribbon in one frame.
    span('  var edge = select(\n    0.3 * smoothstep(0.0, 0.03, th)', '  // Blend the edge of the wetted footprint.',
      `  let sPass=1.-(1.-RUN_FRACTION)*swashCrossing(hgt/R);
  let dry=fract(s-sPass)*TWO_PI/max(S.w,1e-4);
  let advance=1.-smoothstep(.29,.53,s);
  let wetEdge=smoothstep(-aa,aa,th)*(1.-smoothstep(.006,.044+aa,th));
  let trail=(1.-smoothstep(.04,.68,dry))*(1.-smoothstep(-aa,aa,th))
           *smoothstep(.0,.046,reach-hgt);
  let edge=max(max(wetEdge*(.28+.72*advance),.53*trail),
               rk.y*smoothstep(0.,.02,th)*(1.-smoothstep(.22,.64,s)));
`);
    edit('let fresh = smoothstep(0.51, 0.97, max(history.z, sw.z) + (basin - 0.5) * 0.22);',
      `// Drain projections first. The moisture record lasts several
      // seconds, while a continuous reflective film survives far less.
      let fresh=smoothstep(.773,.997,max(history.z,sw.z)+.16*(basin-.5));`);
  }
  if(id==='water/OceanSurface.js'){
    // Reuse the existing spacing slot. Interpolate level and signed
    // velocity rather than the wrapping phase, and transport all three
    // foam scales with the geometry, including its local reach variation.
    edit('@location(6) spacing: f32,','@location(6) spacing: vec3f,');
    edit('vec4f(0.0), cell, vec4f(0.0));','vec4f(0.0), vec3f(cell,.5,0.), vec4f(0.0));');
    edit('water.contact, cell, vec4f(water.flow','water.contact, vec3f(cell,water.stroke), vec4f(water.flow');
    edit('i.coast.xyz, i.spacing, i.flow','i.coast.xyz, i.spacing.x, i.flow');
    // At macro distance, capillary wrinkles break the solar disk. Reuse
    // the filtered ripple gradient. The other side of the breaking line
    // keeps the offshore spectrum and normal variance.
    edit('slope += (wind.ba - .5) * vec2f(.72, 1.18) * (resolve * capillary);',
      `let wrinkles=smoothstep(-.19,.024,sh.x)*(.082+.039*abs(i.spacing.z));
    slope+=(wind.ba-.5)*vec2f(.72,1.18)*(resolve*(capillary+wrinkles));`);
    // A pebble (or a starfish arm) can fill most of a centimetre-deep
    // film. A bent sample across that silhouette is a different receiver.
    // Tighten the existing reprojection confidence here without changing
    // the absorption length or tracing another ray.
    edit('let trust = 1. - smoothstep(.08 + .16*spread, .28 + .54*spread, error);',
      `let skin=(1.-smoothstep(.066,.18,bed))*(1.-smoothstep(.72,1.75,dist));
      let trust=1.-smoothstep(mix(.08+.16*spread,.002+.092*spread,skin),
                             mix(.28+.54*spread,.006+.25*spread,skin),error);`);
    edit('  var leadingEdge = 0.0;',`  let flood=clamp(RUN_SCALE*i.spacing.z,0.,1.);
  let ebb=clamp(-EBB_SCALE*i.spacing.z,0.,1.);
  var leadingEdge = 0.0;`);
    edit('let edge = 1.0 - smoothstep(0.014, 0.122, vth);',
      `let edge=(1.-smoothstep(.007,.073+.035*flood,vth))
              *(.26+.55*i.spacing.y+.37*flood)*(1.-.54*ebb);`);
    edit('leadingEdge = sheet * edge * max(wetSand, smoothstep(0.025, 0.47, act + 0.18 * history.z));',
      'leadingEdge = sheet * min(1.,edge) * max(wetSand, smoothstep(0.025, 0.47, act + 0.18 * history.z));');
    span('    // Follow the horizontal excursion of the sheet,', '  if (shoreFoam > 0.0 || leadingEdge > 0.0 || backwash > 0.0)',
      `    let excursion=swashExcursion()*(i.spacing.y-.5);
    runTravel=stream*(shallow*excursion);
    let head=smoothstep(.15,.48,u_w.shoreWave.x)*smoothstep(.02,.17,i.coast.x);
    backwash=shallow*head*exposure*(.08+.57*i.spacing.y+.28*flood)*(1.-.34*ebb);
  }
`);
  }
  return code;
}
