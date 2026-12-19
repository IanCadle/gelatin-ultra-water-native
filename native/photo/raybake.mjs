// Offline only. Launch Gelatin Native's V8 host, conserving the exact bits of
// the procedural geometry across the Node / embedded V8 boundary.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { traceSky } from './raytrace.mjs';

const run = promisify(execFile);
const scratch = new URL('../../.vite/ray-bake/', import.meta.url);

function nativeRunner() {
  if (process.env.GELATIN_NATIVE_EXE) return process.env.GELATIN_NATIVE_EXE;
  const executable = process.platform === 'win32' ? 'gelatin-native.exe' : 'gelatin-native';
  for (const profile of ['release','debug']) {
    const path = fileURLToPath(new URL('../../../gelatin-native/target/'+profile+'/'+executable, import.meta.url));
    if (existsSync(path)) return path;
  }
  throw Error('Build gelatin-native or set GELATIN_NATIVE_EXE to its executable');
}

export async function bakeVisibility({positions, indices, origins}) {
  for (const [name, view, ctor] of [
    ['positions',positions,Float32Array], ['indices',indices,Uint32Array], ['origins',origins,Float32Array],
  ]) {
    if (!(view instanceof ctor) || !view.length || view.length % 3)
      throw TypeError(name+' must contain complete triples in a nonempty '+ctor.name);
    if (ctor === Float32Array && !view.every(Number.isFinite)) throw Error('Nonfinite '+name);
  }
  const n = origins.length/3;
  if (n > 65535*64) throw RangeError('Too many sky probes for one dispatch');
  if (indices.some(i => i >= positions.length/3)) throw RangeError('Triangle index outside vertex array');
  const runner = nativeRunner();
  await mkdir(scratch, {recursive:true});
  const entry = fileURLToPath(new URL(randomUUID()+'.mjs',scratch));
  const encode = a => JSON.stringify(Buffer.from(a.buffer,a.byteOffset,a.byteLength).toString('base64'));
  // The runtime supports ESM entry values via --json. No asset loader or
  // Node globals are available inside the embedded JavaScript environment.
  const source = [traceSky.toString(), 'export default await traceSky(',
    ...[positions,indices,origins].map(a => 'new '+a.constructor.name+'(Uint8Array.fromBase64('+encode(a)+').buffer),'),
    ');'].join('\n');
  await writeFile(entry, source, {flag:'wx'});
  try {
    const {stdout} = await run(runner,['--entry',entry,'--backend','vulkan','--headless','--json'],
      {windowsHide:true,timeout:120000,maxBuffer:Math.max(4*1024*1024,n*3)});
    const stats = JSON.parse(stdout.trim().split(/\r?\n/).at(-1));
    if (stats.cpuOnly || !stats.headless || !/vulkan/i.test(stats.backend) || !stats.commandBuffersSubmitted)
      throw Error('Expected a live Vulkan ray query dispatch');
    const visibility = Buffer.from(stats.result,'hex');
    if (stats.result.length !== n*2 || visibility.length !== n) throw Error('Invalid sky visibility readback');
    console.log('Hardware sky visibility:',stats.adapter,stats.backend,indices.length/3,'triangles,',n*64,'rays,',stats.elapsedMs,'ms');
    return new Uint8Array(visibility.buffer, visibility.byteOffset, n);
  } finally {
    await unlink(entry);
  }
}
