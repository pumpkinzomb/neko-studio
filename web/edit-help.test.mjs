// Captions for the whole cut, kept alternatives, the shared work state and the small things that make
// editing over MCP go smoothly. Everything runs through the tools any MCP client has.
import {afterEach,expect,it} from 'vitest';
import {mkdir,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createLocalStores} from './local-stores.mjs';
import {createProjectTools,TOOL_DEFINITIONS} from './project-tools.mjs';
import {BLIND_CLOSED,BLIND_TOOLS} from './blind-mode.mjs';
import {editFacts,factLine,jobFacts,lessonFacts,opposite} from './edit-facts.mjs';
import {createStudioTools} from './studio-tools.mjs';
import {applyCaptionPass} from './caption-pass.mjs';
import {readableMs,shownClip} from './caption-state.mjs';
import {arrangeTimeline,captionAudit,checkTimeline,parseSubtitles} from './timeline.mjs';
import {originIssue,originOf} from './render-origin.mjs';
import {editDigest} from './edit-review.mjs';
import {intentState,reviewCoverage,workState} from './work-state.mjs';
import {makeJob} from './src/manualModel.ts';
import {strategy,streamerReview,composeSkills} from './production-director.mjs';

const A='local/'+'a'.repeat(64)+'.mp4',B='local/'+'b'.repeat(64)+'.mp4';
const clip=(id,startMs,durationMs=6000,more={})=>({id,contentId:A,startMs,durationMs,cues:[],...more});
const w=(start_ms,end_ms,text,confidence=.95,more={})=>({start_ms,end_ms,text,confidence,...more});
const open=[];
afterEach(async()=>{for(const done of open.splice(0))await done()});
async function studio({services={},linked=[A]}={}){
 const home=await mkdtemp(path.join(tmpdir(),'edit-help-')),local=createLocalStores(home);
 await mkdir(path.join(home,'.working_dir','p1','exports'),{recursive:true});
 const stores={...local,edits:local.edits,conversations:local.conversations,sources:{list:()=>linked,register:()=>false}};
 open.push(async()=>{local.close();await rm(home,{recursive:true,force:true})});
 const readProjects=async()=>({sessions:[{sessionId:'p1',projectName:'Night stream'}]});
 const call=(tool,args={})=>createProjectTools({home,stores,readProjects,services}).call(tool,{project_id:'p1',...args},{source:'mcp',author:'Any client'});
 return {home,stores,call};
}
const cut=(...clips)=>({heading:'',clips});
const heard=(clip_id,from_ms,to_ms,words,more={})=>({clip_id,from_ms,to_ms,words,speech:words.map(({start_ms,end_ms})=>({start_ms,end_ms})),...more});

// ---------------------------------------------------------------- captions

it('captions every clip of a saved cut and marks what it is unsure of',async()=>{
 const {call}=await studio();
 await call('timeline_import',{revision:0,timeline:cut(clip('one',10_000),clip('two',40_000,6000,{rate:2}),clip('three',90_000,6000,{cues:[{text:'원래 있던 자막',startMs:0,endMs:2000}]}),clip('mute',0,3000,{muted:true}))});
 const listened=[
  heard('one',10_000,16_000,[w(10_500,11_200,' 문'),w(11_200,12_000,' 뒤에'),w(12_000,12_900,' 있다.'),w(14_000,14_900,' 몰라',.35)]),
  heard('two',40_000,52_000,[w(41_000,43_000,' 도망쳐',.9,{reasons:['overlapping_sound']}),w(47_000,49_000,' help me',.9)],{languages:[{start_ms:40_000,end_ms:46_000,language:'ko',probability:.9},{start_ms:46_000,end_ms:52_000,language:'en',probability:.9}]}),
  heard('three',90_000,96_000,[w(90_200,91_800,' 원래 있던 자막'),w(93_000,94_500,' 57명이나',.7)])];
 const saved=await call('timeline_edit',{revision:1,operation:'caption_pass',heard:listened});
 expect(saved,saved.reason).toMatchObject({status:'saved',revision:2,caption_pass:{kept:1,language:'ko',facts:{clips_with_sound:3,clips_listened:3,speech_without_caption:0}}});
 const {clips}=await call('timeline_read',{detail:'full'});
 const by=Object.fromEntries(clips.map(c=>[c.id,c.cues]));
 expect(by.one.map(q=>[q.text,q.check?.reasons])).toEqual([['문 뒤에 있다.',undefined],['몰라',['low_confidence']]]);
 expect(by.two.map(q=>[q.text,q.startMs,q.check.reasons])).toEqual([['도망쳐',500,['overlapping_sound']],['help me',3500,['foreign_speech']]]);
 expect(by.three.map(q=>[q.text,q.check?.reasons])).toEqual([['원래 있던 자막',undefined],['57명이나',['guessed_name']]]);
 expect(by.mute).toEqual([]);
 for(const q of clips.flatMap(c=>c.cues))expect(q.typography).toMatchObject({size:38});
 expect(clips.flatMap(c=>c.cues).filter(q=>q.check).every(q=>q.endMs-q.startMs>=readableMs(q.text))).toBe(true);
 // The same pass again changes nothing.
 expect((await call('timeline_edit',{revision:2,operation:'caption_pass',heard:listened})).status).toBe('unchanged');
});
it('keeps the marks through read, import, export and render',async()=>{
 const {call}=await studio();
 await call('timeline_import',{revision:0,timeline:cut(clip('one',0))});
 await call('timeline_edit',{revision:1,operation:'caption_pass',heard:[heard('one',0,6000,[w(500,1500,' 뭐야',.4),w(3000,4000,' 좋아')])]});
 const full=await call('timeline_read',{detail:'full'});
 expect((await call('timeline_read')).clips[0].cues[0]).toMatchObject({needs_check:['low_confidence']});
 expect(await call('timeline_import',{revision:2,timeline:full})).toMatchObject({status:'saved',revision:3});
 expect((await call('timeline_read',{detail:'full'})).clips[0]).toMatchObject({heard:{from:0,to:6000},cues:[{check:{reasons:['low_confidence']}},{text:'좋아'}]});
 const vtt=await call('captions_export',{format:'vtt'}),srt=await call('captions_export',{format:'srt'});
 expect(vtt.text).toContain('NOTE needs-check: low_confidence');
 expect(srt.text).not.toContain('needs-check');
 expect(srt.needs_check).toEqual([{number:1,atMs:expect.any(Number),reasons:['low_confidence']}]);
 expect(parseSubtitles(vtt.text,6000)[0].check).toEqual({reasons:['low_confidence'],confidence:.4});
 // Shown as usual: the renderer gets the caption, and a mark never makes a render outdated.
 const draft=checkTimeline({...(await call('timeline_read',{detail:'full'})),version:1,clips:full.clips.map(({contentId,mediaId,outputStartMs,...c})=>({...c,path:contentId})),overlays:[]}),job=makeJob('p1',draft,'none');
 expect(job.shots[0].cues[0].text).toBe('뭐야');
 const clean={...draft,clips:draft.clips.map(shownClip)},output={fps:30,resolution:1080,quality:'standard'};
 expect(editDigest(clean,output)).toBe(editDigest(draft,output));
 const origin=originOf({...job,origin:{edit:editDigest(draft,output)}},'e'.repeat(64));
 expect(origin.captions).toMatchObject({cues:2,needs_check:1});
 expect(originIssue(origin,clean)).toBe('');
});
it('carries everything a mark knows through WebVTT, and keeps it through SRT where nothing changed',async()=>{
 const {call}=await studio(),check={reasons:['low_confidence','differs_from_audio'],confidence:.42,heard:'뭐가 --> 있어',note:'바람\n소리'};
 await call('timeline_import',{revision:0,timeline:cut(clip('one',0,6000,{cues:[{text:'뭐야',startMs:0,endMs:1000,check},{text:'좋아',startMs:2000,endMs:3000,check:{reasons:['too_short']}},{text:'그래',startMs:4000,endMs:5000}]}))});
 const at=async()=>(await call('timeline_read',{detail:'full'})).clips[0].cues.map(q=>q.check);
 const vtt=(await call('captions_export',{format:'vtt',clip_id:'one'})).text,srt=(await call('captions_export',{format:'srt',clip_id:'one'})).text;
 expect(parseSubtitles(vtt,6000).map(q=>q.check)).toEqual([{...check,heard:'뭐가 → 있어',note:'바람 소리'},{reasons:['too_short']},undefined]);
 expect(await call('timeline_edit',{revision:1,operation:'subtitles',clip_id:'one',subtitles:srt})).toMatchObject({status:'unchanged'});
 expect(await at()).toEqual([check,{reasons:['too_short']},undefined]);
 // Other words at that time are another caption. Its mark goes, and the answer says so.
 const saved=await call('timeline_edit',{revision:1,operation:'subtitles',clip_id:'one',subtitles:srt.replace('뭐야','뭐지')});
 expect(saved).toMatchObject({status:'saved',marks:{before:2,after:1,note:expect.stringMatching(/vtt/)}});
 expect(await at()).toEqual([undefined,{reasons:['too_short']},undefined]);
});
it('keeps the doubt of a line that is joined with another, and never swallows a new word beside a caption',()=>{
 const twin=applyCaptionPass(cut(clip('a',0)),[heard('a',0,6000,[w(1000,1010,' 하나.',.2),w(1000,1800,' 둘',.95)])]).next.clips[0].cues;
 expect(twin).toHaveLength(1);expect(twin[0]).toMatchObject({text:'하나. 둘',check:{reasons:expect.arrayContaining(['low_confidence']),confidence:.2}});
 const near=text=>applyCaptionPass(cut(clip('a',0,6000,{cues:[{text,startMs:1000,endMs:2000}]})),[heard('a',0,6000,[w(1100,1900,' 기존'),w(2020,2160,' 둘')])]);
 expect(near('기존').next.clips[0].cues.map(q=>q.text)).toEqual(['기존','둘']);
 // Its own last word, a little late, is still its own.
 expect(near('기존 둘')).toMatchObject({report:{kept:1,added:0}});
});
it('remembers which pictures nobody searched for text, and reads only those later',()=>{
 const said=heard('a',0,6000,[w(500,1500,' 뭐야'),w(3000,4000,' 좋아')]),box={at_ms:1000,x:.2,y:.84,w:.6,h:.1,text:'게임 자막'};
 const first=applyCaptionPass(cut(clip('a',0)),[said]);
 expect(first.next.clips[0].heard.screen).toBe('unread');expect(first.report.facts.clips_screen_text_unread).toBe(1);
 expect(applyCaptionPass(cut(clip('a',0)),[{...said,screen_text:[]}]).next.clips[0].heard.screen).toBeUndefined();
 // The creator has worked on it since: words, a place of their own.
 const cues=first.next.clips[0].cues.map((q,i)=>i?{...q,text:'좋다',point:{x:.5,y:.88}}:q),now={...first.next,clips:[{...first.next.clips[0],cues}]};
 const half=applyCaptionPass(now,[{clip_id:'a',from_ms:0,to_ms:3000,words:[],screen_text:[box]}]);
 expect(half.next.clips[0].heard.screen).toBe('unread');
 const all=applyCaptionPass(now,[{clip_id:'a',from_ms:0,to_ms:3000,words:[],screen_text:[box]},{clip_id:'a',from_ms:3000,to_ms:6000,words:[],screen_text:[{...box,at_ms:3500}]}]).next.clips[0];
 expect(all.heard.screen).toBeUndefined();expect(all.cues.map(q=>q.text)).toEqual(['뭐야','좋다']);
 expect(all.cues[0].point.y).toBeLessThan(.84);expect(all.cues[1]).toMatchObject({point:{x:.5,y:.88},check:{reasons:['covers_text']}});
});
it('lists only marked captions, settles them against the audio and keeps what stays unclear',async()=>{
 const {call}=await studio();
 await call('timeline_import',{revision:0,timeline:cut(clip('one',0),clip('two',20_000))});
 await call('timeline_edit',{revision:1,operation:'caption_pass',heard:[heard('one',0,6000,[w(500,1500,' 뭐야',.4),w(3000,4000,' 좋아')]),heard('two',20_000,26_000,[w(21_000,22_000,' 저기',.2),w(24_000,25_000,' 가자',.3)])]});
 const list=await call('timeline_read',{captions:'needs_check'});
 expect(list).toMatchObject({total:3,facts:{needs_check:3},captions:[{clip_id:'one',cue_index:0,atMs:500,sourceMs:500},{clip_id:'two',cue_index:0,atMs:7000,sourceMs:21_000},{clip_id:'two',cue_index:1}]});
 const looked=await call('timeline_read',{caption_check:{revision:2,lines:[{clip_id:'one',cue_index:0,heard:'뭐야?'},{clip_id:'two',cue_index:0,heard:'저것'}]}});
 expect(looked.settled.lines).toEqual([{clip_id:'one',cue_index:0,check:null}]);
 const done=await call('timeline_edit',{revision:2,operation:'caption_direct',lines:[...looked.settled.lines,{clip_id:'two',cue_index:0,text:'저것'},{clip_id:'two',cue_index:1,check:{reasons:['low_confidence'],note:'바람 소리에 묻힘'}}]});
 expect(done,done.reason).toMatchObject({status:'saved',revision:3});
 const left=await call('timeline_read',{captions:'needs_check'});
 expect(left.captions).toMatchObject([{clip_id:'two',cue_index:1,note:'바람 소리에 묻힘'}]);
 // Looked at and still unclear is a fact, not something to suggest again.
 expect(done.work_state.stages.find(s=>s.stage==='caption_review')).toMatchObject({state:'done',detail:expect.stringContaining('1 caption still unsure after a check')});
 expect(done.work_state.next.stage).not.toBe('caption_review');
});
it('finds time to read a short line, or says what is in its way',async()=>{
 const base=checkTimeline({version:1,heading:'',clips:[{id:'c',name:'c',path:A,startMs:0,durationMs:5000,fit:false,focusX:.5,cues:[]}]});
 const {next}=applyCaptionPass(base,[heard('c',0,5000,[w(1000,1200,' 으악!!!')])]);
 expect(next.clips[0].cues[0].endMs-next.clips[0].cues[0].startMs).toBeGreaterThanOrEqual(readableMs('으악!!!'));
 // Titles stand on both sides: the scream still shows, and the conflict is named.
 const tight={...base,clips:[{...base.clips[0],cues:[{text:'제목',startMs:0,endMs:990,direction:{look:'aside',placement:'middle'}},{text:'제목 둘',startMs:1300,endMs:4000,direction:{look:'aside',placement:'middle'}}]}]};
 const packed=applyCaptionPass(tight,[heard('c',0,5000,[w(1160,1180,' 으악')])]).next.clips[0].cues.find(q=>q.text==='으악');
 expect(packed.check.reasons).toContain('too_short');
 const {call}=await studio();
 const saved=await call('timeline_import',{revision:0,timeline:cut(clip('one',0,6000,{cues:[{text:'짧게 지나가는 비명',startMs:1000,endMs:1200},{text:'앞',startMs:3000,endMs:4000},{text:'끼인 긴 문장 하나',startMs:4000,endMs:4200},{text:'뒤',startMs:4200,endMs:5400}]}))});
 expect(saved.captions_too_short).toMatchObject({count:2,lines:[{clip_id:'one',cue_index:0,start_ms:1000,end_ms:1000+readableMs('짧게 지나가는 비명')}],no_room:[{cue_index:2,visible_ms:200}]});
 expect((await call('timeline_edit',{revision:1,operation:'caption_direct',lines:saved.captions_too_short.lines})).status).toBe('saved');
});
it('moves captions off text in the picture, marks what it cannot move, and knows reading from talking',()=>{
 const base=checkTimeline({version:1,heading:'',clips:[{id:'c',name:'c',path:A,startMs:0,durationMs:20_000,fit:false,focusX:.5,cues:[]}]});
 const box=(at_ms,y,h,text)=>({at_ms,x:.2,y,w:.6,h,text});
 const {next,report}=applyCaptionPass(base,[heard('c',0,20_000,[w(1000,2500,' 저 문은 잠겼어'),w(7000,9000,' 열쇠를 찾아라'),w(14_000,15_500,' 도망가자')],
  {screen_text:[box(1500,.84,.08,'The door is locked'),box(7500,.1,.1,'열쇠를 찾아라'),box(14_500,.3,.6,'GAME OVER 다시 시작하려면 아무 키나')]})]);
 const [moved,read,stuck]=next.clips[0].cues;
 expect(moved.point.y).toBeLessThan(.8);expect(moved.check).toBeUndefined();
 expect(read.typography.ink).not.toBe(moved.typography.ink);
 expect(stuck.check.reasons).toContain('covers_text');
 expect(report).toMatchObject({moved_off_screen_text:1,reads_screen_text:1});
});
it('stops asking about silence somebody meant, and points only at gaps that hold speech',async()=>{
 const {call}=await studio();
 await call('timeline_import',{revision:0,timeline:cut(clip('one',0,30_000))});
 const gaps=async()=>captionAudit({...(await call('timeline_read',{detail:'full'})),version:1}).longestUncaptioned;
 expect(await gaps()).toHaveLength(1); // nobody listened yet
 const listened={clip_id:'one',from_ms:0,to_ms:30_000,words:[w(1000,2000,' 조용히')],speech:[{start_ms:1000,end_ms:2000},{start_ms:20_000,end_ms:22_000}]};
 const saved=await call('timeline_edit',{revision:1,operation:'caption_pass',heard:[listened]});
 expect(saved.caption_pass.unrecognised).toEqual([{clip_id:'one',startMs:20_000,endMs:22_000,atMs:20_000}]);
 expect(await gaps()).toEqual([expect.objectContaining({startMs:20_000,endMs:22_000})]); // eighteen quiet seconds are not a gap
 expect((await call('timeline_edit',{revision:2,operation:'silence',clip_id:'one',start_ms:19_000,duration_ms:4000,note:'숨죽인 순간'})).status).toBe('saved');
 expect(await gaps()).toEqual([]);
 // The mark sits on the footage, so it survives a trim, and it can be taken off.
 await call('timeline_edit',{revision:3,operation:'clip_trim',clip_id:'one',start_ms:5000,duration_ms:25_000});
 expect(await gaps()).toEqual([]);
 await call('timeline_edit',{revision:4,operation:'silence',clip_id:'one',quiet:false});
 expect(await gaps()).toEqual([expect.objectContaining({startMs:15_000,endMs:17_000})]);
 expect((await call('timeline_edit',{revision:5,operation:'silence',clip_id:'one',start_ms:24_000,duration_ms:9000})).reason).toMatch(/duration_ms must stay inside the 25000 ms clip/);
});

it('gives a scary edit its own guidance and leaves meant silence alone',()=>{
 const plan=strategy('스트리머 공포 게임 긴장감 위주로 하이라이트 편집');
 expect(plan.modes).toEqual(['streamer','tension']);
 expect(plan.streamerReview.edit).toMatch(/not dead air/);
 expect(plan.beats.find(b=>b.id==='tension').plan).toMatch(/Let quiet grow/);
 expect(strategy('공포 말고 브이로그로').modes).toEqual(['vlog']);
 expect(strategy('build suspense in this short film').modes).toContain('tension');
 expect(composeSkills({},{intent:'공포'},strategy('공포')).map(s=>s.id)).toEqual(expect.arrayContaining(['sound','cuts','reaction']));
 const c=(id,more)=>({id,path:A,startMs:0,durationMs:20_000,cues:[],...more});
 const {listenFirst}=streamerReview([c('meant',{quiet:[{from:0,to:20_000}]}),c('silent',{heard:{from:0,to:20_000,speech:[]}}),c('missed',{heard:{from:0,to:20_000,speech:[[5000,8000]]}})]);
 expect(listenFirst).toEqual([{clipId:'missed',clipOffsetMs:5000,gapMs:3000}]);
});

// ---------------------------------------------------------------- alternatives

it('keeps two full cuts, switches between them without losing either, and compares them',async()=>{
 const {call}=await studio();
 const one=cut(clip('a1',0),clip('a2',10_000)),two=cut(clip('b1',10_000),clip('b2',50_000));
 await call('timeline_import',{revision:0,timeline:{...one,markers:[{at:0,label:'훅'}]}});
 const b=await call('timeline_import',{revision:0,cut_label:'Slow build',timeline:two});
 expect(b).toMatchObject({status:'saved',cut_label:'Slow build',revision:1});
 expect(b.revisionBefore).toBeUndefined();
 expect(await call('timeline_read')).toMatchObject({revision:1,clips:[{id:'a1'},{id:'a2'}]});
 expect(await call('timeline_edit',{cut_id:b.cut_id,revision:1,operation:'zoom',clip_id:'b1',zoom:1.5})).toMatchObject({status:'saved',revision:2,cut_id:b.cut_id});
 expect((await call('timeline_edit',{cut_id:b.cut_id,revision:1,operation:'zoom',clip_id:'b1',zoom:2})).status).toBe('conflict');
 const {comparison}=await call('edit_compare',{cuts:['current',b.cut_id]});
 expect(comparison).toMatchObject({a:{clips:2,beats:[{atMs:0,label:'훅'}]},b:{clips:2},footage:{shared_ms:6000,only_a_ms:6000,only_b_ms:6000,shared:[{source:A,start_ms:10_000,end_ms:16_000}],only_b:[{start_ms:50_000}]}});
 // Switching keeps what was on the timeline, also when nobody had named it.
 let review_revision=(await call('edit_compare')).review_revision;
 const to=await call('edit_review',{action:'cut_switch',review_revision,cut_id:b.cut_id});
 expect(to,to.reason).toMatchObject({status:'saved',revision:2,kept:{label:'Cut at r1'}});
 expect(await call('timeline_read')).toMatchObject({revision:2,clips:[{id:'b1',zoom:1.5},{id:'b2'}]});
 // While it is open, the kept cut is the timeline.
 expect((await call('timeline_edit',{revision:2,operation:'zoom',clip_id:'b2',zoom:1.2})).status).toBe('saved');
 const back=await call('edit_review',{action:'cut_switch',review_revision:to.review_revision,cut_id:to.kept.id});
 expect(back,back.reason).toMatchObject({status:'saved',revision:4});
 expect(await call('timeline_read')).toMatchObject({clips:[{id:'a1'},{id:'a2'}]});
 expect(await call('timeline_read',{cut_id:b.cut_id})).toMatchObject({cut_label:'Slow build',clips:[{id:'b1',zoom:1.5},{id:'b2',zoom:1.2}]});
 // A different cut imported over the open one leaves the kept one as it was.
 expect((await call('timeline_import',{revision:4,timeline:cut(clip('x',0))})).status).toBe('saved');
 const {cuts}=await call('edit_compare');
 expect(cuts.map(c=>[c.label,!!c.current])).toEqual([['Slow build',false],['Cut at r1',false]]);
 expect((await call('timeline_read',{cut_id:to.kept.id})).clips.map(c=>c.id)).toEqual(['a1','a2']);
 // Names for revisions, and a kept copy that later edits do not touch.
 ({review_revision}=await call('edit_compare'));
 const named=await call('edit_review',{action:'revision_name',review_revision,revision:1,label:'첫 초안'});
 expect((await call('timeline_history')).revisions.find(r=>r.revision===1).name).toBe('첫 초안');
 const kept=await call('edit_review',{action:'cut_save',review_revision:named.review_revision,label:'Safe copy'});
 await call('timeline_edit',{revision:5,operation:'zoom',clip_id:'x',zoom:2});
 expect((await call('timeline_read',{cut_id:kept.id})).clips[0].zoom).toBeUndefined();
});
it('lets a blind editor save and work on a cut without ever showing the other one',async()=>{
 const {call}=await studio();
 await call('timeline_import',{revision:0,timeline:{...cut(clip('secret-clip',7000,6000,{cues:[{text:'비밀 자막',startMs:0,endMs:2000}]})),heading:'비밀 제목'}});
 const cutA=await call('edit_review',{action:'cut_save',review_revision:0,label:'비밀 편집안'});
 await call('conversation_append',{kind:'proposal',revision:1,text:'비밀 기획'});
 const blind=(tool,args={})=>call(tool,{blind_source:true,...args}),seen=[];
 const look=async(...a)=>{const r=await blind(...a);seen.push(r);return r};
 await look('skills_resolve',{intent:'공포 게임 하이라이트'});
 const mine=await look('timeline_import',{revision:0,cut_label:'Blind B',timeline:cut(clip('mine',60_000))});
 expect(mine).toMatchObject({status:'saved',cut_label:'Blind B',revision:1});
 expect(await look('timeline_read',{cut_id:mine.cut_id,detail:'full'})).toMatchObject({status:'ok',clips:[{id:'mine'}]});
 expect(await look('timeline_edit',{cut_id:mine.cut_id,revision:1,operation:'caption_pass',heard:[heard('mine',60_000,66_000,[w(61_000,62_000,' 여기')])]})).toMatchObject({status:'saved',revision:2,work_state:{cut_id:mine.cut_id}});
 await look('captions_export',{cut_id:mine.cut_id,format:'srt'});
 await look('project_read');await look('media_list');await look('source_read');
 for(const [tool,args] of [['timeline_read',{}],['timeline_read',{cut_id:cutA.id}],['timeline_edit',{revision:1,operation:'fade',fade_out_ms:0}],['captions_export',{format:'srt'}],['edit_compare',{}],['timeline_history',{}],['timeline_read_revision',{revision:1}],['conversation_read',{}],['work_trace',{}],['design_read',{}],['production_read',{}],['thumbnail_read',{}],['knowledge_search',{query:'비밀'}],['benchmark_read',{}],['source_read',{kind:'concept'}]])
  expect((await look(tool,args)).status,tool).toMatch(/forbidden|not_found/);
 expect(JSON.stringify(seen)).not.toMatch(/비밀|secret-clip/);
 // Outside the blind mode both stand side by side; the current cut never moved.
 expect((await call('edit_compare',{cuts:[cutA.id,mine.cut_id]})).comparison.footage.shared_ms).toBe(0);
 expect(await call('timeline_read')).toMatchObject({revision:1,clips:[{id:'secret-clip'}]});
});
/** One plausible value per argument, so every argument of every tool is tried once. */
const sample=(key,s,given)=>given[key]??(s.enum?s.enum.at(-1):s.type==='boolean'?true:s.type==='integer'||s.type==='number'?s.minimum??1:s.type==='array'?[sample(key,s.items??{},{})]:s.type==='object'?{}:key);
it('shows a blind caller nothing of the project through any tool, argument or reply, also once their cut is open',async()=>{
 const {call,stores,home}=await studio();
 const secret=cut(clip('secret-clip',7000,6000,{cues:[{text:'비밀 자막',startMs:0,endMs:2000}]}));
 await call('timeline_import',{revision:0,timeline:{...secret,heading:'비밀 제목'}});
 const cutA=await call('edit_review',{action:'cut_save',review_revision:0,label:'비밀 편집안',note:'비밀 메모'});
 await call('conversation_append',{kind:'proposal',revision:1,text:'비밀 기획: 비명 직전에 멈춘다'});
 const design=await call('design_save',{revision:0,design:{starting_point:'footage',promise:'비밀 약속',beats:[{id:'door',state:'planned',situation:'비밀 장면',feeling:{to:'dread',basis:'intended',shown_by:['body']}}]}}),noted=await call('source_record',{revision:0,items:[{id:'s1',kind:'observation',source_id:A,start_ms:0,end_ms:900,channel:'image',evidence:'frame',text:'문이 열린다'},{id:'s2',kind:'concept',channel:'story',refs:['s1'],text:'비밀 구상'}]});
 const known=await call('edit_compare'),found=await call('edit_review',{action:'finding_save',review_revision:known.review_revision,revision:1,basis:'timeline_static',findings:[{issue:'비밀 지적'}]});
 expect([design,noted,found].map(x=>x.status+(x.reason??''))).toEqual(['saved','saved','saved']);
 const mine=await call('timeline_import',{blind_source:true,revision:0,cut_label:'Blind B',timeline:cut(clip('mine',60_000,6000,{cues:[{text:'내 자막',startMs:0,endMs:2000}]}))});
 const leak=/비밀|secret-clip/,open_=async()=>{
  const seen=await call('edit_compare');
  expect((await call('edit_review',{action:'cut_switch',review_revision:seen.review_revision,cut_id:mine.cut_id})).status).toBe('saved');
 };
 for(const live of [false,true]){
  if(live)await open_();
  const at=(await call('timeline_read',{blind_source:true,cut_id:mine.cut_id})).revision;
  const given={revision:at,cut_id:mine.cut_id,clip_id:'mine',intent:'공포',query:'문',review_query:'편집 검수',review_role:'editor',format:'srt',contentId:A,media_id:'m_'+'0'.repeat(24),
   source_id:A,edit_plan:{revision:at,steps:[{id:'z',operation:'zoom',clip_id:'mine',zoom:1.2}]},caption_check:{revision:at,lines:[{clip_id:'mine',cue_index:0,heard:'내 자막'}]},detail:'full',captions:'needs_check',
   operation:'zoom',zoom:1.1+at/100,timeline:cut(clip('mine',60_000)),subject:'room',kind:'observation',role:'pd',clip_ids:['mine'],ids:['planning'],offset:0,limit:5,around_id:'s1',id:'s1'};
  for(const tool of TOOL_DEFINITIONS){
   const props=tool.inputSchema.properties,required=Object.fromEntries((tool.inputSchema.required??[]).filter(k=>k!=='project_id').map(k=>[k,sample(k,props[k],given)]));
   if(!BLIND_TOOLS.has(tool.name)){
    const closed=await call(tool.name,{...required,blind_source:true});
    expect(closed.status,tool.name).toBe('forbidden');expect(closed.reason).toMatch(/blind_source=false/);
    continue;
   }
   const base={...required,...(props.cut_id?{cut_id:mine.cut_id}:{})};
   for(const extra of [null,...Object.keys(props).filter(k=>!['project_id','blind_source','work'].includes(k)&&!(k in base))]){
    // The network is no part of this.
    if(tool.name==='visual_search')continue;
    const now=await call('timeline_read',{blind_source:true,cut_id:mine.cut_id}),args={...base,...(extra?{[extra]:sample(extra,props[extra],given)}:{}),...(props.revision&&(base.revision||extra==='revision')?{revision:now.revision}:{})};
    if(extra==='review_role')args.review_query=given.review_query;
    const got=await call(tool.name,{...args,blind_source:true});
    expect(JSON.stringify(got),tool.name+' '+extra+(live?' open':'')).not.toMatch(leak);
   }
  }
  // The three ways that were open, by name.
  const now=(await call('timeline_read',{blind_source:true,cut_id:mine.cut_id})).revision;
  expect((await call('timeline_read',{blind_source:true,cut_id:mine.cut_id,review_role:'editor',review_query:'검수'})).status).toBe('forbidden');
  if(live)expect((await call('captions_export',{blind_source:true,cut_id:mine.cut_id,revision:1,format:'srt'})).status).toBe('not_found');
  expect(await call('captions_export',{blind_source:true,cut_id:mine.cut_id,revision:now,format:'srt'})).toMatchObject({status:'ok',revision:now});
  const edited=await call('timeline_edit',{blind_source:true,cut_id:mine.cut_id,revision:now,operation:'zoom',clip_id:'mine',zoom:2});
  expect(edited.status).toBe('saved');expect(edited.work_state.stages.map(s=>s.stage)).toEqual(['cut','captions','caption_review']);
 }
 expect((await call('edit_compare',{blind_source:false})).cuts.map(c=>c.label)).toContain('비밀 편집안');
 // The same tools without the mode do show it, so the test is looking at something.
 expect(JSON.stringify(await call('timeline_read',{cut_id:mine.cut_id,review_role:'editor',review_query:'편집 검수'}))).toMatch(/비밀 기획/);
});
it('names what every tool does for a blind editor, and keeps one that nobody named closed',async()=>{
 const {call}=await studio();
 const open_=[...BLIND_TOOLS],closed=[...BLIND_CLOSED];
 expect([...open_,...closed].sort()).toEqual(TOOL_DEFINITIONS.map(t=>t.name).sort());
 for(const name of closed)expect(await call(name,{blind_source:true}),name).toMatchObject({status:'forbidden',reason:expect.stringMatching(/blind_source=false/)});
 TOOL_DEFINITIONS.push({name:'brand_new',inputSchema:{type:'object',properties:{}}});
 try{expect((await call('brand_new',{blind_source:true})).status).toBe('forbidden')}finally{TOOL_DEFINITIONS.pop()}
 expect((await call('project_read',{blind_source:true})).status).toBe('ok');
});
it('shows a blind editor footage and no finished film, board or note, wherever the file lies',async()=>{
 const inspected=[],{call,home}=await studio({services:{signMedia:async()=>'https://studio.test/x',inspectMedia:async(_,file)=>{inspected.push(file);return {status:'unavailable'}}}});
 const root=path.join(home,'.working_dir','p1'),raw=['uploads/raw.mp4','experimental/scene_1/shots/2/video.mp4'];
 const finished=['experimental/final_video.mp4','idea2video/final_video.mp4','exports/cut-a.mp4','uploads/cut-a (1).mp4','drafts/whole.mp4','production/board.png','uploads/plan.txt'];
 for(const file of [...raw,...finished]){await mkdir(path.dirname(path.join(root,file)),{recursive:true});await writeFile(path.join(root,file),'x')}
 const list=await call('media_list');expect(list.status,list.reason).toBe('ok');
 const all=list.media,seen=await call('media_list',{blind_source:true});
 expect(all.length).toBeGreaterThan(raw.length+3);
 expect(seen.media.map(m=>m.name).sort()).toEqual(['raw.mp4','video.mp4']);expect(seen.total).toBe(2);
 const visible=new Set(seen.media.map(m=>m.id));
 for(const m of all)for(const tool of ['media_link','media_evidence']){
  const got=await call(tool,{media_id:m.id,blind_source:true});
  expect(got.status==='not_found',tool+' '+m.area+'/'+m.name).toBe(!visible.has(m.id));
 }
 expect(inspected.sort()).toEqual([...raw].sort());
});
it('never writes another cut into the blind editor\'s own when an opened version is undone in the browser',async()=>{
 const {call,home,stores}=await studio();
 const secret=clip('secret-clip',7000);
 await call('timeline_import',{revision:0,timeline:cut(secret)});
 const mine=await call('timeline_import',{blind_source:true,revision:0,cut_label:'Blind B',timeline:cut(clip('mine',60_000))});
 const to=await call('edit_review',{action:'cut_switch',review_revision:(await call('edit_compare')).review_revision,cut_id:mine.cut_id});
 const route=createStudioTools({root:home,stores,exists:async()=>true,readBody:async r=>r.body,send:(res,status,data)=>Object.assign(res,{status,data})}),res={};
 const old=(await stores.edits('timeline').readRevision('p1',1)).data;
 await route({method:'PUT',headers:{origin:'http://s','content-type':'application/json'},body:JSON.stringify({session:'p1',revision:to.revision,base:1,data:old})},res,new URL('http://s/api/studio-timeline'));
 expect(res.status).toBe(200);
 const own=await call('timeline_read',{blind_source:true,cut_id:mine.cut_id,detail:'full'});
 expect(own.clips.map(c=>c.id)).toEqual(['mine']);expect(JSON.stringify(own)).not.toMatch(/secret-clip/);
});
it('never loses what somebody saved while a cut was being switched',async()=>{
 const {call,stores}=await studio();
 await call('timeline_import',{revision:0,timeline:cut(clip('a',0))});
 const k=await call('timeline_import',{revision:0,cut_label:'K',timeline:cut(clip('k',10_000))}),t=await call('timeline_import',{revision:0,cut_label:'T',timeline:cut(clip('t',20_000))});
 const switchTo=async id=>call('edit_review',{action:'cut_switch',review_revision:(await call('edit_compare')).review_revision,cut_id:id});
 // Another agent works while the switch reads the kept cuts.
 const during=async(store,work)=>{const read=store.readRevision;let once=true;store.readRevision=async(...a)=>{if(once){once=false;await work()}return read(...a)};try{return await switchTo(t.cut_id)}finally{store.readRevision=read}};
 const alt=stores.edits('alternative');let mine,fresh;
 const first=await during(alt,async()=>{
  mine=await call('timeline_edit',{cut_id:k.cut_id,revision:1,operation:'zoom',clip_id:'k',zoom:1.5});
  fresh=await call('timeline_import',{revision:0,cut_label:'New',timeline:cut(clip('n',30_000))});
 });
 expect([mine.status,fresh.status]).toEqual(['saved','saved']);
 expect(first).toMatchObject({status:'conflict',review_revision:expect.any(Number)});
 expect(await call('timeline_read',{cut_id:k.cut_id})).toMatchObject({revision:2,clips:[{zoom:1.5}]});
 expect(await call('timeline_read',{cut_id:fresh.cut_id})).toMatchObject({revision:1,clips:[{id:'n'}]});
 // The same with an edit of the current cut. A switch that did not happen leaves no trace.
 const before=(await stores.edits('review').read('p1')).data;
 const second=await during(alt,()=>call('timeline_edit',{revision:1,operation:'zoom',clip_id:'a',zoom:1.4}));
 expect(second).toMatchObject({status:'conflict',revision:2});
 expect((await stores.edits('review').read('p1')).data).toEqual(before);
 expect(await call('timeline_read')).toMatchObject({revision:2,clips:[{id:'a',zoom:1.4}]});
 // Read again, it works, and the open cut is listed with the revision that edits it.
 expect(await switchTo(t.cut_id)).toMatchObject({status:'saved',revision:3,cut_id:t.cut_id,kept:{label:'Cut at r2'}});
 await call('timeline_edit',{revision:3,operation:'zoom',clip_id:'t',zoom:1.2});
 const {cuts,revision}=await call('edit_compare'),open_=cuts.find(c=>c.current);
 expect([open_.id,open_.revision,revision]).toEqual([t.cut_id,4,4]);
 expect((await call('timeline_edit',{cut_id:t.cut_id,revision:open_.revision,operation:'zoom',clip_id:'t',zoom:1.3})).status).toBe('saved');
 // An import that fails keeps the open cut open.
 expect((await call('timeline_import',{revision:4,timeline:cut(clip('z',0))})).status).toBe('conflict');
 expect((await call('edit_compare')).cuts.find(c=>c.current).id).toBe(t.cut_id);
});
it('opens, renames and compares kept cuts before anything is on the timeline',async()=>{
 const {call}=await studio();
 const a=await call('timeline_import',{revision:0,cut_label:'A',timeline:cut(clip('a',0))}),b=await call('timeline_import',{revision:0,cut_label:'B',timeline:cut(clip('b',3000))});
 const now=async()=>(await call('edit_compare')).review_revision;
 expect(await call('edit_compare',{cuts:[a.cut_id,b.cut_id]})).toMatchObject({status:'ok',comparison:{footage:{shared_ms:3000}}});
 expect((await call('edit_compare',{cuts:['current',b.cut_id]})).reason).toMatch(/no current cut/);
 expect((await call('edit_review',{action:'cut_rename',review_revision:await now(),cut_id:a.cut_id,label:'First'})).status).toBe('saved');
 const done=await call('edit_review',{action:'cut_switch',review_revision:await now(),cut_id:a.cut_id});
 expect(done).toMatchObject({status:'saved',revision:1,cut_label:'First'});expect(done.kept).toBeUndefined();
 expect((await call('edit_compare')).cuts).toHaveLength(2);
 expect(await call('timeline_read')).toMatchObject({revision:1,clips:[{id:'a'}]});
 expect((await call('edit_review',{action:'cut_remove',review_revision:await now(),cut_id:b.cut_id})).status).toBe('saved');
});
it('puts up an uncut hour of somebody who never stops talking',()=>{
 const words=Array.from({length:2400},(_,i)=>w(i*1500,i*1500+900,' 말'+i+'.')),pass=applyCaptionPass(cut(clip('hour',0,3_600_000)),[heard('hour',0,3_600_000,words)]);
 expect(pass.reason).toBeUndefined();expect(checkTimeline({version:1,...pass.next,overlays:[],clips:pass.next.clips.map(c=>({...c,path:A}))}).clips[0].cues.length).toBeGreaterThan(1500);
});
it('checks the captions of a long clip in no time at all',async()=>{
 // One uncut hour, and an 80 minute recording cut down to 240 clips, both after a caption pass.
 const talk=(id,from,length)=>clip(id,from,length,{cues:Array.from({length:Math.floor(length/4000)},(_,j)=>({text:'문 뒤에 뭐가 있어',startMs:j*4000+100,endMs:j*4000+1700})),
  heard:{from,to:from+length,speech:Array.from({length:Math.floor(length/2000)},(_,j)=>[from+j*2000,from+j*2000+1500])}});
 const {call}=await studio(),hour=cut(talk('long',0,3_600_000)),many=cut(...Array.from({length:240},(_,i)=>talk('c'+i,i*20_000,14_000)));
 for(const [i,timeline] of [hour,many].entries()){
  const from=performance.now();expect(captionAudit({heading:'',...timeline}).longestUncaptioned[0].speech).toBe(true);
  expect(performance.now()-from).toBeLessThan(400);
  expect((await call('timeline_import',{revision:i*2,timeline})).status).toBe('saved');
  const began=performance.now();
  expect((await call('timeline_edit',{revision:i*2+1,operation:'zoom',clip_id:timeline.clips[0].id,zoom:1.2})).status).toBe('saved');
  expect(performance.now()-began).toBeLessThan(1500);
 }
});
it('benchmarks two kept cuts by approach and refuses an export of another cut',async()=>{
 const services={inspectMedia:async(id,file)=>({status:'ok',key:file,result:{duration_ms:6000}})};
 const {call,home,stores}=await studio({services});
 await call('timeline_import',{revision:0,timeline:cut(clip('a',0))});
 const a=await call('edit_review',{action:'cut_save',review_revision:0,label:'Reaction first'});
 const b=await call('timeline_import',{revision:0,cut_label:'Slow build',timeline:cut(clip('b',30_000))});
 const {writeFile}=await import('node:fs/promises');
 const {saveOrigin}=await import('./render-origin.mjs');
 const output={fps:30,resolution:1080,quality:'standard'};
 for(const [name,data] of [['cut-a.mp4',(await stores.edits('timeline').read('p1')).data],['cut-b.mp4',(await stores.edits('alternative').read('p1')).data]]){
  const file=path.join(home,'.working_dir','p1','exports',name);
  await writeFile(file,name);
  await saveOrigin(home,{...makeJob('p1',data,'none',output),origin:{edit:editDigest(data,output)}},name,file);
 }
 expect((await call('edit_compare')).exports).toEqual(expect.arrayContaining([expect.objectContaining({name:'cut-a.mp4',linkable:true,cut_id:a.id}),expect.objectContaining({name:'cut-b.mp4',cut_id:b.cut_id})]));
 const entry=(role,name,cut_id)=>({role,name,cut_id,conditions:{brief:'같은 의뢰',agent:'x',effort:'1h',skills:'v1'}});
 expect((await call('benchmark_record',{revision:0,action:'create',varied:'approach',entries:[entry('before','cut-a.mp4',b.cut_id),entry('after','cut-b.mp4',b.cut_id)]})).reason).toMatch(/not rendered from Slow build/);
 expect(await call('benchmark_record',{revision:0,action:'create',varied:'approach',entries:[entry('before','cut-a.mp4',a.id),entry('after','cut-b.mp4',b.cut_id)]})).toMatchObject({status:'saved',comparable:true,unequal:[]});
});

// ---------------------------------------------------------------- work state

const stage=(r,name)=>r.work_state.stages.find(s=>s.stage===name);
it('leads an agent that follows it to a captioned, reviewed cut, and says the same to one that does not',async()=>{
 const {call}=await studio();
 const first=await call('timeline_import',{revision:0,timeline:cut(clip('one',0),clip('two',20_000))});
 expect(first.work_state).toMatchObject({revision:1,next:{stage:'captions',tool:'local_captions',arguments:{project_id:'p1',revision:1}}});
 expect(stage(first,'captions')).toMatchObject({state:'none',detail:'0 of 2 clips with sound listened to · 0 captions'});
 // Ignoring it: every tool still works, and the wording stays the same.
 const other=await call('timeline_edit',{revision:1,operation:'zoom',clip_id:'one',zoom:1.2});
 expect(other.status).toBe('saved');
 expect({...other.work_state.next,arguments:null}).toEqual({...first.work_state.next,arguments:null});
 // Following it.
 const passed=await call('timeline_edit',{revision:2,operation:'caption_pass',heard:[heard('one',0,6000,[w(500,1500,' 뭐야',.4)]),heard('two',20_000,26_000,[w(21_000,22_000,' 가자')])]});
 expect(passed.work_state.next).toMatchObject({tool:'local_screening',arguments:{mode:'dialogue',flagged:true,revision:3}});
 const {settled}=await call('timeline_read',{caption_check:{revision:3,lines:[{clip_id:'one',cue_index:0,heard:'뭐야'}]}});
 const cleared=await call('timeline_edit',{revision:3,operation:'caption_direct',lines:settled.lines});
 const idea=cleared.work_state.next;
 expect(idea).toMatchObject({stage:'intent',tool:'conversation_append',arguments:{kind:'proposal',revision:4,text:expect.stringContaining('Runtime now 0:12')}});
 const {project_id,...proposal}=idea.arguments;
 expect((await call(idea.tool,proposal)).status).toBe('saved');
 const looking=(await call('project_read',{include_progress:true})).work_state;
 expect(looking.next).toMatchObject({stage:'screening',tool:'local_screening',arguments:{mode:'frames',times_ms:expect.any(Array)}});
 expect(looking.offers.screening).toBeTruthy();
 // Watching is what somebody reports about a render, never a number from the edit data.
 expect(looking.stages.find(s=>s.stage==='screening')).toMatchObject({state:'none',detail:'nobody has watched or sampled a render; only the edit data was checked'});
 const {review_revision}=await call('edit_compare');
 await call('edit_review',{action:'viewer_record',review_revision,revision:4,basis:'watched',observations:[{id:'o1',start_ms:0,end_ms:1000,kind:'understood',text:'ok'}]});
 const seen=(await call('project_read',{include_progress:true})).work_state;
 expect(seen.stages.find(s=>s.stage==='screening').state).toBe('done');
 expect(seen.next).toMatchObject({stage:'source_analysis'});
 // One clip changes: only that part is new.
 const changed=await call('timeline_edit',{revision:4,operation:'zoom',clip_id:'two',zoom:1.5});
 expect(stage(changed,'screening')).toMatchObject({state:'partial',detail:'reported watched at 1×: 1 of 2 clips · changed or new since the last look (r4): 0:06-0:12'});
 expect(changed.work_state.next.arguments.times_ms.every(t=>t>=6000)).toBe(true);
 expect(stage(changed,'captions').state).toBe('done');
 // New footage only asks for the new part.
 const grown=await call('timeline_edit',{revision:5,operation:'clip_add',clip:{contentId:A,startMs:50_000,durationMs:3000}});
 expect(stage(grown,'captions').detail).toMatch(/^2 of 3 clips/);
 expect(JSON.stringify([first,other,passed,cleared,looking,seen,changed,grown].map(r=>r.work_state??r))).not.toMatch(/must|required|mandatory|warning|have to|should/i);
});
it('holds the cut against the stated idea and keeps samples apart from watching',()=>{
 const plan={scenes:[{id:'정적',intent:'x',seconds:60},{id:'비명',intent:'y',seconds:60}],goal:'문 뒤에 뭐가 있나'};
 const data=(ms,...labels)=>({clips:[{id:'c',path:A,startMs:0,durationMs:ms,cues:[]}],markers:labels.map((label,i)=>({id:'m'+i,at:i,label,color:0}))});
 const of=(d,more)=>intentState({revision:3,data:d,book:{plan},design:{avoid:'해설'},...more});
 expect(of(data(118_000,'정적','비명'))).toMatchObject({state:'done'});
 expect(of(data(240_000,'정적','비명'))).toMatchObject({state:'stale',detail:expect.stringContaining('planned 2:00, the cut runs 4:00')});
 expect(of(data(118_000,'정적'))).toMatchObject({state:'stale',detail:expect.stringContaining('비명')});
 expect(of(data(118_000),{design:undefined})).toMatchObject({state:'partial',detail:expect.stringContaining('not stated: what is left out')});
 const two={clips:['a','b'].map((id,i)=>({id,path:A,startMs:i*9000,durationMs:5000,cues:[]}))};
 expect(reviewCoverage(two,[{revision:1,how:'sampled',windows:[[0,5000]],data:two}])).toMatchObject({watched:0,sampled:1,unseen:1,changed:[[5000,10_000]]});
 // A successful render says nothing about anybody having looked.
 const {state}=workState({project_id:'p',revision:1,data:two,exports:[{name:'cut-x.mp4',linkable:true}],messages:[],observations:[],linked:[]});
 expect(state.stages.find(s=>s.stage==='render').state).toBe('done');
 expect(state.stages.find(s=>s.stage==='screening').state).toBe('none');
});

// ---------------------------------------------------------------- editing without friction

it('moves later markers with their footage and names the field that is wrong',async()=>{
 const {call}=await studio();
 await call('timeline_import',{revision:0,timeline:{...cut(clip('one',0),clip('two',20_000),clip('three',40_000)),markers:[{id:'m1',at:1000,label:'훅'},{id:'m2',at:7000,label:'정적'},{id:'m3',at:13_000,label:'비명'}]}});
 const at=async()=>Object.fromEntries((await call('timeline_read',{detail:'full'})).markers.map(m=>[m.id,m.at]));
 expect(await call('timeline_edit',{revision:1,operation:'clip_trim',clip_id:'one',duration_ms:4000})).toMatchObject({status:'saved',markers_moved:2});
 expect(await at()).toEqual({m1:1000,m2:5000,m3:11_000});
 await call('timeline_edit',{revision:2,operation:'speed',clip_id:'two',rate:2});
 expect(await at()).toEqual({m1:1000,m2:4500,m3:8000});
 await call('timeline_edit',{revision:3,operation:'clip_move',clip_id:'three',index:0});
 expect((await at()).m3).toBe(1000);
 expect(await call('timeline_edit',{revision:4,operation:'marker_add',marker_id:'m1',at_ms:0})).toMatchObject({status:'invalid',reason:'marker id m1 is already used; remove it first or pass another marker_id'});
 expect((await call('timeline_edit',{revision:4,operation:'caption_direct',lines:[{clip_id:'one',text:'a',start_ms:0,end_ms:9000}]})).reason).toMatch(/lines\[0\]: end_ms must be after start_ms and within the clip \(4000 ms/);
 expect((await call('timeline_import',{revision:4,timeline:cut(clip('one',0,6000,{zoom:9}))})).reason).toMatch(/zoom/);
 const preview=await call('timeline_read',{edit_plan:{revision:4,steps:[{id:'s1',operation:'clip_trim',clip_id:'one',duration_ms:99}]}});
 expect(preview.reason).toMatch(/duration_ms/);
});
it('answers an empty comparison plainly and saves a checked payload from its token',async()=>{
 const {call}=await studio();
 expect(await call('edit_compare')).toMatchObject({status:'ok',revision:0,cuts:[],variants:[]});
 const checked=await call('timeline_import',{revision:0,timeline:cut(clip('one',0)),dry_run:true});
 expect(checked).toMatchObject({status:'valid',validated:expect.stringMatching(/^[a-f0-9-]{36}$/)});
 expect(await call('timeline_import',{revision:0,validated:checked.validated})).toMatchObject({status:'saved',revision:1});
 expect((await call('timeline_read')).clips[0].id).toBe('one');
 expect((await call('timeline_import',{revision:1})).reason).toMatch(/Send timeline, or validated/);
 expect((await call('timeline_import',{revision:1,validated:'00000000-0000-0000-0000-000000000000'})).reason).toMatch(/unknown or older/);
});

// ---------------------------------------------------------------- facts of an edit

it('measures what an edit changed and in which direction, without a word of it',()=>{
 const q=(text,startMs,endMs)=>({text,startMs,endMs}),base={clips:[{id:'a',startMs:0,durationMs:6000,cues:[q('비밀',0,1000),q('둘',2000,2600)]},{id:'b',startMs:9000,durationMs:4000,cues:[]}]};
 const change=(more,b={})=>({...base,clips:[{...base.clips[0],...more},{...base.clips[1],...b}]});
 const facts=(x,o)=>editFacts(base,x,o).map(f=>f.subject+f.count);
 expect(facts(base)).toEqual([]);
 expect(facts(change({cues:[q('비밀',0,1600),q('둘',2000,2900)]}))).toEqual(['captions.on_screen:+2']);
 expect(facts(change({cues:[q('비밀',0,1000)]}))).toEqual(['captions.count:-1']);
 expect(facts(change({cues:[q('비밀 이야기',0,1000),q('둘',2000,2600)]}))).toEqual(['captions.length:+1']);
 expect(facts(change({muted:true,zoom:1.4,durationMs:4000}))).toEqual(['clips.length:-1','framing.zoom:+1','sound.level:-1']);
 // Slower footage lasts longer and is not held longer.
 expect(facts(change({rate:.5,durationMs:12_000}))).toEqual(['clips.speed:-1']);
 // One longer and one shorter say nothing about a direction.
 expect(facts(change({durationMs:5000},{durationMs:5000}))).toEqual([]);
 expect(facts({...base,fadeOutMs:900,overlays:[{}],clips:base.clips.slice(1)})).toEqual(['clips.count:-1','ending.fade:+1','layers.count:+1']);
 expect(facts(change({zoom:2},{gain:50}),{clip:'b'})).toEqual(['sound.level:-1']);
 // A remark is about the place and the field it was made in; an edit that changed too much explains nothing.
 const both=change({zoom:2,durationMs:7000},{gain:50});
 expect(lessonFacts(base,both,{at:7000}).map(f=>f.subject)).toEqual(['sound.level:-']);
 expect(lessonFacts(base,both,{at:0,role:'editor'}).map(f=>f.subject)).toEqual(['clips.length:+']);
 expect(lessonFacts(base,{...both,fadeOutMs:500})).toEqual([]);expect(lessonFacts(null,both)).toEqual([]);
 expect(opposite('clips.length:+')).toBe('clips.length:-');expect(factLine('clips.length:-')).toMatch(/짧게.*tighter/);
 expect(jobFacts(base)).toEqual({clips:2,captions:2,seconds:10});
 // 20,000 captions, on one clip and over many. The best of three: a busy machine is slow at times, a slow function always.
 const cues=(count,n)=>Array.from({length:count},(_,i)=>q('x'+i,i*300,i*300+90+n));
 for(const film of [n=>({clips:[{id:'a',startMs:0,durationMs:6_000_000,cues:cues(20_000,n)}]}),n=>({clips:Array.from({length:1000},(_,k)=>({id:'c'+k,startMs:k*9000,durationMs:8000,cues:cues(20,n)}))})]){
  const [a,b]=[film(0),film(90)],took=[1,2,3].map(()=>{const from=performance.now();expect(editFacts(a,b)).toMatchObject([{subject:'captions.on_screen:+',count:20_000}]);return performance.now()-from});
  expect(Math.min(...took)).toBeLessThan(500);
 }
});

// ---------------------------------------------------------------- layers

it('keeps what a layer looks like when it is added, and reads it back',async()=>{
 const {call}=await studio();
 let revision=(await call('timeline_import',{revision:0,timeline:cut(clip('a',0))})).revision;
 const edit=async(args,status='saved')=>{const r=await call('timeline_edit',{revision,...args});expect(r.status,JSON.stringify(r)).toBe(status);if(r.revision)revision=r.revision;return r};
 const visual=(await edit({operation:'track_add',track_type:'visual'})).track_id,words=(await edit({operation:'track_add',track_type:'text'})).track_id;
 const inset={lane:visual,contentId:A,at:0,duration:1000,size:40},label={lane:words,label:'다시 보기',at:0,duration:1000,size:20,typography:{plate:true}};
 const look={crop:{x:25,y:0,w:50,h:100},frame:{width:4,color:'#ffdb70'},mask:{shape:'rect',size:100,feather:0},keyframes:[{ms:0,x:90,y:10,size:40,opacity:100}]};
 await edit({operation:'layer_add',layer:{...inset,...look}});
 await edit({operation:'layer_add',layer:label});
 await edit({operation:'layer_add',layer:{...label,at:2000,size:17}},'invalid');
 await edit({operation:'layer_add',layer:{...inset,at:2000,crop:{x:60,y:0,w:50,h:100}}},'invalid');
 const read=await call('timeline_read',{detail:'full'});
 expect(read.overlays).toMatchObject([look,{label:'다시 보기',size:20,typography:{plate:true}}]);
 // The full read can be sent back as it is.
 const {heading,clips,tracks,overlays}=read;
 expect(await call('timeline_import',{revision,timeline:{heading,clips,tracks,overlays},dry_run:true})).toMatchObject({status:'valid'});
});
