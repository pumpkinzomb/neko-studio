// Looks at the Storyboard's cut in edit order (src/CutBoard.tsx) in a headless browser, with a real sheet and cut.
// It reads its inputs and writes only to --out: no project, server or account is touched, and no window opens.
//
//   node scripts/cut-board-shots.mjs --sheet design_read.json --cut timeline.json [--render export.mp4] --out /tmp/shots
//     [--expect clips,total_ms,unlinked_clips,unlinked_ms]
//
// --sheet: a design_read reply (or {design}); --cut: a timeline (clips with path or contentId).
// --render: the rendered cut. With ffmpeg, a frame of it at each clip's place stands in for the device file the page
// would read, and goes through the same cache the page reads. Without it the tiles are the plain ones.
import {createServer} from 'node:http';
import {execFile,execFileSync} from 'node:child_process';
import {promisify} from 'node:util';
import {existsSync,mkdirSync,mkdtempSync,readFileSync,rmSync,statSync,createReadStream,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {openBrowser} from '../editor-example/browser.mjs';
import {sheetBoard} from '../scene-design.mjs';

const web=path.resolve(import.meta.dirname,'..'),arg=name=>{const i=process.argv.indexOf('--'+name);return i<0?undefined:process.argv[i+1]};
const out=arg('out'),render=arg('render');
if(!arg('sheet')||!arg('cut')||!out){console.error('Usage: node scripts/cut-board-shots.mjs --sheet <json> --cut <json> [--render <mp4>] --out <dir> [--expect clips,total_ms,unlinked,unlinked_ms]');process.exit(2)}
mkdirSync(out,{recursive:true});
const read=file=>JSON.parse(readFileSync(file,'utf8'));
const said=read(arg('sheet')),design=said.design??said,timeline=read(arg('cut'));
const data={...timeline,clips:timeline.clips.map(({contentId,path:p,...c})=>({...c,path:p??contentId}))};
const board=sheetBoard(design,{revision:said.timeline_revision??1,data});
const sheet={revision:said.revision??1,design,link:said.link??[],not_in_cut:said.not_in_cut??[],board};
const report={inputs:{sheet:path.resolve(arg('sheet')),cut:path.resolve(arg('cut')),render:render?path.resolve(render):null},
 data:{clips:board.totals.clips,total_ms:board.total_ms,linked:board.totals.linked,partial:board.totals.partial,unlinked:board.totals.unlinked,reused:board.totals.reused,evidence:board.checks.evidence,role_ms:board.checks.role_ms}};
assert.equal(board.segments.length,data.clips.length,'every clip is a row');
assert.equal(board.segments.reduce((n,s)=>n+s.ms,0),board.total_ms,'the rows add up to the cut');
if(arg('expect')){
 const [clips,total,unlinked,unlinkedMs]=arg('expect').split(',').map(Number);
 assert.deepEqual([board.totals.clips,board.total_ms,board.totals.unlinked.clips,board.totals.unlinked.ms],[clips,total,unlinked,unlinkedMs]);
}

// ---- pictures: one frame of the render per clip, where that clip is
const ffmpeg=[process.env.FFMPEG,'/opt/homebrew/bin/ffmpeg','/usr/local/bin/ffmpeg','/usr/bin/ffmpeg'].find(f=>f&&existsSync(f));
const work=mkdtempSync(path.join(tmpdir(),'cut-board-'));
const frames={};
const todo=render&&ffmpeg?[...board.segments]:[];
// A few at a time: quick, and light on the machine.
await Promise.all([1,2,3,4].map(async()=>{for(let s;(s=todo.shift());){
 const file=path.join(work,s.index+'.jpg');
 try{
  await promisify(execFile)(ffmpeg,['-v','error','-y','-ss',((s.out_ms+Math.min(450,s.ms/2))/1000).toFixed(3),'-i',render,'-frames:v','1','-vf','scale=176:-2','-q:v','9',file]);
  frames[s.clip_id]='data:image/jpeg;base64,'+readFileSync(file).toString('base64');
 }catch{/* a tile without a picture */}
}}));
report.frames_from_render=Object.keys(frames).length;
// A small film the page can really decode, for the path a server-held file takes.
const film=path.join(work,'t.webm');
if(ffmpeg)try{execFileSync(ffmpeg,['-v','error','-y','-f','lavfi','-i','testsrc2=size=320x180:rate=10:duration=12','-c:v','libvpx','-b:v','300k','-g','10',film])}catch{/* no encoder */}

const app=await build({stdin:{resolveDir:web,loader:'tsx',contents:`
import {createRoot} from 'react-dom/client';
import {CutBoard} from './src/CutBoard';
import {shotKey} from './src/boardThumbs';
import {cacheThumbs} from './src/reviewThumbs';
import {LocaleProvider} from './src/LocaleContext';
import './src/styles.css';import './src/ideaSheet.css';
let root;
window.seed=(project,segments,frames)=>cacheThumbs(segments.flatMap(s=>frames[s.clip_id]?[[shotKey(project,{clip_id:s.clip_id,path:s.source.path,start_ms:s.source.start_ms,end_ms:s.source.end_ms}),frames[s.clip_id]]]:[]));
window.mount=({sheet,files=[],locale='ko',theme='light',width=350,id='p'})=>{
 root?.unmount();document.documentElement.dataset.theme=theme;
 const host=document.querySelector('main');host.style.width=width+'px';
 root=createRoot(host.querySelector('.library-scroll'));
 root.render(<LocaleProvider initial={locale}><CutBoard id={id} sheet={sheet} files={files}/></LocaleProvider>);
};
// The same board with another cut, as when the timeline changes while the panel is open.
window.show=({sheet,files=[],locale='ko',id='p'})=>root.render(<LocaleProvider initial={locale}><CutBoard id={id} sheet={sheet} files={files}/></LocaleProvider>);
window.sought=[];window.addEventListener('studio-seek',e=>{window.sought.push(e.detail);e.preventDefault()});
`},jsx:'automatic',bundle:true,write:false,outdir:'x',loader:{'.woff2':'dataurl','.woff':'dataurl','.ttf':'dataurl','.svg':'dataurl','.png':'dataurl'},define:{'process.env.NODE_ENV':'"production"'},logLevel:'silent'});
const js=app.outputFiles.find(f=>f.path.endsWith('.js')).text,css=app.outputFiles.find(f=>f.path.endsWith('.css'))?.text??'';
// The panel as the app has it: a column of the given width whose inside scrolls.
const html=`<!doctype html><meta charset="utf-8"><style>${css.replaceAll('</style','<\\/style')}
html,body{margin:0;height:100%}body{background:var(--canvas)}main{display:flex;flex-direction:column;height:100vh;background:var(--surface);border-right:1px solid var(--line)}</style>
<main><div class="library-scroll"></div></main><script src="/app.js"></script>`;
const server=createServer((q,r)=>{
 const url=new URL(q.url,'http://x');
 if(url.pathname==='/')return r.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html);
 // The same page as a finger gets it.
 if(url.pathname==='/touch')return r.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(html.replaceAll(/\(pointer:\s*coarse\)/g,'(min-width:0)'));
 if(url.pathname==='/app.js')return r.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'}).end(js);
 if(url.pathname==='/t.webm'&&existsSync(film)){
  const size=statSync(film).size,m=/bytes=(\d+)-(\d*)/.exec(q.headers.range??''),a=m?+m[1]:0,z=m&&m[2]?Math.min(+m[2],size-1):size-1;
  r.writeHead(m?206:200,{'Content-Type':'video/webm','Accept-Ranges':'bytes','Content-Length':z-a+1,...(m?{'Content-Range':`bytes ${a}-${z}/${size}`}:{})});
  return createReadStream(film,{start:a,end:z}).pipe(r);
 }
 r.writeHead(404).end();
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const origin='http://127.0.0.1:'+server.address().port,browser=await openBrowser();
const wait=ms=>new Promise(r=>setTimeout(r,ms));
try{
 const page=await browser.page({url:origin+'/',width:900,height:680}),run=page.evaluate,save=async(name,width)=>{
  writeFileSync(path.join(out,name),await page.shot({clip:{x:0,y:0,width,height:680,scale:1}}));return path.join(out,name)};
 await page.until('typeof window.mount==="function"');
 await run(`window.seed('p',${JSON.stringify(board.segments.map(({clip_id,source})=>({clip_id,source})))},${JSON.stringify(frames)})`);
 const mount=async more=>{await run(`window.mount(${JSON.stringify({sheet,...more})})`);await page.until(`document.querySelectorAll('.cb-list>li').length===${board.segments.length}`,5000);await wait(350)};
 const measure=`(()=>{const sc=document.querySelector('.library-scroll'),b=sc.querySelector('.cut-board'),rows=[...b.querySelectorAll('.cb-list>li')],top=b.getBoundingClientRect().top;
  const wide=[...b.querySelectorAll('*')].filter(e=>e.getBoundingClientRect().right>sc.getBoundingClientRect().right+0.5).length;
  return {rows:rows.length,rail:b.querySelectorAll('.cb-rail button').length,railVisible:[...b.querySelectorAll('.cb-rail button')].every(e=>e.getBoundingClientRect().width>=1.5),
   overflowX:sc.scrollWidth>sc.clientWidth,past_edge:wide,summary_px:Math.round(rows[0].getBoundingClientRect().top-top),rows_in_first_screen:rows.filter(r=>r.getBoundingClientRect().bottom<=680).length,
   pictures:[...b.querySelectorAll('.cb-thumb img')].filter(i=>i.complete&&i.naturalWidth>0).length,asked:b.querySelectorAll('.cb-thumb:not([data-thumb=idle])').length,
   at_px:parseFloat(getComputedStyle(b.querySelector('.cb-at')).fontSize),src_px:parseFloat(getComputedStyle(b.querySelector('.cb-src')).fontSize)}})()`;
 const scrollTo=sel=>run(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({block:'end'})`);
 report.widths={};report.captures=[];
 for(const width of [280,350,700]){
  await mount({width});
  const first=await run(measure);
  report.captures.push(await save(width+'-top.png',width));
  // Only rows near the view have asked for a picture so far.
  await run(`document.querySelector('.library-scroll').scrollTop=1e6`);await wait(500);
  const end=await run(measure);
  report.captures.push(await save(width+'-ending-reuse.png',width));
  await run(`document.querySelector('.library-scroll').scrollTop=0;document.querySelector('.cb-filters button').click()`);await wait(300);
  const unlinked=await run(`document.querySelectorAll('.cb-list>li').length`);
  report.captures.push(await save(width+'-unlinked.png',width));
  report.widths[width]={...first,asked_at_first:first.asked,asked_after_scroll:end.asked,pictures_after_scroll:end.pictures,unlinked_rows:unlinked};
  assert.equal(first.rows,board.segments.length);assert.equal(first.rail,board.segments.length);assert.ok(first.railVisible,'every clip is on the rail');
  assert.ok(!first.overflowX&&!first.past_edge&&!end.overflowX&&!end.past_edge,width+'px: nothing runs past the panel');
  assert.equal(unlinked,board.totals.unlinked.clips);
  assert.ok(first.summary_px<=120,width+'px: the list starts within 120px, got '+first.summary_px);
  assert.ok(first.at_px>first.src_px,'the place in the cut is larger than the original\'s time');
 }
 // ---- every row goes to its own place in the cut
 await mount({width:350});
 await run(`window.sought.length=0;document.querySelectorAll('.cb-row').forEach(b=>b.click())`);
 const sought=await run('window.sought');
 assert.deepEqual(sought.map(d=>[d.clip_id,d.at_ms]),board.segments.map(s=>[s.clip_id,s.out_ms]));
 report.moves={rows:sought.length,unlinked_moved:board.segments.filter(s=>s.state==='unlinked').length,last:sought.at(-1)};
 // ---- the same with the keyboard: the rail, then the list, each to the last clip
 await mount({width:350});
 const last=board.segments.at(-1),focused=`(()=>{const a=document.activeElement;return {rail:a.dataset.rail,row:a.closest('li')?.dataset.clip,cls:a.className}})()`;
 await run(`window.sought.length=0;document.querySelector('.library-scroll').scrollTop=0;document.querySelector('.cb-rail button[tabindex="0"]').focus()`);
 await page.key('ArrowRight');await wait(120);const one=await run(focused);
 await page.key('End');await wait(200);const atEnd=await run(focused);
 await page.key('Enter');await wait(200);
 const byRail=(await run('window.sought')).at(-1);
 report.captures.push(await save('350-keyboard-rail-end.png',350));
 await run(`window.sought.length=0;document.querySelector('.library-scroll').scrollTop=0;document.querySelector('.cb-row').focus()`);
 await page.key('ArrowDown');await wait(120);const second=await run(focused);
 await page.key('End');await wait(200);const lastRow=await run(focused);
 await page.key('Enter');await wait(200);
 const byList=(await run('window.sought')).at(-1);
 report.captures.push(await save('350-keyboard-list-end.png',350));
 report.keyboard={rail:{after_right:one.rail,after_end:atEnd.rail,enter:byRail},list:{after_down:second.row,after_end:lastRow.row,enter:byList}};
 assert.equal(one.rail,'1');assert.equal(atEnd.rail,String(board.segments.length-1));assert.deepEqual([byRail.clip_id,byRail.at_ms],[last.clip_id,last.out_ms]);
 assert.equal(second.row,board.segments[1].clip_id);assert.equal(lastRow.row,last.clip_id);assert.deepEqual([byList.clip_id,byList.at_ms],[last.clip_id,last.out_ms]);
 // The link on footage shown again leads to where it was first shown, also by keyboard.
 const again=board.segments.find(s=>s.reuse_of);
 if(again){
  await run(`window.sought.length=0;document.querySelector('li[data-clip=${JSON.stringify(again.clip_id)}] .cb-links button').focus()`);
  await page.key('Enter');await wait(150);
  const back=(await run('window.sought')).at(-1);
  assert.deepEqual([back.clip_id,back.at_ms],[again.reuse_of[0].clip_id,again.reuse_of[0].out_ms]);
  report.keyboard.reuse={from_ms:again.out_ms,first_shown:back};
 }
 // ---- the part that stays: a row gone to is below it, a drag over slivers names and reaches one, stepping follows the filter
 const spot=`document.querySelector('.cb-spot').textContent`,clear=`(()=>{const n=document.querySelector('.cb-nav').getBoundingClientRect(),s=document.querySelector('.library-scroll').getBoundingClientRect(),r=document.querySelector('.cb-list>li[aria-current]')?.getBoundingClientRect();return {nav_top:n.top-s.top,nav_px:Math.round(n.height),row_below_nav:!!r&&r.top>=n.bottom-1&&r.bottom<=s.bottom+1}})()`;
 await mount({width:350});
 const dark=Math.min(37,board.segments.length-1);
 // Up from the end, so that the row comes in from above, where it could be covered.
 await run(`document.querySelector('.library-scroll').scrollTop=1e6`);await wait(150);
 await run(`document.querySelectorAll('.cb-row')[${Math.min(20,dark)}].click()`);await wait(200);
 report.sticky=await run(clear);assert.ok(report.sticky.row_below_nav&&Math.abs(report.sticky.nav_top)<=1,'a row gone to is not covered: '+JSON.stringify(report.sticky));
 await run(`document.querySelectorAll('.cb-row')[${dark}].click()`);await wait(200);
 report.captures.push(await save('350-dark-run.png',350));
 const mid=await run(`[...document.querySelectorAll('.cb-rail button')].map(b=>{const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width}})`);
 const thin=mid.reduce((a,b,i)=>b.w<mid[a].w?i:a,0);
 const from=mid[thin>1?thin-2:0];
 await run('window.sought.length=0');
 await page.mouse('mousePressed',from.x,from.y);await page.mouse('mouseMoved',mid[thin].x,mid[thin].y,true);await wait(120);
 const named=await run(spot);report.captures.push(await save('350-rail-drag.png',350));
 await page.mouse('mouseReleased',mid[thin].x,mid[thin].y);await wait(200);
 const dragged=await run('window.sought');
 report.drag={bar_px:Math.round(mid[thin].w*10)/10,named,went:dragged};
 assert.deepEqual(dragged.map(d=>[d.clip_id,d.at_ms]),[[board.segments[thin].clip_id,board.segments[thin].out_ms]]);assert.ok(named.startsWith(String(thin+1)));
 const loose=board.segments.filter(s=>s.state==='unlinked');
 if(loose.length>1){
  await mount({width:350});await run(`document.querySelector('.cb-filters button').click()`);await wait(100);
  await run(`document.querySelector('.cb-row').click();window.sought.length=0`);await wait(50);
  for(let i=1;i<loose.length;i++){await run(`document.querySelectorAll('.cb-step')[1].click()`);await wait(20)}
  assert.deepEqual((await run('window.sought')).map(d=>d.clip_id),loose.slice(1).map(s=>s.clip_id),'stepping visits every unlinked clip and no other');
  report.stepped_unlinked=loose.length;
 }
 // ---- focus that can be seen, in both themes
 const lum=c=>{const unit=c.startsWith('color(')?1:255,[r,g,b]=c.replace(/^color\(srgb/,'').match(/[\d.]+/g).slice(0,3).map(v=>{v/=unit;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4});return .2126*r+.7152*g+.0722*b};
 const ratio=(a,b)=>{const [x,y]=[lum(a),lum(b)].sort((p,q)=>q-p);return Math.round((x+.05)/(y+.05)*100)/100};
 report.focus={};
 for(const theme of ['light','dark']){
  await mount({width:350,theme});
  await run(`document.querySelector('.cb-row').focus()`);await page.key('ArrowDown');await wait(150);
  const c=await run(`(()=>{const a=document.activeElement,s=getComputedStyle(a),flat=v=>{const d=document.createElement('i');d.style.color=v;document.body.append(d);const c=getComputedStyle(d).color;d.remove();return c};
   const root=getComputedStyle(document.documentElement);return {visible:a.matches(':focus-visible'),outline:s.outlineColor,width:s.outlineWidth,style:s.outlineStyle,surface:flat(root.getPropertyValue('--surface')),soft:flat(getComputedStyle(a.querySelector('.cb-src')).color),ink:flat(root.getPropertyValue('--ink'))}})()`);
  report.focus[theme]={focus_visible:c.visible,outline:c.width+' '+c.style,outline_vs_surface:ratio(c.outline,c.surface),text_vs_surface:ratio(c.ink,c.surface),source_time_vs_surface:ratio(c.soft,c.surface)};
  assert.ok(c.visible&&ratio(c.outline,c.surface)>=3,'the focus ring stands out');assert.ok(ratio(c.soft,c.surface)>=4.5,'the small text is readable');
  report.captures.push(await save('350-focus-'+theme+'.png',350));
 }
 await mount({width:350});
 await run(`document.querySelector('.cb-checks').open=true`);await wait(200);report.captures.push(await save('350-review-notes.png',350));
 await mount({width:350,locale:'en'});report.captures.push(await save('350-english.png',350));
 // ---- long Korean and a file the page can really read, and one it cannot
 const long='손전등이닿지않는복도끝에서무슨일이벌어지는지끝까지지켜보는아주긴장면이름입니다 그리고 띄어쓰기가 있는 긴 설명이 이어집니다',B='uploads/t.webm';
 const hard={starting_point:'footage',ending:{note:'x',beat:'b2'},beats:[{id:'b1',state:'observed',situation:long+' '+long,role:'reaction',source:{source_id:B,start_ms:0,end_ms:4000,evidence:'asr'}},{id:'b2',state:'observed',situation:long,source:{source_id:B,start_ms:1000,end_ms:3000,evidence:'frame'}}]};
 const hardCut={revision:1,data:{clips:[{id:'c1',name:long,path:B,startMs:0,durationMs:4000,cues:[]},{id:'c2',name:long,path:'uploads/none.mp4',startMs:0,durationMs:3_725_000,cues:[]},{id:'c3',path:B,startMs:6000,durationMs:3000,cues:[]},{id:'c4',name:long,path:B,startMs:1000,durationMs:2000,cues:[]}]}};
 const hb=sheetBoard(hard,hardCut),files=existsSync(film)?[{path:B,name:'t.webm',kind:'video',size:1,updatedAt:'2026-01-01T00:00:00Z',url:'/t.webm'}]:[];
 report.long_text={};
 for(const width of [280,350,700]){
  await run(`window.mount(${JSON.stringify({sheet:{revision:1,design:hard,link:[],not_in_cut:[],board:hb},files,width,id:'q'})})`);
  await page.until(`document.querySelectorAll('.cb-list>li').length===4`,5000);
  if(files.length)await page.until(`document.querySelectorAll('.cb-thumb[data-thumb=ready] img').length===3&&!!document.querySelector('.cb-thumb[data-thumb=failed]')`,20000).catch(()=>{});
  const m=await run(measure),t=await run(`[...document.querySelectorAll('.cb-thumb')].map(e=>e.dataset.thumb+(e.querySelector('img')?.src.startsWith('data:image/jpeg')?':jpeg':''))`);
  report.long_text[width]={overflowX:m.overflowX,past_edge:m.past_edge,summary_px:m.summary_px,thumbs:t};
  assert.ok(!m.overflowX&&!m.past_edge,width+'px: long text stays inside');
  if(files.length)assert.deepEqual(t,['ready:jpeg','failed','ready:jpeg','ready:jpeg']);
  report.captures.push(await save(width+'-long-korean.png',width));
  // Gone to, a long name is all there, and still inside the panel.
  await run(`document.querySelectorAll('.cb-row')[1].click()`);await wait(150);
  const full=await run(`(()=>{const e=document.querySelector('.cb-list>li[aria-current] .cb-title');return {shown:e.scrollHeight<=e.clientHeight+1,text:e.textContent}})()`),after=await run(measure);
  assert.ok(full.shown&&full.text.startsWith(long)&&!after.overflowX&&!after.past_edge,width+'px: the whole name shows');
  report.captures.push(await save(width+'-long-korean-full.png',width));
 }
 // ---- the same clip ids after a trim and after other footage: no picture or failure of the earlier cut stays
 if(files.length){
  const cutOf=(revision,clips)=>({revision:1,design:hard,link:[],not_in_cut:[],board:sheetBoard(hard,{revision,data:{clips:clips.map(([id,p,startMs,durationMs])=>({id,path:p,startMs,durationMs,cues:[]}))}})});
  const pics=`Object.fromEntries([...document.querySelectorAll('.cb-list>li')].map(li=>[li.dataset.clip,li.querySelector('.cb-thumb').dataset.thumb+':'+(li.querySelector('img')?.src.slice(-48)??'')]))`;
  const settled=n=>page.until(`document.querySelectorAll('.cb-thumb[data-thumb=ready],.cb-thumb[data-thumb=failed]').length===${n}`,20000).catch(()=>{});
  await run(`window.mount(${JSON.stringify({sheet:cutOf(1,[['c1',B,0,4000],['c2','uploads/none.mp4',0,3000],['c3',B,6000,3000]]),files,width:350,id:'r'})})`);
  await settled(3);const first=await run(pics);
  await run(`window.show(${JSON.stringify({sheet:cutOf(2,[['c1',B,8000,3000],['c2',B,2000,3000],['c3',B,6000,3000]]),files,id:'r'})})`);
  await wait(300);await settled(3);const second=await run(pics);
  report.changed_cut={first,second};
  assert.ok(first.c1.startsWith('ready:')&&first.c2.startsWith('failed')&&first.c3.startsWith('ready:'),'the first cut: '+JSON.stringify(first));
  assert.ok(second.c1.startsWith('ready:')&&second.c1!==first.c1,'a trimmed clip shows its new frame, got '+second.c1.slice(0,12));
  assert.ok(second.c2.startsWith('ready:'),'a clip given readable footage is no longer failed, got '+second.c2.slice(0,12));
  assert.equal(second.c3,first.c3,'an unchanged clip keeps its picture');
 }
 // ---- a cut of very many clips still fits its rail
 const many=sheetBoard({beats:[]},{revision:1,data:{clips:Array.from({length:150},(_,i)=>({id:'m'+i,path:B,startMs:i*9000,durationMs:i%7?1500:20_000,cues:[]}))}});
 await run(`window.mount(${JSON.stringify({sheet:{revision:1,design:{beats:[]},link:[],not_in_cut:[],board:many},width:280,id:'m'})})`);
 await page.until(`document.querySelectorAll('.cb-list>li').length===150`,5000);
 const packed=await run(measure);assert.ok(!packed.overflowX&&!packed.past_edge,'150 clips fit 280px');report.many={clips:150,overflowX:packed.overflowX};
 const touch=await browser.page({url:origin+'/touch',width:900,height:680});
 await touch.until('typeof window.mount==="function"');
 await touch.evaluate(`window.seed('p',${JSON.stringify(board.segments.map(({clip_id,source})=>({clip_id,source})))},${JSON.stringify(frames)});window.mount(${JSON.stringify({sheet,width:350})})`);
 await touch.until(`document.querySelectorAll('.cb-list>li').length===${board.segments.length}`,5000);await wait(350);
 report.touch=await touch.evaluate(`(()=>({small:[...document.querySelectorAll('.cb-nav button,.cb-checks summary,.cb-links button')].filter(b=>b.getBoundingClientRect().height<44).length,overflowX:document.querySelector('.library-scroll').scrollWidth>350}))()`);
 assert.deepEqual(report.touch,{small:0,overflowX:false});
 writeFileSync(path.join(out,'350-touch.png'),await touch.shot({clip:{x:0,y:0,width:350,height:680,scale:1}}));report.captures.push(path.join(out,'350-touch.png'));
 report.browser_errors=page.errors.filter(e=>!/404|Failed to load resource/.test(e));
 assert.deepEqual(report.browser_errors,[]);
}finally{await browser.close();server.close();rmSync(work,{recursive:true,force:true})}
writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,1));
console.log(JSON.stringify(report,null,1));
