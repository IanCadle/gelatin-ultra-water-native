// Refine the isolated cumulus above the channel. Work in sky space so
// the silhouette, lighting, reflected image and mip chain agree. The sky
// cube is baked on a change of weather, never marched during playback.
const parcel=`
fn channelCumulus(d:vec3f)->f32 {
  let centre=normalize(vec3f(.159,.91,.411));
  return smoothstep(.853,.936,dot(centre,d))*smoothstep(.524,.701,d.y);
}
fn channelShape(p:vec3f,h:f32,envelope:f32)->f32 {
  // Curl the noise with height. Wind carries the fine condensate along
  // the edge of a much larger rolling updraught. Both viewing and light
  // rays see the same lobes and gaps between them.
  let q=p+vec3f(.27,0.,-.17)*h*h;
  let drift=textureSampleLevel(clouds,repeatSmp,q.zxy*.194+vec3f(.18,.39,.54),0.);
  let w=q+.224*(drift.bgr-.49);
  let billow=textureSampleLevel(clouds,repeatSmp,w*vec3f(.235,.193,.235),0.);
  let edge=textureSampleLevel(clouds,repeatSmp,w.yzx*.593,0.);
  let spray=textureSampleLevel(clouds,repeatSmp,(w+.018*edge.rga)*1.315,0.);
  let swell=.66*billow.g+.34*drift.b;
  let dry=.55*edge.g+.45*edge.b;
  let margin=1.-smoothstep(-.045,.14,envelope);
  let knuckle=dot(drift.gr-.44,vec2f(.141,.074));
  let ridge=(.19+.096*margin)*(swell-.45)+knuckle;
  let fold=.08*(dry-.49)+.057*(spray.g-.45)+.036*(spray.a-.5);
  // The humid core stays together. Detached fine-scale flecks vanish
  // before the main bank as the entrained dry air cuts through a fold.
  return (envelope-.045+ridge+fold-.028*(1.-smoothstep(.022,.18,h)))*1.45;
}
`;

export function transform(source,id){
  if(id!=='scene/sky.js')return source;
  let code=source.replaceAll('\r\n','\n');
  function edit(a,b){
    if(code.split(a).length!==2)throw Error('Check high cloud near '+a);
    code=code.replace(a,()=>b);
  }
  edit('fn cloudShape(p: vec3f, h: f32, threshold: f32) -> f32 {',
    parcel+'fn cloudShape(p: vec3f, h: f32, threshold: f32, bank:f32) -> f32 {');
  edit('return weather - threshold - 0.365 * y * y - 0.25 * smoothstep(0.78, 1.0, h);',`
  let shape=weather - threshold - 0.365 * y * y - 0.25 * smoothstep(0.78, 1.0, h);
  if(bank>0. && shape>-.22) {return mix(shape,channelShape(p,h,shape),bank);}
  return shape;`);
  edit('fn cloudShadow(p: vec3f, sun: vec3f, threshold: f32)',
       'fn cloudShadow(p: vec3f, sun: vec3f, threshold: f32, bank: f32)');
  edit('cloudShape(q, h, threshold)','cloudShape(q, h, threshold, bank)');
  edit('let threshold = 0.81 - coverage * 0.49 - 0.022 * coast;',`let threshold = 0.81 - coverage * 0.49 - 0.022 * coast;
  let bank=channelCumulus(d);`);
  edit('cloudShape(p, h, threshold)','cloudShape(p, h, threshold, bank)');
  edit('shape + erosion)', 'shape + erosion*(1.-.84*bank))');
  edit('cloudShadow(p, sunDir, threshold) + 0.31 * local',
       'cloudShadow(p, sunDir, threshold, bank) + (0.31+.58*bank)*local');
  edit('let inscatter = mix(clearLight, baseLight + sun * beam, coast);',`
    let filled=1.-exp(-.7*od);
    let core=bank*filled*(1.-.65*h);
    let incoming=mix(clearLight,baseLight+sun*beam,coast);
    let inscatter=incoming*(1.-vec3f(.54,.47,.31)*core+.62*bank*direct);`);
  return code;
}
