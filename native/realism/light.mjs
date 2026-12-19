// Native coastal daylight. The same sky cube lights the beach, boat and
// water, including the reflected environment and diffuse irradiance maps.
export function transform(code, id) {
  function edit(before, after) {
    const start = code.indexOf(before);
    if (start < 0 || code.indexOf(before, start + 1) >= 0) {
      throw new Error('Check native daylight transform in ' + id + ' near ' + before);
    }
    code = code.slice(0, start) + after + code.slice(start + before.length);
  }

  if (id === 'main.js') {
    // Carry the light through the regular view settings so the tour can
    // precompute the next sky without touching the active view's uniforms.
    edit('function frameInland(name) {', `for (const [name, settings] of Object.entries(sceneSun)) {
  const coast = !isInland(name) && name !== 'Golden hour' && name !== 'Underwater';
  settings[3] = coast ? Math.min(1, Math.max(0, (settings[0] - 8) / 16)) : 0;
}

function frameInland(name) {`);
    edit('function setSun(elevation, azimuth, cloudCoverage = .36) {',
      'function setSun(elevation, azimuth, cloudCoverage = .36, daylight = sky.params.daylight) {');
    edit('p.cloudCoverage !== cloudCoverage) {', 'p.cloudCoverage !== cloudCoverage || p.daylight !== daylight) {');
    edit('Object.assign(p, { elevation, azimuth, cloudCoverage });',
      'Object.assign(p, { elevation, azimuth, cloudCoverage, daylight });');
    // Keep the mist at altitude. A clearer near field separates the pier
    // and first row of palms from the silver-blue ridges behind them.
    edit('f[207] = sp.optics[3] / (1 + Math.max(0, eye[1]) * 0.024);',
      `const airPath = 1 + Math.max(0, eye[1]) * 0.024;
  f[207] = sp.optics[3] / airPath * (1 - .24 * sky.params.daylight / airPath);`);
    // Follow the existing eye adaptation through a rolling wave or dive.
    edit('post.params.droplets = waterline.droplets;', `post.params.droplets = waterline.droplets;
  const aboveWater = look.underwater === 1 ? Number(!frameSubmerged) : (uwComp - look.underwater) / (1 - look.underwater);
  post.params.daylight = sky.params.daylight * Math.min(1, Math.max(0, aboveWater));`);
  }

  if (id === 'scene/sky.js') {
    edit('cloudCoverage: 0.38, sunIntensity: 9', 'cloudCoverage: 0.38, sunIntensity: 9, daylight: 0');
    edit('function matchesSky(next, p, elevation, azimuth, cloudCoverage) {',
      'function matchesSky(next, p, elevation, azimuth, cloudCoverage, daylight = p.daylight) {');
    edit('return next && next.elevation === elevation', 'return next && next.daylight === daylight && next.elevation === elevation');
    edit('[elevation, azimuth, cloudCoverage = .36]', '[elevation, azimuth, cloudCoverage = .36, daylight = 0]');
    edit('matchesSky(next, this.params, elevation, azimuth, cloudCoverage)',
      'matchesSky(next, this.params, elevation, azimuth, cloudCoverage, daylight)');
    edit('elevation, azimuth, cloudCoverage, row: 0', 'elevation, azimuth, cloudCoverage, daylight, row: 0');

    // The atmosphere already attenuates blue light in the direct beam.
    // Give the key a gentle warm bias and use the spare uniform component
    // for the marine return and cloud scattering in the bake only.
    edit('sunColor[0] = T[0] * sc;', 'sunColor[0] = T[0] * sc * (1 + .125 * p.daylight);');
    edit('sunColor[1] = T[1] * sc;', 'sunColor[1] = T[1] * sc * (1 + .096 * p.daylight);');
    edit('sunColor[2] = T[2] * sc;', 'sunColor[2] = T[2] * sc * (1 + .053 * p.daylight);');
    edit('f[19] = 0;', 'f[19] = p.daylight;');
    edit('return textureSampleLevel(skyViewTex, linSmp, toSub(vec2f(u, v), SKY_RES), 0.0).rgb;',
      `let clear = textureSampleLevel(skyViewTex, linSmp, toSub(vec2f(u, v), SKY_RES), 0.0).rgb;
  let seaLight = u_atmo.sunColor.rgb * (u_atmo.sunColor.w * max(sunDir.y, 0.0));
  let horizon = 1.0 - smoothstep(0.0, 0.54, d.y);
  return clear + seaLight * vec3f(0.017, 0.047, 0.064) * (0.34 + 0.66 * horizon);`);
    edit('let body = WATER_BODY * (sunColor * max(sunDir.y, 0.0) + up);',
      `let bounce = WATER_BODY + u_atmo.sunColor.w * vec3f(0.014, 0.045, 0.049);
    let body = bounce * (sunColor * max(sunDir.y, 0.0) + up);`);

    // Over open water the height and moisture of the trade-wind layer
    // vary by several hundred metres across a bank. Bend the distant
    // noise volume in world space. Both the sun and camera march the same
    // field, including across cube edges and staged tour strips.
    edit('let field = textureSampleLevel(clouds, repeatSmp, cloudUV(p), 0.0);',
      `let offshore = u_atmo.sunColor.w * smoothstep(8.0, 70.0, dot(p.xz, p.xz));
  let winds = sin(vec3f(dot(p.xz, vec2f(0.37, 0.22)),
                        dot(p.xz, vec2f(-0.23, 0.44)),
                        dot(p.xz, vec2f(0.90, -0.21))));
  let drift = vec3f(1.45 * winds.y + 0.36 * winds.x,
                    0.77 * winds.x + 0.57 * winds.y,
                    1.07 * winds.x - 0.33 * winds.z);
  let field = textureSampleLevel(clouds, repeatSmp, cloudUV(p + offshore * drift), 0.0);`);
    edit('let weather = field.r + 0.085 * (field.a - 0.5);',
      `let weather = field.r + 0.085 * (field.a - 0.5)
    + offshore * (dot(winds, vec3f(-0.027, 0.029, 0.008)) + 0.005)
    - u_atmo.sunColor.w * (0.058 * (field.g - 0.47) + 0.038 * (field.a - 0.5));`);
    edit('let y = h - 0.23;',
      'let y = h - (0.23 + 0.072 * u_atmo.sunColor.w) - offshore * (0.169 * winds.y - 0.134 * winds.z);');
    edit('let fade = smoothstep(0.025, 0.115, d.y);',
      `let fade = mix(smoothstep(0.025, 0.115, d.y), smoothstep(0.034, 0.161, d.y), u_atmo.sunColor.w);`);
    edit('return od * 8.0;', 'return od * (8.0 + 3.2 * u_atmo.sunColor.w);');
    edit('let threshold = 0.81 - coverage * 0.49;',
      `let coast = u_atmo.sunColor.w;
  let threshold = 0.81 - coverage * 0.49 - 0.022 * coast;`);
    // The sun breaks through thin rims while sky and sea light reach the
    // dense bases. The terms reuse the existing solar optical depth.
    edit('let inscatter = ambient * (0.68 + 0.6 * h) + sunlight;',
      `let clearLight = ambient * (0.68 + 0.6 * h) + sunlight;
    let crown = smoothstep(0.04, 0.62, h);
    let baseLight = ambient * vec3f(0.78, 1.01, 1.28) * (0.88 + 0.42 * crown);
    let beam = 0.009 + 0.063 * diffuse + (0.213 + 0.085 * crown + 0.58 * silver) * direct;
    let inscatter = mix(clearLight, baseLight + sun * beam, coast);`);
  }

  if (id === 'engine/PostFX.js') {
    // A daylight meter correction and steeper AgX mids open up sunlit
    // sand without lifting deep shade. Retain the existing exposure history.
    edit('cf[0] = p.exposure;', `const daylight = p.daylight ?? 0;
    cf[0] = p.exposure * (1 + 0.43 * daylight);`);
    edit('cf[6] = p.contrast; cf[7] = p.saturation;',
      'cf[6] = p.contrast + 0.125 * daylight; cf[7] = p.saturation - 0.028 * daylight;');
    edit('cf[12] = this._frame; cf[13] = 0;', 'cf[12] = this._frame; cf[13] = daylight;');
    // Shoulder applied to the peak channel after conversion to display
    // primaries. Scale RGB together so bright foam and sun glints retain hue.
    edit('return clamp(REC2020_TO_SRGB * pow(max(c, vec3f(0.0)), vec3f(2.2)), vec3f(0.0), vec3f(1.0));',
      `let display = REC2020_TO_SRGB * pow(max(c, vec3f(0.0)), vec3f(2.2));
  let peak = max(display.r, max(display.g, display.b));
  let excess = max(0.0, peak - 0.89);
  let roll = excess * excess / ((0.11 + excess) * max(peak, 0.89));
  return clamp(display * (1.0 - u_p.framePad.y * roll), vec3f(0.0), vec3f(1.0));`);
  }
  return code;
}
