import { WATER_UNIFORMS_WGSL, CAUSTICS_SAMPLE_WGSL } from '../water/waterWgsl.js';
import { aabbInFrustum, extractFrustumPlanesRZ } from '../engine/frustum.js';

// Body lengths along X. The mouth points forward and the lateral line runs
// along y=0. Make one indexed fish for all schools and both sample counts.
export function buildFish() {
  const verts = [], indices = [];
  function vertex(x, y, z, nx, ny, nz, fin = 0) {
    const k = 1 / Math.hypot(nx, ny, nz);
    verts.push(x, y, z, fin, nx * k, ny * k, nz * k);
    return verts.length / 7 - 1;
  }
  const profile = [ // station, centreline, vertical radius, half-beam
    [.46, -.014, .014, .014], [.417, -.002, .059, .04], [.302, .006, .103, .061],
    [.19, .009, .128, .07], [.05, .006, .127, .065], [-.086, .007, .103, .048],
    [-.21, .003, .058, .027], [-.312, 0, .022, .014], [-.36, 0, .023, .009],
  ];
  const n = 12;
  profile.forEach(([x, y, h, w], j) => {
    const a = profile[Math.max(j - 1, 0)], b = profile[Math.min(j + 1, profile.length - 1)];
    for (let i = 0; i < n; i++) {
      const t = 2 * Math.PI * i / n, c = Math.cos(t), s = Math.sin(t);
      const ny = c / h, nz = s / w;
      const nx = (ny * (b[1] - a[1] + c * (b[2] - a[2])) + nz * s * (b[3] - a[3])) / (a[0] - b[0]);
      const p = vertex(x, y + h * c, w * s, nx, ny, nz);
      if (j) {
        const q = j * n + (i + 1) % n;
        indices.push(p - n, p, q, p - n, q, q - n);
      }
    }
  });
  const end = (profile.length - 1) * n;
  for (let i = 1; i < n - 1; i++) indices.push(0, i, i + 1, end, end + i + 1, end + i);
  // Thin membranes share the opaque draw. Nonzero values in the fourth
  // component identify fins, with the paired pectorals free to scull.
  function fan(points, shade, side = 1) {
    const start = verts.length / 7;
    for (const [x, y, z = 0] of points) {
      const splay = z ? .33 : 0;
      vertex(x, y, z * side, splay, splay * (shade === .4 ? -.45 : 1), side, shade);
    }
    for (let i = 2; i < points.length; i++) indices.push(start, start + i - 1, start + i);
  }
  for (const s of [1, -1]) {
    fan([[-.339, 0], [-.362, s*.028], [-.403, s*.071], [-.459, s*.119],
      [-.54, s*.158], [-.476, s*.063], [-.436, s*.016], [-.428, 0]], 1);
    fan([[.222, .002, .058], [.187, -.026, .076], [.133, -.044, .108],
      [.035, -.039, .139], [.085, -.018, .119], [.17, .016, .065]], .4, s);
    fan([[.13, -.09, .027], [.081, -.116, .047], [.018, -.131, .057], [.046, -.096, .036]], .72, s);
  }
  fan([[.119, .105], [.066, .195], [.019, .168], [-.023, .133], [-.032, .103]], .54);
  fan([[-.015, .102], [-.064, .158], [-.128, .128], [-.21, .078], [-.247, .043], [-.192, .022]], .54);
  fan([[-.072, -.067], [-.138, -.121], [-.21, -.089], [-.283, -.049], [-.211, -.025]], .65);
  return { vertices: new Float32Array(verts), indices: new Uint16Array(indices) };
}

// Shoals orbit clear water outside the last pile and above the coral.
// Small changes in lane radius and speed compact and stretch the group.
export const schools = [
  { x: 17.67, z: 166.61, y: -1.72, phase: 5.17, rate: Math.PI / 9, radius: 2.6, dive: 0, reef: false, bounds: [13, -2.45, 164.25, 22, -.98, 169] },
  { x: 0, z: 245.76, y: -3.24, phase: 1, rate: .25, radius: 3.14, dive: .44, reef: true, bounds: [-5, -4.96, 243.4, 5, -2.47, 248.15] },
];
const count = 15;
// At 96 m a broadside jack spans about five pixels in the 1080p camera.
// Keep the cutoff clear of the visible schools on the guided routes.
const viewRange = 96;
// Each member keeps its length, lane and preferred beat rate through
// the whole orbit. Never re-evaluate these four harmonics while swimming.
const members = Array.from({ length: count }, (_, i) => ({
  spread: .024 * Math.sin(i * 5.26),
  lift: .214 * Math.sin(i * 2.39996 * 1.12),
  length: .329 + .089 * Math.cos(i * 5.06),
  cadence: 14.1 + 2.96 * Math.sin(i * 3.28),
}));
export function sampleShoal(school, time, data, encodeLivery = false) {
  const angle = (time - school.phase) * school.rate;
  // Only the instance buffer packs a habitat flag into the sign of
  // length. Keep metre measurements positive for path and safety queries.
  const sign = encodeLivery && school.reef ? -1 : 1;
  for (let i = 0; i < count; i++) {
    const fish = members[i];
    const u = i * 2.39996;
    const lane = i % 3 - 1;
    const drift = time * 1.22 + u;
    const theta = angle + (i - 7) * .126 + .047 * Math.sin(u + time * .71) + fish.spread;
    const a = theta - .142 * Math.sin(2 * theta);
    const rate = (school.rate + .03337 * Math.cos(u + time * .71)) * (1 - .284 * Math.cos(2 * theta));
    const sr = Math.sin(drift), cr = Math.cos(drift), sa = Math.sin(a), ca = Math.cos(a);
    const r = school.radius + .5 * lane + .082 * sr;
    const d = 1.27 + .5 * lane + .08 * sr;
    const x = school.x + r * sa;
    const z = school.z + d * ca;
    const depth = Math.max(0, z - 245.62);
    const dive = school.dive * depth * depth * .52;
    const bob = 1.53 * time + i * 4.97;
    const y = school.y + fish.lift + .12 * Math.cos(bob) - dive;
    const vx = rate * r * ca + .082 * 1.22 * cr * sa;
    const vz = -rate * d * sa + .0976 * cr * ca;
    const off = i * 8;
    data[off] = x; data[off + 1] = y; data[off + 2] = z;
    data[off + 3] = sign * fish.length;
    data[off + 4] = vx;
    data[off + 5] = -.1836 * Math.sin(bob) - 1.04 * school.dive * depth * vz;
    data[off + 6] = vz;
    // Integrate the beat phase. The group accelerates along the broad part
    // of the ellipse, with a short burst from each fish at a different time.
    data[off + 7] = u + time * fish.cadence + 1.15 * sr + 2.2 * Math.sin(2 * a);
  }
  return count;
}

export const SHOAL_WGSL = /* wgsl */`
${WATER_UNIFORMS_WGSL}
@group(0) @binding(0) var<uniform> u_w: WaterShared;
@group(0) @binding(1) var linRepSmp: sampler;
@group(0) @binding(2) var causticsNearTex: texture_2d<f32>;
@group(0) @binding(3) var causticsDeepTex: texture_2d<f32>;
${CAUSTICS_SAMPLE_WGSL}
struct FishVertex {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) markings: vec4f,
};

@vertex
fn vs_fish(@builtin(instance_index) index: u32, @location(0) p: vec4f, @location(1) n: vec3f,
           @location(2) pose: vec4f, @location(3) swim: vec4f) -> FishVertex {
  let f = normalize(swim.xyz);
  // Keep a fish's markings and bank when another school enters the draw.
  let id = f32(index % ${count}u);
  let reef = pose.w < 0.0;
  let variation = fract(id * .754878 + .23);
  // Roll gently into the turn on the narrow end of the orbit. Slow fins
  // correct the bank much less often than the tail beats.
  let bank = -(.25 + .11 * variation) * f.z * f.z + .11 * sin(1.91 * u_w.camPosTime.w + 2.57 * id);
  let lateral = normalize(cross(f, vec3f(0,1,0)));
  let side = normalize(lateral - bank * cross(lateral, f));
  let up = cross(side, f);
  let basis = mat3x3f(f, up, side);
  // Travel from the gill cover to the tail, increasing amplitude towards
  // the peduncle. Rotate the normal with the local slope of the spine.
  let t = .46 - p.x;
  let a = swim.w - 6.4 * t;
  let effort = .081 + .035 * smoothstep(.16, .98, length(swim.xyz));
  let swing = effort * t * t * sin(a);
  let slope = effort * t * (6.4 * t * cos(a) - 2.0 * sin(a));
  // Deeper-bodied silver jacks shelter beside the piles. Slender blue
  // and gold fusiliers cross the reef. Both retain the same forked tail.
  let shape = vec3f(1, select(.96, .74, reef) + .24 * variation, .91 + .22 * variation);
  // Shorten the spine by its mean squared slope / 2, integrated up to
  // this station. Rotate the cross section and normal in the same frame.
  let shorten = effort * effort * t * t * t * (.3333 + 2.048 * t * t);
  let c = inverseSqrt(1.0 + slope * slope);
  let transverse = vec3f(-slope * c, 0, c);
  var local = vec3f(p.x + shorten, p.y * shape.y, swing) + transverse * p.z * shape.z;
  let normal = n / shape;
  var rotated = vec3f(c * normal.x, normal.y, c * slope * normal.x) + transverse * normal.z;
  if (p.w > .39 && p.w < .41) {
    let beat = .5 * swim.w + 1.54 * sign(p.z);
    let spread = max(abs(p.z) - .07, 0.0);
    local.y += .36 * spread * sin(beat);
    local.z += .41 * sign(p.z) * spread * cos(beat);
    rotated.y -= .36 * sin(beat);
    rotated.x += .16 * cos(beat);
  }
  let world = pose.xyz + abs(pose.w) * (basis * local);
  let livery = select(variation, variation + 1.0, reef);
  return FishVertex(u_w.viewProj * vec4f(world, 1), world, basis * normalize(rotated), vec4f(p.xy, p.w, livery));
}

@fragment
fn fs_fish(i: FishVertex) -> @location(0) vec4f {
  let uv = i.markings.xy;
  let fin = i.markings.z;
  let eyeUV = uv - vec2f(.339, .028);
  let eye = length(eyeUV);
  let footprint = fwidth(uv);
  let pixel = max(footprint.x, footprint.y);
  let width = clamp(pixel, .002, .016);
  let reef = i.markings.w >= 1.0;
  let variation = fract(i.markings.w);
  let lateral = abs(uv.y - .027 + .24 * uv.x * uv.x);
  let accent = select(vec3f(.28,.47,.45), vec3f(.99,.59,.044), reef) * (.83 + .33 * variation);
  let n = normalize(i.normal);
  let view = normalize(u_w.camPosTime.xyz - i.world);
  let sun = -refract(-u_w.sunDirBias.xyz, vec3f(0,1,0), .752);
  let dotLN = dot(sun, n);
  let lit = select(max(0.0, dotLN), abs(dotLN), fin > 0.0);
  // Offset successive rows of scales. Suppress their highlights when
  // either axis foreshortens below two pixels, including the head-on view.
  let flank = smoothstep(-.36,-.22,uv.x) * (1.0 - smoothstep(.19,.24,uv.x));
  let scale = sin(uv.x * 246.0 + 1.41 * cos(uv.y * 137.0)) * sin(uv.y * 274.0)
            * (1.0 - smoothstep(.004,.011,pixel)) * flank * select(1.0,0.0,fin > 0.0);
  let facets = normalize(n + vec3f(.034, .078, -.034) * scale);
  let glint = pow(max(dot(normalize(view + sun), facets), 0.0), 52.0);
  // Silvery flanks reflect the bright surface for only a narrow range of
  // angles. Their visible highlight travels with the bank of each fish.
  let reflected = reflect(-view, facets);
  let flash = exp(-13.0 * (reflected.y - .62) * (reflected.y - .62));
  let dorsal = select(vec3f(.027,.138,.133), vec3f(.014,.073,.26), reef) * (.72 + .54 * variation);
  let shoulder = smoothstep(-.042,.085,uv.y + .32 * uv.x * uv.x);
  var skin = mix(vec3f(.64,.74,.76), dorsal, shoulder);
  let stripe = (1.0 - smoothstep(.007, .017 + width, lateral)) * (1.0 - smoothstep(.16,.31,uv.x));
  skin = mix(skin, accent, max(stripe * select(.43, .94, reef), 1.0 - smoothstep(-.36,-.25,uv.x)));
  skin *= 1.0 + .115 * scale;
  let plate = uv.x - .218 - 4.7 * (uv.y + .004) * (uv.y + .004);
  let gill = (1.0 - smoothstep(.001,.006 + width,abs(plate))) * (1.0 - smoothstep(.055,.103,abs(uv.y)));
  let mouth = (1.0 - smoothstep(.001,.004 + width,abs(uv.y + .021 - .095 * (uv.x - .397)))) * smoothstep(.386,.422,uv.x);
  skin *= 1.0 - .51 * gill - .69 * mouth;
  skin += vec3f(.078,.097,.113) * (1.0 - smoothstep(.002,.013 + width,abs(plate - .011)));
  // The small dark spot behind a jack's gill cover stays fixed to its
  // flank when the body rolls. Let it fade as it approaches pixel size.
  let spot = uv - vec2f(.198, .041);
  let speck = max(0.0, 1.0 - dot(spot, spot) * 1960.0);
  skin *= 1.0 - select(.81, 0.0, reef) * speck * (1.0 - smoothstep(.013, .042, pixel));
  skin = mix(skin, vec3f(.015,.022,.028), 1.0 - smoothstep(.029, .034 + width, eye));
  skin = mix(skin, vec3f(.83,.59,.20), 1.0 - smoothstep(.022, .027 + width, eye));
  let pupil = 1.0 - smoothstep(.012,.017 + width,eye);
  let reflection = 1.0 - smoothstep(.002, .005 + .44 * width, length(eyeUV - vec2f(.005,.008)));
  skin = mix(skin, vec3f(.004,.006,.01) + .69 * reflection, pupil);
  if (fin > 0.0) {
    let rays = .89 + .11 * cos(abs(uv.y) * 187.0 + uv.x * 79.0) * (1.0 - smoothstep(.006,.017,pixel));
    skin = mix(vec3f(.068,.151,.191), accent, fin * fin * (.65 + .30 * variation)) * rays;
    skin += vec3f(.027,.068,.066) * (1.0 - lit);
  }
  // Sunlight has travelled down through the water. The common underwater
  // post pass applies the remaining path from the fish to the eye.
  let trans = exp(u_w.absorptionSkyLod.xyz * (i.world.y / max(sun.y,.2)));
  let rim = pow(1.0 - min(1.0, abs(dot(n,view))), 3.0);
  let entry = i.world.xz - i.world.y * sun.xz / max(sun.y,.2);
  let caustic = clamp(waveCaustic(entry, -i.world.y, .48), .24, 3.2);
  let focus = mix(1.0, caustic, clamp(.68 * u_w.foamTintCaustic.w, 0.0, .86));
  let ambient = vec3f(.42,.57,.64) * (.8 + .56 * n.y);
  let direct = u_w.sunColorFloatBias.xyz * trans * focus;
  let gleam = glint * .63 + .036 * rim + (.139 + .115 * flank) * flash * (1.0 - .9 * fin);
  let radiance = skin * (ambient + direct * (.085 + .57 * lit)) + gleam * direct * (1.0 - .94 * pupil);
  return vec4f(radiance, 1.0);
}
`;

function anyFishInView(planes, data) {
  // The orbit box can surround the eye while all fish are behind it.
  // A whole body length in every direction covers bank, tail and fins.
  for (let k = 0; k < data.length; k += 8) {
    const x = data[k], y = data[k+1], z = data[k+2], r = Math.abs(data[k+3]);
    if (aabbInFrustum(planes, x-r, y-r, z-r, x+r, y+r, z+r)) return true;
  }
  return false;
}

export function createShoal(device, sharedBuf, msaa, caustics, samplers) {
  const { vertices, indices } = buildFish();
  function upload(data, usage) {
    const buf = device.createBuffer({ size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(buf, 0, data);
    return buf;
  }
  const body = upload(vertices, GPUBufferUsage.VERTEX);
  const index = upload(indices, GPUBufferUsage.INDEX);
  const data = new Float32Array(schools.length * count * 8);
  const slots = schools.map((_, i) => data.subarray(i * count * 8, (i + 1) * count * 8));
  const instances = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
  const bindings = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
    { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
    { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
    { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
  ] });
  const group = device.createBindGroup({ layout: bindings, entries: [
    { binding: 0, resource: { buffer: sharedBuf } },
    { binding: 1, resource: samplers.linRep },
    { binding: 2, resource: caustics.nearView },
    { binding: 3, resource: caustics.deepView },
  ] });
  const module = device.createShaderModule({ label: 'uw-shoal', code: SHOAL_WGSL });
  const layout = device.createPipelineLayout({ bindGroupLayouts: [bindings] });
  const pipelines = new Map();
  function pipeline(samples) {
    if (!pipelines.has(samples)) pipelines.set(samples, device.createRenderPipeline({
      label: 'uw-shoal', layout,
      vertex: { module, entryPoint: 'vs_fish', buffers: [
        { arrayStride: 28, attributes: [
          { shaderLocation: 0, offset: 0, format: 'float32x4' },
          { shaderLocation: 1, offset: 16, format: 'float32x3' },
        ] },
        { arrayStride: 32, stepMode: 'instance', attributes: [
          { shaderLocation: 2, offset: 0, format: 'float32x4' },
          { shaderLocation: 3, offset: 16, format: 'float32x4' },
        ] },
      ] },
      fragment: { module, entryPoint: 'fs_fish', targets: [{ format: 'rgba16float' }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'greater-equal' },
      multisample: { count: samples },
    }));
    return pipelines.get(samples);
  }
  pipeline(msaa);
  const planes = new Float32Array(24);
  return {
    draw(pass, viewProj, eye, samples = msaa, time = 0) {
      // Refracted rays sample this opaque pass even from above a wave.
      // Neither mean sea level nor the moving waterline hides a shoal.
      if (!eye || !viewProj) return;
      let visible = 0;
      for (const school of schools) {
        const d2 = (eye[0] - school.x) ** 2 + (eye[1] - school.y) ** 2 + (eye[2] - school.z) ** 2;
        if (d2 > viewRange ** 2) continue;
        extractFrustumPlanesRZ(viewProj, planes);
        if (!aabbInFrustum(planes, ...school.bounds)) continue;
        const slot = slots[visible];
        sampleShoal(school, time, slot, true);
        if (anyFishInView(planes, slot)) visible++;
      }
      if (!visible) return;
      device.queue.writeBuffer(instances, 0, data, 0, visible * count * 8);
      pass.setPipeline(pipeline(samples));
      pass.setBindGroup(0, group);
      pass.setVertexBuffer(0, body);
      pass.setVertexBuffer(1, instances);
      pass.setIndexBuffer(index, 'uint16');
      pass.drawIndexed(indices.length, visible * count);
    },
    dispose() { body.destroy(); index.destroy(); instances.destroy(); pipelines.clear(); },
  };
}
