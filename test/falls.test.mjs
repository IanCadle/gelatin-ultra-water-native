import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { Falls, FALLS_WGSL, FALL_LIP_WGSL, POOL_WAVE_WGSL } from '../src/water/Falls.js';
import { RIVER_WGSL } from '../src/water/RiverSurface.js';
import { buildHeadwaters, LIP_BED, LIP_LEVEL, UPPER_REACH } from '../src/scene/headwaters.js';
import { isTrack, trackPose } from '../src/scene/routes.js';

globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2 };

const constant = name => Number(FALLS_WGSL.match(new RegExp('const ' + name + ' = ([0-9.]+)u?;'))[1]);

test('The waterfall reaches the pool at the specified depth and downstream distance', () => {
  const time = constant('FLIGHT');
  const height = constant('HEIGHT');
  assert.equal(height, 16.25);
  assert.ok(Math.abs(height - 0.5 * 9.81 * time * time) < 1e-6);
  assert.ok(Math.abs(constant('SPEED') * time - 3.6) < 0.03);
  const end = time + 0.025;
  assert.ok(height + 0.061 - 0.5 * constant('GRAVITY') * end * end < -0.32,
    'the last row must cross even a trough in the receiving pool');
  assert.match(FALLS_WGSL, /let landing = trajectory\(x, HEIGHT, source.speed, FLIGHT\)/);
});

test('the curtains fade to zero on both moving triangles of the plunge pool', () => {
  for (const shader of [FALLS_WGSL, RIVER_WGSL]) assert.ok(shader.includes(POOL_WAVE_WGSL));
  assert.match(RIVER_WGSL, /let wave = poolWave\(p, field\(p\), u_w.camPosTime.w\)/);
  assert.match(FALLS_WGSL, /textureSampleLevel\(flowField, linClamp, riverUV\(p\), 0.0\)/);
  assert.match(FALLS_WGSL, /let side = select\(uv, vec2f\(1.0\) - uv.yx, far\)/);
  assert.match(FALLS_WGSL, /let clearance = i.world.y - poolSurfaceHeight\(i.world.xz\)/);
  const gate = Number(FALLS_WGSL.match(/if \(i.world.y < ([\d.]+)\)/)[1]);
  const fade = Number(FALLS_WGSL.match(/opacity \*= smoothstep\(0.0, ([\d.]+), clearance\)/)[1]);
  const peak = .087 + .009 + .035 + .013;
  assert.ok(fade > 0 && gate >= peak + fade, 'no opacity step at the branch');

  // Compare the two corner choices against the barycentric weights in
  // gridIndices. Include their common diagonal, crests, and troughs.
  for (let frame = 0; frame < 300; frame++) {
    const phase = frame * 5.5 / 60;
    const [a, b, c, d] = [0, .51, .64, 1.15].map(offset => peak * Math.sin(phase + offset));
    for (const [u, v] of [[0, 0], [.1, .4], [.75, .25], [.6, .89], [1, 1]]) {
      const far = u + v > 1;
      const y = far ? d * (u + v - 1) + b * (1 - v) + c * (1 - u)
                    : a * (1 - u - v) + b * u + c * v;
      const h = far ? d : a;
      const surface = h + (b - h) * (far ? 1 - v : u) + (c - h) * (far ? 1 - u : v);
      const coverage = height => {
        const t = Math.max(0, Math.min(1, (height - surface) / fade));
        return t * t * (3 - 2 * t);
      };
      assert.ok(Math.abs(surface - y) < 1e-12);
      assert.ok(coverage(y) < 1e-12);
      assert.ok(coverage(y + fade) > 1 - 1e-12);
    }
  }
});

test('The river and curtain share one exact boundary and the same moving surface there', () => {
  for (const shader of [FALLS_WGSL, RIVER_WGSL]) {
    assert.ok(shader.includes(FALL_LIP_WGSL));
    assert.match(shader, /lipSlope\(x, launch\)/);
    assert.match(shader, /brinkColor\(q, /);
  }
  const { vertices, columns, rows } = buildHeadwaters([-UPPER_REACH, -1 / 6, 0]);
  assert.match(FALLS_WGSL, /let x = \(f32\(vi >> 1u\) - 44\.0\) \* 8\.0 \/ 88\.0/);
  assert.match(FALLS_WGSL, /let f = f32\(row\) \/ 45\.0/);
  assert.doesNotMatch(FALLS_WGSL, /world\.z\s*=/);
  for (let i = 0; i <= columns; i++) {
    const p = (rows * (columns + 1) + i) * 8;
    assert.equal(vertices[p], Math.fround((i - 44) * 8 / 88));
    assert.equal(vertices[p + 2], 0);
    assert.equal(vertices[p + 4], 0);
  }
  assert.match(RIVER_WGSL, /let q = vec2f\(p\.x, i\.travel\.y - t\)/);
  assert.match(FALLS_WGSL, /let launch = age - u_w\.camPosTime\.w/);
  assert.match(FALLS_WGSL, /opacity = mix\(opacity, 1\.0 - bank, skin\)/);
  assert.match(FALL_LIP_WGSL, /textureLoad\(depthTex, px, 0\)/);
});

test('the submerged face of a lip stone stays visible below the contact foam', () => {
  const [, stone] = FALL_LIP_WGSL.match(/let shallow = 1\.0 - smoothstep\(\.02, ([.\d]+), path\)/);
  const [, foam] = FALL_LIP_WGSL.match(/let contact = \(1\.0 - smoothstep\(\.06, ([.\d]+), path\)\)/);
  // A ridge 6 cm below the surface can stir the flow. The far face
  // seen through 20–35 cm of water in Above lip must not outline it.
  assert.ok(Number(foam) > .06 && Number(foam) <= .20);
  assert.ok(Number(stone) > .35);
});

test('the upstream camera fades the bed before a view ray can see past the sill', () => {
  assert.ok(RIVER_WGSL.includes('i.wp.y - ' + LIP_BED));
  assert.match(RIVER_WGSL, /let exitDist = -p\.y - toBed/);
  assert.match(RIVER_WGSL, /smoothstep\(\.06, \.82 \+ \.48 \* froth\.g, exitDist\)/);
  // Shoot rays from Above lip through different wave heights to either
  // side of the rock edge. The projected distance must track the wave.
  for (const y of [LIP_LEVEL - .08, LIP_LEVEL, LIP_LEVEL + .1]) {
    for (const z of [-.04, 0, .04]) {
      const upstream = 3.9 - (3.9 + z) * (18.5 - y) / (18.5 - LIP_BED);
      const toBed = (y - LIP_BED) * (3.9 - upstream) / (18.5 - y);
      assert.ok(upstream < 2.42 && upstream - toBed < .06);
      assert.ok(Math.abs(upstream - toBed + z) < 1e-6);
    }
  }
});

test('the curtain covers every row once and only an empty strip changes order at eye level', () => {
  const rows = constant('SHEET_ROWS');
  assert.equal(rows, 45);
  assert.match(FALLS_WGSL, /const SHEET_STRIPS = SHEET_ROWS \+ 1u/);
  assert.match(FALLS_WGSL, /let row = curtainRow\(ii % SHEET_STRIPS, vi & 1u, layer\)/);
  const ordering = FALLS_WGSL.split('fn curtainRow(')[1].split('@vertex')[0];
  assert.doesNotMatch(ordering, /camFwdSide|camPosTime\.[xz]/, 'panning cannot reorder the strips');
  assert.match(ordering, /height - u_w\.camPosTime\.y/);
  assert.match(ordering, /let top = strip <= u32\(cut\)/);
  assert.match(ordering, /SHEET_ROWS - strip \+ u32\(cut\)/);
  assert.match(ordering, /select\(max\(edge, cut\), min\(edge, cut\), top\)/);
  const strips = cut => Array.from({ length: rows + 1 }, (_, i) => {
    const k = Math.floor(cut);
    if (i <= k) return [i, Math.min(i + 1, cut)];
    const row = rows - i + k;
    return [Math.max(row, cut), row + 1];
  });
  for (let cut = 0; cut <= rows; cut += .25) {
    const ordered = strips(cut);
    let high = 0, low = rows;
    for (const [a, b] of ordered) {
      assert.ok(a <= b && b - a <= 1);
      if (b <= cut) { assert.equal(a, high); high = b; }
      else { assert.equal(b, low); low = a; }
    }
    assert.equal(high, cut);
    assert.equal(low, cut);
  }
  // Removing the vanishingly thin strip on either side of a boundary
  // must leave the other 45 strips in exactly the same draw order.
  const limit = c => strips(c).map(([a, b]) => [Math.round(a), Math.round(b)]).filter(([a, b]) => a < b);
  for (let i = 1; i < rows; i++) assert.deepEqual(limit(i - 1e-6), limit(i + 1e-6));
});

test('the repeated sweep crosses the lip without reversing the transparent stack', () => {
  const view = 'Falls sweep';
  assert.ok(isTrack(view));
  assert.ok(Math.abs(trackPose(view, 1).eye[2] + .001) < 1e-8);
  for (const t of [1, 3.5, 6]) {
    const a = trackPose(view, t - 1 / 60), b = trackPose(view, t + 1 / 60);
    assert.ok(a.eye[2] * b.eye[2] < 0);
    assert.deepEqual(a.target, b.target);
  }
  const vertex = FALLS_WGSL.split('@vertex fn vs_curtain')[1].split('fn airLight')[0];
  assert.match(vertex, /let layer = f32\(ii \/ SHEET_STRIPS\);/);
  assert.doesNotMatch(vertex, /camPosTime\.[xyz]/);
});

test('All three sheets clear the sill and their upper edge follows the headwater', () => {
  assert.match(FALLS_WGSL, /let height = fallLip\(x, launch\) - 0\.282 \* \(2\.0 - layer\)/);
  const end = constant('FLIGHT') + 0.025;
  const divert = (x, decay) => x * Math.exp(-decay * x * x);
  const speed = x => 0.64 * (divert(x + 1.44, 5.6) + divert(x - 2.17, 9.1)) + 0.047 * x;
  const step = 8 / 88;
  for (let i = 0; i <= 88; i++) {
    const x = i * step - 4;
    for (let k = 0; k < 96; k++) {
      const time = k * 0.17;
      const a = 2.87 * x - 4.16 * time, b = 4.96 * x + 2.73 * time;
      const h = 16.25 + 0.028 * Math.sin(a + 0.52 * Math.cos(b)) + 0.019 * Math.sin(b)
        + 0.014 * Math.cos(10.31 * x + 5.47 * time + 0.71 * Math.sin(a));
      assert.ok(Math.abs(h - 16.25) <= 0.061);
      assert.ok(h - 2 * 0.282 > 15.5, 'bottom sheet starts above the rock bed');
    }
    // Per-cell bound on the unsteady terms in lateral speed. The smooth
    // value-noise interpolation has a maximum derivative of 1.5.
    if (i) {
      const limit = step * (0.058 * 1.83 + 0.079 * 1.18 * 1.5);
      assert.ok(step + end * (speed(x) - speed(x - step) - limit) > 0, 'streams must not fold over');
    }
  }
  assert.ok(constant('SPEED_STEP') > constant('EDDY_RANGE'),
    'adjacent sheets stay ordered in Z even at opposing eddy extremes');
});

test('Detached jets have closed cross sections and contract as they accelerate', () => {
  const roots = FALLS_WGSL.match(/var roots = array<f32, (\d+)>\(([^)]+)\)/);
  const positions = roots[2].split(',').map(Number);
  assert.equal(positions.length, Number(roots[1]));
  assert.ok(positions.every(x => Math.abs(x) < 4));
  assert.equal(new Set(positions).size, positions.length);
  assert.match(FALLS_WGSL, /let side = \(strip % SPOUT_SIDES \+ \(vi & 1u\)\) % SPOUT_SIDES;/);
  assert.match(FALLS_WGSL, /sqrt\(length\(speed\) \/ length\(v\)\)/);
  for (const speed of [1.3, 1.98, 3]) {
    const radius = 0.075, discharge = Math.PI * radius ** 2 * speed;
    for (let i = 0; i <= 88; i++) {
      const v = Math.hypot(speed, 9.81 * i / 88 * constant('FLIGHT'));
      const r = radius * Math.sqrt(speed / v);
      assert.ok(Math.abs(Math.PI * r ** 2 * v - discharge) < 1e-12);
    }
  }
});

test('jets start behind the opaque crest when seen from upstream', () => {
  const section = FALLS_WGSL.split('else if (thread && f < .35)')[1].split('} else if')[0];
  assert.ok(section.includes('smoothstep(.24, .50, -view.z) * smoothstep(.0, .30, view.y)'));
  assert.ok(section.includes('1.0 - smoothstep(.20, .35, f)'));
  // In Above lip the two outside jets run behind the near sheet.
  // Their visible 11th to 13th stations fall inside the covered range.
  for (const x of [3.66, 3.86]) {
    for (const r of [11, 12, 13]) {
      const fraction = r / 88;
      const age = fraction * (constant('FLIGHT') + .025);
      const dz = 3.9 + age * constant('SPEED');
      const dy = 18.5 - LIP_LEVEL + .09 + .5 * constant('GRAVITY') * age ** 2;
      const ray = Math.hypot(x - 1.6, dy, dz);
      assert.ok(fraction < .20 && dz / ray >= .50 && dy / ray >= .30);
    }
  }
});

test('Curtains and spray share borrowed water resources and preserve the reversed-Z water pass', () => {
  const descriptor = value => value;
  const device = {
    createBindGroupLayout: descriptor, createBindGroup: descriptor,
    createShaderModule: descriptor, createPipelineLayout: descriptor, createRenderPipeline: descriptor,
  };
  const shared = {}, foam = {}, samplers = { linRep: {}, linClamp: {}, cmp: {} };
  const sky = { cube: {} }, shadows = { sunDepthView: {} };
  const river = { layouts: [{}, {}], frame: {}, fieldView: {} };
  const falls = new Falls(device, shared, foam, samplers, sky, shadows, river);
  const group = falls.group;
  assert.deepEqual(group.entries.map(e => e.binding), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.equal(group.entries[0].resource.buffer, shared);
  assert.equal(group.entries[1].resource, foam);
  assert.equal(group.entries[2].resource, samplers.linRep);
  assert.equal(group.entries[3].resource, sky.cube);
  assert.equal(group.entries[4].resource, samplers.linClamp);
  assert.equal(group.entries[5].resource, shadows.sunDepthView);
  assert.equal(group.entries[6].resource, samplers.cmp);
  assert.equal(group.entries[7].resource, river.fieldView);
  assert.deepEqual(group.layout.entries.map(e => e.visibility), [3, 2, 2, 3, 3, 1, 1, 2]);
  assert.equal(group.layout.entries[0].buffer.type, 'uniform');
  assert.equal(group.layout.entries[1].texture.viewDimension, '2d');
  assert.equal(group.layout.entries[2].sampler.type, 'filtering');
  assert.equal(group.layout.entries[3].texture.viewDimension, 'cube');
  assert.equal(group.layout.entries[5].texture.sampleType, 'depth');
  assert.equal(group.layout.entries[6].sampler.type, 'comparison');
  const bindings = Array.from(FALLS_WGSL.matchAll(/@group\(0\) @binding\((\d+)\)/g), m => Number(m[1]));
  assert.deepEqual(bindings, group.layout.entries.map(e => e.binding));

  let pipeline;
  const bound = [];
  const draws = [];
  falls.draw({
    setPipeline(p) { pipeline = p; },
    setBindGroup(i, g) { bound[i] = g; },
    draw(vertices, instances, firstVertex = 0, firstInstance = 0) {
      assert.equal(firstVertex, 0);
      assert.equal(bound[0], group);
      assert.equal(bound[1], river.frame);
      assert.equal(pipeline.layout.bindGroupLayouts[0], group.layout);
      assert.equal(pipeline.layout.bindGroupLayouts[1], river.layouts[1]);
      for (const stage of [pipeline.vertex, pipeline.fragment]) {
        assert.equal(stage.module.code, FALLS_WGSL);
        assert.ok(stage.module.code.includes('fn ' + stage.entryPoint + '('));
      }
      const target = pipeline.fragment.targets[0];
      assert.equal(target.format, 'rgba16float');
      assert.deepEqual(target.blend.alpha, { srcFactor: 'zero', dstFactor: 'one', operation: 'add' });
      assert.deepEqual(target.blend.color, { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' });
      assert.equal(pipeline.multisample.count, 1);
      assert.deepEqual(pipeline.depthStencil, { format: 'depth32float', depthWriteEnabled: false, depthCompare: 'greater-equal' });
      draws.push([pipeline.primitive.topology, vertices, instances, firstInstance]);
    },
  });
  assert.deepEqual(draws, [
    ['triangle-list', 3, 24, 0],
    ['triangle-strip', 178, (45 + 1) * 3 + 15 * 5, 0],
    ['triangle-list', 3, 4096 - 24, 24],
  ]);
  river.frame = {};
  falls.draw({ setPipeline() {}, setBindGroup(i, g) { bound[i] = g; }, draw() {} });
  assert.equal(bound[1], river.frame, 'follow the current depth view on resize');
  falls.dispose();
  assert.equal(falls.river, null);
  assert.equal(falls.group, null);
  assert.equal(falls.curtain, null);
  assert.equal(falls.plume, null);
});

test('Naga validates the complete waterfall WGSL module', { skip: !process.env.WATER_WGSL_VALIDATOR }, async () => {
  const { validateWgsl } = await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR).href);
  const result = await validateWgsl(FALLS_WGSL);
  assert.ok(result.ok, result.error);
});
