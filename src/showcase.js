// The UI reflects the authoritative camera state, including tour and API changes.
export function mountShowcase({ names, selectView, gui, toggleTour, toggleTracking, isTrack, presets = [], onPreset }) {
  const get = id => document.getElementById(id);
  const ui = get('showcase');
  const tuning = get('tuning');
  const picker = get('picker');
  const tour = get('tour');
  const track = get('track');
  const number = index => String(index + 1).padStart(2, '0');
  let current = 0;
  let open = null;
  let busy = false;

  gui.domElement.classList.remove('autoPlace', 'lil-auto-place');
  tuning.append(gui.domElement);
  gui.open();

  const metrics = get('metrics'), perf = get('perf'), scenes = get('scenes');
  const settings = get('settings'), back = get('backToScenes');

  function show(panel, focus) {
    if (open) open.hidden = true;
    open = panel;
    if (open) open.hidden = false;
    metrics.setAttribute('aria-expanded', String(open === perf));
    picker.setAttribute('aria-expanded', String(open === scenes || open === tuning));
    settings.setAttribute('aria-expanded', String(open === tuning));
    focus?.focus({ preventScroll: true });
  }
  function closeDrawer(restoreFocus = false) {
    if (open) show(null, restoreFocus ? (open === perf ? metrics : picker) : null);
  }
  picker.onclick = () => {
    if (open === scenes || open === tuning) return closeDrawer();
    show(scenes);
    scenes.scrollTop = 0;
  };
  metrics.onclick = () => show(open === perf ? null : perf);
  settings.onclick = () => {
    tuning.scrollTop = 0;
    show(tuning, back);
  };
  back.onclick = () => show(scenes, settings);
  function dismissOutside(event) {
    if (open && !open.contains(event.target) && !metrics.contains(event.target) && !picker.contains(event.target)) {
      closeDrawer();
    }
  }
  document.addEventListener('pointerdown', dismissOutside, true);
  document.addEventListener('focusin', dismissOutside);

  // Native radios give the whole palette one tab stop. Arrow keys change
  // the colour without activating the scene shortcuts or closing the menu.
  const swatches = new Map();
  for (const preset of presets) {
    const label = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'waterColour';
    radio.value = preset;
    radio.title = preset[0].toUpperCase() + preset.slice(1);
    radio.setAttribute('aria-label', radio.title);
    radio.onchange = () => {
      if (radio.checked && !busy) onPreset(preset);
    };
    label.append(radio, document.createElement('span'));
    get('swatches').append(label);
    swatches.set(preset, radio);
  }
  get('waterColours').hidden = !swatches.size;
  function syncPreset(preset) {
    const radio = swatches.get(preset);
    if (!radio) return;
    radio.checked = true;
    get('presetLabel').textContent = radio.title;
  }

  function choose(index) {
    if (busy) return;
    closeDrawer(open === scenes);
    selectView(names[(index + names.length) % names.length]);
  }
  const choices = names.map((name, i) => {
    const button = document.createElement('button');
    const count = document.createElement('span');
    count.textContent = number(i);
    count.setAttribute('aria-hidden', 'true');
    button.append(count, name);
    button.onclick = () => choose(i);
    get('sceneList').append(button);
    return button;
  });
  get('previous').onclick = () => choose(current - 1);
  get('next').onclick = () => choose(current + 1);
  tour.onclick = () => { closeDrawer(true); toggleTour(); };
  track.onclick = () => { closeDrawer(true); toggleTracking(); };

  // Capture arrows before the orbit controller when its WebGPU canvas has focus.
  window.addEventListener('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
    if (e.key === 'Escape') {
      if (open === tuning) show(scenes, settings);
      else closeDrawer(true);
      return;
    }
    if (e.target.closest?.('input, textarea, select, [contenteditable="true"], #tuning')) return;
    const hide = e.key.toLowerCase() === 'h';
    if (!hide && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;
    if (hide) {
      closeDrawer();
      ui.hidden = !ui.hidden;
    } else {
      choose(current + (e.key === 'ArrowLeft' ? -1 : 1));
    }
  }, true);

  function sync(name, touring, tracking, powered) {
    const index = names.indexOf(name);
    if (index < 0) return;
    choices[current].removeAttribute('aria-current');
    current = index;
    choices[current].setAttribute('aria-current', 'true');
    get('ordinal').textContent = number(index);
    get('sceneName').textContent = name;
    picker.setAttribute('aria-label', 'Scene menu, ' + name + ', ' + (index + 1) + ' of ' + names.length);
    const label = touring ? 'Stop tour' : 'Play tour';
    tour.title = label;
    tour.querySelector('span').textContent = label;
    tour.setAttribute('aria-label', label);
    tour.setAttribute('aria-pressed', String(touring));
    track.hidden = !isTrack(name);
    get('driveHint').hidden = !powered || !tracking;
    get('moveHint').hidden = powered && tracking;
    track.title = tracking ? 'Release camera' : powered ? 'Follow jet ski' : 'Resume camera path';
    track.setAttribute('aria-label', track.title);
    track.setAttribute('aria-pressed', String(tracking));
  }

  function setBusy(value) {
    busy = value;
    if (busy && open !== perf) closeDrawer();
    ui.querySelector('nav').inert = busy;
    for (const id of ['picker', 'settings', 'pUncap', 'pBench']) get(id).disabled = busy;
  }

  function ready() {
    get('startup')?.remove();
    ui.hidden = new URLSearchParams(location.search).has('clean');
  }
  return { sync, syncPreset, ready, setBusy };
}
