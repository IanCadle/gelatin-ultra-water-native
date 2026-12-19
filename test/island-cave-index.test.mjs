import {test} from 'node:test';
import assert from 'node:assert/strict';
import {indexBasalt} from '../scripts/island/cave-index.mjs';

test('indexed cave preserves all attributes, winding, duplicates and conservative bounds',()=>{
  const input=Buffer.alloc(5507*36);
  for(let k=0;k<input.length;k+=12){
    const q=(k/12)%3498;
    input.writeUInt32LE(Math.imul(100069,q)>>>0,k);
    input.writeUInt16LE(Math.imul(q,12345)&65535,k+4);
    input.writeUInt32LE(q,k+8);
  }
  // Same position with a different seam normal and lighting.
  input[10]=73;
  input[7]=34;
  const packed=indexBasalt(input);
  const header=new Uint32Array(packed.buffer,packed.byteOffset,packed.length/4);
  const [magic,n,m,blocks]=header,base=16+36*blocks,offset=base+n*12;
  assert.equal(magic,0x31545747);
  assert.equal(m,input.length/12);
  assert.ok(blocks>1);
  assert.equal(offset+((m*2+3)&~3),packed.length);
  const read=(data,start)=>data.toString('hex',start,start+36);
  const src=[],dst=[];
  for(let k=0;k<input.length;k+=36) src.push(read(input,k));
  let at=0;
  for(let i=0;i<blocks;i++){
    const k=4+9*i,first=header[k],size=header[k+1];
    assert.equal(first,at);
    for(let j=0;j<size;j+=3){
      let face='';
      for(let c=0;c<3;c++){
        const ix=packed.readUInt16LE(offset+2*(first+j+c));
        const p=base+(header[k+2]+ix)*12;
        for(let a=0;a<3;a++){
          const coord=packed.readUInt16LE(p+2*a);
          assert.ok(header[k+3+a]<=coord && coord<=header[k+6+a]);
        }
        face+=packed.toString('hex',p,p+12);
      }
      dst.push(face);
    }
    at+=size;
  }
  assert.equal(at,m);
  assert.deepEqual(dst.sort(),src.sort());
  assert.throws(()=>indexBasalt(input.subarray(1)),/triangle soup/);
});
