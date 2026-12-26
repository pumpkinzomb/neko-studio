import {it} from 'node:test';
import assert from 'node:assert/strict';
import {captionCut,checkFlagged,unheardRanges,unreadPictures} from '../local-captions.mjs';
import {explain,LocalError} from '../local-errors.mjs';
import {run} from '../local-review.mjs';

const A='local/'+'a'.repeat(64)+'.mp4';
const clip=(id,startMs,more={})=>({id,contentId:A,startMs,durationMs:6000,cues:[],...more});
const find=async(p,id)=>id===A?'/private/raw.mp4':null;
const studio=(clips,revision=3)=>{
 const calls=[];
 const call=async(tool,args)=>{
  calls.push({tool,args});
  if(tool==='timeline_read'&&args.captions)return {status:'ok',revision,captions:clips.flatMap(c=>c.cues.flatMap((q,cue_index)=>q.check?[{clip_id:c.id,cue_index,text:q.text,reasons:q.check.reasons,note:q.check.note,atMs:0,sourceMs:c.startMs,sourceEndMs:c.startMs+900}]:[]))};
  if(tool==='timeline_read'&&args.caption_check)return {status:'ok',revision,captionComparison:args.caption_check.lines.map(l=>({...l,result:'text_match'})),settled:{lines:args.caption_check.lines.map(({clip_id,cue_index})=>({clip_id,cue_index,check:null}))}};
  if(tool==='timeline_read')return {status:'ok',revision,clips};
  return {status:'saved',revision:revision+1,caption_pass:{added:1}};
 };
 return {call,calls};
};
const pass=(heard,more={})=>async(cmd,argv,input)=>Buffer.from(JSON.stringify({heard,remaining_ms:0,listened_ms:6000,windows_new:1,slowest_window_s:4,model:'small',screen_text:'read',...more}));

it('listens only to what nobody has heard, in calls that fit, and saves once',async()=>{
 const {call,calls}=studio([clip('done',0,{heard:{from:0,to:6000,speech:[]}}),clip('new',10_000,{rate:2}),clip('half',40_000,{heard:{from:42_000,to:46_000,speech:[]}}),clip('mute',0,{muted:true}),clip('upload',0,{contentId:undefined,mediaId:'m_1'})]);
 let spec;
 const working=await captionCut({project_id:'p',revision:3},{call,find,execute:async(c,a,input,timeout)=>{spec=JSON.parse(input);assert.ok(timeout<180_000);return pass([],{remaining_ms:48_000,listened_ms:24_000,slowest_window_s:30})()}});
 assert.deepEqual(spec.sources[0].ranges,[{clip_id:'new',from_ms:10_000,to_ms:22_000},{clip_id:'half',from_ms:40_000,to_ms:42_000}]);
 assert.equal(working.status,'working');
 assert.deepEqual([working.progress.share,working.about_seconds_left,working.next],[.33,60,{tool:'local_captions',arguments:{project_id:'p',revision:3}}]);
 assert.deepEqual(working.not_on_this_mac.clip_ids,['upload']);
 assert.ok(!calls.some(c=>c.tool==='timeline_edit'));
 const heard=[{clip_id:'new',from_ms:10_000,to_ms:22_000,words:[],speech:[]}];
 const saved=await captionCut({project_id:'p',revision:3},{call,find,execute:pass(heard)});
 assert.equal(saved.status,'saved');
 assert.deepEqual(calls.filter(c=>c.tool==='timeline_edit').map(c=>c.args),[{project_id:'p',revision:3,operation:'caption_pass',heard:[{...heard[0],source_id:A}]}]);
 assert.ok(!JSON.stringify([working,saved,calls]).includes('/private/'));
 assert.equal((await captionCut({project_id:'p',revision:3,clip_ids:['done']},{call,find,execute:async()=>assert.fail()})).status,'unchanged');
 assert.deepEqual(unheardRanges(clip('x',0,{heard:{from:50,to:5950,speech:[]}})),[]);
});
it('goes on in smaller windows after a call that took too long, and only then calls it a timeout',async()=>{
 const {call}=studio([clip('a',0)]),killed=async()=>{throw Object.assign(Error('Command failed: uv /private/raw.mp4'),{killed:true,signal:'SIGTERM'})};
 assert.equal((await captionCut({project_id:'busy',revision:3},{call,find,execute:killed})).status,'working');
 let size;
 await captionCut({project_id:'busy',revision:3},{call,find,execute:async(c,a,input)=>{size=JSON.parse(input).window_ms;return pass([])()}});
 assert.equal(size,8000);
 await assert.rejects(captionCut({project_id:'busy',revision:3},{call,find,execute:killed}),e=>explain(e).category==='timeout');
 await assert.rejects(captionCut({project_id:'busy',revision:4},{call,find}),e=>/at revision 3/.test(explain(e).detail));
});
it('goes on while somebody edits, and tells Studio which cut it was asked to listen to',async()=>{
 // Asked at r1; meanwhile c2 went out of the cut, c1 starts later and c3 is new.
 const {call,calls}=studio([clip('c1',2000),clip('c3',50_000)]),args={project_id:'p',revision:1,clip_ids:['c1','c2']};
 let spec;
 const heard=[{clip_id:'c1',from_ms:2000,to_ms:8000,words:[],speech:[]}];
 const saved=await captionCut(args,{call,find,execute:async(c,a,input)=>{spec=JSON.parse(input);return pass(heard)()}});
 assert.deepEqual(spec.sources[0].ranges,[{clip_id:'c1',from_ms:2000,to_ms:8000}]);
 assert.deepEqual(calls.at(-1).args,{project_id:'p',revision:1,operation:'caption_pass',clip_ids:['c1','c2'],heard:[{...heard[0],source_id:A}]});
 assert.equal(saved.status,'saved');
 await assert.rejects(captionCut({...args,revision:3},{call,find}),e=>/c2 is not in this revision/.test(explain(e).detail));
});
it('comes back for pictures nobody could read, and for nothing else',async()=>{
 const cue=(startMs,endMs)=>({text:'x',startMs,endMs}),heard={from:0,to:6000,speech:[[0,900]],screen:'unread'};
 const {call,calls}=studio([clip('read',0,{heard:{from:0,to:6000,speech:[]}}),clip('unread',0,{heard,cues:[cue(0,1000),cue(1200,2000),cue(4000,5000)]})]);
 const said=()=>calls.filter(c=>c.tool==='timeline_edit');
 let spec;
 const see=(screen_text,out)=>async(c,a,input)=>{spec=JSON.parse(input);return pass(out,{screen_text,windows_new:0,listened_ms:0})()};
 const go=execute=>captionCut({project_id:'p',revision:3},{call,find,execute}),entry={clip_id:'unread',from_ms:0,to_ms:6000,words:[]};
 // Slow, but getting somewhere: the same call again.
 const working=await go(see('later',[entry]));
 assert.deepEqual([working.status,working.next.tool],['working','local_captions']);
 assert.deepEqual(spec.sources.map(s=>[s.ranges,s.screen]),[[[],[{clip_id:'unread',from_ms:0,to_ms:6000,times_ms:[500,4500]}]]]);
 // Not today: nothing is saved, and the clip keeps waiting.
 const none=await go(see('unavailable',[entry]));
 assert.equal(none.status,'unchanged');assert.match(none.screen_text_note,/calle?d again/);assert.equal(said().length,0);
 const found={...entry,screen_text:[]};
 assert.equal((await go(see('read',[found]))).status,'saved');
 assert.deepEqual(said()[0].args.heard,[{...found,source_id:A}]);
 assert.equal(unreadPictures(clip('x',0,{heard:{from:0,to:6000,speech:[]}})),null);
});
it('listens to the marked captions again and hands back the edit that settles them',async()=>{
 const cue=(text,check)=>({text,startMs:0,endMs:900,...(check?{check}:{})}),low={reasons:['low_confidence']};
 const {call}=studio([clip('a',0,{cues:[cue('sure'),cue('one',low)]}),clip('b',9000,{cues:[cue('two',low),cue('three',{...low,note:'wind'})]})]);
 let spec;
 const out=await checkFlagged({project_id:'p',revision:3,mode:'dialogue',flagged:true},{call,find,execute:async(c,a,input)=>{spec=JSON.parse(input);return Buffer.from(JSON.stringify({model:'turbo',lines:spec.sources[0].cues.map(({clip_id,cue_index,text})=>({clip_id,cue_index,heard:text,confidence:.9}))}))}});
 assert.deepEqual(spec.sources[0].cues.map(q=>[q.clip_id,q.cue_index]),[['a',1],['b',0]]);
 assert.deepEqual([out.checked,out.left,out.model],[2,0,'turbo']);
 assert.deepEqual(out.next.arguments.lines,[{clip_id:'a',cue_index:1,check:null},{clip_id:'b',cue_index:0,check:null}]);
});
it('says what is missing or wrong without ever naming a file of this Mac',async()=>{
 const of=(error,...more)=>{const {category,detail}=explain(Object.assign(Error('Command failed: uv run /Users/someone/private film.mp4'),error,...more));assert.ok(!/Users|private/.test(detail),detail);return [category,detail]};
 const err=stderr=>({stderr:Buffer.from(stderr+'\n/Users/someone/private film.mp4: x')}),said=error=>({stdout:Buffer.from(JSON.stringify({error}))});
 assert.match(of({code:'ENOENT',syscall:'spawn uv',path:'uv'}).join(),/^missing_dependency,uv/);
 assert.match(of(err("FileNotFoundError: [Errno 2] No such file or directory: 'ffmpeg'")).join(),/^missing_dependency,FFmpeg/);
 assert.match(of(err("ModuleNotFoundError: No module named 'faster_whisper'")).join(),/^missing_dependency.*faster-whisper/);
 assert.match(of(err('LocalEntryNotFoundError: Cannot find an appropriate cached snapshot folder')).join(),/^missing_dependency,The speech model/);
 assert.match(of(err('Because numpy was not found in the cache and network connectivity is disabled')).join(),/^missing_dependency.*numpy/);
 assert.equal(of({killed:true,signal:'SIGTERM'})[0],'timeout');
 assert.equal(of(said('Selected original does not match'))[0],'file_changed');
 assert.match(of(said('Too many steps')).join(),/^invalid_argument,step_ms/);
 assert.equal(of(said('Picture not decoded'))[0],'decode_error');
 assert.equal(of(err('execution error: User canceled. (-128)'))[0],'cancelled');
 assert.equal(of({code:'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'})[0],'output_too_large');
 assert.equal(of({code:'ENOENT',syscall:'open'})[0],'not_found');
 assert.equal(of({})[0],'unknown');
 // A real program that is not there, through the same runner the tools use.
 await assert.rejects(run('neko-no-such-program',[],''),e=>explain(e).category==='missing_dependency');
 await assert.rejects(run('sh',['-c','echo \'{"error":"Speech needs a window of 60 seconds or less"}\'; exit 2'],''),e=>/60000 ms/.test(explain(e).detail));
 assert.ok(explain(new LocalError('x','y')).detail==='y');
});
