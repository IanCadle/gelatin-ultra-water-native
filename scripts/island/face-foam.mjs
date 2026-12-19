// Separate the aerated water column from the film which actually floats on
// top of it. The coast history carries air for several seconds. A steep
// bore can run through that cloud before much of it reaches the surface.
// Keep the original cloud for absorption, underwater views and spray.
const skin=`
  // Use the primary train's displaced travel time. The overturning mesh
  // leaves the peak at phase zero and arrives about half a radian ahead.
  // All phase windows close at both ends of the wrapped interval.
  let surfBand=smoothstep(.16,.44,shore.wave0.x)*(1.-smoothstep(6.5,11.,depthBelow));
  let phaseFace=shore.wave0.w-TWO_PI*floor((shore.wave0.w+PI)/TWO_PI);
  let crestFall=smoothstep(-.66,-.12,phaseFace)*(1.-smoothstep(.025,.51,phaseFace));
  let spentSide=smoothstep(.08,.78,phaseFace)*(1.-smoothstep(1.64,2.92,phaseFace));
  let contactSkin=max(i.flow.z,max(history.w,0.));
  let exposedFace=surfBand*(1.-smoothstep(.0,.28,contactSkin));
  let activeFilm=crestFall*max(shore.lip*exposure,shoreFoam);
  let downhill=clamp(dot(localSlope,localSlope),0.,1.);
  let fallFilm=max(activeFilm,shoreFoam*(.095+.32*spentSide));
  // Crossed ripples feed detached flecks but never fill an entire face.
  let frontFilm=max(fallFilm, wash*(.24+.55*crestFall));
  let capSupply=mix(shoreFoam,max(i.flow.z,frontFilm),exposedFace);
  let rollWash=mix(wash,max(i.flow.z,wash*(.17+.75*crestFall)),exposedFace);
  let carry=1.-exposedFace*(.72-.49*spentSide);
  let remnants=max(0.,residual-.112*exposedFace)*carry;
  let spentFilm=min(remnants,history.y*carry);
  let surfaceAir=max(bubbles,max(capSupply,spentFilm));
  foam*=1.-exposedFace*(.72-.66*crestFall);
`;

const advection=`
    // Surface shear follows the wind along the swell. Gravity drives the
    // liquid downhill on either side of a tipping wave. Only the bounded,
    // staggered parcel ages multiply local velocities, so the field does
    // not stretch or jump as time accumulates.
    let headWind=u_w.shoreParams.zw*(min(.47,.028*u_w.shoreParams.y)*crestFall);
    let descent=localSlope*(.82*inverseSqrt(1.+dot(localSlope,localSlope)));
    let slip=exposedFace*(headWind-descent);
    let drift=(stream*mix(transport,.06,shallow)+slip)*(FLOW_T*(1.-.82*turnRate));
`;

const pile=`
    // Use the displaced cylinder normal to put the pressure tongue on the
    // upstream part of the pile. Flow separates on both flanks. A thinner
    // ribbon follows the converging current behind the post.
    let nose=-dot(shore.dir,radial)*inverseSqrt(r2);
    let flank=1.-abs(nose);
    let stern=smoothstep(.26,.88,-nose);
    let strike=smoothstep(-.31,.78,nose);
    let curved=turnRate*flank;
    let around=stream-radial*(dot(stream,radial)/r2);
    stream+=around*(.29*curved);
    pileFilm=i.flow.z*turnRate*(.23+.69*strike+.32*curved+.14*stern);
`;

const cap=`
    // The smooth billow field marks neighbouring groups of bubbles,
    // while the plate supplies the fine walls. Let groups run slightly
    // ahead of the crest as tongues, with clear channels between them.
    let tongue=smoothstep(.20,.71,billows.g+.39*(billows.r-.5));
    let crownSupply=activeFilm*(.61+.53*tongue);
    let shifted=phaseFace+.27*(tongue-.5);
    let traceFall=smoothstep(-.92,-.19,shifted)*(1.-smoothstep(.015,.45,shifted));
    let airborne=shore.lip*exposure*traceFall;
    let laceHead=clamp(crownSupply+.26*airborne*tuft,0.,1.);
    let pouring=mix(waveBand*max(lip,crown*smoothstep(.12,.76,capSupply)),
                    laceHead,exposedFace);
    let drainage=waveBand*(1.-crown)*(1.-max(leadingEdge,i.flow.z));
    let room=exposedFace*(1.-crestFall);
    let rawRaft=spill*(1.-drainage*(.52-.4*tuft))+pouring*(.08+.29*tuft);
    let raft=clamp(rawRaft*(1.-room*(.18+.29*downhill))+
                   exposedFace*airborne*(.025+.17*tongue),0.,1.);
`;

export function transform(source,id){
  if(id!=='water/OceanSurface.js')return source;
  let code=source.replaceAll('\r\n','\n');
  function edit(a,b){
    if(code.split(a).length!==2)throw Error('Check wave face near '+a.slice(0,70));
    code=code.replace(a,()=>b);
  }
  function span(a,b,replace){
    const start=code.indexOf(a),end=code.indexOf(b,start);
    if(start<0||end<=start)throw Error('Check wave face block '+a);
    const text=code.slice(start,end);
    edit(text,replace(text));
  }
  // Only the surface film uses this lifetime. Preserve the three close
  // bubble scales and the wet-sand solver, including their original gates.
  const skinTerms={shoreFoam:'capSupply',residual:'remnants',air:'surfaceAir',wash:'rollWash','history.y':'spentFilm'};
  span('  // --- Foam erosion & billow shading','  // Composite wind flecks',block=>
    skin+block.replace(/\/\/[^\n]*|\b(?:shoreFoam|residual|air|wash|history\.y)\b/g,term=>skinTerms[term]??term));
  edit('  var turnRate = 0.;','  var turnRate = 0.;\n  var pileFilm=0.;');
  const turn='    turnRate = 1. - smoothstep(.0, 1., gap);';
  edit(turn,turn+pile);
  edit('    let drift = stream * (FLOW_T * mix(transport, 0.06, shallow)) * (1. - .82 * turnRate);',advection);
  span('    let pouring=waveBand','    let filled=smoothstep(.68,.99,raft);',()=>cap);
  // Contact of the moving waterline with a post or a hull remains active
  // even if the incoming face is optically clear.
  edit('    let rockWash = i.flow.z;',`    let rockWash = i.flow.z;
    sCover=max(sCover,pileFilm*(.42+.58*pockets));`);
  edit('      dens = max(spill, max(rim, sCover));',
       '      dens=max(max(raft*exposedFace,pileFilm),max(spill*(1.-room*.44),max(rim,sCover)));');
  edit('  cover = max(cover, max(0.73 * collar, crestLace));',
       '  cover=max(cover,max(.73*collar,crestLace*(1.-.66*exposedFace*(1.-crestFall))));');
  return code;
}
