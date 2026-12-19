// Inland gorge only. Reuse the atlas and its world-space gradient helpers.
// The coast has its own tidal material and never enters valleyLight.
export function transform(code,id) {
  if (id!=='scene/terrain.js') return code;
  const start=code.indexOf('fn valleyLight('), end=code.indexOf('\n}',start);
  if(start<0||end<start) throw Error('Missing valley lighting stage');
  let valley=code.slice(start,end);
  function edit(key,value) {
    if(valley.split(key).length!==2) throw Error('Check gorge material near '+key);
    valley=valley.replace(key,()=>value);
  }
  // Keep the structural folds continuous through a bend. A normal-weighted
  // warp tore the broad seams across faces with different orientations.
  edit('jointPos += wall * vec3f(', 'jointPos += .47 * vec3f(');
  edit('let rock = stoneDetail(p * vec3f(0.43,0.72,0.43) + vec3f(0.36,0.06,0.17), Ng);',`
    // The exposed grain and its normal map must use identical projections,
    // even on the narrow returns of a cleft. Never differentiate the weights.
    let stonePos = p * .279 + vec3f(.34,.18,.53);
    let stoneDx = dpdx(stonePos);
    let stoneDy = dpdy(stonePos);
    // The interpolated normal can turn well before the actual lip. Keep
    // its soft blend except when a projected footprint nearly collapses.
    let axis2 = Ng * Ng;
    let area = cross(stoneDx,stoneDy);
    let projected = area*area / max(1e-20,dot(area,area));
    let fades = smoothstep(vec3f(.0025),vec3f(.125),projected);
    let weights = axis2*axis2 * (fades+.001) + .036*projected*projected;
    let axes = weights / dot(weights,vec3f(1.));
    let face = shotStone(stonePos,axes,6,stoneDx,stoneDy);
    var pores = PhotoRelief(vec3f(0.),1.);
    if (!mirror) {
      pores = surfaceSlope(stonePos,axes,7,stoneDx,stoneDy);
    }
    // Extract the organic pattern from a different plate and frequency.
    // A second set of colonies can collect in humid near-vertical joints.
    let colony = shotStone(stonePos*3.67,axes,8,stoneDx*3.67,stoneDy*3.67).rgb;
    let spores = smoothstep(.012,.173,colony.g-.5*(colony.r+colony.b));`);
  edit('let cracks = max(base.g, 0.78 * rock.g);',`
    let cracks = max(base.g, .65 * (1.-smoothstep(.10,.30,face.g)));
    let mineral = linearPlate(face.rgb);
    let stain = smoothstep(.005,.099,face.r-face.b);
    let cavity = clamp(.70+.58*base.r-.48*cracks,.34,1.16)*pores.occlusion;`);
  edit('0.3 * blotch.r + rock.b * 0.12','0.3 * blotch.r + stain * 0.12');
  edit('let ledges = 0.5 * flat + base.b * 0.69 + 0.34 * blotch.b + 0.17 * cracks;',`
    let bench = smoothstep(-.27,.91,Ng.y);
    let ledges = .38*bench + .27*base.b + .18*blotch.b + .27*cracks;
    let deposit = mix(vec3f(1.,1.18,1.32),vec3f(1.62,1.32,1.07),oxide);
    let stratum = mix(stone, mineral * deposit, .76);`);
  edit('smoothstep(0.5,0.77,ledges + 0.14 * damp + 0.32 * (rock.r - 0.5))',
    'smoothstep(.57,.88,ledges + .104*damp + .29*(spores-.29) + .19*(1.-pores.occlusion) + .26*(.37-face.g))');
  edit(`let moss = mix(vec3f(0.009,0.024,0.007),vec3f(0.104,0.168,0.041),smoothstep(0.31,0.78,rock.b + 0.35 * (base.r-0.5)));
    let cavity = clamp(0.17 + base.r * 1.04 + 0.63 * rock.r + 0.38 * (rock.b - 0.5) - 0.76 * cracks,0.17,1.49);
    color = mix(stone, moss, growth) * cavity;`,`
    let fresh = smoothstep(.22,.87,spores + .18*damp + .51*(.52-base.r));
    let moss = mix(vec3f(.061,.052,.022),vec3f(.036,.072,.017),fresh)
             * clamp(.054+1.68*colony.g+.58*face.g,.29,1.47);
    color = mix(stratum, moss, growth) * cavity;`);
  edit('mix(stained, moss, lichen)','mix(mix(stained,stratum,.75), moss, lichen)');
  edit(`let valleyUV = vec2f(p.x+.67*p.z,p.y+.24*p.z)*.24;
    let talus = textureSample(sandTex,linRepSmp,valleyUV,12);
    color = mix(color,linearPlate(talus.rgb)*(.6+.51*cavity)*(1.-.58*wet),.45*(1.-growth));`,'');
  // The coarse shape now comes from the mesh, and the filtered pore normals
  // supply fine relief. Screen derivatives of height left 2x2 highlights.
  edit(`var bump = (base.r * 0.133 - 0.041 * base.g) * (.69 + .31 * nearDetail)
             + (0.008 + 0.018 * nearDetail) * (rock.r + .28 * rock.g);`,'');
  edit('bump *= 1.0 - 0.86 * bar;','');
  edit('(0.48 + rock.r)','(.61 + face.g)');
  edit('N = materialNormal(p, N, bump);',`let poreSlope = pores.offset - Ng * dot(Ng,pores.offset);
      N = normalize(N + poreSlope*(1.18-.31*growth)*(1.-.88*bar));`);
  edit('specular = (0.035 + 0.22 * wet)',`let polish = saturate((.86-face.a)*3.+.76*wet);
      specular = (.016+.136*wet) * (.51+.65*polish) * (1.-.79*growth) * cavity`);
  edit('ambient = (0.54 + 0.29 * flat) * (0.73 + 0.32 * cavity);',
    'ambient = (.50 + .32*bench) * (.47 + .56*cavity);');
  // Sheltered rock sees some warm light reflected by the opposite wall.
  // Leave the sky itself, haze, vegetation and submerged surfaces unchanged.
  edit('let lit = color * sky * ambient +',`let shelter = select(1.-saturate(ambient),0.,leaf || below > .03);
  let indirect = mix(sky,dot(sky,vec3f(.213,.715,.072))*vec3f(1.33,1.05,.77),.61*shelter);
  let lit = color * indirect * ambient +`);
  return code.slice(0,start)+valley+code.slice(end);
}
