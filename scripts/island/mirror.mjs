// Browser island. The existing half-resolution mirror sees objects outside
// the main camera, including the moving hull. Keep its depth attachment and
// use that information to place the reflection on the displaced wave.
export function transform(source,id) {
  if(!['main.js','engine/PlanarReflection.js','water/OceanSurface.js'].includes(id))return source;
  let code=source.replaceAll('\r\n','\n');
  function edit(from,to){
    if(code.split(from).length!==2)throw Error('Update mirror transform on '+id+' near '+from.slice(0,68));
    code=code.replace(from,()=>to);
  }
  if(id==='main.js'){
    edit('reflection.colorView, _activeCam.forward, _activeCam.fovY, _activeCam.aspect);',
         'reflection.colorView, _activeCam.forward, _activeCam.fovY, _activeCam.aspect, reflection.depthView);');
    return code;
  }
  if(id==='engine/PlanarReflection.js'){
    edit('usage: GPUTextureUsage.RENDER_ATTACHMENT,',
         'usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,');
    edit("depthStoreOp: 'discard',","depthStoreOp: 'store',");
    edit('    this.reflEye.set(rEye);',`
    // X, Y and W remain the original clip-to-texture transform, shared
    // with river and wet sand. Ocean uses only camera-relative directions
    // (w=0) and the previously unused Z row. For a reflected camera C and
    // vector D, z(C+rD) = z(C)+r*z(D), w(C+rD) = r*w(D). z(C) is the
    // projection translation, also valid on non-oblique fallback frames.
    this.textureMatrix[2] = this.reflViewProj[2];
    this.textureMatrix[6] = this.reflViewProj[6];
    this.textureMatrix[10] = this.reflViewProj[10];
    this.textureMatrix[14] = obProj[14];
    this.reflEye.set(rEye);`);
    return code;
  }

  edit('@group(1) @binding(2) var reflTex: texture_2d<f32>;',
       '@group(1) @binding(2) var reflTex: texture_2d<f32>;\n@group(1) @binding(3) var reflectedDepth: texture_depth_2d;');
  const layout="{ binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },";
  edit(layout,layout+"\n        { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth', viewDimension: '2d' } },");
  edit('aspect = 16 / 9) {','aspect = 16 / 9, reflDepth = resolvedDepthView) {');
  edit('this._bg1Key[2] !== reflView)', 'this._bg1Key[2] !== reflView || this._bg1Key[3] !== reflDepth)');
  edit('this._bg1Key = [opaqueColorView, resolvedDepthView, reflView];',
       'this._bg1Key = [opaqueColorView, resolvedDepthView, reflView, reflDepth];');
  edit('{ binding: 2, resource: reflView },',
       '{ binding: 2, resource: reflView },\n          { binding: 3, resource: reflDepth },');

  // A crest seen from the waterline can have an exposed pier or a cliff
  // directly behind it. The straight depth at that pixel belongs to the
  // *air* ray. Reusing it for extinction, contact foam or a failed colour
  // lookup stamps an undistorted copy of that silhouette through the wave.
  // Keep the original contact path at the waterline and over shallow sand.
  const nearWave='let nearWave = (1. - smoothstep(6.,20.,dist)) * smoothstep(.18,1.1,bed);';
  edit(nearWave,'');
  edit('var keep = 0.0;', 'var keep = 0.0;\n    var transmission = 1.;');
  edit('let path = min(thick, bed / max(0.12, down));', `
      ${nearWave}
      let crossWave = min(1.,1.28*nearWave) * (1.-smoothstep(.11,.25,viewSlope))
                    * smoothstep(.22,.95,thick) * min(1.,amount);
      let bedPath = bed / max(0.12,down);
      let path = mix(min(thick,bedPath),bedPath,crossWave);`);
  edit('let nearSolid = max(raised,receiver);','let nearSolid = max(max(raised,receiver),crossWave);');
  edit(`      submergedSolid = mix(raised, receiver, keep);
      let bedPath = bed / max(.12,down);`,`
      // A valid bent ray can still hit submerged timber. If it misses,
      // return the in-scattering of the water instead of unwarped timber.
      if (keep > 0.) {
        refracted = textureSampleLevel(sceneColorTex, linClampSmp, ruv, 0.).rgb;
      }
      transmission = mix(1.,keep,crossWave);
      keep = max(keep,crossWave);
      submergedSolid = mix(raised,receiver,keep);
      thick = mix(thick,bed/viewSlope,crossWave);`);
  edit(`      if (keep > 0.0) {
        refracted = textureSampleLevel(sceneColorTex, linClampSmp, ruv, 0.0).rgb;
      }`,'');
  edit('T = exp(-(extinction + .063 * aeration)', 'T = transmission * exp(-(extinction + .063 * aeration)');

  // The two fine FFT bands store both slope and squared slope. Widen
  // their integration footprints as they recede. A sharper tap and a
  // blur on the reflected colour alone leave thin silver contours at
  // grazing angles. Filtering both moments instead moves this energy
  // from individual normals into the specular lobe.
  edit('let gx3 = mix(dxXZ, dxW, .37) * invL.w;',`
    let oblique = smoothstep(.009,.092,max(fwXZ.x,fwXZ.y));
    let fineFilter = 1.08 + .65*oblique;
    let gx3 = mix(dxXZ, dxW, .37) * (invL.w*fineFilter);`);
  edit('let gy3 = mix(dyXZ, dyW, .37) * invL.w;',
       'let gy3 = mix(dyXZ, dyW, .37) * (invL.w*fineFilter);');
  edit('slopeArray, linRepSmp, uv2, 2, gx2, gy2)',
       'slopeArray, linRepSmp, uv2, 2, gx2*(1.+.39*oblique), gy2*(1.+.39*oblique))');
  // The very shortest wind ripples are below even the finest FFT tile.
  // Their variance is largest on the windward shoulder and falls away
  // under the film on wet sand. Integrate over each pixel's actual
  // footprint, also when looking along (rather than across) the swell.
  edit('let windVariance = min(1., damp.z + dot(localSlope,localSlope)) * (.00045 + .00089 * slick);',`
  let unresolvedWind = smoothstep(.006,.073,footprint);
  let chop = min(1.,damp.z + dot(localSlope,localSlope));
  let windVariance = chop * (.00063 + .00147*slick + unresolvedWind*(.0022 + .0015*slick));`);
  // Smith masking and the measured slope variance already remove much
  // grazing energy. Use its cosine in the polarized Fresnel integral too.
  // A single angular variance keeps very oblique facets from flashing
  // white as their normals cross the eye direction.
  edit('let F90 = max(1. - .54 * sqrt(cone), F0);',
       'let F90 = max(1. - .29 * sqrt(cone), F0);');
  edit('let fCos = min(1.,sqrt(NoV*NoV + grazing*(.004 * smoothstep(.025,.16,footprint) + .38*cone*cone)));',`
  let fCos = min(1.,sqrt(NoV*NoV + grazing*(.76*cone*cone+.0028*unresolvedWind)));`);
  // During take-off the ski still masks part of the sky seen from below.
  // Approximate its projected solid angle using the existing closest point
  // on the pitched keel. Lateral occlusion falls off sooner than the return
  // directly under the hull. The sun keeps its own projected silhouette.
  edit('hullShade = exp(-dist2*7.3)*(1.-smoothstep(.38,.94,-gap));',`
      let solidAngle = (1.-smoothstep(.65,4.,dist2))/(1.+2.95*dist2+5.9*r2);
      hullShade = solidAngle*(1.-smoothstep(.38,.94,-gap));`);
  edit('let reflected = F * mix(.73, 1., max(immersion, smoothstep(.03,.53,vth)));',
       'let reflected = F * mix(.86, 1., max(immersion, smoothstep(.03,.53,vth)));');
  const start=code.indexOf('  let horizon = R.y + .052 * min(i.worldPos.y, 0.);');
  const end=code.indexOf('  let aS = clamp(.87*cone',start);
  if(start<0||end<=start)throw Error('Lost water mirror region');
  edit(code.slice(start,end),`
  // Facets tilt past horizontal on a passing crest. A reflected ray
  // travelling back into the adjacent wave inherits its filtered body
  // colour. Let the rough cone straddle the horizon without a hard cut.
  // A trough sees a smaller solid angle of sky than its crest. Allow the
  // neighbouring swell to mask the horizon, keeping a smooth penumbra
  // even when the mirror ray points just below the waterline.
  let horizon = R.y + .096 * min(i.worldPos.y,0.) - .074*core;
  let skyView = smoothstep(-.064-1.26*cone,.084+1.53*cone,horizon);
  var refl = body;
  if (skyView > 0.) {
    var planar = vec4f(0.);
    if (u_w.underFlags.w > .5 && depthBelow > -.26) {
      // Seed the reflection ray near its receiver. An offshore hull
      // can be metres from the fragment even when the beach is far away.
      var span = clamp(2.2+.86*sh.y,2.2,32.)*(1.-.8*immersion);
      if (!SKIP_WAKE && u_w.jet.x > .5) {
        let toward = u_w.jetTrack[0].xy-i.worldPos.xz;
        let sq = dot(toward,toward);
        if(sq<100.) {
          let along = dot(toward,R.xz);
          let align = smoothstep(-.35,.28,along)*(1.-smoothstep(.8,6.25,sq-along*along));
          span = mix(span,max(.32,along),align*(1.-smoothstep(45.,100.,sq)));
        }
      }
      span *= 13.7*u_w.opticsParams.z;
      let origin = vec3f(-toCam.x,camPos.y+i.worldPos.y,-toCam.z);
      let ray = origin+span*R;
      let pc = u_w.reflMatrix*vec4f(ray,0.);
      var puv = pc.xy/max(.001,pc.w);
      if (pc.w>.001 && all(abs(puv-.5)<vec2f(.5))) {
        var nearHit = 0.;
        var above = 1.;
        if (dist < 24. && cone < .205 && span>.0) {
          let size = vec2i(textureDimensions(reflectedDepth));
          let px = clamp(vec2i(puv*vec2f(size)),vec2i(0),size-1);
          let depth = textureLoad(reflectedDepth,px,0);
          if (depth > 0.) {
            // Recover the world point on the mirror ray, including the
            // oblique clipping plane. Project that point onto the actual
            // reflected direction and reproject once. At a flat interface
            // origin and R are parallel, making the UV correction zero.
            let ratio = u_w.reflMatrix[3].z / max(1.e-5,depth*pc.w-pc.z);
            let along = min(48.,span + (ratio-1.)*dot(ray,R));
            let confidence = (1.-smoothstep(14.,24.,dist)) * (1.-smoothstep(.12,.205,cone));
            let corrected = (max(.04,along)-span)*confidence;
            let projR = u_w.reflMatrix*vec4f(R,0.);
            let delta = (projR.xy-puv*projR.w)*(corrected/max(.14,pc.w+projR.w*corrected));
            // Bound motion across a foreground silhouette. An intersection
            // behind the crest falls back to sky rather than a clipped copy.
            puv += delta * (.032*inverseSqrt(.001024+dot(delta,delta)));
            let hitY = ratio*ray.y-camPos.y;
            let exposed = smoothstep(-.38,.08,hitY-i.worldPos.y)*smoothstep(-.45,.09,along);
            above = mix(1.,exposed,confidence);
            nearHit = confidence*(1.-smoothstep(1.,13.,along));
          }
        }
        let edge = max(abs(puv.x-.5),abs(puv.y-.5));
        let exposureP = (1.-smoothstep(.458,.5,edge))*smoothstep(-.26,.22,depthBelow);
        // A short reflected path subtends fewer texels. Resolve the ribs
        // on a hull and ropes on the pier without sharpening the horizon.
        let level = clamp(log2(max(cone*(73.-44.*nearHit),1.)),0.,6.);
        planar = textureSampleLevel(reflTex,linClampSmp,puv,level)
               * (exposureP*above*planarFade(camPos.y));
      }
    }
    var incoming = planar.rgb;
    if (planar.a < 1.) {
      let lod = clamp(log2(max(cone*326.,1.)),0.,skyMaxLod);
      incoming += skyLod(R,lod)*(1.-planar.a);
    }
    refl = mix(body,incoming,skyView);
  }

`);
  // The beam's finite solid angle and the unresolved slope distribution
  // convolve. In bright wind, broaden the normalised core and reduce the
  // weight of its long GGX tails. Golden-hour and sheltered reflections
  // retain their narrower, moving streaks. No time-varying noise or taps.
  edit('let sunWidth2 = .000051 + aS*aS*.64;',
       'let sunWidth2 = .000051 + aS*aS*(.69 + .24*daylight);');
  edit('let D = mix(dGgx(NoH,aS),peakD,.86*glint);',
       'let D = mix(dGgx(NoH,aS),peakD,glint*(.86+.12*daylight));');
  return code;
}
