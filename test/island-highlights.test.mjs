import test from 'node:test';
import assert from 'node:assert/strict';
import {shots,tourCounters} from '../scripts/island/highlights.mjs';

test('island tour spans three minutes in real time with one continuous starfish wash',()=>{
  const frames=new Set();
  for(const [,start,end] of shots){
    assert.ok(start>=0&&end<=396&&end>start);
    assert.ok(Number.isInteger(start*4)&&Number.isInteger(end*4));
    for(let i=start*60;i<end*60;i++)frames.add(i);
  }
  assert.equal(frames.size,10800);
  assert.equal(shots.reduce((n,[,s,e])=>n+e-s,0),180);
  const beach=shots.filter(([,s,e])=>s<53&&e>25);
  assert.equal(beach.length,1);
  const [,inPoint,outPoint]=beach[0];
  assert.ok(inPoint<26&&outPoint>31&&outPoint<32);
  // Pier, wake, coral, squid, island, grotto, spring, rapids, falls, outlet, dusk.
  for(const t of [3,78,109,120,194,241,293,313,350,370,144])assert.ok(frames.has(t*60));
});

test('the HUD follows the source through each cut including the jump back to sunset',()=>{
  const tc=i=>new Date(i*250).toISOString().slice(12,22);
  const src=['Dialogue: 0,0:00:00.00,0:06:36.00,Hud,,0,0,0,,panel'];
  for(let i=0;i<396*4;i++){
    for(const k of ['fps','tri'])src.push('Dialogue: 2,'+tc(i)+','+tc(i+1)+',Hud,,0,0,0,,'+k+i);
  }
  const [panel,...events]=tourCounters(src.join('\r\n')).trimEnd().split('\n');
  assert.ok(panel.includes('0:03:00.00,Hud'));
  assert.equal(events.length,1440);
  let count=0;
  for(const [,s,e] of shots){
    for(let j=s*4;j<e*4;j++){
      const head='Dialogue: 2,'+tc(count)+','+tc(count+1)+',Hud,,0,0,0,,';
      assert.equal(events[count*2],head+'fps'+j);
      assert.equal(events[count*2+1],head+'tri'+j);
      count++;
    }
  }
  assert.throws(()=>tourCounters(src.slice(1+2).join('\n')),/Missing counters/);
});
