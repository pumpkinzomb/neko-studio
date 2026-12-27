// Run from web/ with Node 22. The fixture includes no project files or provider calls.
import {build} from 'esbuild';
import {mkdtemp,readFile,writeFile,rm,copyFile} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';

const chrome=process.env.CHROME_BIN||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const dir=await mkdtemp(join(tmpdir(),'take-capture-'));
try{
  const bundle=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client';
    import {ShotMotion} from './src/ShotMotion';
    const versions=['unrated','excluded','held','unrated','failed','uncertain'].map((decision,i)=>({
      token:String(i),created:1798000000000-i*60000,shot:'S02',kind:'frame',model:'studio-mock',
      status:i<4?'ready':decision,file:i<4?'sample.png':undefined,prompt:'창가에 앉은 고양이가 천천히 고개를 든다.',
      review:i<4?{decision,reason:'',revision:String(i)}:undefined,
    }));
    let reads=0;
    window.fetch=async(url,opts)=>{
      if(url==='/api/config')return Response.json({motion:{magi:{configured:true}}});
      const data=JSON.parse(opts.body);
      if(data.action==='status')return Response.json({job:null});
      if(data.action==='history'){reads++;return Response.json({versions})}
      if(data.action==='reviewTake'&&data.token==='0'&&data.revision==='0'){
        versions[0].review={decision:data.decision,reason:data.reason,revision:'saved',updatedAt:1};
        return Response.json({review:versions[0].review});
      }
      document.body.dataset.unexpected='true';throw Error(url);
    };
    const width=Number(location.hash.slice(1));
    document.querySelector('main').style.width=(width)+'px';
    createRoot(document.querySelector('main')).render(<ShotMotion session="fixture" shot="S02" provider="magi"
      duration={5} ko prompt="예시" references={[]} referencesReady inputVersion={0} inputsCurrent={()=>true}/>);
    const find=q=>document.querySelector(q);
    let step=0;
    const timer=setInterval(()=>{
      document.body.dataset.metrics=[step,reads,width,find('section')?.getBoundingClientRect().width,find('main').scrollWidth,find('details details img')?.naturalWidth].join(',');
      if(!step&&find('details')&&find('button:not(:disabled)')){
        find('details').open=true;step++;
      }else if(step===1&&find('details details')){
        find('details details').open=true;
        find('details details img').src='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="280" height="72"><rect width="100%" height="100%" fill="#e8ecf1"/><text x="104" y="41" fill="#555">예시 시안</text></svg>');
        const select=find('details details select');
        select.value='accepted';select.dispatchEvent(new Event('change',{bubbles:true}));
        step++;
      }else if(step===2){
        const note=find('textarea');
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(note,'시선이 창밖으로 자연스럽게 이어진다.');
        note.dispatchEvent(new Event('input',{bubbles:true}));step++;
      }else if(step===3){
        find('details details button').click();step++;
      }else if(step===4&&find('details details [role=status]')){
        find('details > div > button').click();step++;
      }else if(step===5&&!find('textarea').disabled&&find('details details img').naturalWidth){
        clearInterval(timer);
        if(reads===2&&find('section').getBoundingClientRect().width===width&&find('main').scrollWidth<=width&&find('section').getBoundingClientRect().right<=width&&
           find('details details img').naturalWidth===280&&document.body.innerText.includes('50%')&&
           find('textarea').value.startsWith('시선')&&!document.body.dataset.unexpected)
          document.body.dataset.check='passed';
      }
    },60);
  `},bundle:true,write:false,jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}});
  await writeFile(join(dir,'fixture.js'),bundle.outputFiles[0].contents);
  await writeFile(join(dir,'index.html'),`<!doctype html><html lang="ko"><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:">
    <style>${await readFile('src/styles.css','utf8')} body{padding:0} main{width:100%}</style>
    <body><main></main><script src="fixture.js"></script></body></html>`);
  for(const width of [350,700]){
    const png=join(dir,width+'.png');
    const {stdout}=await promisify(execFile)(chrome,['--headless=new','--disable-background-networking','--disable-sync',
      '--no-first-run','--no-default-browser-check','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND',
      '--user-data-dir='+join(dir,'profile-'+width), '--window-size='+width+',850','--force-device-scale-factor=1',
      '--virtual-time-budget=3000','--dump-dom','--screenshot='+png,pathToFileURL(join(dir,'index.html')).href+'#'+width],
      {timeout:60000,maxBuffer:4000000});
    assert.ok(stdout.includes('data-check="passed"'),stdout.match(/<body[^>]*>/)?.[0]+' '+stdout.slice(stdout.indexOf('<main'),stdout.indexOf('<main')+400));
    assert.equal((await readFile(png)).readUInt32BE(16),width);
    await copyFile(png,'take-review-'+width+'.png');
    console.log(width,'passed');
  }
}finally{await rm(dir,{recursive:true,force:true,maxRetries:3})}
