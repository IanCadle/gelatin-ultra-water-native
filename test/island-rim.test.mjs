import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';
import {transform} from '../scripts/island/highlands.mjs';

test('both caldera faces have continuous gullies, separated by resistant shoulders',async()=>{
  // Isolate the upland pass from the later river cut. Measure the depth
  // on the actual triangles, rather than testing the source noise field.
  const target=new URL('../src/scene/terrainGeometry.js',import.meta.url);
  const before=(await import(target.href)).buildTerrain();
  const eroded=target.href+'?rim';
  const hook=registerHooks({
    load(url,context,next){
      const file=next(url,context);
      if(url!==eroded)return file;
      return {...file,source:transform(Buffer.from(file.source).toString(),'scene/terrainGeometry.js')};
    }
  });
  const after=(await import(eroded).finally(()=>hook.deregister())).buildTerrain();
  const depth=(x,z)=>before.heightAt(x,z)-after.heightAt(x,z);
  for(const start of [-150,45]){
    let flutes=0,exposed=0,samples=0;
    for(let i=0;i<100;i+=2){
      let length=0;
      for(let z=-54;z<40;z+=2){
        const x=start+i-.15*z;
        if(before.heightAt(x,z)<38){length=0;continue;}
        const d=depth(x,z);
        assert.ok(d>=0&&d<40);
        samples++;
        if(d<9)exposed++;
        // Count a single cut only after it persists over 12 metres.
        length=d>14?length+2:0;
        if(length===14)flutes++;
      }
    }
    assert.ok(flutes>=8,'expected incisions spanning several terrain cells');
    assert.ok(exposed>samples*.15,'the basin should retain high spurs between cuts');
  }
});
