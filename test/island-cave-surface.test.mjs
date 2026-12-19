import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {crustWGSL} from '../scripts/island/cave-outcrop.mjs';
import {caveWGSL} from '../scripts/island/cave-render.mjs';

const math={
  max:Math.max,min:Math.min,
  smoothstep(a,b,x) {
    const t=Math.min(1,Math.max(0,(x-a)/(b-a)));
    return t*t*(3-2*t);
  },
};

test('salt-washed stone and dry near-vertical faces resist even the greenest plate',()=>{
  const expressions=crustWGSL.match(/let shelf=[^;]+;\s*let spores=[^;]+;\s*let growth=[^;]+;/)?.[0];
  assert.ok(expressions);
  const cover=runInNewContext(`(up,height,moisture,green=.91)=>{
    const g={y:up},p={y:height},mineral={r:.29,g:green};
    const course=moisture,hollow=moisture,shelter=moisture,wet=moisture,damp=course*shelter;
    ${expressions}
    return growth;
  }`,math);
  assert.equal(cover(.07,7,0),0);
  assert.equal(cover(1,.68,1),0);
  assert.equal(cover(-.48,6,1),0);
  assert.ok(cover(.77,4,1,.32)>.8);
  assert.ok(cover(.77,4,0,.32)<.1);
});

test('tidal moisture recedes above spray reach and leaves isolated seepage',()=>{
  const expressions=crustWGSL.match(/let level=y[^;]+;\s*let tide=[^;]+;\s*let weep=[^;]+;\s*return max\(tide,[^;]+;/)?.[0];
  assert.ok(expressions);
  const wet=runInNewContext(`(y,red)=>{
    const slab={g:.33},shale={r:red,g:.33},mineral={g:.36};
    ${expressions}
  }`,math);
  assert.equal(wet(0,.34),1);
  assert.equal(wet(3,.34),0);
  assert.ok(wet(3,.75)>.1&&wet(3,.75)<.5);
  for(let i=0;i<60;i++)assert.ok(wet(i*.04,.34)>=wet((i+1)*.04,.34));
});

test('terrain and cave shadow taps never bind a depth texture to a filtering sampler',()=>{
  assert.doesNotMatch(crustWGSL,/texture(?:Gather|Sample\w*)\(sunShadowTex,/);
  assert.equal(crustWGSL.match(/textureLoad\(sunShadowTex,/g)?.length,4);
});

test('the cave film holds in damp recesses and loses resolved relief with distance',()=>{
  const terms=['textureWeight','crest','cover','rough','polish','film'].map(name=>{
    const expression=caveWGSL.match(new RegExp('let '+name+'=[^;]+;'));
    assert.ok(expression,name);
    return expression[0];
  });
  const sample=runInNewContext(`(relief,grain,wet,resolved=1,outside=0)=>{
    const niche=.75,edge=.18,cavities=.86,slabPlate={a:.76},gritPlate={a:grain};
    ${terms.join('\n')}
    return {cover,film};
  }`,{clamp:(v,a,b)=>Math.max(a,Math.min(v,b)),mix:(a,b,t)=>a+(b-a)*t});
  assert.ok(sample(.38,.76,1).cover>sample(.62,.76,1).cover);
  assert.ok(sample(.38,.76,1).film>sample(.62,.76,1).film);
  assert.ok(sample(.5,.72,1).film>sample(.5,.82,1).film);
  assert.equal(sample(.38,.72,0).film,0);
  assert.equal(sample(.38,.76,1,0).film,sample(.62,.76,1,0).film);
  assert.equal(sample(.38,.76,1,1,1).cover,sample(.62,.76,1,1,1).cover);
});

test('the two headland projection transforms retain metre scale on all three faces',()=>{
  for(const plate of ['CLIFF_BASE','CLIFF_BED']) {
    const matrix=crustWGSL.match(new RegExp('const '+plate+'=mat3x3f\\(([^;]+)\\);'))?.[1];
    assert.ok(matrix);
    const columns=Array.from(matrix.matchAll(/vec3f\(([^)]+)\)/g),m=>m[1].split(',').map(Number));
    assert.equal(columns.length,3);
    const scales=columns.map(v=>Math.hypot(...v));
    assert.ok(Math.max(...scales)<1.28*Math.min(...scales));
    for(let i=0;i<3;i++){
      const j=(i+1)%3;
      const dot=columns[i].reduce((sum,x,k)=>sum+x*columns[j][k],0);
      assert.ok(Math.abs(dot)<.24*scales[i]*scales[j]);
    }
  }
  assert.equal(caveWGSL.match(/textureSampleGrad\(tiles,/g).length,18);
  assert.equal(caveWGSL.match(/if\(W\.[xyz]>0\.&&i.kind<4u\)/g).length,3);
});
