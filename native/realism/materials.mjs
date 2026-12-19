// Fit a periodic random field to the six band energies measured from each
// generated material sample. Only numeric statistics enter the bundle.
// Terrain, sand, reef and river share the existing four packed GPU textures.
import {readFileSync} from 'node:fs';
const fit = JSON.parse(readFileSync(new URL('./minerals.json', import.meta.url)));
const rgb = (sample,level) => 'vec3f(' + fit[sample].linearRGB[level].join(', ') + ')';
function spectrum(name, lane) {
  // 1 / stddev of independent cubic-interpolated uniform lattice noise.
  return fit[name].bands.map((a,i) => `swell(uv, ${800 >> i}.0).${lane} * ${(4.66*a).toFixed(5)}`).join(' +\n      ');
}

const synthesis = `
// Six wrapping scales of measured contrast. The second lane supplies
// independent inclusions. The cloud fields move with the stone and sand.
fn shellBed(uv: vec2f) -> f32 {
  return ${spectrum('sand','x')};
}
fn basaltBody(uv: vec2f) -> f32 {
  return ${spectrum('basalt','y')};
}
fn limeCrust(uv: vec2f) -> f32 {
  return ${spectrum('limestone','x')};
}
fn gravelBody(uv: vec2f) -> f32 {
  return ${spectrum('shingle','y')};
}
fn driftFibre(uv: vec2f) -> f32 {
  return ${spectrum('wood','x')};
}
// The mineral fragments have exposed domes and recessed interstices.
// Bake their normals and albedo together so their lighting can move.
fn sandFacets(uv: vec2f, sorting: f32) -> vec3f {
  let scale = 197.0;
  let p = scale * (uv + .0023 * swell(uv, 97.0));
  let i = floor(p);
  var gap = 2.;
  var offset = vec2f(0.);
  var tint = 0.;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let cell = vec2f(f32(x),f32(y));
      let id = mod2(i + cell, scale);
      let seed = hash22(id + 61.);
      let q = fract(p) - cell - .14 - .72 * hash22(id);
      let d = dot(q,q) * (1.53 - .81 * seed.y);
      if (d < gap) {
        gap = d;
        offset = q;
        tint = seed.x;
      }
    }
  }
  let light = smoothstep(.67, .96, tint);
  let heavy = 1. - smoothstep(.015,.13, tint - .061 * sorting);
  let mask = 1. - smoothstep(.064, .34, gap);
  return vec3f(-.22 * offset * mask, (.114 * light - .218 * heavy + .052) * mask - .042);
}
`;

export function transform(code, id) {
  function edit(text, replace) {
    if (code.split(text).length !== 2) throw new Error('Check native material adapter in ' + id + ' near ' + text);
    code = code.replace(text, () => replace);
  }
  if (id === 'main.js') {
    edit('bakeWaterTextures(device, mipgen, 512)', 'bakeWaterTextures(device, mipgen, 1024)');
  }
  if (id === 'water/bakeTextures.js') {
    edit('fn weathering(', synthesis+'\nfn weathering(');
    edit('return vec4f(relief, cracks, 0.56 + 0.55 * crust.x + 0.28 * grain.y - 0.49 * pore, wood);', `
  let matrix = basaltBody(uv);
  let lime = limeCrust(uv.yx + vec2f(.37,.41));
  // Fractures follow dipping seams and dissolve into rough, pitted edges.
  let joint = abs(fract(uv.y * 6. - uv.x * 2. + .84 * fold.x + .29 * ridge.y + .072 * matrix) - .5);
  let seamCut = (1. - smoothstep(.001,.019, joint)) * smoothstep(-.22,.25,grainBand.y + .42 * matrix);
  let voids = smoothstep(.085,.36, -lime + .31 * pore + .13 * cracks);
  let veinEdge = (1. - smoothstep(.005,.028, abs(joint-.029))) * smoothstep(.13,.38, crust.y + .52 * matrix);
  let seam = max(cracks,seamCut) * clamp(.87 + matrix * 2.2, .39, 1.);
  let ridgeHeight = relief + .245 * matrix - .094 * voids - .174 * seamCut + .071 * veinEdge;
  let minerals = .545 + .29 * crust.x + .79 * matrix + .62 * lime + .42 * veinEdge - .25 * pore - .21 * voids;
  let splinter = smoothstep(.21,.41,fiber.y) * smoothstep(.02,.3,grainBand.y);
  let timber = driftFibre(uv * vec2f(1., 3.) + .005 * fold);
  return vec4f(ridgeHeight, seam, minerals, wood + .43 * timber - .18 * splinter);`);
    edit('let tone = 0.535 + 0.35 * grain.x + 0.17 * grit.y - 0.32 * mineral + chip.z - 0.28 * pits;', `
  let mineralField = shellBed(uv);
  let grains = sandFacets(uv, sorting);
  let tone = .518 + .73 * mineralField + .92 * grains.z + .041 * grit.y - .117 * mineral + chip.z - .12 * pits + .18 * grain.x;`);
    edit('slope + 0.093 * grain + chip.xy', 'slope + .063 * grain + grains.xy + chip.xy');
    edit('bed.z * (1.0 + 0.29 * grain.y)', 'bed.z * (1.0 + .68 * gravelBody(uv))');
  }
  if (id === 'scene/terrain.js') {
    // Reflectance of bleached heartwood and exposed salt fibres. Retain
    // growth-ring lighting and algae from the real-time wave height.
    edit('let bleach = vec3f(0.56, 0.50, 0.40)', `let bleach = ${rgb('wood',2)}`);
    edit('let oldOak = mix(albedo, bleach, 0.33 * smoothstep(0.42, 0.86, ring.r + 0.17 * ring.b));',
      `let heart = mix(${rgb('wood',0)}, ${rgb('wood',1)}, smoothstep(.27,.72,ring.a));
    let oldOak = mix(mix(albedo, heart, .39), bleach, .39 * smoothstep(.46,.87,ring.r + .17 * ring.b));`);
    if (code.includes('fn plantTissue(')) {
      edit('return PlantTissue(select(c * mottling, wood, bark), bark);', `
  let trunk = mix(${rgb('bark',0)}, ${rgb('bark',2)}, smoothstep(.23,.81,a.a)) * grain;
  let bladeHue = mix(${rgb('leaf',0)}, ${rgb('leaf',1)}, fade);
  let chlorophyll = mix(bladeHue, ${rgb('leaf',2)}, .33 * smoothstep(.56,.75,b.a));
  let tissue = mix(c, chlorophyll, .17 * smoothstep(.0,.067,c.g - c.r));
  return PlantTissue(select(tissue * mottling, mix(wood, trunk, .26), bark), bark);`);
    }
    // Sea stars have red dermis and pale spicules. Keep the pale tips
    // distinct. Their calcareous skin scatters light across the pores.
    edit('let polish = smoothstep(0.27, 0.79, mineral.r + 0.27 * grit.b - 0.32 * mineral.g);', `
      let dermis = smoothstep(.074,.25,i.vCol.r - 2.39 * i.vCol.g);
      let pits = smoothstep(.64,.83,1. - mineral.b + .28 * (.5 - grit.b));
      let poreTint = mix(${rgb('star',0)}, ${rgb('star',1)}, 1. - pits);
      let plates = smoothstep(.665,.895,grit.b + .31 * (mineral.b - .5));
      let spines = mix(poreTint, ${rgb('star',2)}, plates);
      albedo = mix(albedo, spines * (1.11 + .51 * (mineral.r - .5)), dermis * (.27 + .48 * max(pits, plates)));
      let polish = smoothstep(0.27, 0.79, mineral.r + 0.27 * grit.b - 0.32 * mineral.g);`);
    // The wave pass also reads bedDetail as a reflection, so the beach
    // gets its high-frequency layer from the available sand sampler.
    edit('let sand = mix(vec3f(0.91, 0.82, 0.66), vec3f(0.67, 0.51, 0.32), n1) * (0.88 + 0.24 * n2);',
      `let shellSand = mix(${rgb('sand',2)}, ${rgb('sand',1)}, n1);
      let sand = mix(shellSand, ${rgb('sand',0)}, .26 * smoothstep(.41,.85,n2)) * (1.04 + .17 * n2);`);
    edit('let grain = 0.84 * (sandA.b - 0.5) + 0.91 * (sandB.b - 0.5);', `
          let fine = textureSampleGrad(sandTex,linRepSmp, p * 1.21 + .04 * n2, ax * 5.8, ay * 5.8);
          let grain = .38 * (sandA.b - .51) + .64 * (sandB.b - .51) + 1.26 * (fine.b - .51);
          // A darker seam of iron-rich sand, punctuated by little shell banks.
          let gritPocket = smoothstep(.10,.35,sorted + .13 * n2 - .11 * fine.a);
          let heavies = smoothstep(.072,.31, .53 - fine.b + .16 * gritPocket);
          albedo = mix(albedo, ${rgb('shingle',1)}, .36 * heavies * sandMask);
          albedo = mix(albedo, ${rgb('shingle',0)}, .19 * gritPocket * sandMask);
          settling += .083 * sandMask * (fine.a + heavies - .61);`);
    edit('let g = (sandA.rg - 0.5) * (0.49 * ripple)', 'let g = (fine.rg - .5) * .42 + (sandA.rg - 0.5) * (0.55 * ripple)');
    edit('0.17 + 0.15 * shore', '0.245 + 0.18 * shore');
    edit('rough += sandMask * (0.18 * sorted - 0.33 * shell - 0.06);',
      'rough += sandMask * (.19 * sorted - .28 * shell - .076 * (fine.b + heavies));');
    edit('vec3f(0.47, 0.415, 0.35)', 'vec3f(.43, .376, .318)');
    edit('vec3f(0.085, 0.09, 0.102), vec3f(0.35, 0.29, 0.21)',
      `${rgb('basalt',0)} * vec3f(1.47,1.81,2.13), ${rgb('basalt',2)} * 1.33`);
    edit('albedo = mix(albedo, vec3f(.57, .54, .46), .49 * salt);', `
        // Dull, dark cores show through the broken weathering rind. The
        // rusty yellow colonies grow on the dry, sun-facing shoulders.
        let core = mix(${rgb('basalt',1)}, ${rgb('basalt',2)}, smoothstep(.27,.69,crag.r + .19 * grain.g));
        albedo = mix(albedo, core, .28 * (1. - tide));
        let dryPatch = smoothstep(.45,.65,crag.b - .16 * crag.g + .17 * (r1 - .5));
        let lichen = dryPatch * smoothstep(.642,.84, grain.b + .08 * crack) * (1. - tide);
        albedo = mix(albedo, vec3f(.52,.246,.049), .71 * lichen);
        albedo = mix(albedo, ${rgb('limestone',2)}, .31 * salt);`);
    edit('let stone = mix(vec3f(0.046,0.053,0.052), vec3f(0.27,0.219,0.146), oxide);',
      `let stone = mix(mix(${rgb('limestone',0)}, ${rgb('basalt',1)}, .45) * .71, ${rgb('limestone',1)} * 1.21, oxide);`);
    edit('let grit = mix(vec3f(0.25,0.25,0.23),vec3f(0.77,0.65,0.44),blotch.r) * (chips.b + 0.07);',
      `let grit = mix(${rgb('shingle',0)}, ${rgb('shingle',2)}, smoothstep(.04,.85,chips.b)) * (.68 + .64 * blotch.r);`);
    edit('mix(gravel,grit,0.45 * chips.a)', 'mix(gravel,grit,0.74 * chips.a)');
  }
  return code;
}


