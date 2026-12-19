// Bake a fine, continuous ambient contact strip along 45 metres of coast.
// Each layer of the existing half-float array has four independent channels.
// Each channel covers 2.25 x 1.72 m with a bilinear guard pixel on every edge.
// Project the actual meshes, including partially buried tips and broken chips.
function bakeContactStrip(meshes, heightAt) {
  const n = 254, width = n * 20 + 2, height = n * 2 + 2;
  const visible = new Uint8Array(width * height);
  function bend(q) {
    const t = Math.max(0,Math.min(1,q));
    return t*t*(3-2*t);
  }
  for (const {positions:p, indices} of meshes) {
    const coord = new Float32Array(p.length);
    for (let k=0; k<p.length; k+=3) {
      const x = p[k], z = p[k+2];
      const middle = 131.16 + 2.91 * bend((x+29)/17) - 4.83 * bend((x+13)/10);
      coord[k] = .5 + (x+38) * (n/2.25);
      coord[k+1] = .5 + (z-middle+1.72) * (n/1.72);
      if (x >= -38 && x <= 7 && Math.abs(z-middle) < 1.86)
        coord[k+2] = p[k+1]-heightAt(x,z);
    }
    for (let j=0;j<indices.length;j+=3) {
      const a = 3*indices[j], b = 3*indices[j+1], c = 3*indices[j+2];
      const ax=coord[a], ay=coord[a+1], bx=coord[b], by=coord[b+1], cx=coord[c], cy=coord[c+1];
      const x0=Math.max(0,Math.ceil(Math.min(ax,bx,cx))), x1=Math.min(width-1,Math.floor(Math.max(ax,bx,cx)));
      const y0=Math.max(0,Math.ceil(Math.min(ay,by,cy))), y1=Math.min(height-1,Math.floor(Math.max(ay,by,cy)));
      if (x0>x1 || y0>y1) continue;
      const det=(bx-ax)*(cy-ay)-(by-ay)*(cx-ax);
      if (Math.abs(det)<.0001) continue;
      for (let y=y0; y<=y1; y++) for (let x=x0; x<=x1; x++) {
        const u=((x-ax)*(cy-ay)-(y-ay)*(cx-ax))/det;
        const v=((y-ay)*(bx-ax)-(x-ax)*(by-ay))/det;
        if (u<0 || v<0 || u+v>1) continue;
        const h=coord[a+2]*(1-u-v)+coord[b+2]*u+coord[c+2]*v;
        if (h < -.0002) continue;
        const k = y*width+x;
        visible[k] = Math.max(visible[k],Math.min(255,135+h*10500));
      }
    }
  }
  const data = new Float32Array(10*256*256*4);
  for (let t=0;t<40;t++) {
    const tileX=t%20, tileY=Math.floor(t/20);
    const start = (t>>2)*256*256*4+(t&3);
    for (let y=0;y<256;y++) for (let x=0;x<256;x++) {
      const k=(tileY*n+y)*width+tileX*n+x;
      if (k<=width || k>=visible.length-width-1) continue;
      const cross=visible[k-1]+visible[k+1]+visible[k-width]+visible[k+width];
      const corners=visible[k-width-1]+visible[k-width+1]+visible[k+width-1]+visible[k+width+1];
      const ao=(4*visible[k]+2*cross+corners)/(16*255);
      data[start+4*(y*256+x)] = .89 * Math.sqrt(ao);
    }
  }
  return data;
}

const shader = `
fn closeContact(p: vec2f, px: f32) -> f32 {
  if (px >= .042 || p.x < -38. || p.x >= 7. || p.y < 127.45 || p.y > 135.80) { return 0.; }
  let middle = 131.16 + 2.91 * smoothstep(-29., -12., p.x) - 4.83 * smoothstep(-13., -3., p.x);
  let dz = p.y - middle;
  if (abs(dz) >= 1.72) { return 0.; }
  let grid = vec2f((p.x + 38.) / 2.25, 1. + dz / 1.72);
  let tile = min(39u,u32(grid.x) + 20u * u32(grid.y));
  let uv = (fract(grid) * 254. + 1.) / 256.;
  let ao = textureSampleLevel(rockField, linClampSmp, uv, 6 + i32(tile >> 2u), 0.);
  return ao[tile & 3u] * (1. - smoothstep(.014,.042,px)) * (1. - smoothstep(1.52,1.72,abs(dz)));
}
`;
export function transform(code,id) {
  function edit(a,b) {
    if (code.split(a).length!==2) throw new Error('Check native contact adapter in '+id+' near '+a);
    code = code.replace(a,() => b);
  }
  if (id === 'scene/terrain.js') {
    edit('pebbles: packShore(),','pebbles: packShore(), nearContacts: inland ? null : bakeContactStrip([pebbles, wrack], heightAt),');
    edit("label: 'uw-rock-boundaries', format: 'rgba16float', size: [256, 256, 6]", "label: 'uw-rock-boundaries', format: 'rgba16float', size: [256, 256, 16]");
    const put = 'uploadGroveContact(device, this.boundaryTex, groves, false);';
    edit(put, put + `
    device.queue.writeTexture({ texture: this.boundaryTex, origin:[0,0,6] }, f32ToF16Array(this.scenery.nearContacts),
      { bytesPerRow: 256 * 8, rowsPerImage: 256 }, [256, 256, 10]);
    this.scenery.nearContacts = null;`);
    code += '\n' + bakeContactStrip.toString() + '\n';
  }
  if (id === 'scene/pebbles.js') {
    const anchor = 'fn pebbleAO(p: vec2f, px: f32) -> f32 {';
    edit(anchor,shader+anchor);
    edit('return 1.0 - select(contact, occlusion, lagoon) * fade;',
      `let footShade = closeContact(p + .005 * u_w.sunDirBias.xz, px);
    return 1.0 - max(footShade, select(contact, occlusion, lagoon) * fade);`);
  }
  return code;
}
