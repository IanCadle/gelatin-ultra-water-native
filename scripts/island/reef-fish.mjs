// A common topology lets a mixed school turn, bank and animate in one
// instanced draw. Stations and markings are expressed in body lengths.
// The fin tag distinguishes the individual membranes and the eye lenses.
function membranes(vertex,indices) {
  // Adjacent rays share a root and margin. Bow the middle of the web
  // out of the plane of the fin to catch the refracted sunlight.
  function rays(rows,tag,side=1){
    // Interpolate the paired attachment and margin, including their
    // tangent at each intermediate ray, to round the trailing corners.
    // The caudal rays use a separate species-dependent curve below.
    if(tag!==1){
      const curved=[rows[0]];
      for(let i=1;i<rows.length;i++){
        const p=rows[i-2]??rows[i-1],a=rows[i-1],b=rows[i],q=rows[i+1]??b;
        curved.push(a.map((x,k)=>(9*(x+b[k])-p[k]-q[k])/16),b);
      }
      rows=curved;
    }
    let previous;
    for(const [x,y,z,a,b,c] of rows){
      const splay=(z||c) ? .36 : 0;
      const k=vertex(x,y,z*side,splay,.13,side,tag);
      // The tail bends in the vertex shader. A single uninterrupted
      // ray keeps the fork and both kinds of fan free of folds.
      if(tag!==1)vertex((x+a)*.5,(y+b)*.5,side*((z+c)*.5+.004),splay+.04,-.01,side,tag);
      vertex(a,b,c*side,splay-.09,-.16,side,tag);
      if(previous!==undefined)for(let j=0;j<k-previous-1;j++){
        const u=previous+j,v=k+j;
        indices.push(u,v,u+1,u+1,v,v+1);
      }
      previous=k;
    }
  }
  rays([
    [.206,.102,0,.168,.139,0],[.143,.114,0,.082,.194,0],
    [.085,.118,0,.042,.182,0],[.028,.115,0,-.004,.157,0],
    [-.013,.111,0,-.044,.148,0],[-.048,.095,0,-.087,.165,0],
    [-.089,.085,0,-.165,.143,0],[-.145,.064,0,-.244,.107,0],
    [-.208,.043,0,-.276,.068,0],[-.243,.026,0,-.284,.041,0],
  ],.54);
  rays([
    [-.010,-.096,0,-.048,-.124,0],[-.053,-.087,0,-.122,-.142,0],
    [-.117,-.069,0,-.194,-.117,0],[-.172,-.051,0,-.251,-.082,0],
    [-.242,-.022,0,-.281,-.047,0],
  ],.65);
  for(const s of [-1,1]){
    rays([
      [-.346,0,0,-.433,0,0],[-.346,.005*s,0,-.443,.022*s,0],
      [-.346,.009*s,0,-.467,.055*s,0],[-.346,.013*s,0,-.505,.105*s,0],
      [-.346,.016*s,0,-.54,.158*s,0],[-.346,.019*s,0,-.50,.148*s,0],
      [-.346,.022*s,0,-.419,.112*s,0],
    ],1,s);
    rays([
      [.205,.017,.063,.028,-.006,.122],[.209,.009,.064,-.006,-.038,.146],
      [.212,0,.064,-.002,-.054,.143],[.216,-.014,.064,.072,-.063,.122],
      [.217,-.029,.061,.141,-.056,.087],
    ],.4,s);
    rays([
      [.093,-.099,.024,-.014,-.125,.064],[.116,-.1,.025,-.026,-.142,.058],
      [.14,-.1,.028,.031,-.147,.042],[.156,-.1,.029,.087,-.132,.035],
    ],.72,s);
    // The cornea seats into the cheek. Its curved normal gives a
    // separate moving specular highlight on each side of the head.
    const centre=vertex(.339,.028,s*.068,.18,.16,s,-1);
    const ring=12;
    for(let j=1;j<=3;j++)for(let i=0;i<ring;i++){
      const a=i*2*Math.PI/ring, r=j/3;
      const x=r*Math.cos(a),y=r*Math.sin(a);
      const z=.068-.020*r*r-.0058*x-.005*y;
      const k=vertex(.339+.034*x,.028+.034*y,s*z,.18+1.15*x,.16+1.15*y,s,-1);
      const q=i===ring-1?k+1-ring:k+1;
      if(j===1)indices.push(centre,k,q);
      else indices.push(k-ring,k,q,q,q-ring,k-ring);
    }
  }
}

export function transform(source,id) {
  if(id!=='scene/shoal.js')return source;
  let code=source.replaceAll('\r\n','\n');
  const edit=(a,b)=>{
    if(code.split(a).length!==2)throw Error('Check reef fish hook near '+a.slice(0,55));
    code=code.replace(a,()=>b);
  };
  const from=code.indexOf('  // Thin membranes'),to=code.indexOf('  return { vertices:',from);
  if(from<0||to<=from)throw Error('Missing fish fin mesh');
  edit(code.slice(from,to),'  ('+membranes.toString()+')(vertex,indices);\n');
  edit('const n = 12;', 'const n = 16;');
  edit('[.46, -.014, .014, .014], [.417, -.002, .059, .04], [.302, .006, .103, .061],',
    `[.46,-.014,.013,.014],[.447,-.012,.025,.026],[.412,-.003,.060,.041],[.391,.001,.072,.047],
    [.367,.003,.080,.052],[.333,.005,.094,.057],[.302,.006,.105,.061],
    [.249,.008,.119,.067],[.225,.008,.124,.073],[.214,.008,.125,.066],`);
  // Carry the operculum over the pectoral root, matching the curved
  // marking at the edge of the raised gill plate.
  edit('const p = vertex(x, y + h * c, w * s, nx, ny, nz);',`const line=y+h*c+.004;
      const plate=Math.max(0,1-Math.abs(x-.219)/.11);
      const lift=4.34*line*line*plate;
      const p=vertex(x+lift,y+h*c,w*s,nx,ny-nx*8.68*line*plate,nz);`);
  edit('[-.21, .003, .058, .027], [-.312, 0, .022, .014],',
    '[-.163,.005,.078,.035],[-.21,.003,.058,.027],[-.278,.001,.032,.019],[-.312,0,.022,.014],');

  // A small coordinated acceleration passes through the group from
  // leader to tail. Differentiate it analytically so bank, pitch and
  // incident lighting agree with the actual path through the turns.
  edit('const theta = angle + (i - 7) * .126 + .047',`const surge = time * .93 - .12 * i;
    const theta = angle + .056 * Math.sin(surge) + (i - 7) * .168 + .025`);
  edit('const rate = (school.rate + .03337','const rate = (school.rate + .05208 * Math.cos(surge) + .01775');
  // Allow room for the pectoral fins as the inside lane slows into a
  // turn. Differentiate the lateral drift as well as the surge above.
  edit('school.radius + .5 * lane + .082 * sr','school.radius + .535 * lane + .043 * sr');
  edit('1.27 + .5 * lane + .08 * sr','1.27 + .535 * lane + .043 * sr');
  edit('.082 * 1.22 * cr * sa','.043 * 1.22 * cr * sa');
  edit('.0976 * cr * ca','.043 * 1.22 * cr * ca');
  edit('length: .329 + .089 * Math.cos(i * 5.06),',`length: .312 + .056 * Math.cos(i * 5.06),
  reefLength: i===8||i===10 ? .231+.018*Math.cos(i) : .306+.048*Math.cos(i*5.06),`);
  edit('data[off + 3] = sign * fish.length;', 'data[off + 3] = sign * (school.reef ? fish.reefLength : fish.length);');
  edit('let variation = fract(id * .754878 + .23);',`let variation = fract(id * .754878 + .23);
  // Keep conspecifics in adjacent lanes. Identity survives both school
  // culling and instance-buffer compaction. No per-frame species buffer.
  let butterfly=reef && (id==8. || id==10.);
  let tang=reef && id>=5. && id<12. && !butterfly;
  let deep=butterfly || tang;
  let species=select(select(0.,1.,reef),select(2.,3.,butterfly),deep);`);
  edit('let effort = .081 + .035 * smoothstep(.16, .98, length(swim.xyz));',`let effort = select(.077,.059,deep) + .035*smoothstep(.16,.98,length(swim.xyz));`);
  edit('let shape = vec3f(1,select(.92,.71,reef)+.36*variation,.86+.26*variation);',`// The deep-bodied pair have a high back, a short peduncle and a
  // laterally compressed flank. Preserve the socket and fin roots.
  let disk=select(1.69,1.94,butterfly);
  let afterbody=smoothstep(-.345,-.216,p.x)*(1.-smoothstep(-.21,-.05,p.x));
  let depth=select(select(.98,.78,reef)+.21*variation,disk+.13*variation+.36*afterbody,deep);
  let barrel=select(1.29,1.13,butterfly)+.085*variation;
  let shape=vec3f(1.,depth,select(.91+.18*variation,barrel,deep));`);
  edit('let normal = n / shape;',`if(p.w<0.) {
    local.y=.028*depth+p.y-.028;
  }
  if(deep){
    // The extended dorsal and anal membranes follow the disk rather
    // than leaving the triangular profile of the fork-tailed swimmers.
    if(p.w>.50 && p.w<.60){
      let edge=smoothstep(.098,.148,p.y);
      let distance=(p.x+.045)*3.2;
      let crown=.16-.073*distance*distance;
      local.y=mix(local.y,crown*(depth-.26*afterbody),.94*edge);
      local.x-=.011*edge;
    }
    if(butterfly){
      local.x+=.035*smoothstep(.365,.46,p.x);
      local.y-=.022*smoothstep(.33,.46,p.x);
    }
  }
  var normal = n / select(shape,vec3f(1.),p.w<0.);
  if(p.w==0. && deep){
    // A tapering elliptical flank narrows into the dorsal musculature.
    // Transport the normal with the transverse derivative of that taper.
    let h=7.8*p.y;
    let fullness=1.-.24*h*h;
    local+=transverse*(p.z*shape.z*(fullness-1.));
    normal.z/=fullness;
    normal.y+=normal.z*(3.744*h*p.z*shape.z/depth);
  }`);
  edit('local.y *= 1.+(.87*variation-.41)*smoothstep(.018,.134,span);',`// Broad rounded butterfly tail, shallow crescent on a tang and
    // distinct fork on jacks and snappers. The root stays on the spine.
    let rim=smoothstep(.009,.082,span);
    if(deep){
      let u=abs(p.y)*6.329114;
      let base=.087+.107*u-.016*u*(1.-u);
      let fan=select(.135+.034*u*u,.157-.041*u*u,butterfly);
      local.x+=(p.x+.346)*(fan/base-1.);
      local.y*=.49;
    }else{
      local.y*=1.+(.29*variation-.13)*rim;
    }`);
  edit('let livery = select(variation, variation + 1.0, reef);','let livery=species+variation;');
  return code;
}
