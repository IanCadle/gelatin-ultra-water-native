// Final web lighting corrections. Reuse the filtered procedural plates and
// per-instance coordinates. There are no additional texture reads, frame
// resources, passes, program variants or per-frame JS allocations here.
export function transform(code,id) {
  if (!['scene/jetSkiFinish.js','scene/terrain.js','scene/shoal.js','engine/PostFX.js'].includes(id)) return code;
  code=code.replaceAll('\r\n','\n');
  const edit=(from,to)=>{
    if (code.split(from).length!==2) throw Error('Check web finish '+id+' near '+from.slice(0,80));
    code=code.replace(from,()=>to);
  };
  if (id==='scene/jetSkiFinish.js') craft(edit);
  if (id==='scene/terrain.js') light(edit);
  if (id==='scene/shoal.js') fish(edit);
  if (id==='engine/PostFX.js') waterColumn(edit);
  return code;
}

function craft(edit) {
  // The sign encodes the textile flag. The pixel centre may be outside
  // a triangle at a buckle or louvre. The existing centroid varying
  // keeps its colour inside the painted patch on partially covered pixels.
  edit('let fabric = i.vCol.r < 0.0;', 'let fabric = i.paint.r < 0.0;');
  edit('var base = abs(i.vCol);','var base = abs(i.paint);');
  // Break the coarse silhouette of the suit up into folded nylon and
  // elastic. Follow the physical bend of each sleeve and reinforce the
  // vest at the two seam lines where the foam is compressed. Integrate
  // the two rows of stitching independently over their pixel footprint.
  edit('let clothHeight = folds',`
  let sleeve = smoothstep(.19,.28,abs(p.x))*(1.-grip) *
               smoothstep(.84,.93,p.y)*(1.-smoothstep(1.08,1.16,p.y));
  let foldCoord = 12.8*(p.z+.43*p.y-.62*abs(p.x))+.43*folds;
  let pleat = (.5+.5*cos(TWO_PI*foldCoord)) * sleeve *
              (1.-smoothstep(.18,.5,fwidth(foldCoord)));
  let tuck = pleat*pleat;
  let needles = panel*seamCoverage(abs(channel)-.006,.0011,max(.0005,.55*fwidth(channel)));
  let thread = 107.*(p.x-.52*p.z);
  let seam = needles*(.68+.32*cos(TWO_PI*thread)*(1.-smoothstep(.18,.48,fwidth(thread))));
  let clothHeight = .00064*seam-.0036*tuck + folds`);
  edit('rough = mix(0.79 + 0.064 * panel',`
    base = base * (1.-.31*tuck) + vec3f(.24,.125,.058)*seam;
    rough = mix(0.79 + 0.064 * panel`);
  // The two thermoplastic shells are different materials. The taller
  // mirrored visor has a dyed lower edge and a colour-shifting coating.
  // The forward wind deflector has denser smoked glass and a dark seal.
  edit('metal = 0.81;',`
    let guard = smoothstep(1.21,1.27,p.y);
    let foot = smoothstep(1.304,1.323,p.y+.22*p.x*p.x);
    let tint = mix(vec3f(.008,.016,.019),vec3f(.048,.107,.128),guard*foot);
    base = mix(base,tint,.61) * (1.-.32*brow);
    metal = .69 + .17*guard;`);
  // Hairline inlaid trim follows the curved service hatch. Salt spray
  // collects along the gasket, while the raised edge is rubbed clean.
  edit('let ridge = deck * seamCoverage(edge - 0.007, 0.002, aa);',`
  let ridge = deck * seamCoverage(edge - 0.007, 0.002, aa);
  let inlay = deck*seamCoverage(edge+.016,.0034,aa);
  let salt = deck*seamCoverage(edge-.012,.005,aa)*smoothstep(-.15,.18,folds+grain);
  // Dark moulded twill on the intake ramps and the central deck pad.
  // Filter both directions to keep the weave stable as the ski banks.
  let tow = vec2f(p.x+.83*p.z,p.x-.83*p.z)*63.;
  let fibre = cos(TWO_PI*tow)*(1.-smoothstep(vec2f(.17),vec2f(.48),fwidth(tow)));
  let intake = deck*smoothstep(.72,.88,p.z)*(1.-smoothstep(1.31,1.43,p.z));`);
  edit('base *= 1.0 + 0.125 * folds + 0.33 * ridge;',`
    let enamel = vermilion*inlay;
    base *= 1. + .18*folds + .33*ridge;
    base = mix(base,vec3f(.68,.62,.51),.74*enamel+.12*salt);`);
  edit('dielectric = 0.034;',`
    rough += .09*salt + .034*enamel;
    dielectric = 0.034;`);
  edit('base += vec3f(0.067, 0.048, 0.038) * stitch;',`
    base += vec3f(.067,.048,.038)*stitch;
    base *= 1.+intake*(.17+.45*fibre.x*fibre.y);
    rough = mix(rough,.29+.073*(fibre.x-fibre.y)+.09*folds,intake);`);
  // Retain small variations below the clearcoat. Detail is a tileable,
  // filtered normal mapped in ski space. Restrict it to exposed shoulders.
  edit('let filmGrad = -.91*beads/extent*offset;',`
  let orangePeel = select(.0,.038,paint)*(.81+.58*damp)*(1.-seal);
  let filmGrad = -.91*beads/extent*offset + orangePeel*(detail.rg-.5);`);
}

function light(edit) {
  // Damp reflected skylight inside the cavities already present in the
  // visibility bake. Keep the sun's own shadow path independent. The pier
  // receives a broad contact shadow where the planks overhang each post.
  edit('let envDiff = textureSampleLevel(skyIrrCube, linClampSmp, N, 0.0).rgb * (envScale * skyVisibility);',`
  if (surfaceMode()==1u) {
    skyVisibility = mix(.53,1.,saturate(i.vCol.r));
  } else if (surfaceMode()==5u) {
    let span = saturate((i.wPos.z-124.)/35.1);
    let underDeck = 1.65+1.28*span-hgt;
    let overlap = smoothstep(.06,.29,underDeck)*(1.-smoothstep(.54,2.67,underDeck));
    skyVisibility = 1.-overlap*(.25+.22*saturate(.5+.5*N.y));
  } else if (surfaceMode()==3u) {
    let clearance = smoothstep(-.1,1.8,hgt);
    skyVisibility = .74+.26*clearance;
  }
  let envDiff = textureSampleLevel(skyIrrCube, linClampSmp, N, 0.0).rgb * (envScale * skyVisibility);`);
  edit('let indirectSpec = envSpec * singleScatter + envDiff * multiScatter;',`
  // A reflection directed into the receiving surface is occluded.
  // Widen the response for rough materials and for the sand's thin film.
  if (surfaceMode()==0u || surfaceMode()==1u || surfaceMode()==5u) {
    let horizon = saturate(.64+dot(R,Ng));
    envSpec *= mix(horizon,1.,rough) * (.24+.76*skyVisibility);
  }
  let indirectSpec = envSpec * singleScatter + envDiff * multiScatter;`);
  // Keep the horizon of the mirrored shield readable when looking into
  // the bank. Reflections on the upward-facing glass are sky-coloured,
  // those on its lower half are filtered by the sea state and the tint.
  edit('envSpec += bounce * smoothstep(0.08, 0.69, -R.y) * 0.57;',`
    let ocean = smoothstep(-.16,.36,-R.y);
    let wetSide = bounce + sunColor*(.017*max(0.,sunDir.y));
    envSpec = mix(envSpec,wetSide,.42*crisp*ocean)+.29*ocean*bounce;
    if (visor) {
      let film = mix(vec3f(.64,1.14,1.28),vec3f(1.46,1.16,.77),smoothstep(.18,.74,1.-NoV));
      envSpec *= film*(1.13-.47*ocean);
    }`);
  edit('outgoing += envDiff * fibres * (jetSheen * rim * rim);',`
      // Retroreflective nylon lights up on a glancing fold. Its broad
      // response falls away smoothly on the wet panel and in shadow.
      let nap = saturate(dot(L,V)*.5+.5);
      outgoing += (envDiff+1.14*directDiff*nap) * fibres * (1.54*jetSheen*rim*rim);`);
  edit('outgoing += albedo * sunColor * vec3f(.059,.049,.029) * seaDay * shadeReturn * (1. - under);',`
    // Low fronds and the beach end of the pier catch warm bounce from
    // the beach. Return cooler light higher up the seaward timbers.
    let shore = smoothstep(130.,142.,i.wPos.z);
    let bounced = mix(vec3f(.083,.065,.032),vec3f(.023,.071,.079),shore);
    outgoing += albedo * sunColor * bounced * seaDay * shadeReturn * (1. - under) * skyVisibility;`);
  // Scatter transmitted sun through the thin, living tips of the coral.
  // The rough face below uses the same moving caustic pattern, with
  // less unoccluded sky in its pores and no white varnish in the shade.
  edit('let irradiance = ambient * 0.90 + sunColor * (bounce + vec3f(direct * trans * flux * diffuse));',`
    let lightCone = direct*trans*flux;
    let branch = select(0.,smoothstep(-.13,.81,-incident),living);
    let membrane = vec3f(.193,.123,.067) * branch;
    let cavities = .63+.33*porosity.b;
    let fill = .70+.19*saturate(.5+.5*N.y);
    let irradiance = ambient*(fill*cavities)
      +sunColor*(.89*cavities*bounce+lightCone*(vec3f(diffuse)+membrane));`);
}

function fish(edit) {
  // Individuals vary in body depth, tail sweep and dorsal height while
  // retaining the same centreline motion, scales and fin attachments.
  edit('let shape = vec3f(1, select(.96, .74, reef) + .24 * variation, .91 + .22 * variation);',`
  let shape = vec3f(1,select(.92,.71,reef)+.36*variation,.86+.26*variation);`);
  edit('let finPhase = a - .6 * abs(p.y) - 1.7 * span;',`
    local.y *= 1.+(.87*variation-.41)*smoothstep(.018,.134,span);
    let finPhase = a - .6 * abs(p.y) - 1.7 * span;`);
  edit('let accent = select(vec3f(.28,.47,.45), vec3f(.99,.59,.044), reef) * (.83 + .33 * variation);',`
  let fins = mix(vec3f(.29,.48,.57),vec3f(1.,.67,.054),smoothstep(.10,.61,variation));
  let accent = select(vec3f(.28,.47,.45),fins,reef)*(.83+.33*variation);`);
  edit('skin *= 1.0 + .115 * scale;',`
  let cheek = .18*smoothstep(.44,.88,variation)*flank*shoulder;
  let stripes = .5+.5*cos((uv.x-.36*uv.y+.67*uv.y*uv.y)*48.);
  skin *= 1.+.115*scale-cheek*stripes*(1.-smoothstep(.015,.056,pixel));`);
}

function waterColumn(edit) {
  // Weight the existing analytic water column by the view direction.
  // Preserve silhouettes looking down into the reef while increasing
  // the beam contrast when looking back toward the refracted sun.
  edit('let bounce = mix(.47, 1.36, .5 * dir.y + .5);',`
  let rs = -refract(-u_w.sunDirBias.xyz,vec3f(0.,1.,0.),.752);
  let intoSun = saturate(dot(rs,dir));
  let bounce = mix(.39,1.22,.5*dir.y+.5)+.22*intoSun*intoSun;`);
  edit('u_w.underParams.x * u_w.underParams.y * 2.12',
       'u_w.underParams.x * u_w.underParams.y * (2.21+.68*intoSun)');
}
