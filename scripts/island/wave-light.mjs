// Use the existing shoaling solution to distinguish light transmitted
// through a thin shoulder from light returned by the bed in a trough.
// All lengths below are metres. No new maps, temporal histories or passes.
export function transform(source,id) {
  if (id!=='water/OceanSurface.js') return source;
  let code=source.replaceAll('\r\n','\n');
  function edit(from,to) {
    if(code.split(from).length!==2) throw Error('Check wave lighting near '+from.slice(0,73));
    code=code.replace(from,()=>to);
  }
  // Use the slowly varying wave normal for volume lighting. Keep the full
  // normals, including wake and wind, for the actual air/water interface.
  // The longer ripples carry up the face. Short capillaries are sheltered
  // there. Scale both moments before computing the variance and retire all
  // four textures' raw moments BEFORE running the analytic shore model.
  const shore='let shore = shoreWavesFrag(i.vXZ, sh, i.coast.xyz, i.spacing.x, i.flow);';
  edit('let sl2 = mix(0.72, 1.13, slick);',`
  let swellSlope = s0.xy+s1.xy;
  let highFace = smoothstep(.12,1.05,i.worldPos.y);
  let sl2 = mix(.72,1.13,slick)*(1.+.16*highFace);`);
  edit('let sl3 = mix(.50, 1.03, slick)', 'let sl3 = (1.-.19*highFace)*mix(.50, 1.03, slick)');
  edit('let spectrumSlope = s0.xy + s1.xy +','let spectrumSlope = swellSlope +');
  edit(shore,`
  ${shore}
  let run = smoothstep(.045,.49,shore.wave0.x);
  let rollSlope = shore.slope+swellSlope;
  let wall = normalize(vec3f(-rollSlope.x,1.,-rollSlope.y));
  let turn = run*(1.-wall.y*wall.y);`);
  edit('1.08 * eddyStrength', '(.91-.52*turn)*eddyStrength');
  // A large wave can occlude an entire dry piling even when the camera
  // is high above the swell. Extend the bent receiver test over that
  // angle, leaving the measured contact and the shallow film unchanged.
  // Close to a moving hull the displaced lookup can land on the rider
  // in FRONT of the water. Retain the short hull path in its footprint.
  edit('var hullShade = 0.;','var hullShade = 0.;\n  var faceReach = run;');
  edit('if (dot(dp,dp)<49.) {',`if (dot(dp,dp)<49.) {
      faceReach *= smoothstep(25.,49.,dot(dp,dp));`);
  edit('let nearWave = (1. - smoothstep(6.,20.,dist)) * smoothstep(.18,1.1,bed);',
       'let nearWave = (1.-smoothstep(6.+4.*faceReach,20.+6.*faceReach,dist))*smoothstep(.18,1.1,bed);');
  edit('min(1.,1.28*nearWave) * (1.-smoothstep(.11,.25,viewSlope))',
       'min(1.,(1.28+.5*faceReach)*nearWave)*(1.-smoothstep(.11+.16*faceReach,.25+.2*faceReach,viewSlope))');
  // The air beneath a rolling lip is a shallow layer. The ray should
  // lose its view of cobbles below a breaker without turning a metre of
  // clear lagoon into milk. Cap this thickness along long grazing rays.
  edit('let agitation = min(1., .55 * abs(i.worldPos.y) + .4 * shoreFoam + .36 * residual);',`
    let agitation = min(1., .55 * abs(i.worldPos.y) + .4 * shoreFoam + .36 * residual);
    let cloud = turn*(.24+.39*shore.lip+.19*shoreFoam);
    let foamPath = min(opticalPath,1.65)*cloud;`);
  edit('exp(-(extinction + .063 * aeration) * opticalPath',
       'exp(-(extinction + .063 * aeration) * opticalPath - foamPath');

  // Filter the illumination over the scale of the swell, preserving the
  // actual sunlight direction. Breakers mask low sun across the concave
  // side of the trough. Preserve the existing cave and pier shadow terms.
  edit(`let steep = 1. - Nrm.y*Nrm.y;
  let run = smoothstep(.045,.49,shore.wave0.x);
  let relative = i.worldPos.y / max(.31, shore.wave0.x);
  let shoulder = smoothstep(.17, 1.13, relative);
  let lee = smoothstep(-.12,.56,dot(Nrm.xz,shore.dir));
  let core = run * (.26 + .74 * lee) * (1. - shoulder);`,`
  let relative = i.worldPos.y/max(.31,shore.wave0.x);
  let shoulder = smoothstep(.015,1.27,relative);
  let lee = smoothstep(-.18,.49,dot(wall.xz,shore.dir));
  let irradianceCos = mix(NoL,dot(wall,sunDir),run);
  let sheltered = 1.-smoothstep(.045,.79,irradianceCos);
  let core = run*(.35+.36*lee+.29*sheltered)*(1.-shoulder);`);
  edit('let loss = 1. - daylight * (.38 * core + .21 * (1. - smoothstep(-.1,.78,NoL)));',
       'let loss = 1.-daylight*(.42*core+.23*sheltered);');
  edit('let backFace = clamp(.5 - .5*NoL,0.,1.);',
       'let backFace = clamp(.5-.5*irradianceCos,0.,1.);');
  edit('u_w.sssParams.z * max(NoL,0.)','u_w.sssParams.z * max(irradianceCos,0.)');

  // Estimate the water chord above the scattering point from the head of
  // this particular wave. Low sun crosses more water. Thin, compressed
  // edges transmit even on the face pointing away from the sun. The
  // scattering hue comes from the active water and foam parameters.
  edit(`let thin = max(compression, run * shoulder * (.43 + .57 * lee));
  if (thin > .001) {
    let chord = mix(2.66, .27, min(1., .75*thin + .43*steep));
    let beam = sunColor * volumeLight * exp(-absorption * chord);
    let volume = filtered * vec3f(1.03,1.49,1.07) * (.54 + 2.94 * forwardLight);
    let entrained = max(shore.lip, crestLace) * (.36 + .64 * steep);
    let cloudy = foamTint * entrained * (.023 + .107 * forwardLight);
    sss += beam * (volume * thin + cloudy);
  }`,`let thin = max(compression,run*shoulder*(.68+.32*lee));
  if (thin > .001) {
    let headRoom = max(0.,1.27*shore.wave0.x-h);
    let entry = max(.24,.81*sunDir.y+.19*abs(irradianceCos));
    let chord = .14+min(3.6,(headRoom+.53*(1.-thin))/entry)*(1.-.71*compression);
    let beam = sunColor * volumeLight * exp(-absorption * chord);
    let scatterGain = .48+2.64*forwardLight+run*(.36+.98*turn+.31*sheltered);
    let volume = filtered*vec3f(1.11,1.42,1.22)*(thin*scatterGain);
    let entrained = max(max(shore.lip,crestLace),.58*turn*shoulder);
    let cloudy = foamTint*entrained*(.018+.078*forwardLight+.026*turn);
    sss += beam*(volume+cloudy);
  }`);
  // Tie the bubble cloud to the passing wave group and its wind slick,
  // reusing interpolants instead of a second per-pixel noise field.
  edit(`    // Advect along the incident swell. Multiplying a spatially varying
    // refracted direction by elapsed time stretches the field every lap.
    turb *= 0.6 + 0.4 * vnoise(i.vXZ * 0.08 - u_w.shoreParams.zw * tTime * 0.3);`,
       '    turb *= .57+.25*i.coast.w+.12*i.coast.z;');
  edit('body *= 1. - daylight * core * smoothstep(.06,.55,column) * vec3f(.32,.24,.125);',
       'body *= 1.-daylight*core*smoothstep(.06,.55,column)*vec3f(.51,.38,.21);');
  // Trapped air follows the compression pocket, not the whole face.
  // Outside the breaking edge the exposed film still reflects the sky.
  edit('(.13 + .18 * shoulder) * suspension',
       '(.13+.18*shoulder+run*(.12*compression-.035-.062*shoulder))*suspension');
  edit('let specKeep = 1. - .46*smoothstep(.18,.94,air);',
       'let specKeep = 1.-(.46-.18*run*(1.-compression))*smoothstep(.18,.94,air);');
  // Mask reflected sky across the wall of the next wave. Looking along
  // the crest still sees the horizon. Keep the flat-water mirror intact.
  edit('let horizon = R.y + .096 * min(i.worldPos.y,0.) - .074*core;',`
  let across = abs(dot(R.xz,shore.dir));
  let horizon = R.y+.096*min(i.worldPos.y,0.)-core*(.066+.22*across);`);
  return code;
}
