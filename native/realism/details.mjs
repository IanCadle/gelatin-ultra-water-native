// Additional fixed viewpoints are opt-in for headless captures. The original
// fifteen benchmark views, twenty-five review frames and tour stay identical.
export function transform(code, id) {
  function edit(before, after) {
    if (code.split(before).length !== 2) throw new Error('Check realism camera adapter in ' + id + ': ' + before);
    code = code.replace(before, () => after);
  }
  if (id === 'main.js') {
    const start = 'const inspection = Object.create(null);';
    edit(start, start + `
if (!args.has('capture') || args.has('realismDetail')) {
  function detail(name, eye, target) {
    inspection[name] = 'Beach walk';
    views[name] = () => { views['Beach walk'](); setCameraPose(eye, target); };
  }
  detail('Starfish', [-32.76, .97, 131.51], [-32.445, .38, 131.085]);
  detail('Tide star', [-13.42, 1.09, 133.74], [-13, .234, 134.18]);
  detail('Boulder wash', [-17.8, 1.10, 133.1], [-13.2, .44, 137.4]);
}`);
    edit(': terrain.heightAt(cam.eye[0], cam.eye[2]) + 0.8;',
      ": terrain.heightAt(cam.eye[0], cam.eye[2]) + (ui.view === 'Starfish' ? .53 : .8);");
  } else if (id === 'native/scene.mjs') {
    edit('menu = options;', "menu = {...options, names: [...options.names, 'Starfish', 'Tide star', 'Boulder wash']};");
    edit("case 'KeyH':", "case 'KeyX': return command('scene', 'Starfish'); case 'KeyH':");
    code = code.replaceAll('Ultra Water', 'Ultra Water Realism');
  } else if (id === 'native/player.cjs') {
    const query = "if (args.benchmark) query.set('profile','1');";
    edit(query, query + "\n  if (['Starfish','Tide star','Boulder wash'].includes(args.view)) query.set('realismDetail','1');");
    code = code.replaceAll('Ultra Water', 'Ultra Water Realism').replaceAll('UltraWater.exe', 'UltraWaterRealism.exe');
    edit("'Ultra Water Realism for Windows x64',", "'Ultra Water Realism for Windows x64', '  X  Starfish close-up. Arrow keys cycle views.',");
  }
  return code;
}
