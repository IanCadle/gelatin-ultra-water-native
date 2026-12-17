import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildStandalone } from '../scripts/standalone.mjs';

test('offline HTML embeds the shader bundle, worker, controls and notices with no sidecar requests', async () => {
  const html = await buildStandalone();
  const scripts = [...html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  const source = scripts[0][1];
  const check = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: source, encoding: 'utf8' });
  assert.equal(check.status, 0, check.stderr);
  assert.ok(source.includes('fs_ocean') && source.includes('Jet ski chase'));
  assert.ok(source.includes('URLSearchParams(location.search)'));
  assert.ok(source.includes('new Worker') && source.includes('self.onmessage'));
  assert.ok(!source.includes('shoreMap.worker') && !source.includes('/assets/'));
  assert.ok(!source.includes('Geometry diagnostic skipped frame'));
  assert.doesNotMatch(source, /pacingCheck|Heartbeat worker timeout|H\.264 encoder unavailable/);
  assert.doesNotMatch(source, /50x Hi-Z|Insufficient dry basalt sites|20x integrated|outcrops\?\.draw|Tidal basalt|forwardRock/);
  const page = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '');
  const css = /<style>([\s\S]*?)<\/style>/.exec(page)?.[1];
  assert.ok(css?.includes('#showcase') && css.includes('#startup'));
  assert.doesNotMatch(page, /<link [^>]*href="(?!data:)|\burl\(["']?(?!data:)[a-z/]/i);
  const notices = /<script type="text\/plain" id="licenses">([\s\S]*?)<\/script>/.exec(html)?.[1];
  assert.ok(notices?.includes('lil-gui') && notices.includes('Third-party notices'));
});

test('the promo recorder is isolated to an explicit standalone review', async () => {
  const html = await buildStandalone({ promo: true });
  assert.match(html, /H\.264 encoder unavailable/);
  await assert.rejects(buildStandalone({ promo: true, replay: true }), /on its own/);
});

test('tour pacing and timer probes can accompany the motion replay in one offline bundle', async () => {
  const html = await buildStandalone({ pacingTour: true, replay: true, heartbeat: true });
  const scripts = [...html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  const source = scripts[0][1];
  assert.match(source, /pacingCheck/);
  assert.match(source, /Heartbeat worker timeout/);
  assert.match(source, /loopReplay/);
  assert.doesNotMatch(source, /\/assets\//);
});

test('the optional Gelatin geometry diagnostic stays in the single offline script', async () => {
  const html = await buildStandalone({ geometryStress: true, inspect: true });
  const scripts = [...html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  const source = scripts[0][1];
  assert.ok(source.includes('Geometry diagnostic skipped frame'));
  assert.ok(source.includes('silhouetteIoU') && source.includes('geometryStress'));
  assert.doesNotMatch(source, /\/assets\//);
});

test('live coastal stress ships only in the requested diagnostic build', async () => {
  const html = await buildStandalone({ coastStress: true, inspect: true });
  const [source] = html.match(/<script type="module">[\s\S]*?<\/script>/g);
  assert.match(source, /50x Hi-Z/);
  assert.match(source, /Insufficient dry basalt sites/);
  assert.doesNotMatch(source, /Geometry diagnostic skipped frame|\/assets\//);
});

test('the matched coast build wires in the shadow and colour passes', async () => {
  const html = await buildStandalone({ coastStress: 'matched', inspect: true });
  assert.match(html, /20x integrated/);
  assert.match(html, /outcrops\?\.draw/);
  assert.match(html, /outcrops\?\.shadow/);
});

test('the close rock trial is isolated from the island-wide density test', async () => {
  const html = await buildStandalone({ coastStress: 'rock', inspect: true });
  assert.match(html, /Tidal basalt/);
  assert.match(html, /forwardRock/);
  assert.doesNotMatch(html, /Insufficient dry basalt sites|20x integrated/);
});
