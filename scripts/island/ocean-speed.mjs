// Keep the wake's raw texture samples live only while resolving the film.
// The optics section needs bubble density and one dye channel, the foam
// section needs four scalars and a gradient. Retain the dynamic debug
// version separately so the release shader does not carry every debug
// quantity across all of refraction, reflection and foam.
export function specializeWake(source,id) {
  if (id !== 'water/OceanSurface.js') return source;
  let code=source.replaceAll('\r\n','\n');
  function edit(a,b) {
    if (code.split(a).length!==2) throw Error('Resolve wake near '+a);
    code=code.replace(a,()=>b);
  }
  edit('const makeSurface = (cullMode, noWakeOrDebug = 0)',
       'const makeSurface = (cullMode, noWakeOrDebug = 0, skipDebug = 1)');
  edit('SKIP_DEBUG: noWakeOrDebug,', 'SKIP_DEBUG: skipDebug,');
  edit('    this.noWake = false;', `    this.debugPipelines = {
      pipeline: makeSurface('back', 0, 0),
      underside: makeSurface('front', 0, 0),
      crossing: makeSurface('none', 0, 0),
    };
    this.noWake = false;`);
  edit('const p = this.noWake && this.params.debug === 0 ? this.noWakePipelines : this;',
       'const p = this.params.debug !== 0 ? this.debugPipelines : this.noWake ? this.noWakePipelines : this;');
  const start=code.indexOf('  var bubbles = 0.;');
  const end=code.indexOf('\n  }',start);
  const block=code.slice(start,end);
  const split=block.indexOf('  if (wake.w > .005) {');
  if (start<0 || split<0 || !block.includes('wakeCover = max(solid,net')) throw Error('Missing wake film');
  edit(block+'\n  }','');
  edit(`  var jetFilm = vec4f(0.);
  var jetSwirl = vec4f(0.);
  var jetOut = vec2f(0.);`,block.slice(0,split)+`  var dye = 0.;
  var filmPattern = 0.;
  var filmHeight = 0.;
  var filmGradient = vec2f(0.);`);
  const gradient='(.5-jetFilm.ba)*9.5+(.5-jetSwirl.ba)*3.7+jetOut*(.76-1.52*jetFilm.r)';
  const height='clamp(jetFilm.g+.47*(jetSwirl.g-.5),0.,1.)';
  edit('fg = '+gradient+';', 'fg = filmGradient;');
  edit('fh = '+height+';', 'fh = filmHeight;');
  edit('pat = jetFilm.r;', 'pat = filmPattern;');
  edit('vec3f(.20,.46,.47),jetSwirl.g)', 'vec3f(.20,.46,.47),dye)');
  edit(`    jetFilm = film;
    jetSwirl = sw;
    jetOut = outflow;`,`    let jetFilm = film;
    let jetSwirl = sw;
    let jetOut = outflow;
    dye = sw.g;
    filmPattern = film.r;
    filmHeight = `+height+`;
    filmGradient = `+gradient+`;`+block.slice(split+'  if (wake.w > .005) {'.length));
  return code;
}
