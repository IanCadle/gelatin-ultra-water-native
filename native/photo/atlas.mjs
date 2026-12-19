// Player-side material ingest. Reuse the sand binding as a layered atlas
// so the terrain fragment stage stays within its 16 sampled-texture limit.
export function uploadPhoto(device,mipgen,bytes) {
  const header=new DataView(bytes.buffer,bytes.byteOffset,32);
  const width=header.getUint32(8,true),height=header.getUint32(12,true),layers=header.getUint32(16,true);
  if (String.fromCharCode(...bytes.subarray(0,8))!=='UWPHOTO1' || layers!==21 || width!==2172 || height!==724 ||
    bytes.length!==32+width*height*4+4194304+layers*1048576) throw Error('Mismatched Ultra Water Photo material package');
  let offset=32;
  function upload(label,w,h,mipLevelCount) {
    const usage=GPUTextureUsage.COPY_DST | GPUTextureUsage.TEXTURE_BINDING |
      (mipLevelCount>1 ? GPUTextureUsage.STORAGE_BINDING : 0);
    const map=device.createTexture({size:[w,h,1],usage,format:'rgba8unorm',mipLevelCount,label});
    device.queue.writeTexture({texture:map},bytes.subarray(offset,offset+w*h*4),
      {bytesPerRow:4*w,rowsPerImage:h},[w,h,1]);
    offset+=4*w*h;
    if (mipLevelCount>1) {
      const steps=mipgen.preparePow2(map,w,h,mipLevelCount,1,'rgba8unorm');
      const encoder=device.createCommandEncoder(),pass=encoder.beginComputePass();
      mipgen.encode(pass,steps);pass.end();device.queue.submit([encoder.finish()]);
    }
    return map.createView({dimension:'2d'});
  }
  globalThis.__photoSky=upload('photo-sky',width,height,1);
  const foam=upload('photo-foam',1024,1024,11);
  globalThis.__photoLayers=bytes.subarray(offset);
  return foam;
}
export function transform(code,id) {
  function edit(before,after) {
    if (code.split(before).length!==2) throw Error('Check photo atlas adapter in '+id+' near '+before);
    code=code.replace(before,()=>after);
  }
  if(id==='native/player.cjs') {
    code=code.replaceAll('Ultra Water Realism','Ultra Water Photo').replaceAll('UltraWaterRealism.exe','UltraWaterPhoto.exe');
    code='globalThis.__uploadPhoto = (device,mipgen)=>('+uploadPhoto.toString()+
      ")(device,mipgen,require('node:fs').readFileSync(require('node:path').join(__dirname,'materials.bin')));\n"+code;
  }
  if(id==='native/scene.mjs') code=code.replaceAll('Ultra Water Realism','Ultra Water Photo');
  if(id==='main.js'){
    // The high-frequency plates and multi-scale wave slopes benefit from
    // a wider filter on foreshortened pixels. Keep trilinear mip blending.
    edit('maxAnisotropy: 16','maxAnisotropy: 4');
    edit('const mipgen = new MipGenerator(device);','const mipgen = new MipGenerator(device);\nconst photoFoam = globalThis.__uploadPhoto(device,mipgen);');
    edit('const shore = await shoreBake;', 'const shore = await shoreBake;\nshore.foamPhoto=photoFoam;');
    edit('bakeWaterTextures(device, mipgen, 1024)','bakeWaterTextures(device, mipgen, 512)');
  }
  if(id==='water/bakeTextures.js') {
    edit('size: [size, size, 1],',"size: [size, size, label === 'uw-sand-tex' ? 22 : 1],");
    edit('usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,',
      'usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_DST,');
    edit("const strata = makeTexture('uw-strata-tex');",`const strata = makeTexture('uw-strata-tex');
  device.queue.writeTexture({texture:sand,origin:[0,0,1]},globalThis.__photoLayers,
    {bytesPerRow:4*size,rowsPerImage:size},[size,size,21]);
  globalThis.__photoLayers=null;`);
    edit("tex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 })",
      "tex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1, arrayLayerCount: 1 })");
    edit("mipgen.preparePow2(sand, size, size, mipLevelCount, 1, 'rgba8unorm')",
      "mipgen.preparePow2(sand, size, size, mipLevelCount, 22, 'rgba8unorm')");
    edit('sand: sand.createView()', "sand: sand.createView({dimension:'2d-array'})");
  }
  if(id==='scene/terrain.js'){
    edit('var sandTex: texture_2d<f32>;', 'var sandTex: texture_2d_array<f32>;');
    edit("{ binding: 18, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } }",
      "{ binding: 18, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d-array' } }");
    edit('textureSampleLevel(sandTex, linRepSmp, uv,','textureSampleLevel(sandTex, linRepSmp, uv, 0,');
    for (const uv of ['uvA','uvB']) edit('textureSampleGrad(sandTex, linRepSmp, '+uv+',','textureSampleGrad(sandTex, linRepSmp, '+uv+', 0,');
    edit('textureSampleGrad(sandTex,linRepSmp, p * 1.21 + .04 * n2, ax',
      'textureSampleGrad(sandTex,linRepSmp, p * 1.21 + .04 * n2, 0, ax');
  }
  if (id.endsWith('jetSkiFinish.js')) {
    edit('textureSample(sandTex, linRepSmp, uv * 0.67)','textureSample(sandTex, linRepSmp, uv * 0.67, 0)');
    edit('textureSample(sandTex, linRepSmp, uv * vec2f(0.12, 0.26))','textureSample(sandTex, linRepSmp, uv * vec2f(0.12, 0.26), 0)');
  }
  return code;
}
