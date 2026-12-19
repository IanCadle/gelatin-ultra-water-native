// Fixed physical viewpoints for close inspection. Never installed in the public menu.
export const poses={
  'Grain ridge':[[-24.034,.655,130.181],[-24.171,.493,130.054]],
  'Grain reverse':[[-24.309,.661,129.929],[-24.171,.493,130.054]],
  'Bubble front':[[-32.22,.555,131.477],[-32.40,.337,131.273]],
  'Foam detail':[[-19.14,.366,134.55],[-18.94,.191,134.36]],
  'Wet grains':[[-32.11,1.15,131.59],[-32.42,.35,131.15]],
  'Shell grit':[[-24.05,1.21,129.75],[-24.21,.49,130.06]],
  'Wash edge':[[-19.5,.91,133.3],[-18.92,.15,134.34]],
  'Sand relief':[[-32.19,.88,131.50],[-32.49,.35,131.22]],
};
// Keep a set of long-lens subjects at normal focal length. The camera
// crosses the grotto's local lighting bounds between the first two.
export const islandAngles={
  'West approach':[[92,7,186],[-110,12.2,186]],
  'Headland': [[-27,6.1,187],[-112,11.4,185]],
  'Headland flank':[[-51,18.8,237],[-123,14.6,184]],
  'Mountain face':[[21,23,182],[-40,40,-24]],
  'Ridge line':[[-70,44,92],[-110,76,-35]],
  'Eastern rim':[[-12,18,186],[133,42,106]],
};
export function islandShots(){
  return Object.entries(islandAngles).map(([name,pose])=>
    [name,60,'Details/'+name.toLowerCase().replaceAll(' ','-')+'-0060.png',pose]);
}
export const marineAngles={
  'Reef squid':[[-1.02,-2.05,243.403],[-1.11,-2.18,243.08]],
  'Reef fish':[[.39,-3.79,248.72],[.15,-3.7,246.60]],
  'Staghorn garden':[[.45,-4.94,246.93],[2.62,-5.50,244.58]],
  'Fan garden':[[-.32,-4.8,247.46],[-2.84,-5.42,245.42]],
  'Reef arch':[[1.39,-5.12,243.49],[3.37,-5.03,240.52]],
  'Blue tang':[[.035,-4.105,248.165],[.0219,-4.0905,247.606]],
  'Butterflyfish':[[.465,-4.16,248.02],[.4425,-4.1402,247.5949]],
};
export function marineShots(){
  return Object.entries(marineAngles).flatMap(([name,pose])=>
    (name==='Blue tang'?[120]:name==='Butterflyfish'?[60]:[60,145]).map(n=>
    [name,n,'Details/'+name.toLowerCase().replaceAll(' ','-')+'-'+String(n).padStart(4,'0')+'.png',pose]));
}
export const flightAngles={'Gull flight':[[23.35,7.29,148.77],[24,8.2,149.90]]};
export function flightShots(){
  return [60,145].map(n=>['Gull flight',n,'Details/gull-flight-'+String(n).padStart(4,'0')+'.png',flightAngles['Gull flight']]);
}
export function inspectionShots(views,quick){
  const shots=[];
  const add=(name,frames,folder='',pose=null)=>{
    for(const n of frames){
      const file=folder+name.toLowerCase().replaceAll(' ','-')+'-'+String(n).padStart(4,'0')+'.png';
      shots.push([name,n,file,pose]);
    }
  };
  const focus={'Surf run':[60,72,95,112,195,335,405],'Pier dive':[30,49,85,180,195,310,534],
    'Jet ski chase':[72,95,195,335,405],'Beach walk':[1,70,340,1020],'Surf rock':[60,123,192,257]};
  if(quick){
    add('Surf run',[72,95,112,195]);
    add('Pier dive',[30,85,180]);
    add('Jet ski chase',[95]);
    add('Headwaters',[100]);
    add('Waterfall',[100]);
    add('Beach walk',[1]);
  }else for(const name of views)add(name,focus[name]??[1,100]);
  for(const [name,pose] of Object.entries(poses))add(name,quick?[95]:[60,95,147],'Macro/',pose);
  for(const name of quick?['Wave impact','Pier landing','East wall']:['Boulder wash','Wave impact','Shoreline','Palm roots','Dry strand','Pier landing','Diving stones','Coral shelf','Reef flank','East wall','Falls flank']){
    add(name,quick?[95]:[60,95,147],'Details/');
  }
  return shots;
}
