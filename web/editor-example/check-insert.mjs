// Run from web: node editor-example/check-insert.mjs. No visible window or project access.
import {build} from 'esbuild';
import {openBrowser} from './browser.mjs';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';

const clip=execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=c=green:s=96x54:r=30:d=3','-c:v','libvpx','-f','webm','-']);
const app=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {InsertPreview} from './src/VideoInserts';
const root=createRoot(document.querySelector('main'));
window.delays=[];
const src='data:video/webm;base64,${clip.toString('base64')}';
window.seek=(time,playing=false,url=src,total=2000)=>flushSync(()=>root.render(
 <InsertPreview item={{at:1000,duration:1000,path:'clip.webm',sourceMs:500,x:0,y:0,size:100,opacity:100,lane:7}} time={time} total={total} src={url} playing={playing} track={{type:'visual',name:'Test'}} onLate={t=>delays.push(t)}/>));
`},jsx:'automatic',bundle:true,write:false,loader:{'.css':'empty'},define:{'process.env.NODE_ENV':'"production"'}});
const browser=await openBrowser();
try{
 const page=await browser.page({url:'data:text/html,<main></main>',width:400,height:240});
 await page.until("!!document.querySelector('main')");
 const run=page.evaluate;
 await run(app.outputFiles[0].text);
 await run("seek(800);window.warm=document.querySelector('video');true");
 await page.until("warm.readyState>=2&&!warm.seeking&&Math.abs(warm.currentTime-.5)<.02");
 assert.equal(await run("warm.paused&&warm.offsetWidth===0"),true);
 assert.equal(await run("seek(1000,true);warm===document.querySelector('video')&&warm.offsetWidth>0"),true);
 await page.until('warm.currentTime>.58');
 await run('seek(2000);true');
 await page.until('warm.isConnected&&warm.paused&&!warm.seeking&&Math.abs(warm.currentTime-1.499)<.02');
 assert.equal(await run('seek(2000,false,undefined,3000);!warm.isConnected'),true);
 assert.deepEqual(await run('delays'),[]);
 await run("seek(1000,true,'data:video/webm;base64,AAAA');true");
 await page.until('delays.includes(1000)');
 assert.equal(await run("getComputedStyle(document.querySelector('.stage-item')).backgroundColor"),'rgb(16, 17, 19)');
 assert.deepEqual(page.errors,[]);
 console.log('PASS preload, playback, end hold, interior exit, unavailable layer warning');
}finally{await browser.close()}
