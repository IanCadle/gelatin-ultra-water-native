// Build a local review of unmodified player frames. No image regeneration,
// browser server, network dependencies or edits to the demo are necessary.
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
const baseline = resolve(process.argv[2] || '.vite/native-shots');
const folder = resolve(process.argv[3] || 'native/dist/RealismReview');
const shots = dir => JSON.parse(readFileSync(join(dir,'captures.json'),'utf8')).shots;
const a = shots(baseline), b = shots(join(folder,'After'));
assert.equal(a.length,25);
assert.equal(b.length,a.length);
const prev = join(folder,'Before');
mkdirSync(prev,{recursive:true});
const png = file => {
  const bytes = readFileSync(file);
  assert.equal(bytes.readUInt32BE(0),0x89504e47);
  assert.equal(bytes.readUInt32BE(16),1920);
  assert.equal(bytes.readUInt32BE(20),1080);
};
for (const [i,s] of b.entries()) {
  assert.match(s.file,/^[a-z0-9-]+\.png$/);
  for (const key of ['file','view','frames','elapsed','eye','forward','width','height','quality','adapter','submerged']) {
    assert.deepEqual(a[i][key],s[key],s.file+' '+key);
  }
  assert.equal(s.missed+s.mapFailures,0);
  png(join(folder,'After',s.file));
  png(join(baseline,s.file));
  if (!existsSync(join(prev,s.file))) copyFileSync(join(baseline,s.file),join(prev,s.file));
}
copyFileSync(join(baseline,'captures.json'),join(prev,'captures.json'));
const pairs=b.map(s => ({file:s.file, title:s.view+' · '+Number(s.file.slice(-8,-4))}));
const detail = ['Starfish','Tide-star','Boulder-wash'].filter(x=>existsSync(join(folder,x+'.png')));
for (const x of detail) png(join(folder,x+'.png'));
const page = readFileSync(new URL('review.html',import.meta.url),'utf8');
writeFileSync(join(folder,'Compare.html'),page.replace('/*SHOTS*/[]', JSON.stringify(pairs))
  .replace('/*DETAILS*/[]',JSON.stringify(detail)));
console.log(b.length + ' matched frame pairs, ' + detail.length + ' inspection shots');
