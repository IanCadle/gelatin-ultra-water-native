/**
 * Gelatin software composition check. Run all four route cameras or select one.
 *   node scripts/preview-geometry.mjs
 *   node scripts/preview-geometry.mjs --view "Jet ski chase" --time 3.2 --width 960
 *   node scripts/preview-geometry.mjs --view "Surf run" --width 360 --height 640
 *
 * Uses the generated meshes, scripted pilot and route poses. The built-in
 * software ocean approximates buoyancy. This does not run our WebGPU water,
 * reef, reflections, spray, atmosphere or post passes. Use GPU captures to
 * judge surface quality, underwater shots, lighting and performance.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { analyzeCoverage, createScene, geom, renderSoftware, sampleOceanHeight } from '@gelatin/engine';
import { encodePNG } from '@gelatin/engine/core';
import { covePiles, coveRocks } from '../src/scene/cove.js';
import { Floaters } from '../src/scene/floaters.js';
import { buildGroves, settleGroves } from '../src/scene/groves.js';
import { islandHeight } from '../src/scene/islandHeight.js';
import { buildPier } from '../src/scene/pier.js';
import { BEACH_WALK_SECONDS, JetPilot, coveProps, trackPose, tracks } from '../src/scene/routes.js';
import { buildForegroundRock, buildRockGeometry, composeTRS, heroRock, placeRocks } from '../src/scene/terrain.js';
import { buildTerrain } from '../src/scene/terrainGeometry.js';

const { values } = parseArgs({ options: {
  view: { type: 'string' }, time: { type: 'string' },
  width: { type: 'string', default: '640' }, height: { type: 'string' },
} });
const width = Number(values.width), height = Number(values.height ?? Math.round(width * 9 / 16));
if (![width, height].every(n => Number.isInteger(n) && n >= 90 && n <= 3840)) {
  throw new Error('Both dimensions must be 90–3840 pixels');
}
if (values.view !== undefined && !tracks.includes(values.view)) throw new Error('Choose ' + tracks.join(', '));
const maxTime = values.view === 'Beach walk' ? BEACH_WALK_SECONDS : 60;
if (values.time !== undefined && !(+values.time >= 0 && +values.time <= maxTime)) throw new Error(`Time must be 0-${maxTime} seconds`);
const output = new URL('../.vite/geometry/', import.meta.url);
mkdirSync(output, { recursive: true });
console.log('Gelatin software preview for composition only. Built-in waves replace the custom WebGPU water passes.');

const shots = {
  'Jet ski chase': { time: 1.25, sunElevation: 24, sunAzimuth: 116 },
  'Beach walk': { time: 2.3, sunElevation: 37, sunAzimuth: 51 },
  'Pier dive': { time: .4, sunElevation: 55, sunAzimuth: 52 },
  'Surf run': { time: 1.7, sunElevation: 37, sunAzimuth: 51 },
};
const windSpeed = 6;
const land = buildTerrain();
const pier = buildPier(land.heightAt);
const grove = buildGroves(land.heightAt, covePiles.concat(coveRocks));
const rock = buildRockGeometry();
const high = buildForegroundRock();
const ocean = geom.oceanClipmapGrid({ spokes: 128, rings: 126, innerRings: 18 });
const matte = { color: [1, 1, 1], roughness: .7 };

// Supply a simple height and slope palette in place of the terrain shader.
land.colors = new Float32Array(land.positions.length);
for (let i = 0; i < land.colors.length; i += 3) {
  const sand = land.positions[i + 1] < 2.2;
  land.colors.set(sand ? [.72, .59, .4] : land.normals[i + 1] > .7 ? [.085, .18, .045] : [.12, .1, .09], i);
}

// Match TerrainSystem's random sequence, including the hero and cove rocks.
let seed = 7;
const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
const rocks = placeRocks(90, rand);
const scattered = rocks.length;
rocks.push({ ...heroRock, y: islandHeight(heroRock.x, heroRock.z) - 1.6, hero: true });
for (const p of coveRocks) rocks.push({ ...p, y: land.heightAt(p.x, p.z) });
const meshes = rocks.map((p, i) => p.hero || i === scattered + 1 ? high : rock);
const models = new Float32Array(rocks.length * 16);
const matrices = rocks.map(({ x, y, z, r, s, hero }, i) => {
  const euler = [rand() * .6, rand() * Math.PI * 2, rand() * .6];
  const scale = hero ? [9, 6, 7.5] : r ? [r * 1.12, r * (.83 + rand() * .29), r * .98]
    : [s * (.8 + rand() * .6), s * (.5 + rand() * .5), s * (.8 + rand() * .6)];
  const matrix = models.subarray(i * 16, (i + 1) * 16);
  composeTRS([x, y, z], euler, scale, matrix, 0);
  return matrix;
});
settleGroves(grove, land.heightAt, rock.positions, models, false, meshes);

function populate(scene, eye) {
  scene.add('caldera', land, matte);
  scene.add('pier', pier, matte);
  scene.add('ocean', ocean, { color: '#127779', roughness: .04, layer: 'water' },
    { pos: [eye[0], 0, eye[2]], layer: 'water' });
  matrices.forEach((matrix, i) => scene.add('rock-' + i, meshes[i], { color: [.16, .13, .12] }, { matrix }));
  function plants(kind, near, distant, limit = Infinity) {
    grove[kind].forEach(({ x, y, z, size, height, yaw }, i) => {
      const distance = Math.hypot(x - eye[0], z - eye[2]);
      if (distance > limit) return;
      scene.add(kind + '-' + i, distance < 60 ? near : distant, matte,
        { pos: [x, y, z], rot: [0, yaw, 0], scale: [size, height, size] });
    });
  }
  plants('palms', grove.close, grove.distant);
  plants('scrub', grove.thicket, grove.lowThicket);
  plants('grass', grove.marram, grove.marram, 80);
}

for (const name of values.view ? [values.view] : tracks) {
  const { time: defaultTime, ...sun } = shots[name];
  const time = Number(values.time ?? defaultTime);
  const scene = createScene({ preset: 'coastal', windSpeed, ...sun });
  const floats = new Floaters({ heightAt: land.heightAt });
  floats.clear();
  const chase = name === 'Jet ski chase', surf = name === 'Surf run';
  const pilot = chase || surf ? new JetPilot(floats, surf) : null;
  if (!chase) coveProps(floats);
  // Advance in fixed steps so requested times are independent of CPU speed.
  const steps = Math.max(1, Math.ceil(time * 60));
  for (let n = 0; n < steps; n++) {
    for (const body of floats.bodies) {
      body.world.forEach(([x, , z], i) => {
        body.water[i * 4] = sampleOceanHeight(x, z, n / 60, windSpeed);
      });
    }
    floats.step(Math.min(1 / 60, time - n / 60));
  }
  const pose = trackPose(name, time, pilot, width / height);
  populate(scene, pose.eye);
  floats.bodies.forEach(({ desc, kind, matrix }, i) => {
    scene.add(kind + '-' + i, desc.mesh, { ...matte, metallic: desc.metal, roughness: desc.rough }, { matrix });
  });
  const frame = renderSoftware(scene, { ...pose, fovDeg: 50, near: .12, far: 80000 }, { width, height, time });
  const file = name.toLowerCase().replaceAll(' ', '-') + '.png';
  writeFileSync(new URL(file, output), encodePNG(frame.rgba, width, height));
  const subject = pilot ? 'jetski-0' : name === 'Pier dive' ? 'pier' : 'caldera';
  const coverage = analyzeCoverage(frame.pickIds, frame.idMap).byId[subject];
  const edges = coverage.clipped ? ' touching ' + coverage.clippedEdges.join(', ') : '';
  console.log(`.vite/geometry/${file} ${width}×${height} at ${time}s  ${subject} ${coverage.percent.toFixed(2)}%${edges}`);
}
