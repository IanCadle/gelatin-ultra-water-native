// Native-resolution motion graphics for FFmpeg/libass. Keep the viewer of
// the film aware of both the capture hardware and the meaning of the FPS.
export function titles(clips) {
  const header = '[Script Info]\nScriptType: v4.00+\nPlayResX: 1920\nPlayResY: 1080\nWrapStyle: 2\nScaledBorderAndShadow: yes\nYCbCr Matrix: TV.709\n\n' +
    '[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n' +
    'Style: UI,Segoe UI,34,&H00FFFFFF,&H00FFFFFF,&H0013242B,&H000E1B26,-1,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1\n\n' +
    '[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n';
  const out = [];
  const mint='9BFFEA',white='FFFFFF',ice='D0E7EC',navy='041B29';
  const color=h=>'&H'+h.slice(4)+h.slice(2,4)+h.slice(0,2)+'&';
  function time(s) {
    const cs=Math.round(s*100);
    return '0:'+String(Math.floor(cs/6000)).padStart(2,'0')+':'+(cs%6000/100).toFixed(2).padStart(5,'0');
  }
  function draw(layer,start,end,x,y,tag,body) {
    out.push('Dialogue: '+layer+','+time(start)+','+time(end)+',UI,,0,0,0,,{\\pos('+x+','+y+')'+tag+'}'+body);
  }
  function text(x,y,size,value,c=white,extra='',start=0,end=60) {
    draw(5,start,end,x,y,'\\fs'+size+'\\1c'+color(c)+extra,value);
  }
  function shape(x,y,path,c,alpha='00',extra='',start=0,end=60,layer=2) {
    draw(layer,start,end,x,y,'\\p1\\1c'+color(c)+'\\1a&H'+alpha+'&'+extra,path);
  }
  const rect=(w,h)=>'m 0 0 l '+w+' 0 '+w+' '+h+' 0 '+h+' 0 0';
  const circle='m 18 0 b 28 0 36 8 36 18 b 36 28 28 36 18 36 b 8 36 0 28 0 18 b 0 8 8 0 18 0';
  const shadow='\\3c&H191103&\\bord2.5\\blur8\\3a&H50&\\shad0';
  const spaced='\\fsp2';
  const soft='\\bord0\\blur55';
  // Darkened corners for legibility in the beach glint and the waterfall.
  shape(-142,793,'m 0 0 l 540 64 865 398 0 398',navy,'79',soft,0,60,0);
  shape(-100,-112,'m 0 0 l 716 0 380 225 0 245',navy,'83',soft,0,60,0);
  // Draw the crest using the same curl and lower ripple as the demo mark.
  shape(60,63,'m 0 24 b 16 24 17 0 37 0 b 47 0 51 6 52 13 b 44 7 33 11 34 18 b 35 24 43 25 50 24 b 38 31 26 24 29 14 b 30 9 36 6 40 6 b 25 3 22 28 0 28 l 0 24 m 0 34 b 15 34 22 28 25 20 b 29 29 35 35 52 33 l 52 37 b 37 39 29 34 25 28 b 19 35 11 38 0 38',mint,'00',shadow);
  text(127,51,47,'Gelatin',white,'\\fsp-1'+shadow);
  shape(290,63,rect(2,38),ice,'50');
  text(315,62,28,'ULTRA WATER',white,'\\fsp4'+shadow);
  // One stable, compact block. No layout shifts as counts change.
  const card='m 18 0 l 428 0 b 439 0 446 7 446 18 l 446 126 b 446 137 439 144 428 144 l 18 144 b 7 144 0 137 0 126 l 0 18 b 0 7 7 0 18 0';
  shape(1414,54,card,navy,'1D','\\bord1\\3c&HDBEBDD&\\3a&H99&');
  shape(1670,74,rect(1,65),white,'AD');
  shape(1438,153,rect(397,1),white,'BC');
  text(1439,70,22,'TRIANGLES',mint,spaced);
  text(1696,70,22,'AVG FPS',mint,spaced);
  if(!clips.every(c=>/RTX 3060/.test(c.adapterName)))throw Error('Set the actual adapter label before rendering');
  text(1440,161,22,'RTX 3060    /    1080p    /    4× MSAA',ice,'\\b600\\fsp1.7');
  for (const [i,c] of clips.entries()) {
    const t=i*4;
    if (c.colours) {
      const {palette,changes}=c.colours;
      if (palette.length!==8 || changes.length!==4 || changes.some((v,j)=>v.frame!==j*c.rate) ||
          palette.some(v=>!/^[0-9a-f]{6}$/i.test(v.hex))) throw Error('Incomplete Lagoon palette');
      shape(1414,875,card,navy,'1D','\\bord1\\3c&HDBEBDD&\\3a&H99&',t,t+4);
      text(1438,895,25,'WATER COLOUR',white,spaced,t,t+4);
      for (const [j,{frame,index}] of changes.entries()) {
        const from=t+frame/c.rate, to=t+(changes[j+1]?.frame ?? c.frames)/c.rate;
        text(1835,891,30,palette[index].title,mint,'\\an9',from,to);
        for (const [k,swatch] of palette.entries()) {
          const x=1440+51*k;
          const outline=k===index?'\\bord4\\3c&HFFFFFF&':'\\bord1\\3c&HFFFFFF&\\3a&HA6&';
          shape(x,951,circle,swatch.hex,'00',outline,from,to,3);
          if (k===index) shape(x+7,962,'m 0 7 l 3 4 8 9 18 0 21 3 8 16',white,'00',shadow,from,to,4);
        }
      }
    }
    text(1694,89,51,c.fps.toFixed(1),white,'',t,t+4);
    // Display an actual frame sample each quarter second, like a live HUD.
    for (let j=0; j<16; j++) {
      text(1437,89,51,c.triangles[j*15].toLocaleString('en-US'),white,'',t+j/4,t+(j+1)/4);
    }
    text(64,863,29,'SCENE   '+String(i+1).padStart(2,'0')+'  /  15',mint,'\\fsp2'+shadow,t,t+4);
    draw(5,t,t+4,59,890,'\\fs85\\fsp-1.8\\1c'+color(white)+shadow+'\\fad(110,90)',c.name);
    for(let k=0;k<15;k++)shape(65+k*27,1009,rect(21,4),k<=i?mint:white,k<=i?'00':'A0','',t,t+4);
  }
  return header+out.join('\n')+'\n';
}

