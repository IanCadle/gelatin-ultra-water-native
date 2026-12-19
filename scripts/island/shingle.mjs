// Cleave the shared coastal outcrop before computing its normals, LOD,
// wet contact, colonies and wave boundaries. Intersections with inclined
// planes truncate the rounded crown. The submerged foot retains its fit.
const headland=`
    const exposed=Math.max(0,Math.min(1,(y+.27)*2.17));
    const cutWeight=exposed*exposed*(3-2*exposed);
    const rakeBed=.84*y-.36*x+.35*z;
    const crossBed=.71*x+.43*y+.48*z;
    const shoulder=.42*x+.78*y-.41*z;
    const ribbed=refine ? .74 : .85;
    const floorCap=roundedMin(
      (.726+.05*grain)/Math.max(.31,rakeBed),
      (ribbed+.077*grain)/Math.max(.31,crossBed),.093);
    const dropped=roundedMin(floorCap,
      (.81+.056*n)/Math.max(.31,shoulder),.18);
    // Faults only penetrate where their outcrop is exposed. Stop the
    // fissures at different points along the scarp, leaving intact
    // shelves on the other side of the rock.
    const release=groove(bed-.32-.29*joint+.077*n,refine ? .069 : .14)
      *Math.max(0,Math.min(1,(.32-joint)*1.46));
    const undercut=groove(bed+.11-.024*grain,.154)
      *Math.max(0,.51-.37*joint+.31*n);
    const slip=.122*Math.tanh(5.47*(joint-.15))*Math.max(0,bed);
    d+=cutWeight*(.89*(roundedMin(d,dropped,.115)-d)
      + .051*grain + .64*slip - .08*release - .095*undercut);
    pocket+=cutWeight*(.56*release+.47*undercut);
`;

function stone(source) {
  let code=source.replaceAll('\r\n','\n');
  function edit(a,b){
    if(code.split(a).length!==2) throw Error('Check basalt near '+a);
    code=code.replace(a,()=>b);
  }
  edit('    const h = y * d;',headland+'    const h = y * d;');
  // Tie the thin partings to changes in the material at both scales,
  // keeping fractures from running straight around the boulder.
  edit('let stratum = p.y + dot(p.xz, vec2f(0.32, -0.11)) + 0.32 * r2 + 0.055 * crag.r;',
    `let stratum = p.y + dot(p.xz, vec2f(.24, -.17))
          + .23 * r1 + .135 * r2 + .078 * crag.r;
        let stainLine = .34 * p.y + dot(p.xz,vec2f(.91,.42)) + .13*r2;
        let faultPx=fwidth(stainLine);
        let vein=1.-smoothstep(.004,.019+faultPx,
              abs(fract(stainLine+.015*crag.r)-.5));`);
  edit('mineralRough = mix(face.a,patinaSample.a,bandKelp);',
    `// Dissolved carbonate is deposited sparsely on protected faces.
        let calcite = vein*(1.-smoothstep(.01,.065,faultPx))
          *smoothstep(.43,.81,r1+.34*face.g)*(1.-.81*bandKelp);
        albedo=mix(albedo,vec3f(.61,.56,.46)*planes*cavityAO,.41*calcite);
        mineralRough = mix(face.a,patinaSample.a,bandKelp)-.14*calcite;`);
  edit('N = normalize(N + .81 * (offsetN - Ng * dot(Ng,offsetN)));',
    `let fissure = (1. - smoothstep(.003,.042,faultPx)) * (1.-.4*bandKelp);
        N = normalize(N + (.85+.32*fissure) * (offsetN - Ng * dot(Ng,offsetN)));`);
  // Centimetre stones cannot read the metre-scale boulder grain. Place
  // mineral inclusions at their real size here, using the existing two
  // plates and identical gradients for pigment and normal response.
  edit('let du = dpdx(uv);\n    let dv = dpdy(uv);',
    `let du = dpdx(uv);
    let dv = dpdy(uv);
    let chipPosition = i.wPos*8.71;
    let chipDX = dpdx(chipPosition);
    let chipDY = dpdy(chipPosition);
    let angular = Ng*Ng;
    let planes = angular*angular/dot(angular,angular);`);
  // The old oblique projection collapsed along the edges of the star.
  // Blend independent projections with the geometric normal, keeping
  // their physical frequency and derivatives through the inflections.
  edit('let skin = textureSampleGrad(sandTex,linRepSmp,uv * 4.1,19,du * 4.1,dv * 4.1);',
    `let skin = shotStone(chipPosition*.63,planes,19,chipDX*.63,chipDY*.63);
        let papulae = shotStone(chipPosition*.427,planes,0,chipDX*.427,chipDY*.427);`);
  edit('let pits = smoothstep(.64,.83,1. - mineral.b + .28 * (.5 - grit.b));',
    'let pits = smoothstep(.64,.83,1. - mineral.b + .28 * (.5 - papulae.b));');
  edit('let plates = smoothstep(.665,.895,grit.b + .31 * (mineral.b - .5));',
    'let plates = smoothstep(.665,.895,papulae.b + .31 * (mineral.b - .5));');
  const anchor='N = normalize(Ng - (g - Ng * dot(g, Ng)) * tidal * (0.69 - 0.38 * polish));';
  edit(anchor,anchor+`
      let nearStone=1.-smoothstep(.00034,.0052,max(dot(chipDX,chipDX),dot(chipDY,chipDY)));
      if (nearStone>0.) {
        let deposit = shotStone(chipPosition,planes,6,chipDX,chipDY);
        let micro = surfaceSlope(chipPosition,planes,7,chipDX,chipDY);
        let shell = nearStone*tidal*(1.-dermis);
        let pebbleTone=clamp(.26+1.45*deposit.g+.53*(micro.occlusion-.69),.39,1.51);
        albedo*=mix(1.,pebbleTone,shell);
        let calcite=smoothstep(.57,.76,deposit.g)*shell;
        albedo=mix(albedo,vec3f(.74,.64,.47)*micro.occlusion,.52*calcite);
        let tangent=micro.offset;
        let skin=dermis*nearStone;
        N=normalize(N+(.57*shell+.27*skin)*(tangent-Ng*dot(tangent,Ng)));
        // Wet skin reflects as a continuous softer lobe between the
        // pale spines. The same water film darkens the porous stone.
        rough=mix(rough,.67-.29*wet-.17*polish+.11*deposit.a,shell);
        rough=mix(rough,.54-.19*wet+.12*micro.occlusion,skin);
        varnish=max(varnish,wet*(.41*skin+.35*shell));
      }`);
  return code;
}

// Preserve the seeded deposits, their contacts and all shells. Give
// larger chips in the upper wash a rolled, wet shoulder.
export function transform(code,id){
  if(id==='scene/terrain.js')return stone(code);
  if(id!=='scene/pebbles.js')return code;
  const edit=(anchor,text)=>{
    if(code.split(anchor).length!==2)throw Error('Check strand shingle near '+anchor);
    code=code.replace(anchor,()=>text);
  };
  // The two rings share fourteen edges that cross the sand. Offset
  // their angles by half a sector so each edge meets a different
  // point on the rounded outline. No extra vertices along the strand.
  edit('const splinter = makeProfile(7, [[0.96, -0.21], [0.82, 0.75]]);',
    `const tumbled = makeProfile(20, [[.91,-.25],[1,.24],[.87,.63],[.53,.9]]);
const splinter = makeProfile(7, [[1.01, -.16],[.88,.56]]);
const stagger=Array.from({length:7},(_,i)=>{
  const a=TAU*(i-.5)/7;
  return {u:Math.sin(a),v:Math.cos(a)};
});`);
  // Splinters have independent seeds. The extra vertices never consume
  // values from the shared random stream.
  edit('if (extra) shape = extra.shape;',
    `if (extra) shape = extra.shape;
    if (beach && shape === splinter && r >= .018 && z>130 && z<133 && x< -28) {
      shape = tumbled;
    }`);
  edit('const plane = 0.86 + 0.16 * wear + 0.26 * tilt - (0.19 + 0.23 * wear) * along;',
    `const crown=0.86+.16*wear+.26*tilt-(.19+.23*wear)*along;
        const splitFace=1.04-.24*wear+.42*across-.21*along;
        const plane=Math.min(crown,splitFace);`);
  edit('if (shape === fluted) edge[i]',
    `if (shape === splinter) edge[i] = .36 + .64 * edge[i];
        if (shape === tumbled) edge[i] -= .24 * Math.max(0,Math.cos(a-phase)-.42);
        if (shape === fluted) edge[i]`);
  edit('const { u, v } = shape.outline[i];',
    `const roll = shape === splinter && level > 0;
        const { u, v } = roll ? stagger[i] : shape.outline[i];
        const rim = roll ? .5 * (edge[i] + edge[(i + 6) % 7]) : edge[i];`);
  edit('lip * (edge[i] + grit','lip * (rim + grit');
  edit('const grit = shape === pierCobble ?', 'const grit = shape === tumbled ? .30 : shape === pierCobble ?');
  return code;
}
