import {it} from 'node:test';
import assert from 'node:assert/strict';
import {matchReference,scanOriginal,situationWindows} from '../local-source.mjs';
it('presents quiet visual turns alongside audio changes without ASR or earlier edits',async()=>{
 const contentId='local/'+'b'.repeat(64)+'.mp4';
 const summary={contentId,mode:'survey',startMs:300000,endMs:320000,durationMs:320000,reviewed:false,
   buckets:[{startMs:300000,rmsDb:-55,change:12,changeMs:300500},
            {startMs:305000,rmsDb:-51,change:3,changeMs:305500},
            {startMs:310000,rmsDb:-14,change:52,changeMs:310500},
            {startMs:315000,rmsDb:-46}]};
 const [part]=await scanOriginal({project_id:'p',contentId,mode:'survey',start_ms:300000},
   {status:'ok',linkedSources:[contentId]},async()=>'/private/file',async()=>Buffer.from(JSON.stringify(summary)));
 const result=JSON.parse(part.text);
 assert.deepEqual(result.situationWindows.map(w=>w.reason),['quiet_visual_change','sound_rise']);
 assert.equal(result.situationWindows[0].startMs,292500);
 assert.equal(result.reviewed,false);
 assert.deepEqual(situationWindows({buckets:[{rmsDb:null},{rmsDb:-15}]}),[]);
 assert.equal(situationWindows({endMs:6000,buckets:[{change:10,changeMs:5000}]})[0].endMs,6000);
});
it('retains low-signal context without claiming a detected event',()=>{
 const probes=situationWindows({startMs:100000,endMs:190000,buckets:[{change:0,rmsDb:-60}]});
 assert.deepEqual(probes.map(p=>p.atMs),[130000,160000]);
 assert.ok(probes.every(p=>p.reason==='context_sample'&&!p.verified));
});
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
it('asks only for the packages a mode uses, so a missing recogniser stops speech alone',async()=>{
 const contentId='local/'+'d'.repeat(64)+'.mp4',m={status:'ok',linkedSources:[contentId]},packages={};
 for(const mode of ['survey','speech','frames','audio'])await scanOriginal({project_id:'p',contentId,mode,...(mode==='frames'?{times_ms:[0]}:{})},m,async()=>'/private/film.mp4',
  async(cmd,argv,input)=>{
   packages[mode]=argv.filter((a,i)=>argv[i-1]==='--with');
   assert.equal(JSON.parse(input).cache!==undefined,mode==='survey');
   return Buffer.from(JSON.stringify({contentId,mode}));
  });
 assert.deepEqual(packages,{survey:['faster-whisper'],speech:['faster-whisper'],frames:[],audio:[]});
});
it('returns frames and sound of one original together, caches per project and never sends a path',async()=>{
 const contentId='local/'+'c'.repeat(64)+'.mov',m={status:'ok',linkedSources:[contentId]};
 const a={project_id:'p',mode:'evidence',contentId,start_ms:60000,duration_ms:6000,step_ms:100,frames:2};
 const seen=[];
 const execute=async(cmd,argv,input)=>{
  const spec=JSON.parse(input);seen.push({argv,spec});
  return Buffer.from(JSON.stringify({key:spec.key,moments:[{start_ms:60000}],speech:{status:'not_requested'},events:[{at:1}],planned_ms:[1],frames:[{at:61000,data:'abc'}]}));
 };
 const out=await scanOriginal(a,m,async()=>'/private/film.mov',execute);
 assert.ok(!/planned_ms|"events"/.test(out[0].text));
 assert.deepEqual(out.map(x=>x.type),['text','text','image']);
 assert.ok(!JSON.stringify(out).includes('/private/'));
 assert.equal(JSON.parse(out[0].text).reviewed,false);
 assert.ok(seen[0].argv.includes('--content')&&seen[0].argv.includes('--offline')&&!seen[0].argv.includes('faster-whisper'));
 assert.equal(seen[0].spec.step_ms,100);
 await scanOriginal({...a,project_id:'q',speech:true},m,async()=>'/private/film.mov',execute);
 assert.ok(seen[1].argv.includes('faster-whisper'));
 assert.notEqual(seen[0].spec.cache,seen[1].spec.cache);
 await scanOriginal({...a,start_ms:0,duration_ms:3600000},m,async()=>'/private/film.mov',execute);
 assert.equal(seen[2].spec.duration_ms,3600000);
 for(const wrong of [{duration_ms:3600001},{mode:'survey'},{frames:undefined,times_ms:[70000]}])
  await assert.rejects(scanOriginal({...a,...wrong},m,async()=>'/private/film.mov',execute));
 await assert.rejects(scanOriginal(a,m,async()=>'/x',async()=>Buffer.from(JSON.stringify({error:'Selected original does not match'}))));
});
it('matches a reference edit against the registered original only, without names or paths',async()=>{
 const contentId='local/'+'d'.repeat(64)+'.mp4',m={status:'ok',linkedSources:[contentId]},a={project_id:'p',contentId};
 const picks=['/private/raw.mp4','/private/official cut.mp4'];
 const [part]=await matchReference(a,m,async()=>picks.shift(),async(cmd,argv,input)=>{
  assert.ok(argv.includes('--offline')&&argv.includes('numpy'));
  assert.equal(JSON.parse(input).content,contentId);
  return Buffer.from(JSON.stringify({content:contentId,shots:[{start_ms:0,end_ms:900,unplaced:'too_short'}]}));
 });
 assert.ok(!/private|official/.test(part.text));
 assert.equal(JSON.parse(part.text).use,'evaluation_only');
 let asked=0;
 await assert.rejects(matchReference(a,{status:'ok'},async()=>{asked++}));
 assert.equal(asked,0);
 await assert.rejects(matchReference(a,m,async()=>'/x',async()=>Buffer.from(JSON.stringify({error:'Selected original does not match'}))));
});
it('surveys without a voice detector when this Mac has none, and says what each quiet signal can tell',async()=>{
 const contentId='local/'+'e'.repeat(64)+'.mp4',m={status:'ok',linkedSources:[contentId]},packages=[];
 const summary={contentId,mode:'survey',startMs:0,endMs:120000,durationMs:120000,buckets:[],voicePauses:[{atMs:40000,endMs:70000,lengthMs:30000}],voiceStops:[{atMs:90000,silentMs:4000}],regionChanges:[{kind:'face_change',atMs:20000,change:30}]};
 const [part]=await scanOriginal({project_id:'p',contentId,mode:'survey'},m,async()=>'/private/film.mp4',async(cmd,argv)=>{
  packages.push(argv.filter((x,i)=>argv[i-1]==='--with').join());
  if(packages.length===1)throw Object.assign(Error('Command failed /private/film.mp4'),{stderr:Buffer.from('Because faster-whisper was not found in the cache')});
  return Buffer.from(JSON.stringify(summary));
 });
 assert.deepEqual(packages,['faster-whisper','numpy']);
 const out=JSON.parse(part.text),of=reason=>out.situationWindows.find(w=>w.reason===reason);
 assert.deepEqual(['voice_pause','voice_stop','face_change'].map(k=>of(k)?.atMs),[40000,90000,20000]);
 assert.equal(of('voice_pause').endMs,73000); // what breaks the silence is part of the window
 assert.match(out.reading.voice_stop,/muted microphone/);
});
it('takes exact times over a count of frames, and names the argument that is wrong',async()=>{
 const contentId='local/'+'f'.repeat(64)+'.mp4',m={status:'ok',linkedSources:[contentId]};
 const times_ms=Array.from({length:12},(_,i)=>i*10000);
 // The call that used to fail without a reason.
 let spec;
 await scanOriginal({project_id:'p',contentId,mode:'evidence',frames:12,step_ms:10000,start_ms:0,duration_ms:120000,times_ms},m,async()=>'/x',async(c,a,input)=>{spec=JSON.parse(input);return Buffer.from(JSON.stringify({key:contentId,frames:[]}))});
 assert.deepEqual(spec.times_ms,times_ms);assert.equal(spec.frames,undefined);
 const say=(more,why)=>assert.rejects(scanOriginal({project_id:'p',contentId,mode:'evidence',...more},m,async()=>'/x'),e=>e.category==='invalid_argument'&&why.test(e.detail));
 await say({start_ms:5000,duration_ms:1000,times_ms:[9000]},/times_ms: 9000 is outside the window 5000 to 6000/);
 await say({mode:'survey',frames:3},/frames belongs to mode evidence, not survey/);
 await say({speech:true,duration_ms:90000},/up to 60000 ms/);
 await say({contentId:'local/'+'0'.repeat(64)+'.mp4'},/not linked to this project/);
 await say({mode:'frames'},/needs times_ms/);
});
