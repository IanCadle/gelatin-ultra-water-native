// The native entry installs this host before importing the same water scene
// as the web release. Win32 owns the window, menu, input and presentation.
export function installScene(host) {
  const { width, height, context } = host;
  if (!context || !(width > 0 && height > 0)) throw new Error('Expected a drawable WebGPU surface');
  const search = host.query ?? '?desktop';
  const args = new URLSearchParams(search);
  const headless = args.has('capture') || args.has('suite') || args.has('memoryCheck');
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { defaultView: win, hidden: false });
  const canvas = Object.assign(new EventTarget(), {
    tagName: 'CANVAS', width, height, ownerDocument: doc,
    getContext(type) { return type === 'webgpu' ? context : null; },
    getBoundingClientRect() {
      return { left: 0, top: 0, width: win.innerWidth, height: win.innerHeight };
    },
  });
  // Native GPUCanvasContext uses the canvas backing dimensions on acquire.
  if (context.canvas === null) context.canvas = canvas;
  Object.assign(win, {
    document: doc, location: { search }, navigator: globalThis.navigator,
    innerWidth: width, innerHeight: height, devicePixelRatio: 1,
  });
  globalThis.window = win;
  globalThis.document = doc;

  let menu, busy = false, ready = false, hidden = args.has('clean');
  let current = 0, colour = '', touring = false, following = '', stats = '';
  let lastTitle;
  function refresh() {
    if (!ready || headless || busy || !host.title) return;
    const name = menu.names[current];
    const labels = [`${current + 1}/${menu.names.length} ${name}`, colour, touring && 'Tour', following, stats];
    const title = hidden ? 'Ultra Water' : 'Ultra Water  |  ' + labels.filter(Boolean).join('  |  ');
    if (lastTitle !== title) {
      lastTitle = title;
      host.title(title);
    }
  }
  function mountShowcase(options) {
    menu = options;
    return {
      sync(name, play, track, powered) {
        current = menu.names.indexOf(name);
        touring = play;
        following = track ? (powered ? 'Steer with WASD' : 'Following') : '';
        refresh();
      },
      syncPreset(value) { colour = value; refresh(); },
      ready() { ready = true; refresh(); },
      setBusy(value) { busy = value; refresh(); },
      metrics(fps, triangles) {
        if (headless || !host.title || hidden) return;
        stats = Math.round(fps) + ' FPS' + (triangles == null ? '' : '  |  ' + triangles.toLocaleString('en-US') + ' triangles');
        refresh();
      },
    };
  }

  function command(action, value) {
    if (!ready || busy || headless) return;
    switch (action) {
      case 'scene': if (menu.names.includes(value)) menu.selectView(value); break;
      case 'water': if (menu.presets.includes(value)) menu.onPreset(value); break;
      case 'tour': menu.toggleTour(); break;
      case 'pilot': menu.toggleTracking(); break;
      case 'hud': hidden = !hidden; refresh(); break;
    }
  }

  // Keep the project's actual navigation and Gelatin orbit handlers. The
  // application handles menu shortcuts before dispatching movement keys.
  function keyboard(input) {
    const { type, code, key, repeat, altKey, ctrlKey, shiftKey } = input;
    if (type === 'keydown' && !altKey && !ctrlKey && !repeat) {
      const { names, presets } = menu;
      switch (code) {
        case 'ArrowLeft': return command('scene', names[(current + names.length - 1) % names.length]);
        case 'ArrowRight': return command('scene', names[(current + 1) % names.length]);
        case 'Space': case 'KeyT': return command('tour');
        case 'KeyF': return command('pilot');
        case 'KeyH': return command('hud');
        case 'KeyC': return command('water', presets[(presets.indexOf(colour) + 1) % presets.length]);
      }
      if (/^Digit[1-8]$/.test(code)) return command('water', presets[Number(code[5]) - 1]);
    }
    if (code === 'ArrowLeft' || code === 'ArrowRight') return;
    const event = Object.assign(new Event(type, { cancelable: true }),
      { code, key, repeat, altKey, ctrlKey, shiftKey });
    if (win.dispatchEvent(event) && type === 'keydown') canvas.dispatchEvent(event);
  }

  function blur() {
    canvas.dispatchEvent(Object.assign(new Event('pointercancel'), { pointerId: 1 }));
    win.dispatchEvent(new Event('blur'));
  }
  function resize(w, h) {
    const minimized = !(w > 0 && h > 0);
    if (minimized !== doc.hidden) {
      doc.hidden = minimized;
      if (minimized) blur();
      doc.dispatchEvent(new Event('visibilitychange'));
    }
    if (minimized || (w === win.innerWidth && h === win.innerHeight)) return;
    win.innerWidth = w;
    win.innerHeight = h;
    win.dispatchEvent(new Event('resize'));
  }
  function dispatch(input) {
    const { type } = input;
    if (type === 'resize') return resize(input.width, input.height);
    if (type === 'blur') return blur();
    if (!ready || busy || headless || doc.hidden) return;
    if (type === 'command') return command(input.command, input.value);
    if (type === 'keydown' || type === 'keyup') return keyboard(input);
    if (type !== 'wheel' && type !== 'mousemove' && type !== 'mousedown' && type !== 'mouseup') return;
    const event = new Event(type.replace('mouse', 'pointer'), { cancelable: true });
    canvas.dispatchEvent(Object.assign(event, {
      pointerId: 1, clientX: input.clientX, clientY: input.clientY,
      button: input.button, buttons: input.buttons, shiftKey: input.shiftKey,
      deltaY: input.deltaY, deltaMode: 0,
    }));
  }
  win.waterHost = { canvas, mountShowcase, progress: host.progress?.bind(host) };
  return { dispatch, canvas, resize, blur, selectView: name => win.app.setView(name) };
}

// Build-time only. Pin the boundaries of the browser controls so a change
// to the web entry fails the build instead of silently removing scene code.
export function scenePlugin() {
  return {
    name: 'ultra-water-native-scene',
    enforce: 'pre',
    transform(source, id) {
      if (!id.replaceAll('\\', '/').endsWith('/src/main.js')) return;
      let code = source;
      function edit(from, to, replacement = '') {
        const start = code.indexOf(from);
        const end = to ? code.indexOf(to, start + from.length) : start + from.length;
        if (start < 0 || end < 0 || code.indexOf(from, start + 1) !== -1) {
          throw new Error('Check native scene adapter near ' + from);
        }
        code = code.slice(0, start) + replacement + code.slice(end);
      }
      edit("import { mountShowcase } from './showcase.js';", null);
      edit("import GUI from 'lil-gui';", null);
      edit('const args = new URLSearchParams(location.search);', 'const quality =', `
const { canvas: nativeCanvas, mountShowcase, progress } = window.waterHost;
const args = new URLSearchParams(window.location.search);
const mobile = false;
const profiling = (args.has('profile') || args.has('suite')) && !args.has('noGpuTimer');
const setBootProgress = (percent, label) => progress?.(percent, label);
`);
      edit("document.body.classList.toggle('mobile', mobile);", null);
      edit('mountViewer(document.body,', null, 'mountViewer(nativeCanvas,');
      edit('controls.attach(viewer.canvas);', null, 'controls.attach(viewer.canvas, { onUserInput: freeCamera });');

      // Keep all scene callbacks, presets, water uniforms and track logic.
      // Only the editable web panels are omitted from the desktop menu.
      edit('const $ = (id) => document.getElementById(id);', 'const op = ocean.params;',
        'const ui = { view: releaseScenes[0], exposure: 1 };\n');
      edit('const fWave = gui.addFolder(', 'const sp = surface.params;');
      edit('const fShore = gui.addFolder(', 'const WATER_PRESETS =');
      edit("const fWater = gui.addFolder('Water');", null);
      edit('gui.controllersRecursive().forEach((c) => c.updateDisplay());', null);
      edit("fWater.add(w, 'preset',", "window.addEventListener('resize', applyResolution);");
      edit('cameraControl.updateDisplay();', null);
      edit('fFloat.show(!inland);', null);
      edit('fShore.show(!inland);', null);
      edit('names: releaseScenes, gui, selectView,', null, 'names: releaseScenes, selectView,');
      edit('console.log(bench, result);', null, 'console.log(bench);');
      edit('report.vram = await auditWaterMemory();', null,
        'report.vram = await auditWaterMemory(); assertWaterVram(report.vram, Object.keys(views));');

      // The host paces interactive frames. Uncapped measurement remains
      // available via runBenchmark / runWaterSuite without a MessagePort.
      edit('window.saveWaterReport = () => window.lastBenchmark && downloadReport(window.lastBenchmark);', null,
        'window.saveWaterReport = () => window.lastBenchmark && JSON.stringify(window.lastBenchmark, null, 2);');
      edit("const hud = $('hud');", 'function tick(now)', `
const hud = { set textContent(value) { if (value.includes('uncapped')) console.log(value); } };
let bench = '', frames = 0, last = performance.now(), lastHud = last;
let syncDisplay = true;
const uncapped = false;
const adapterInfo = viewer.capabilities().adapterInfo;
const adapterName = adapterInfo?.description || adapterInfo?.device || adapterInfo?.vendor || 'WebGPU';
function updateHud(now) {
  if (!benchmarking) showcase.metrics(frames * 1000 / Math.max(1, now - lastHud), triangles.total);
  frames = 0;
  lastHud = now;
}
`);
      edit('if (uncapped && !document.hidden)', '// The first rAF follows');
      edit('if (quality.autoResolution) autoResolution(now - last);', null);
      edit('// Use the same completion fence as Gelatin', '// --- Boot ');
      edit("const result = document.createElement('pre');", "} else if (args.has('capture') && !suite)", `
  assertWaterVram(vram, Object.keys(views));
  window.lastMemoryCheck = vram;
`);
      return { code, map: null };
    },
  };
}
