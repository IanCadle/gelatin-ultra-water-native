// Shared air/water optics. Use the fourth FFT band for visible centimetre
// waves. This layer has no displacement storage and cannot move hulls or
// break the inverse map used by the lens and buoyancy queries.
export function transform(code, id) {
  if (!['water/OceanSim.js','water/OceanSurface.js','scene/terrain.js'].includes(id)) return code;
  code = code.replaceAll('\r\n','\n');
  function edit(a, b) {
    const at = code.indexOf(a);
    if (at < 0 || code.lastIndexOf(a) !== at) throw Error('Check sea stage '+id+' near '+a.slice(0,72));
    code = code.slice(0,at) + b + code.slice(at+a.length);
  }
  function block(a,b,text) {
    const start=code.indexOf(a), end=code.indexOf(b,start);
    if(start<0 || end<start) throw Error('Check sea stage '+id+' near '+a);
    edit(code.slice(start,end),text);
  }

  if (id==='water/OceanSim.js') {
    // At 6 cm wavelength the original 8 cm Gaussian length multiplied
    // spectral energy by exp(-70). Resolve this wind band on the existing
    // 8.2 mm grid. Distant swell carries little centimetre-scale energy.
    edit('capillaryFade: 0.08,', 'capillaryFade: 0.009,');
    edit('S += jonswap(w, specAs[i], specBs[i])', `
    let shortPower = select(.39, .068, i == 1u) * smoothstep(17., 31., kl);
    S += select(1., shortPower, c == 3u) * jonswap(w, specAs[i], specBs[i])`);
    // Horizontal compression has an off-diagonal term when waves cross.
    // Transform the height derivative by the inverse transpose of that
    // Jacobian. Preserve the bounded diagonal estimate at folded crests.
    edit('let slope = b.xy / max(vec2f(1.0 + dxx, 1.0 + dzz), vec2f(0.2));',
         'var slope = b.xy / max(vec2f(1.0 + dxx, 1.0 + dzz), vec2f(0.2));');
    edit('let prev = textureLoad(dispPrevTex,', `
    let coupled = (b.xy * vec2f(1. + dzz, 1. + dxx) - b.yx * dxz) / max(jac,.25);
    slope = mix(slope, coupled, smoothstep(.19,.51,jac));
    let prev = textureLoad(dispPrevTex,`);
    return code;
  }
  if (id==='scene/terrain.js') {
    // Refract the sun through the same two wave trains seen by the eye.
    // The finite spread of short wave normals blurs the focus as the ray
    // travels into deeper water. The 12 m caustic map itself is unchanged.
    edit('let slope = dot(vec2f(1.0, 0.576166), sin(vec2f(t + phase, 1.2803688 * t + 1.37 * phase + 2.1)));',
         'let slope = dot(vec2f(1., .576166), sin(vec2f(t + phase, shortPhase(entry,t+phase))));');
    edit('depth * 0.022 * CAUSTIC_TEXELS_PER_M', 'depth * .036 * CAUSTIC_TEXELS_PER_M');
    edit('let contrast = 1.0 / (1.0 + depth * u_w.underParams.x * 1.7);',
         'let contrast = .83 / (1. + depth * u_w.underParams.x * 2.2);');
    return code;
  }

  // Advect short ripples partway with the orbital motion of the swell.
  // Mip selection must include the same deformation in both derivatives.
  edit('let uv3 = i.vXZ * invL.w; let gx3 = dxXZ * invL.w; let gy3 = dyXZ * invL.w;', `
    let uv3 = mix(i.vXZ, i.worldPos.xz, .37) * invL.w;
    let gx3 = mix(dxXZ, dxW, .37) * invL.w;
    let gy3 = mix(dyXZ, dyW, .37) * invL.w;`);
  edit('let sl3 = mix(0.53, 1.38, slick);', `
  let sl3 = mix(.50, 1.03, slick) * (.82 + .24*smoothstep(1.2, 10., u_w.shoreParams.y));`);
  edit('let littleWaves = damp.z + 0.41 * (1. - damp.z) * smoothstep(.008,.31,damp.z);',
       'let littleWaves = damp.z + .61 * (1. - damp.z) * smoothstep(.01,.32,damp.z);');
  // The dynamic FFT now carries the energy. Retain just enough sharp
  // sub-texel structure to break up the shortest crest fronts.
  edit('let capillary = mix(.109, .246, slick) * (1.02 + .79 * fetch + .86 * eddyStrength);',
       'let capillary = mix(.047, .106, slick) * (.85 + .57 * fetch + 1.08 * eddyStrength);');
  edit('let windVariance = min(1., damp.z + dot(localSlope,localSlope)) * (.0014 + .0024 * slick);',
       'let windVariance = min(1., damp.z + dot(localSlope,localSlope)) * (.00045 + .00089 * slick);');

  // Short rays can hit a submerged vertical piling, ladder or hull. A
  // reprojected ray bending past its edge is allowed to hit a deeper part
  // of the sea floor. The old planar depth test rejected that jump and
  // reproduced a perfectly straight silhouette under the wave.
  edit('var opticalPath = farP;', 'var opticalPath = farP;\n  var submergedSolid = 0.;');
  edit('let incidence = smoothstep(0.24, 0.73, viewSlope);', `
      let raised = smoothstep(.08, .52, bed - thick*viewSlope) * (1. - smoothstep(1.5, 4., thick));
      // Derive parallax from the wave alone. Driving this angle with the
      // opaque depth makes the offset jump on crossing a submerged edge.
      let nearWave = (1. - smoothstep(6.,20.,dist)) * smoothstep(.18,1.1,bed);
      let incidence = max(.77*nearWave, smoothstep(.185,.715,viewSlope));`);
  edit('let radius = .0018 + .0058 * smoothstep(.055,.24,viewSlope) + .096 * incidence * incidence;',
       'let radius = .002 + .010 * smoothstep(.055,.24,viewSlope) + .101 * incidence * incidence;');
  block('      keep = (1.0 - smoothstep(0.08 + 0.16 * spread', '      if (keep > 0.0)', `
      let trust = 1. - smoothstep(.08 + .16*spread, .28 + .54*spread, error);
      let bentLength = max(0., hit-waterDepth) / mix(viewCos,forward,limit);
      let receiver = smoothstep(.08,.54,bed-bentLength*max(.12,down)) *
                     (1. - smoothstep(1.55,4.,bentLength));
      let nearSolid = max(raised,receiver);
      let submerged = 1. - smoothstep(-.04,.06,hitY-i.worldPos.y);
      let deepEnough = smoothstep(.008,.085,hit-waterDepth) * submerged;
      keep = max(trust,nearSolid) * deepEnough * (1. - smoothstep(.486,.5,edge)) * reach;
      submergedSolid = mix(raised, receiver, keep);
      let bedPath = bed / max(.12,down);
      // When the refracted ray misses the near object, recover the same
      // attenuation as the adjacent unobstructed shelf.
      let bedRoute = mix(bentLength,min(bentLength,bedPath),mix(.26,1.,incidence));
      opticalPath = mix(opticalPath,mix(bedRoute,min(bentLength,bedPath),receiver),nearSolid*keep);
`);
  // Turbulent, shallow water attenuates the bed as a function of both the
  // view path and the scattering coefficient selected by the water preset.
  edit('let extinction = absorption * vec3f(1.2, 1.035, 1.08) * (1. + .38 * agitation);', `
    // The thin, aerated layer clinging to a submerged obstacle scatters
    // light before it reaches the eye. Fold the layer into the optical
    // depth at the actual bent hit, not the unwarped foreground silhouette.
    var bubbleExt = 0.;
    if (submergedSolid > 0.) {
      let pitch = smoothstep(.045,.58,1.-Nrm.y*Nrm.y);
      let white = min(1.,max(shoreFoam,shore.lip)+.43*residual+.63*bubbles);
      var washPower = 0.;
      if (!SKIP_WAKE && u_w.jet.x > .5) {
        let d = i.worldPos.xz-u_w.jetTrack[0].xy;
        washPower = (1.-smoothstep(2.25,12.,dot(d,d))) * smoothstep(1.,8.,abs(u_w.jet.y));
      }
      let churned = .27 + .54*pitch + 3.2*white + (1.94+1.68*pitch)*washPower;
      bubbleExt = submergedSolid * churned * min(1., .76/max(.01,opticalPath));
    }
    let extinction = absorption * vec3f(1.08, 1.03, 1.13) * (1. + .31*agitation)
                   + vec3f(u_w.underParams.x * (.88 + .63 * agitation) + bubbleExt);`);
  edit('let waterTint = mix(vec3f(.53,.385,.776), vec3f(.95,1.19,1.02), shelf);', `
  let waterTint = mix(vec3f(.66,.495,.665), vec3f(.99,1.09,.91), shelf);`);
  edit('var inscatter = (scatterCol * scatterLight * waterTint * shallows + .008 * ambient) * loss;', `
  let backscatter = scatterCol * waterTint;
  let broad = dot(backscatter, vec3f(.20,.68,.12));
  let filtered = mix(backscatter,vec3f(broad),.072);
  var inscatter = (filtered * scatterLight * shallows + .014 * ambient) * loss;`);
  edit('let volume = scatterCol * vec3f(.85,1.46,1.18) * (.79 + 2.26 * forwardLight);',
       'let volume = filtered * vec3f(1.03,1.49,1.07) * (.54 + 2.94 * forwardLight);');
  edit('let origin = vec3f(-toCam.x, camPos.y, -toCam.z);',
       'let origin = vec3f(-toCam.x, camPos.y + i.worldPos.y, -toCam.z);');
  edit('let F = F0 + (F90 - F0) * (0.5 * (rs * rs + rp * rp) - F0) / (1.0 - F0);', `
  // Smith masking accounts for neighbouring facets hiding the grazing
  // lobe. Remain continuous as the tilted normal turns away from the eye.
  let Gview = 2.*NoV / (NoV+sqrt(NoV*NoV + cone*cone*(1.-NoV*NoV)));
  let F = F0 + (F90 - F0) * (.5*(rs*rs+rp*rp)-F0) * (.24+.76*Gview) / (1. - F0);`);
  // The field itself now supplies temporal glints. Integrate a narrow
  // Gaussian slope distribution for the solar core and GGX for its skirts.
  // Unlike the old per-cell Poisson draw, every highlight travels with
  // the wind waves. The second moment of the filtered normals sets width.
  block('// Both temporal glitter samples invert', 'fn skyLod(', '');
  block('  // GGX sun specular + Poisson', '  // Aeration interrupts', `
  let aS = clamp(.87*cone, .019, .89);
  let H = normalize(sunDir + V);
  let NoH = clamp(dot(Nrm,H),0.,1.);
  let nl = max(NoL,0.);
  let cos2 = max(NoH*NoH,.001);
  let sunWidth2 = .000051 + aS*aS*.64;
  let peakD = exp((cos2-1.) / (sunWidth2*cos2)) / (PI*sunWidth2*cos2*cos2);
  let D = mix(dGgx(NoH,aS),peakD,.86*glint);
  let vis = vGgx(NoV,nl,aS);
  let Fs = fSch(dot(V,H),vec3f(F0)).x;
  var spec = sun * (PI*D*vis*Fs*nl);

`);
  return code;
}
