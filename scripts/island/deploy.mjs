// Make a cacheable Pages build and reassemble the original standalone for release.
// No bundler or platform-specific dependencies are needed to restore the file.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {dirname} from 'node:path';

const read=file=>readFileSync(file,'utf8');
const sha=s=>createHash('sha256').update(s).digest('hex');
const bin='<script type="application/octet-stream" id="water-materials">';
const count=3;
const files=Array.from({length:count},(_,i)=>'materials-'+(i+1)+'.js');
const wrap=data=>'document.getElementById("water-materials").append("'+data+'");\n';
const path='docs/index.html';
const [mode,file='dist/Ultra-Water.html']=process.argv.slice(2);
function tags(hash){
  return bin+'</script>'+files.map(name=>'<script src="'+name+'?v='+hash.slice(0,16)+'"></script>').join('');
}
function restore(){
  const index=read(path),digest=read('docs/Ultra-Water.sha256').split(/\s+/)[0];
  const materials=files.map(name=>{
    const js=read('docs/'+name);
    const data=js.split('"')[3];
    assert.ok(data&&js===wrap(data),'Incomplete material pack '+name);
    return data;
  }).join('');
  const html=index.replace(tags(digest),()=>bin+materials+'</script>');
  assert.equal(sha(html),digest,'Deployment does not match the tested standalone');
  return html;
}
if(mode==='--pages'){
  const html=read(file),digest=sha(html);
  const pos=html.indexOf(bin);
  assert.ok(pos>0&&html.lastIndexOf(bin)===pos);
  const end=html.indexOf('</script>',pos);
  const data=html.slice(pos+bin.length,end);
  assert.ok(/^[A-Za-z0-9+/]+=*$/.test(data)&&data.length>count);
  const size=Math.ceil(data.length/(count*4))*4;
  mkdirSync('docs',{recursive:true});
  files.forEach((name,i)=>writeFileSync('docs/'+name,wrap(data.slice(i*size,(i+1)*size))));
  writeFileSync(path,html.slice(0,pos)+tags(digest)+html.slice(end+9));
  writeFileSync('docs/Ultra-Water.sha256',digest+'  Ultra-Water.html\n');
  assert.equal(sha(restore()),digest);
  console.log('Verified Pages deployment',digest);
}else if(mode==='--standalone'){
  const html=restore();
  mkdirSync(dirname(file),{recursive:true});
  writeFileSync(file,html);
  console.log('Restored',file,sha(html));
}else throw Error('Use --pages [source HTML] or --standalone [output HTML]');
