import {coastalTree,rimAnchors} from './canopy.mjs';
import {west,north} from './cave-site.mjs';

// Route rainfall over the actual connected triangles. Refinement is denser
// on the caldera lip than on the inland slopes, so each vertex contributes
// its share of projected area in square metres, never one vote per vertex.
function erodeRim(p, ix, tiles) {
  const n=p.length/3, flow=new Float32Array(n), fall=new Int32Array(n);
  const grade=new Float32Array(n), wet=new Float32Array(n);
  const work=[];
  const ramp=(a,b,x)=>{
    const t=Math.max(0,Math.min(1,(x-a)/(b-a)));
    return t*t*(3-2*t);
  };
  // Fluvial cuts follow the dip of the old lava flows. Run the long
  // channels through multiple contour lines before routing runoff, so
  // small tributaries feed a shared gully instead of isolated dimples.
  // The caldera opens south while the two outer walls face inwards.
  function ribs(u,v,swing) {
    // Vary the spacing and tilt of individual ribs. Several metres of
    // soft ash retreat between resistant dikes, leaving a round bottom
    // and an abrupt shoulder. Secondary fractures branch obliquely.
    const bend=u+8.3*swing+2.4*valueNoise(.034*u,.045*v,913);
    const split=valueNoise(.034*bend,.009*v,317);
    const spurs=valueNoise(.072*bend+.031*v,.021*v,920);
    const channel=ramp(.58,.055,Math.abs(split+.089*spurs));
    const chute=ramp(.49,.037,Math.abs(spurs-.22*split));
    return channel*(.78+.22*spurs)+chute*(.25+.18*channel);
  }
  for(let i=0;i<n;i++){
    const x=p[3*i],y=p[3*i+1],z=p[3*i+2];
    if(y<=10)continue;
    const span=Math.abs(x);
    const apron=ramp(10,38,y)*ramp(-165,-85,z)*ramp(164,78,z)*ramp(264,167,span)
      *ramp(0,22,Math.max(-165-x,x+79,122-z));
    if(!apron)continue;
    const swing=valueNoise(.016*x-.007*z,.019*z+.004*x,450);
    const chip=valueNoise(.111*x+.042*z,.086*z-.072*x,454);
    const valley=span>160?ramp(160,207,span)*ramp(-53,35,z):0;
    const main=ribs(x+.15*z,z,swing);
    const inner=valley?ribs(z+.23*span,span,swing):main;
    const gully=main+valley*(inner-main);
    const resistance=.5+.5*valueNoise(.012*x+.004*z,.016*z-.006*x,825);
    const floor=y-apron*gully*(6+14*resistance+1.6*chip);
    // Erode broad ledges from the softer tops of individual lava beds.
    // Interrupt them at cross faults and pinch them out on scree slopes.
    const horizon=(floor+.115*x-.078*z+8.2*swing+2.1*chip)/24;
    const level=horizon-Math.floor(horizon);
    const shelved=level*(1-ramp(.55,.875,level));
    const shoulder=shelved*(9+13*resistance)*(1-.4*gully);
    const spall=(.46+3.5*ramp(.24,.7,chip))*(.53+.47*valueNoise(.164*x-.024*z,.118*z+.017*x,782));
    p[3*i+1]=Math.max(6+.25*(y-6),floor-apron*(shoulder+spall));
    wet[i]=.24*apron*gully;
  }
  const edge=(a,b)=>{
    if(p[3*a+1]<p[3*b+1]) { const t=a; a=b; b=t; }
    const dy=p[3*a+1]-p[3*b+1], dx=p[3*a]-p[3*b], dz=p[3*a+2]-p[3*b+2];
    const slope=dy/Math.sqrt(dx*dx+dz*dz);
    if(slope>grade[a]){ grade[a]=slope; fall[a]=b; }
  };
  for(let t=0;t<ix.length;t+=3){
    const a=ix[t], b=ix[t+1], c=ix[t+2];
    if(Math.max(p[3*a+1],p[3*b+1],p[3*c+1])<=6)continue;
    const area=Math.abs((p[3*b]-p[3*a])*(p[3*c+2]-p[3*a+2])
                       -(p[3*c]-p[3*a])*(p[3*b+2]-p[3*a+2]))/6;
    flow[a]+=area; flow[b]+=area; flow[c]+=area;
    edge(a,b); edge(b,c); edge(c,a);
  }
  for(let i=0;i<n;i++)if(p[3*i+1]>6 && flow[i])work.push(i);
  work.sort((a,b)=>p[3*b+1]-p[3*a+1]);
  for(const i of work){
    if(grade[i]>0)flow[fall[i]]+=flow[i];
    wet[i]=Math.min(1,wet[i]+ramp(1.96,6.54,Math.log1p(flow[i])));
  }
  // Deposit a talus apron along the cut instead of punching a discontinuity
  // one vertex wide at each tributary. Adjust only the original land mesh.
  const bank=new Float32Array(n);
  for(let t=0;t<ix.length;t+=3){
    const a=ix[t],b=ix[t+1],c=ix[t+2];
    const pool=Math.max(wet[a],wet[b],wet[c]);
    if(!pool)continue;
    bank[a]=Math.max(bank[a],pool); bank[b]=Math.max(bank[b],pool); bank[c]=Math.max(bank[c],pool);
  }
  for(const i of work) {
    const x=p[3*i], y=p[3*i+1], z=p[3*i+2];
    const keep=ramp(6,25,y)*ramp(0,16,Math.max(-165-x,x+79,122-z,z-250));
    const joint=valueNoise(.035*x+.017*z,.061*z-.009*x,971);
    const apron=bank[i]-wet[i];
    const channel=wet[i]+.33*apron;
    // Gently tilted resistant horizons leave broken shelves, interrupted
    // by cooling joints. Their altitude differs on each lava flow.
    const flake=valueNoise(.139*x-.051*z,.121*z+.087*x,242);
    const fold=y+.115*x-.078*z+6.4*joint+1.65*flake;
    const parting=fold/15.8-Math.floor(fold/15.8);
    const recess=ramp(.09,.46,parting)*(1-ramp(.51,.92,parting));
    const fault=ramp(.47,.016,Math.abs(joint+.14*flake));
    const cut=(2.8+6.7*ramp(.17,1.1,grade[i]))*channel
      +(1.3+1.2*flake)*recess+2.66*fault*(.6+.4*recess);
    p[3*i+1]=y-Math.min(.68*(y-6),keep*cut);
    // Two short remnants of the western rim rose out of the same shelf
    // as isolated cones. Continue the tilted shoulder down to the spit.
    // A soft upper envelope removes only rock standing proud of the bed,
    // keeping drainage cuts, roughness and the cave's apron untouched.
    if(x< -182 && x> -221 && z>165 && z<229){
      const edge=ramp(-182,-191,x)*ramp(-221,-205,x)
        *ramp(165,184,z)*ramp(229,218,z);
      const ledge=28-.62*(z-210)-.21*(x+194)+1.74*joint+.92*flake;
      const extra=p[3*i+1]-ledge;
      const wear=extra>4?extra:Math.max(0,extra+4)**2/16;
      p[3*i+1]-=edge*wear;
    }
    wet[i]=keep*Math.min(1,channel+.18*fault);
  }
  // Erosion only lowers the dry vertices. Existing world and contact upper
  // bounds remain conservative, but high tiles can have a new lower lip.
  for(const tile of tiles){
    if(tile.aabb[1]<=6)continue;
    const last=tile.firstIndex+tile.indexCount;
    for(let k=tile.firstIndex;k<last;k++)tile.aabb[1]=Math.min(tile.aabb[1],p[3*ix[k]+1]);
  }
  return wet;
}

// Ground cover develops in colonies rather than an uninterrupted coating.
// Root fitting, motion expansion, frustum bounds and LOD match the coast.
function coloniseRim(heightAt,scrub) {
  const r=randomStream(990113);
  for(let k=0;k<390;k++){
    // The windward breaks get more rainfall than the outer flank.
    const x=k<220?550*r()-275:285*r()-160;
    const z=k<220?390*r()-143:138*r()-53;
    const height=heightAt(x,z);
    if(height<9||height>107||valueNoise(x*.033,z*.029,557)<-.45) continue;
    const shelter=.6+.4*r();
    for(let j=0;j<6;j++){
      const a=2.4*j+r(), d=r()*11;
      const u=x+Math.cos(a)*d, v=z+Math.sin(a)*d;
      if(u>-173 && u<-71 && v>114 && v<258)continue;
      const y=heightAt(u,v);
      if(y<7||y>105||Math.abs(y-height)>7)continue;
      const size=(1.36+2.38*r())*shelter;
      const tall=(.69+.67*r())*size;
      scrub.push({x:u,z:v,y:y-.22*tall,size,height:tall,bracken:r()>.28,yaw:r()*6.283});
    }
  }
  for(const p of scrub){
    if(p.y<=6 || (p.x>-173 && p.x<-71 && p.z>114 && p.z<258)) continue;
    p.upland=true;
    p.height*=.75+.15*r();
    p.size*=.81+.24*r();
  }
}

// Wind-pruned woody growth in the upper rain belt. A dark centre, radial
// boughs and tiers of folded leaves give a broken canopy outline. The
// coarser version groups neighbouring leaves into the same arch.
function uplandBrush(detail) {
  const geo=plant(),rng=randomStream(73822);
  const green=[[.012,.043,.014],[.018,.056,.021],[.046,.105,.026],[.031,.083,.038]];
  for(let j=0;j<11;j++){
    const seed=rng(),a=j*2.4+.25*seed,dx=Math.cos(a),dz=Math.sin(a);
    const layer=j/11;
    const reach=.63+layer*.82+.34*rng();
    const top=1.86-.88*layer+.42*rng(), bend=.56+.3*seed;
    const shade=green[j%4],shift=.42*(rng()-.5);
    const point=(t,w,h,turn,tone,s)=>{
      const u=t*reach, v=w+shift*t*t;
      const y=-.29+t*(top*(2.-t)+.37)-bend*t*t*t+h;
      return geo.point(dx*u-dz*v,y,dz*u+dx*v,
        dx*(t-.4)-dz*turn,.82,dz*(t-.4)+dx*turn,shade,tone,t,s,seed);
    };
    let m=point(0,0,0,0,.18,0);
    const steps=detail?6:2;
    for(let k=1;k<=steps;k++){
      const t=k/steps, branch=point(t,0,0,0,.31+.51*t,0);
      for(const sign of [-1,1]){
        const spread=Math.cos(11*j+2*k+sign);
        const w=sign*(.16+.33*Math.sin(2.98*t)+.086*spread)*(detail?.80:1.26);
        const h=.12*spread,tone=.31+.62*t+.08*sign;
        const tip=point(t+.062,w,-.11+h,.64*sign,tone,sign);
        geo.cap(m,branch,tip);
        if(detail) {
          const flank=point(t-.047,w*.66,.01+h,.34*sign,tone-.18,.66*sign);
          geo.cap(m,tip,flank);
        }
      }
      m=branch;
    }
  }
  return geo.mesh();
}

const surface=`          // Read collected flow from the same triangles that cut the slope.
          // Runoff darkens exposed basalt. Fans below a steep chute retain
          // loam, and isolated woody colonies occupy their sheltered lips.
          let stream = clamp(1.-i.vCol.b,0.,1.);
          let incision = smoothstep(.28,.78,stream+.27*(ribs.g-.5)+.3*(bed.r-.5));
          let grade = .94*flat_+.06*abs(faceNormal.y);
          let bedTilt = dot(i.wPos,vec3f(.115,1.,-.078))+.91*bed.r+3.8*n3;
          let broken = abs(fract(.094*bedTilt+.17*ribs.r+.104*n2)-.5);
          let seam = (1.-smoothstep(.016,.087,broken))*smoothstep(.32,.66,bed.r+.17*n1);
          let fall = smoothstep(.2,.62,.53*ribs.g+.39*(1.-jointRock.g)+.36*incision);
          let ochre = smoothstep(.41,.78,bed.r+.34*(n3-.5)+.25*jointRock.r-.21*fall);
          let mineral = mix(vec3f(.077,.082,.084),vec3f(.32,.275,.226),ochre);
          let patina = linearPlate(jointRock)*mix(vec3f(1.43,1.39,1.32),vec3f(.64,.79,.86),fall);
          let stone = mix(mix(mineral,basalt,.19),patina,.61)
                     *(1.-.31*seam-.17*fall-.25*incision);
          let clump = shotStone(weather,w,6,terrainDX*.213,terrainDY*.213).rgb;
          let crown = clamp(.34*ribs.b+.36*bed.b+.84*clump.g-.30*clump.r,0.,1.);
          let soil = grade+.22*pocket+.44*(crown-.54)+.31*(n2-.5)
                   +.24*stream-.05*seam-.15*incision;
          let thicket = smoothstep(.44,.65,soil)*(1.-smoothstep(78.,129.,hgt+11.*n3));
          let damp = .33*seam+.36*stream+.23*fall+.28*fissure;
          let moss = smoothstep(.082,.45,grade+.19*pocket+.12*damp)
                    *smoothstep(.31,.71,crown+.82*damp)*(.41+.65*damp);
          let creep = smoothstep(.37,.68,1.-jointRock.g+.46*(clump.g-.5))
                    *smoothstep(.14,.46,damp+.16*(n2-.5))*smoothstep(.095,.39,grade);
          let cover = min(1.,max(thicket,moss+.39*creep));
          let dry = smoothstep(.44,.77,.48*bed.b+.34*n3+.42*crown-.34*stream);
          let fern = mix(vec3f(.013,.046,.019),vec3f(.081,.135,.038),dry);
          let canopyLight = clamp(.22+1.34*crown+.83*(jointRock.g-.48),.25,1.54);
          let growth = mix(fern,canopy,.38)*canopyLight*(1.-.29*seam);
          tc = mix(tc,mix(stone,growth,cover)*(.18+.90*cavity),inland);
          let tangent = pores.offset - Ng * dot(pores.offset, Ng);
          let cliff = inland*(1.-cover)*(.034+.10*seam);
          N = normalize(mix(Ng,faceNormal,cliff) + tangent*inland*(1.23-.35*cover));`;

export function transform(source,id){
  let code=source;
  function edit(from,to){
    if(!from||code.split(from).length!==2) throw Error('Check island highlands in '+id+' at '+from.slice(0,60));
    code=code.replace(from,()=>to);
  }
  if(id==='scene/terrainGeometry.js'){
    edit('export function buildTerrain(',erodeRim.toString()+'\nexport function buildTerrain(');
    const normals='const normals = computeVertexNormals(positions, indices, true);';
    edit(normals,'const runoff = erodeRim(positions,indices,tiles);\n  '+normals);
    edit('return { positions, normals, indices, tiles, aabb: worldAabb','return { runoff, positions, normals, indices, tiles, aabb: worldAabb');
  }else if(id==='scene/groves.js'){
    edit('export function buildGroves(',coloniseRim.toString()+'\n'+uplandBrush.toString()+'\n'+coastalTree.toString()+'\nexport function buildGroves(');
    const near='  coastalLayers(heightAt,clear,palms,scrub,grass);';
    edit(near,near+'\n  coloniseRim(heightAt,scrub);');
    edit('bracken: seaGrape(true), lowBracken: seaGrape(false),','bracken: seaGrape(true), lowBracken: seaGrape(false),\n    brush:uplandBrush(true), lowBrush:uplandBrush(false),canopy:coastalTree(true),lowCanopy:coastalTree(false),');
  }else if(id==='scene/terrain.js'){
    const placeTrees='headlandGroves(groves,ter.heightAt,'+west+','+north;
    edit(placeTrees+');',placeTrees+','+JSON.stringify(rimAnchors())+');');
    edit('const meshes = [litter, close, distant, thicket,','const meshes = [groves.canopy,groves.lowCanopy,groves.brush,groves.lowBrush,litter, close, distant, thicket,');
    edit('groves.scrub.filter(p => !p.bracken)','groves.scrub.filter(p => !p.bracken && !p.upland && !p.canopy)');
    edit('groves.scrub.filter(p => p.bracken)','groves.scrub.filter(p => p.bracken && !p.upland)');
    edit('  place(groves.grass, pack(marram)',`  if(groves.brush)place(groves.scrub.filter(p=>p.upland),pack(groves.brush),pack(groves.lowBrush),48,3,4,Infinity);
  if(groves.canopy)place(groves.scrub.filter(p=>p.canopy),pack(groves.canopy),pack(groves.lowCanopy),32,3,4,Infinity);
  place(groves.grass, pack(marram)`);
    const bake='    bakeRidgeVisibility(ter, terInterleaved);';
    edit(bake,bake+`
    // Blue doubles as the dry rock moisture field above the caustic band.
    for(let j=0;j<ter.runoff.length;j++){
      if(ter.runoff[j] && !terInterleaved[9*j+7])terInterleaved[9*j+8]=1-ter.runoff[j];
    }`);
    // Project each scale in all three directions. A steep face can
    // have an almost horizontal interpolated normal at its lip, so
    // suppress degenerate axes with the true triangle's projected area.
    edit('let tile = vec3f(0.026, 0.0074, 0.026);','let tile = vec3f(.041,.027,.041);');
    edit('          let s = Ng * Ng;\n          let w = s * s / dot(s, s);',`          let f = cross(terrainDY,terrainDX);
          let faceNormal = normalize(select(-f,f,dot(f,Ng)>=0.));
          let area = faceNormal*faceNormal;
          let s = Ng*Ng;
          let weight = s*s*(.26+.74*smoothstep(vec3f(.001),vec3f(.045),area))+.007*area;
          let w = weight/dot(weight,vec3f(1.));`);
    const plane=code.indexOf('          let bedPlane = mat3x2f(');
    const end=code.indexOf('          let fissure = max(ribs.g',plane);
    if(plane<0||end<plane)throw Error('Missing highland bed');
    edit(code.slice(plane,end),`          let rockPoint = i.wPos*.067+vec3f(.083*n3,.048*n1,-.058*n3);
          let jointRock = shotStone(rockPoint,w,21,terrainDX*.067,terrainDY*.067).rgb;
          let weather = i.wPos*.213+vec3f(.12*n3,.07*n1,.018*n3);
          let pores = surfaceSlope(weather,w,7,terrainDX*.213,terrainDY*.213);
          let bed = vec3f(jointRock.g,1.-pores.occlusion,jointRock.r);
`);
    const a=code.indexOf('          let jointPlane = mat3x2f(');
    const b=code.indexOf('\n        }',a);
    if(a===-1||b===-1)throw Error('Missing highland material');
    edit(code.slice(a,b),surface);
  }
  return code;
}
