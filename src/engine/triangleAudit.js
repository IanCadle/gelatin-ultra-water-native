// Optional capture-only instrumentation for the demo's own draw commands.
// Skip fullscreen compositing, sky and compute. Count instances before
// clipping, backface rejection, rasterization and fragment discard.
export function triangleAudit({ terrain, shoal, surface, spray, snow, caustics }) {
  let frame, sums, frames, low, high;
  const watched = new WeakSet();
  function passFor(pass, key, stripPipeline) {
    let strip = false;
    return new Proxy(pass, {
      get(target, name) {
        if (name === 'setPipeline') return pipeline => {
          strip = !!stripPipeline && pipeline === stripPipeline;
          target.setPipeline(pipeline);
        };
        if (name === 'draw' || name === 'drawIndexed') return (...args) => {
          const [count, instances = 1] = args;
          const n = (strip ? Math.max(0, count - 2) : Math.floor(count / 3)) * instances;
          // The falls share a single draw method for the curtain strips
          // and the triangular billboards in the plume.
          frame[stripPipeline && !strip ? 'particles' : key] += n;
          target[name](...args);
        };
        if (name === 'executeBundles' || name === 'drawIndirect' || name === 'drawIndexedIndirect') {
          throw new Error('Triangle audit needs explicit draw ranges for ' + key);
        }
        const member = target[name];
        return typeof member === 'function' ? member.bind(target) : member;
      },
    });
  }
  function watch(object, method, key, stripPipeline) {
    const draw = object[method];
    object[method] = function(pass, ...args) {
      return draw.call(this, frame ? passFor(pass, key, stripPipeline) : pass, ...args);
    };
  }
  watch(terrain, 'drawMain', 'opaque');
  watch(terrain, 'drawReflection', 'reflection');
  watch(terrain, 'drawStaticShadow', 'staticShadow');
  watch(terrain, 'drawFloatersShadow', 'movingShadow');
  watch(shoal, 'draw', 'opaque');
  watch(surface, 'draw', 'water');
  watch(spray, 'draw', 'particles');
  watch(snow, 'draw', 'particles');
  const encode = caustics.encodeRender;
  caustics.encodeRender = function(encoder, ...args) {
    if (!frame) return encode.call(this, encoder, ...args);
    const counted = { beginRenderPass: desc => passFor(encoder.beginRenderPass(desc), 'caustics') };
    return encode.call(this, counted, ...args);
  };
  return {
    start(river, falls) {
      if (river && !watched.has(river)) {
        watch(river, 'draw', 'water');
        watched.add(river);
      }
      if (falls && !watched.has(falls)) {
        watch(falls, 'draw', 'water', falls.curtain);
        watched.add(falls);
      }
      frames = high = 0;
      low = Infinity;
      sums = {};
    },
    begin() {
      frame = { opaque: 0, water: 0, particles: 0, reflection: 0, movingShadow: 0, staticShadow: 0, caustics: 0 };
    },
    end() {
      frame.main = frame.opaque + frame.water + frame.particles;
      frame.recurring = frame.main + frame.reflection + frame.movingShadow + frame.caustics;
      low = Math.min(low, frame.main);
      high = Math.max(high, frame.main);
      for (const k in frame) sums[k] = (sums[k] ?? 0) + frame[k];
      frames++;
      frame = null;
    },
    result() {
      if (!frames) return undefined;
      return { frames, minMain: low, maxMain: high, totals: sums };
    },
  };
}
