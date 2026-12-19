// All synthesis runs at bank creation, never on the audio callback. Keep the
// helpers local so the same bank works in the standalone worker and renderer.
export function diveBank(put, rate = 24000) {
  let state = 0x8d66ca4f;
  function random() {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  }
  const tau = 2 * Math.PI;
  const count = t => Math.round(t * rate);
  const pole = hz => 1 - Math.exp(-tau * hz / rate);
  const ease = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);

  // Radiation from one entrained air pocket. Minnaert frequency at the
  // surface is about 3.26 kHz / radius in mm. Bigger pockets ring lower,
  // with a short pitch rise as the neck closes. Reflect part of the pulse
  // off the surface with inverted polarity and a different path to each ear.
  function bubble(l, r, t, radius, level, pan) {
    const f = Math.min(.34 * rate, 3260 / radius);
    const life = (.00096 + 3.14 / f) * (.33 + .71 * random());
    const i0 = count(t);
    const spread = count(.0005 * pan);
    const path = count(.0018 + .008 * random());
    const end = Math.min(count(life * 5), l.length - i0 - path - Math.abs(spread));
    let phase = 0, a = level, pitch = tau * f / rate;
    const shift = pitch * (.013 + .056 * random());
    const decay = Math.exp(-1 / (life * rate));
    const attack = 1 / Math.max(1, .34 * rate / f);
    const left = Math.sqrt(1 - pan), right = Math.sqrt(1 + pan);
    const iL = i0 + Math.max(0, spread), iR = i0 - Math.min(0, spread);
    for (let i = 0; i < end; i++) {
      // Local turbulence perturbs the initial pressure pulse and rapidly
      // damps high-frequency modes of a newly detached pocket.
      const v = a * (Math.sin(phase) + .26 * (random() - .5)) * Math.min(1, i * attack);
      l[iL + i] += left * v;
      r[iR + i] += right * v;
      l[iR + i + path] -= .24 * v;
      r[iL + i + path] -= .24 * v;
      pitch += shift * (1 - decay);
      phase += pitch;
      a *= decay;
    }
  }

  // A turbulent eddy breaks up into many small pockets. The larger ones
  // separate first. Continuous distributions avoid repeating a pitched note.
  function cloud(l, r, time, duration, n, level, size) {
    const center = 1.36 * random() - .68;
    for (let i = 0; i < n; i++) {
      const age = random() ** 1.65;
      const radius = size * (.55 + 10.6 * random() ** 3) * (1 - .52 * age);
      const pan = center * Math.min(1, 4 / radius) + .42 * (random() - .5);
      const pressure = level * (.2 + .8 * random()) * (1 - .74 * age);
      bubble(l, r, time + age * duration, radius, pressure, pan);
    }
  }

  // Two different length loops keep the slower wash from lining up with
  // the same bubbles each pass. The first two banks have no impact sound.
  for (const [name, seconds, looping] of [
    ['deep', 21.73, true], ['bubbles', 17.39, true],
    ['plunge', 2.24, false], ['emerge', 1.86, false],
  ]) {
    const deep = name === 'deep', entering = name === 'plunge';
    const n = count(seconds), overlap = looping ? count(.45) : 0;
    const total = n + overlap;
    const l = new Float32Array(total), r = new Float32Array(total);
    // Broad, correlated pressure at low frequencies. The broken surface
    // contributes a quieter, more diffuse band at the edges of the image.
    const a = pole(32), b = pole(108), c = pole(310), d = pole(1100);
    const e = pole(3000), g = pole(7100);
    let sub = 0, low = 0, body = 0, edge = 0, mist = 0;
    let sideLow = 0, sideBody = 0, sideEdge = 0, sideMist = 0;
    let swell = .8, next = 1, start = 0, end = count(.68);
    for (let i = 0; i < total; i++) {
      if (i === end) {
        start = end;
        end += count(.38 + 1.55 * random());
        swell = next;
        next = .51 + .65 * random();
      }
      const wave = swell + (next - swell) * ease((i - start) / (end - start));
      const x = random() * 2 - 1, y = random() * 2 - 1;
      sub += a * (x - sub);
      low += b * (x - low);
      body += c * (x - body);
      edge += d * (x - edge);
      mist += e * (x - mist);
      sideLow += b * (y - sideLow);
      sideBody += c * (y - sideBody);
      sideEdge += d * (y - sideEdge);
      sideMist += g * (y - sideMist);
      let bass, rush, fizz, air;
      if (looping) {
        bass = deep ? 1.45 * wave : .41 * wave;
        rush = deep ? .53 + .22 * wave : .37;
        fizz = deep ? .055 * wave : .09 * wave;
        air = deep ? .001 : .004;
      } else {
        const t = i / rate;
        const pressure = ease(t / .052) * Math.exp(-t * 4.1);
        const turbulence = ease(t / .091) * Math.exp(-t * 2.75);
        const splash = ease(t / .012) * Math.exp(-t * (entering ? 21 : 6.3));
        bass = (entering ? 3.4 : 1.52) * pressure;
        rush = (entering ? 1.65 : .95) * turbulence;
        fizz = .62 * turbulence + .74 * splash;
        air = entering ? .3 * splash : .46 * splash + .065 * turbulence;
      }
      const mid = (low - sub) * bass + (body - low) * rush +
        (edge - body) * fizz + (mist - edge) * air;
      const side = .46 * (sideBody - sideLow) * rush +
        .72 * (sideEdge - sideBody) * fizz + .58 * (sideMist - sideEdge) * air;
      l[i] = mid + side;
      r[i] = mid - side;
    }
    // The surface blocks treble, but bubbles forming next to the listener
    // are on the same side of that boundary. Filter the wash separately.
    for (const channel of [l, r]) {
      let p = 0, q = 0, z = 0;
      const closed = pole(deep ? 530 : 750), open = pole(4300);
      for (let i = 0; i < total; i++) {
        const air = looping ? 0 : ease(entering ? 1 - i / (.084 * rate) : i / (.079 * rate));
        const gain = closed + (open - closed) * air;
        p += gain * (channel[i] - p);
        q += gain * (p - q);
        z += gain * (q - z);
        channel[i] = z;
      }
    }
    if (deep) {
      // Faint short reef crackle behind the low wash.
      for (let i = 0; i < 240; i++) {
        bubble(l, r, random() * seconds, .55 + random() * .79,
          .012 + .048 * random(), 1.6 * random() - .8);
      }
    } else if (looping) {
      for (let i = 0; i < 67; i++) {
        cloud(l, r, random() * (seconds + .25), .14 + .6 * random(),
          8 + Math.floor(25 * random()), .045 + .119 * random(), .72 + .98 * random());
      }
    } else if (entering) {
      cloud(l, r, .012, .25, 125, .163, 1.47);
      cloud(l, r, .083, .68, 188, .17, 1);
      cloud(l, r, .34, 1.19, 107, .132, .79);
      cloud(l, r, .87, 1.03, 39, .087, .64);
    } else {
      cloud(l, r, .009, .41, 92, .153, .95);
      cloud(l, r, .076, .68, 72, .097, .55);
      // Small residual drops releasing from the surface after the rush.
      for (let i = 0; i < 16; i++) {
        const t = .14 + 1.33 * random() ** 2;
        bubble(l, r, t, 1.17 + 2.37 * random(), .115 * (1 - t / 1.6), random() - .5);
      }
    }
    for (const channel of [l, r]) {
      if (looping) {
        // Equal power overlap. At the seam sample n immediately follows n-1.
        for (let j = 0; j < overlap; j++) {
          const mix = ease(j / overlap);
          channel[j] = channel[j] * Math.sqrt(mix) + channel[n + j] * Math.sqrt(1 - mix);
        }
      } else {
        for (let j = 0; j < count(.18); j++) channel[n-1-j] *= ease(j / count(.18));
      }
    }
    put(name, looping ? l.slice(0, n) : l, looping ? r.slice(0, n) : r);
  }
}
