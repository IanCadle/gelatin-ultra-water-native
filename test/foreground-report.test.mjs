import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const html = await readFile(new URL('../scripts/foreground-report.html', import.meta.url), 'utf8');
const script = html.split('<script>')[1].split('</script>')[0];
const variants = [2, 40, 2.2, 44].map((n,i) => ({
  source: Math.round(n * 1e6), build: i < 2 ? 'original' : 'revised', count: i % 2 ? 100 : 0, name: String(i),
}));
const views = ['Beach walk', 'Shoreline'].map((view,i) => ({
  view, frame: i ? 60 : 180, files: variants.map((_,j) => i + '-' + j + '.webp'),
}));

function open(search) {
  const ui = {};
  for (const [, id] of html.matchAll(/id="(\w+)"/g)) {
    ui[id] = { setAttribute(k,v) { this[k]=String(v); }, add() {},
      style: { setProperty(k,v) { this[k]=v; } }, classList: { toggle() { return true; } } };
  }
  for (const [id,count] of [['pair',4],['modes',3]]) {
    ui[id].children = Array.from({length:count}, () => ({setAttribute() {}}));
  }
  ui.data.textContent = JSON.stringify({ views, variants, adapter:'GPU' });
  runInNewContext(script, {
    document:{ getElementById:id=>ui[id] }, location:{ search }, URLSearchParams, Option:class {},
  });
  return ui;
}

test('the detail viewer separates foreground edits from both same-build density controls', () => {
  const ui = open('');
  const paths = () => [ui.first.src,ui.second.src].map(x=>x.split('/').at(-1));
  assert.deepEqual(paths(), ['1-0.webp','1-2.webp']);
  ui.pair.children[0].onclick();
  assert.deepEqual(paths(), ['1-0.webp','1-1.webp']);
  ui.pair.children[3].onclick();
  assert.deepEqual(paths(), ['1-2.webp','1-3.webp']);
  ui.camera.selectedIndex = 0;
  ui.camera.onchange();
  assert.deepEqual(paths(), ['0-2.webp','0-3.webp']);
  ui.pair.children[2].onclick();
  assert.deepEqual(paths(), ['0-0.webp','0-3.webp']);
  ui.modes.children[0].onclick();
  assert.equal(ui.stage.style['--x'], '100%');
  ui.wipe.oninput({target:{value:45}});
  assert.equal(ui.stage.style['--x'], '45%');
  assert.equal(ui.guide.hidden, false);
  ui.zoom.onclick();
  assert.equal(ui.zoom['aria-pressed'], 'true');
});

test('a shared frame link keeps the same camera on both sides', () => {
  const ui = open('?view=Beach+walk&pair=0');
  assert.equal(ui.first.src, 'stills/coast/0-0.webp');
  assert.equal(ui.second.src, 'stills/coast/0-1.webp');
});
