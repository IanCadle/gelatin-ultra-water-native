// The primary and crossing train share one depth and steepness budget.
// All four consumers (surface, hull probes, spray and persistent foam)
// import the same functions. Keep travel time and phase offsets intact.
export function transform(source,id){
  if (!['water/waterWgsl.js','scene/terrain.js'].includes(id))return source;
  let code=source.replaceAll('\r\n','\n');
  function edit(from,to,n=1){
    const parts=code.split(from);
    if(parts.length!==n+1)throw Error('Check breaker stage '+id+' near '+from);
    code=parts.join(to);
  }
  if(id==='scene/terrain.js'){
    // Transmitted light and reflected pressure must use the same relative
    // strength of the short train and the same depth-limited head.
    edit('vec2f(1., .576166)','vec2f(1., .4353254)');
    edit('min(0.42 * depth, u_w.shoreWave.x','min(.272 * depth, u_w.shoreWave.x');
    edit('0.42 * min(max(-sh.x, 0.0), surf) + 0.035','.272 * min(max(-sh.x, 0.0), surf) + 0.035');
    return code;
  }
  // Reuse the two moving transverse phases for unequal groups of swell.
  // The group also modulates the saturated surf, so a lull still travels
  // along the crest when the incoming train reaches the depth ceiling.
  edit('1.02 + dot(vec2f(.225, .105), cos(crossingPhase(xz)))',
       '.99 + dot(vec2f(.285, .134), cos(crossingPhase(xz)))');
  const first=code.indexOf('fn breakHead('),last=code.indexOf('// Approximate k*a*coth',first);
  if(first<0||last<=first)throw Error('Missing breaker head');
  edit(code.slice(first,last),`fn breakHead(depth:f32,shelter:f32,group:f32,k:f32)->f32 {
  // The maximum crest-to-trough range is (2.12 + 2*.34)*A. Limit
  // the combined height to .762 of the local depth and .134 wavelengths.
  let d = max(0.,min(depth,shelter));
  let ceiling = min(.272*d,.30/max(.001,k));
  return ceiling * (.81+.19*smoothstep(.34,1.25,group));
}

`);
  edit('    let wMain = sqrt(9.81 * TWO_PI / u_w.shoreWave.y) * u_w.shoreWave.z;','');
  edit('  let amax = breakHead(depth, S, group);\n  let gate = smoothstep(1.4, 1.05, depth / max(S, 0.05));\n  var compression',
       `  let wMain = sqrt(9.81 * TWO_PI / u_w.shoreWave.y) * u_w.shoreWave.z;
  let amax = breakHead(depth,S,group,wMain/cel);
  let gate = smoothstep(1.4, 1.05, depth / max(S, 0.05));
  var compression`);
  edit('let amax = breakHead(depth, S, coast.z);','');
  edit('let amax = breakHead(depth, S, group);','');
  edit('let a0 = min(baseAmp, amax);','let a0 = min(baseAmp,breakHead(depth,S,group,k0));',2);
  edit('let a1 = min(baseAmp * 0.45, amax * 0.5);','let a1 = .34*a0;',2);
  edit('let a = min(u_w.shoreWave.x * select(0.45, 1.0, i == 0) * env * shoal * group, amax * select(0.5, 1.0, i == 0));',
       'let a = min(u_w.shoreWave.x * env * shoal * group, amax) * select(.34,1.,i == 0);');
  edit('0.42 * min(max(-bed, 0.0), surf) + 0.035','.272 * min(max(-bed, 0.0), surf) + 0.035');

  // Advect volume from the forward face onto the trailing shoulder as
  // pressure builds. The odd skew integrates to zero, so it changes
  // neither the still-water level nor the height at either extremum.
  // Move the even part of the steep wave into its crest as it shoals.
  // E[c²]-E[c⁶] = 3/8 - 924/4096 = .1494140625, c=cos²(phi/2).
  // This sharpens the pitching train without raising mean sea level or
  // changing the crest-to-trough range or the horizontal inverse.
  const skew=code.indexOf('fn faceSkew('),core=code.indexOf('fn shoreWavesCore(',skew);
  if(skew<0||core<=skew)throw Error('Missing breaker shape');
  edit(code.slice(skew,core),`fn waveHeight(c:f32,c6:f32,s:f32,pitchK:f32)->f32 {
  let load=2.42*pitchK;
  return c*(.57+(1.42-load)*c) + (.13+load)*c6 - .84682617
       + .1494140625*load + 1.61*pitchK*c*s*s*s;
}
fn faceRise(c:f32,s:f32,pitchK:f32)->f32 {
  // Analytic negative phase derivative for surface lighting.
  let load=2.42*pitchK;
  return (.285+(1.42-load)*c+(.39+3.*load)*c*c*c*c*c)*s
       - 1.61*pitchK*s*s*(3.*c*(2.*c-1.)-.5*s*s);
}

`);
  edit('1.80 * c * c + .34 * c5 * c - .7516992 + faceSkew(c,s,pitch*k)','waveHeight(c,c5*c,s,pitch*k)');
  edit('1.8 * c0_2 + .34 * c0_6 - .7516992 + faceSkew(c0,s0,pitch*k0)','waveHeight(c0,c0_6,s0,pitch*k0)');
  edit('smoothstep(.135, .33, rel','smoothstep(.135, .267, rel',3);
  edit('.27 / k','.195 / k',3);
  edit('.55 - .88 * pitch * k','.39 - .86 * pitch * k',3);
  edit('select(.155, .39 -','select(.13, .39 -');
  edit('orbitCompression(a1, k1, depth, .155)','orbitCompression(a1, k1, depth, .13)',2);
  // Match whitewater onset to the shared height budget. Contact foam
  // on isolated obstacles and the shoreline sheet keep their own timing.
  edit('smoothstep(0.12 + 0.14 * delay, 0.3 + 0.2 * delay, rel)',
       'smoothstep(.134+.073*delay,.245+.069*delay,rel)');
  edit('smoothstep(0.18, 0.4, rel)','smoothstep(.15,.264,rel)');
  edit('smoothstep(0.3, 0.55, rel)','smoothstep(.19,.267,rel)');
  // A clearer rear face lets the green transmission show through behind
  // the cap. Bias active foam onto the leading impact and keep the
  // longer-lived froth that drifts back from a collapsed breaker.
  edit('let width = psi * (1.38 - 0.41 * b.strength);',
       'let width = psi * (1.38 - .41*b.strength + .49*smoothstep(.16,.49,a)*smoothstep(0.,.79,psi));');
  edit('mix(-0.7, -0.35, big)', 'mix(-.70, -.52, big)');
  return code;
}
