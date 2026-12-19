// Raised fan shells and wave-tumbled fragments. Like the wrack, their
// lowest rim follows the exact triangles of the beach and enters the sand.
function shellBanks(points, faces, tiles, vertex, setTile) {
  let seed = 318617;
  const rand = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const beds = [
    [-32.77,130.97,.076],[-32.24,130.72,.046],[-32.69,131.32,.035],
    [-30.53,131.30,.041],[-27.21,130.91,.061],[-25.67,131.47,.052],
    [-21.24,132.25,.068],[-18.41,132.87,.043],[-16.66,133.44,.051],
    [-13.39,134.19,.053],[-12.71,133.96,.063],[-9.4,131.71,.056],
    [-6.82,130.31,.065],[-5.58,130.09,.037],[-.5,129.59,.075],
  ];
  let tile, cell;
  const ivory = [.89,.74,.57], pink = [.74,.39,.24], ochre = [.54,.31,.13];
  function shell(x,z,len,heading,base,flutes) {
    const c = Math.cos(heading), s = Math.sin(heading);
    const n = 4 * flutes, rings = len > .055 ? 11 : 7;
    const spread = .77 + .18 * rand();
    const root = vertex(x-.4*c*len,z-.4*s*len,-.0008,base,.56);
    let previous = root;
    const mottling = rand() * 10, tilt = rand() * .15 - .075;
    for (let k = 1; k <= rings; k++) {
      const t = k/rings;
      const row = points.length/3;
      for (let j=0; j<=n; j++) {
        const u = 2*j/n-1, theta = spread*u;
        const flute = .5 - .5 * Math.cos(Math.PI * j * .5);
        const along = t*(.985 + .023 * flute - .093*u*u);
        const reach = len*(along * Math.cos(theta) - .4), across = len * .79 * along * Math.sin(theta);
        const volume = Math.pow(4*t*(1-t),.69) * Math.pow(Math.max(0,1-u*u),.55);
        const height = len * (.254 * volume * (1 + .089 * flute) + .015 * t * flute - .024 + u*tilt*t*volume);
        const band = Math.sin(t*19 + u*u + mottling);
        const tinge = Math.min(.97, .19 + .28*t + .27 * flute + .16*band + .05*rand());
        const color = base.map((v,i) => v + (ivory[i]-v)*tinge);
        const a = vertex(x+reach*c-across*s,z+reach*s+across*c,height,color,.85+.21*flute+.12*band);
        if (j===0) continue;
        if (k===1) faces.push(root,a,a-1);
        else faces.push(previous+j-1,previous+j,a-1,a-1,previous+j,a);
      }
      previous = row;
    }
  }
  for (const [x,z,len] of beds) {
    if (Math.floor(x / 6) !== cell) {
      cell = Math.floor(x/6);
      tile = {firstIndex:faces.length,indexCount:0,bounds:[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity]};
      setTile(tile);
      tiles.push(tile);
    }
    shell(x,z,len,Math.PI*2*rand(),rand()<.5 ? pink : ochre, len>.055 ? 13 : 8);
    // Local pockets of angular shell grit. Keep their height and colour
    // coherent around one broken edge and bury the perimeter.
    const count = 35 + Math.floor(rand()*45);
    for (let i=0; i<count; i++) {
      const bearing = rand()*Math.PI*2, offset = len * (.68 + 2.6*rand()**1.6);
      const cx = x + Math.cos(bearing)*offset, cz = z + Math.sin(bearing)*offset*.68;
      if ((cx+32.44)**2+(cz-131.10)**2<.046 || (cx+13.04)**2+(cz-134.125)**2<.033) continue;
      const pigment = rand()<.58 ? ivory : (rand()<.5 ? ochre : [.088,.064,.051]);
      const r = .0016+.006*rand()**3, aspect = .44+.52*rand();
      const a = vertex(cx,cz,r*(.31+.45*rand()),pigment,.84+.34*rand());
      for(let j=0;j<5;j++) {
        const theta = 2*Math.PI*j/5 + bearing, reach = r*(.84+.32*rand());
        vertex(cx+Math.cos(theta)*reach,cz+Math.sin(theta)*reach*aspect,-.00027,pigment,.53+.29*rand());
        faces.push(a,a+1+(j+1)%5,a+1+j);
      }
    }
    tile.indexCount=faces.length-tile.firstIndex;
  }
}
export function transform(code, id) {
  if (id !== 'scene/wrack.js') return code;
  const marker = '  const positions = new Float32Array(points), indices = new Uint32Array(faces);';
  if (code.split(marker).length!==2) throw new Error('Check native shell generation hook');
  return code.replace(marker, '  shellBanks(points, faces, tiles, vertex, t => { tile = t; });\n' + marker)
    + '\n' + shellBanks.toString() + '\n';
}
