import {it} from 'node:test';
import assert from 'node:assert/strict';
import {scanOriginal} from '../local-source.mjs';
it('checks project media and time before choosing, returns no private file path',async()=>{
 const contentId='local/'+'a'.repeat(64)+'.mp4';
 const a={project_id:'p',mode:'frames',contentId,start_ms:1880000,times_ms:[1884000]};
 const m={status:'ok',linkedSources:[contentId]};
 let called=0;
 const pick=async()=>{called++;return '/private/local.mp4'};
 await assert.rejects(scanOriginal(a,{status:'ok'},pick));
 await assert.rejects(scanOriginal({...a,times_ms:[0]},m,pick));
 await assert.rejects(scanOriginal({...a,mode:'audio',duration_ms:20000},m,pick));
 assert.equal(called,0);
 const out=await scanOriginal(a,m,pick,async(cmd,argv,input)=>{
  assert.ok(argv.includes('--offline'));assert.equal(JSON.parse(input).contentId,contentId);
  return Buffer.from(JSON.stringify({mode:'frames',contentId,frames:[{at:1884000,data:'abc'}]}));
 });
 assert.equal(out.at(-1).type,'image');
 assert.ok(!JSON.stringify(out).includes('/private/'));
});
