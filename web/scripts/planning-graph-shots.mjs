// Looks at the graph panel's plan view (src/PlanningGraph.tsx inside the real src/ShotGraph.tsx) in a headless browser.
// Sheets here are made up, their cuts go through the server's own sheetBoard, and pictures are decoded from a small film
// made of the editor example's stills. It writes only to --out: no project, server or account is touched, no window opens.
//
//   node scripts/planning-graph-shots.mjs --out /tmp/shots [--only-shots]     (--only-shots: no checks, for an older version)
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {openBrowser} from '../editor-example/browser.mjs';
import {sheetBoard} from '../scene-design.mjs';

const web=path.resolve(import.meta.dirname,'..'),at=process.argv.indexOf('--out'),out=at<0?undefined:process.argv[at+1],checks=!process.argv.includes('--only-shots');
if(!out){console.error('Usage: node scripts/planning-graph-shots.mjs --out <dir> [--only-shots]');process.exit(2)}
mkdirSync(out,{recursive:true});
const work=mkdtempSync(path.join(tmpdir(),'plan-graph-')),film=path.join(work,'film.webm');
const ffmpeg=[process.env.FFMPEG,'/opt/homebrew/bin/ffmpeg','/usr/local/bin/ffmpeg','/usr/bin/ffmpeg'].find(f=>f&&existsSync(f));
// Twelve framings of four stills, three seconds each: enough for neighbouring scenes to look unlike each other.
if(ffmpeg){
  const names=['hide','peek','paw','out'],crops=['iw:ih:0:0','iw*.55:ih*.55:iw*.05:ih*.2','iw*.5:ih*.5:iw*.45:ih*.3'];
  const parts=crops.flatMap(crop=>names.map(name=>({name,crop})));
  execFileSync(ffmpeg,['-v','error','-y',...parts.flatMap(({name})=>['-loop','1','-t','3','-r','8','-i',path.join(web,'editor-example/footage',name+'.webp')]),
    '-filter_complex',parts.map(({crop},i)=>`[${i}]crop=${crop},scale=480:270,setsar=1[v${i}]`).join(';')+';'+parts.map((_,i)=>`[v${i}]`).join('')+`concat=n=${parts.length}[o]`,
    '-map','[o]','-c:v','libvpx','-b:v','900k','-g','8',film]);
}

const FILM='uploads/film.webm',GONE='uploads/gone.webm';
const clip=(id,startMs,durationMs,name,file=FILM)=>({id,path:file,startMs,durationMs,name,fit:true,focusX:.5,cues:[]});
const beat=(id,situation,source,more={})=>({id,situation,state:source?'observed':'planned',...(source?{source:{source_id:source[2]??FILM,start_ms:source[0],end_ms:source[1],evidence:'frames'}}:{}),...more});
function fixture(design,clips){
  const data={clips,bgmPath:'',bgmVolume:0,bgmStartMs:0},board=sheetBoard(design,{revision:clips.length?4:0,data});
  return {data,sheet:{revision:9,design,link:[],not_in_cut:[],...(board?{board}:{})}};
}
const story=ko=>{
  const w=(k,e)=>ko?k:e,promise=w('겁먹은 고양이가 무엇을 봤는지, 관객이 고양이보다 한 박자 먼저 알게 한다.','The viewer learns what scared the cat one beat before the cat does.');
  return fixture({promise,beats:[
    beat('noise',w('문밖에서 소리가 나고 고양이가 상자 뒤로 숨는다','A noise outside; the cat hides behind a box'),[0,3000],{viewer:w('무슨 소리인지 궁금해진다.','Wonders what made the noise.')}),
    beat('peek',w('불이 꺼진 뒤 돌아보는 고양이의 반응과 그 순간 화면 밖에 있는 원인을 연결하는 장면','The cat looks back after the light goes out, tied to a cause still outside the frame'),[3000,8000],
      {role:'reaction',needs:['paw'],viewer:promise,devices:[{kind:'hold',note:w('한 박자 기다린다','Wait one beat')}]}),
    beat('paw',w('앞서 들린 소리의 원인인 앞발이 나중에 다시 보인다','The paw that made the noise is seen later'),[6000,9000],{needs:['noise'],viewer:w('소리의 정체를 알아챈다.','Recognises the sound.'),devices:[{kind:'replay',line:w('다시 한번','Once more')}]}),
    beat('end',w('아직 만들지 않은 연결 장면','A connecting scene not made yet'),undefined,{needs:['peek','paw']}),
    beat('lost',w('촬영했지만 편집본에서 빠진 창밖 풍경','The view outside, filmed but left out of the cut'),[30000,33000]),
  ]},[clip('c1',3100,2400,w('돌아보는 얼굴','Face turning back')),clip('c2',0,2600,w('상자 뒤','Behind the box')),clip('c3',14000,1500),
    clip('c4',3300,3400,w('돌아보는 얼굴, 다시','Face turning back, again')),clip('c5',6900,2000,w('앞발','Paw')),clip('c6',0,1800,w('연결이 끊긴 파일','Unreadable file'),GONE)]);
};
const long=ko=>{
  const w=(k,e)=>ko?k:e,n=34;
  const beats=Array.from({length:n},(_,i)=>beat('b'+i,
    i%5===2?w(`${i+1}번째 장면에서 주인공이 문을 열기 직전 멈춰 서고, 관객은 앞 장면에서 본 그림자와 지금 들리는 발소리가 같은 사람의 것인지 아직 알 수 없는 상태로 기다린다`,`In scene ${i+1} the lead stops just before opening the door while the viewer still cannot tell whether the shadow and the footsteps belong to the same person`):
      w(`${i+1}번째 상황에서 고양이가 자리를 옮긴다`,`The cat moves in situation ${i+1}`),
    i%11===7?undefined:i%9===4?[33000+i*10,33900+i*10]:[(i*1000)%32000,(i*1000)%32000+(i===6?4000:1000)],
    {viewer:w('다음에 무엇이 올지 짐작한다.','Guesses what comes next.'),...(i%4===2?{role:'reaction'}:{}),needs:i===20?['b3','b6','b9','b12','b19']:i>18&&i<26&&i!==19?['b'+(i-1),'b19']:i%3===1?['b'+(i-1)]:i===6?['b30']:undefined}));
  const clips=[...Array.from({length:26},(_,i)=>clip('k'+i,(i*1230)%31500,900+(i%5)*420,i%3?w('컷 '+(i+1),'Take '+(i+1)):undefined)),
    ...Array.from({length:8},(_,i)=>clip('r'+i,6000+i*450,700,w('반복 '+(i+1),'Repeat '+(i+1))))];
  return fixture({promise:w('작은 소리 하나가 어떻게 하룻밤의 소동으로 커지는지, 각 장면의 원인이 바로 앞에서 보이도록 한다.','How one small sound grows into a night of trouble, each cause seen just before its effect.'),beats},clips);
};
const nocut=ko=>fixture({...story(ko).sheet.design},[]),empty=()=>fixture({beats:[]},[]);
const FIX=Object.fromEntries(['ko','en'].map(l=>[l,{story:story(l==='ko'),long:long(l==='ko'),nocut:nocut(l==='ko'),empty:empty()}]));

const app=await build({stdin:{resolveDir:web,loader:'tsx',contents:`
import {createRoot} from 'react-dom/client';
import ShotGraph from './src/ShotGraph';
import {LocaleProvider} from './src/LocaleContext';
import './src/styles.css';import './src/manual.css';import './src/cutOutput.css';
let root;
const file={path:'${FILM}',name:'film.webm',kind:'video',size:9,updatedAt:'1',url:location.origin+'/film.webm?session=p'};
window.mount=({id='p',sheet,status='ready',locale='ko',theme='light',width=350})=>{
 root?.unmount();document.documentElement.dataset.theme=theme;
 const host=document.querySelector('main');host.style.width=width+'px';root=createRoot(host);
 root.render(<LocaleProvider initial={locale}><ShotGraph files={[file]} allFiles={[file]} docs={{}} loading={false} onPreview={()=>{}} projectId={id} sheet={sheet} sheetStatus={status}/></LocaleProvider>);
};
window.sought=[];window.addEventListener('studio-seek',e=>{window.sought.push(e.detail);e.preventDefault()});
`},jsx:'automatic',bundle:true,write:false,outdir:'x',format:'esm',loader:{'.woff2':'dataurl','.woff':'dataurl','.ttf':'dataurl','.svg':'dataurl','.png':'dataurl','.wasm':'dataurl'},define:{'process.env.NODE_ENV':'"production"'},logLevel:'error'});
const js=app.outputFiles.find(f=>f.path.endsWith('.js')).text,css=app.outputFiles.find(f=>f.path.endsWith('.css'))?.text??'';
const html=`<!doctype html><meta charset="utf-8"><style>${css.replaceAll('</style','<\\/style')}
html,body{margin:0;height:100%}body{background:var(--canvas)}main{display:flex;flex-direction:column;height:100vh;background:var(--surface);overflow:hidden}main>.shot-graph{flex:1;min-height:0;display:flex;flex-direction:column}</style><main></main><script type="module" src="/app.js"></script>`;
// Each page is its own project, so pages can be looked at side by side.
const served=new Map();
const server=createServer((q,r)=>{
  const {pathname,searchParams}=new URL(q.url,'http://x'),json=body=>r.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(body));
  if(pathname==='/')return r.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html);
  if(pathname==='/app.js')return r.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'}).end(js);
  if(pathname==='/api/studio-timeline'){const data=served.get(searchParams.get('session'));return data?json({revision:data.clips.length?4:0,data}):r.writeHead(404).end()}
  if(pathname==='/film.webm'&&existsSync(film)){
    const all=readFileSync(film),m=/bytes=(\d+)-(\d*)/.exec(q.headers.range??''),a=m?+m[1]:0,z=m&&m[2]?Math.min(+m[2],all.length-1):all.length-1;
    return r.writeHead(m?206:200,{'Content-Type':'video/webm','Accept-Ranges':'bytes','Content-Length':z-a+1,...(m?{'Content-Range':`bytes ${a}-${z}/${all.length}`}:{})}).end(all.subarray(a,z+1));
  }
  r.writeHead(404).end();
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const browser=await openBrowser(),wait=ms=>new Promise(r=>setTimeout(r,ms)),report={shots:[],layout:{}};
const H=900;
try{
  const open=async id=>{
    const page=await browser.page({url:'http://127.0.0.1:'+server.address().port+'/',width:720,height:H}),run=page.evaluate;
    await page.until('typeof window.mount==="function"');
    return {id,page,run,
      mount:async(name,{locale='ko',...more}={})=>{served.set(id,FIX[locale][name].data);await run(`window.mount(${JSON.stringify({id,sheet:FIX[locale][name].sheet,locale,...more})})`);await wait(150)},
      settled:()=>page.until(`!document.querySelector('.pg-pic[data-state=waiting]')`,20000).then(()=>wait(120)),
      save:async(name,width)=>{writeFileSync(path.join(out,name+'.png'),await page.shot({clip:{x:0,y:0,width,height:H,scale:1}}));report.shots.push(name+'.png')}};
  };
  const measure=`(()=>{const v=document.querySelector('.plan-graph'),box=v.getBoundingClientRect(),y=s=>{const e=v.querySelector(s);return e?Math.round(e.getBoundingClientRect().top):null};
    return {sideways:v.scrollWidth>v.clientWidth,past:[...v.querySelectorAll('*')].filter(e=>!e.closest('svg')&&e.getBoundingClientRect().right>box.right+.5).map(e=>e.className).slice(0,4),
     tabs:[...v.querySelectorAll('button')].filter(e=>e.tabIndex===0).length,buttons:v.querySelectorAll('button').length,heading:y('h3'),film:y('.pg-linked .pg-film'),effect:y('[data-side=to]'),
     pictures:[...v.querySelectorAll('.pg-flow .pg-pic img')].filter(i=>i.naturalWidth>0).length,small:[...v.querySelectorAll('*')].filter(e=>e.children.length===0&&e.textContent.trim()&&parseFloat(getComputedStyle(e).fontSize)<10).length}})()`;
  const states=['story','long','nocut','empty'].flatMap(name=>[280,350,700].flatMap(width=>['ko','en'].flatMap(locale=>['dark','light'].map(theme=>({name,width,locale,theme})))));
  const views=async nth=>{const {mount,settled,save,run}=await open('view'+nth);for(let state;(state=states.shift());){
    const {name,width,locale,theme}=state;
    await mount(name,{locale,theme,width});
    if(name==='story'||name==='long')await run(checks?`document.querySelectorAll('.pg-scenes button')[${name==='story'?1:20}].click()`:`document.querySelectorAll('.trace-nodes button')[${name==='story'?1:20}].click()`);
    await wait(250);if(checks)await settled();
    const id=[name,width,locale,theme].join('-');
    await save(id,width);
    if(!checks)continue;
    const seen=report.layout[id]=await run(measure);
    assert.ok(!seen.sideways&&!seen.past.length,id+' runs past the panel: '+seen.past);assert.equal(seen.small,0,id+' has text under 10px');
    if(name==='story'){assert.ok(seen.heading<H&&seen.film<H&&(width<350||seen.effect<H),id+": scene, cuts and result start in the first screen: "+JSON.stringify(seen));if(ffmpeg)assert.ok(seen.pictures>=2,id+': real pictures, got '+seen.pictures)}
    if(name==='long')assert.ok(seen.tabs<40,id+': '+seen.tabs+' tab stops');
  }};
  const uses=async()=>{
    const {id:project,page,run,mount,settled,save}=await open('use');
    const focused=`(()=>{const a=document.activeElement;return a.tagName+'|'+a.textContent.slice(0,60)})()`,title=`document.querySelector('.pg-main h3').textContent`,board=FIX.ko.story.sheet,name=id=>board.design.beats.find(b=>b.id===id).situation;
    await mount('story',{width:350});await settled();
    // The map by keyboard: one stop, arrows choose, and focus stays on the map.
    await run(`document.querySelector('.pg-scenes button[tabindex="0"]').focus()`);
    await page.key('ArrowRight');await wait(120);
    assert.equal(await run(title),name('peek'));assert.match(await run(focused),/^BUTTON\|2/);
    await save('keyboard-map-350-ko-light',350);
    await page.key('End');await wait(120);assert.equal(await run(title),name('lost'));
    await save('missing-350-ko-light',350);
    await page.key('Home');await page.key('ArrowRight');await wait(120);
    // Cause card: the scene it names is chosen and focus lands on its heading.
    await run(`document.querySelector('[data-side=from] .pg-scene').focus()`);await page.key('Enter');await wait(150);
    assert.equal(await run(title),name('paw'));assert.equal((await run(focused)).split('|')[0],'H3');
    await save('keyboard-cause-350-ko-light',350);
    // Every cut of a scene goes to its own place in the open edit, by cut, footage and time.
    await run(`document.querySelectorAll('.pg-scenes button')[1].click()`);await wait(150);
    await run(`window.sought.length=0;document.querySelectorAll('.pg-linked button.pg-shot').forEach(b=>b.click())`);
    const parts=board.board.beats.find(b=>b.beat==='peek').parts;
    report.sought=await run('window.sought');
    assert.deepEqual(report.sought.map(d=>[d.clip_id,d.at_ms,d.path]),parts.map(p=>[p.clip_id,p.out_ms,FILM]));
    // Cut, by its name, and back to a scene.
    await run(`document.querySelector('.pg-linked .pg-name').click()`);await settled();
    assert.equal(await run(title),'돌아보는 얼굴');await save('cut-350-ko-light',350);
    assert.equal(await run(`document.querySelectorAll('[data-side=from] .pg-scene').length`),1);
    // What needs a look: each press goes to the next one, and round again.
    const issue=k=>run(`document.querySelector('.pg-issues [data-kind=${k}]').click()`).then(()=>wait(120)).then(()=>run(title));
    assert.deepEqual([await issue('missing'),await issue('missing'),await issue('missing')],[name('end'),name('lost'),name('end')]);
    assert.equal(await issue('unlinked'),'컷 3');
    // A file that cannot be read says so and the cut still goes to its place.
    await run(`document.querySelectorAll('.pg-cuts button')[5].click()`);await wait(200);await settled();
    assert.match(await run(`document.querySelector('.pg-main button.pg-shot').textContent`),/화면 못 불러옴/);await save('unreadable-350-ko-light',350);
    // The open edit moved on since the server's cut: places follow the footage, and a cut that is gone is said to be gone.
    served.set(project,{...FIX.ko.story.data,clips:FIX.ko.story.data.clips.filter(c=>c.id!=='c1').reverse()});
    await run(`window.dispatchEvent(new Event('focus'))`);await wait(300);
    await run(`document.querySelectorAll('.pg-scenes button')[1].click()`);await wait(150);
    assert.match(await run(`document.querySelector('.pg-linked').textContent`),/현재 편집본에 같은 구간 없음.*서버 저장본/s);
    await save('moved-350-ko-light',350);
    await mount('story',{width:700,theme:'dark'});await settled();
    await run(`document.querySelectorAll('.pg-cuts button')[3].click()`);await wait(200);await settled();await save('cut-700-ko-dark',700);
    await mount('long',{width:700,theme:'dark'});await run(`document.querySelectorAll('.pg-scenes button')[6].click()`);await wait(200);await settled();await save('many-cuts-700-ko-dark',700);
    await run(`document.querySelector('.plan-graph').scrollTop=700`);await wait(400);await settled();await save('index-700-ko-dark',700);
    await run(`document.querySelectorAll('.trace-modes button')[1].click()`);await wait(300);assert.ok(await run(`!!document.querySelector('.trace-view')`));await save('references-tab-700-ko-dark',700);
    for(const status of ['loading','error']){await run(`window.mount(${JSON.stringify({status,width:350})})`);await wait(100);assert.ok(await run(`document.querySelector('.pg-empty').textContent.length>5`))}
    report.errors=page.errors.filter(e=>!/404/.test(e));assert.deepEqual(report.errors,[]);
  };
  await Promise.all([views(1),views(2),views(3),...(checks?[uses()]:[])]);
  writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,1));
  console.log(`${report.shots.length} pictures in ${out}`+(checks?', checks passed':''));
}finally{await browser.close();server.close();rmSync(work,{recursive:true,force:true})}
