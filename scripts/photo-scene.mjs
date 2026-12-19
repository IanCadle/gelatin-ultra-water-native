// One ordered scene pipeline for Vite and the native player. Only the host
// entry, camera shortcuts and delivery of the material bytes differ.
export const realismNames=['rocks','starfish','foliage','shells','materials','contact','ocean','light','details'];
export const photoNames=['atlas','waves','optics','flora','surface','foam','vista','staging','immersion','performance',
  'bark','leaves','sea','wake','shore','craft'];
export async function loadStages({native=false,realism=realismNames,photo=photoNames}={}){
  const stages=await Promise.all([
    ...realism.filter(n=>native||n!=='details').map(n=>import('../native/realism/'+n+'.mjs')),
    ...photo.map(n=>import('../native/photo/'+n+'.mjs')),
  ]);
  return (source,id)=>stages.reduce((text,stage)=>stage.transform(text,id),source);
}
