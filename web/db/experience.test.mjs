// What the next agent gets, end to end: one creator, invented projects, a different client each time.
import {expect,it} from 'vitest';
import {clip,draft,studioTest as db} from '../test/memory-studio.mjs';
import {experience,EXPERIENCE_CHARS,SHORT_CHARS} from '../experience.mjs';
import {foldVideos,weightOf} from '../memory-engine.mjs';
import {toneOf} from '../genre-skills.mjs';
import {createProjectTools} from '../project-tools.mjs';

const zoom=(revision,id='c1',value=1.4,work)=>({operation:'zoom',clip_id:id,zoom:value,revision,...(work?{work}:{})});
const longer=d=>{for(const c of d.clips)for(const q of c.cues)q.endMs+=900;return d};
const bare=draft(clip('c1',0),clip('c2',1,{cues:[]}),clip('c3',2,{cues:[]}));
const at='2026-12-03T10:00:00Z',src=(project,side,more={})=>({key:'hand:'+project+':r2:captions.on_screen:+',kind:'edited',project,at,for:side,genre:'streamer',tone:'tension',seen:'cut',...more});
const row=(id,subject,sources,more={})=>({id,rule:subject,state:'formed',stance:'use',evidence:{subject},sources,...more});

db('puts what happened on the last video in front of a different agent on the next one',async({as,settle,byHand,stores,m,age})=>{
 await stores.edits('timeline').save('p1',0,bare);
 const first=as('Claude Code','p1');
 await first('skills_resolve',{intent:'스트리머 공포 게임 하이라이트'});
 await first('timeline_edit',zoom(1));await byHand('p1',longer);
 await first('edit_review',{action:'finding_save',review_revision:0,revision:3,role:'designer',basis:'timeline_static',findings:[{issue:'비밀 열쇠 이야기가 얼굴을 가린다',clip_id:'c1'}]});
 await settle('p1');await age('p1',21);await settle('p1');
 const next=as('Some other client','p2'),reply=await next('skills_resolve',{intent:'스트리머 공포 게임 새 영상'});
 const keys=Object.keys(reply);
 // Where the video stands comes first; what happened before follows it and comes before any advice.
 expect(keys.indexOf('experience')).toBeGreaterThan(Math.max(...['work_state','continuity'].map(k=>keys.indexOf(k))));
 expect(keys.indexOf('experience')).toBeLessThan(Math.min(...['strategy','skills','lessons'].map(k=>keys.indexOf(k))));
 // No list of single reactions and no count per thing that was changed: what happened is told in meaning, or not at all.
 expect(reply.experience).not.toHaveProperty('latest');expect(reply.experience).not.toHaveProperty('seen_so_far');
 expect(JSON.stringify(reply.experience)).not.toMatch(/changed by hand|none against|of \d+ videos|captions stay on screen/);
 expect(reply.experience.last_job.still_open).toEqual(expect.arrayContaining(['2 of 3 clips with sound had no captions (counted from the edit data)','1 review note was still open','no record of anybody watching the last version']));
 expect(JSON.stringify(reply.experience).length).toBeLessThanOrEqual(EXPERIENCE_CHARS);
 expect(JSON.stringify(reply.experience)).not.toMatch(/비밀|열쇠|시끄럽/);
 // The same in front of project_read, short when nothing was asked yet, and in the ledger as shown.
 const read=await next('project_read',{intent:'이어서'}),cold=await as('Third','p3')('project_read');
 expect(read.experience.last_job).toEqual(reply.experience.last_job);
 expect(JSON.stringify(cold.experience).length).toBeLessThanOrEqual(SHORT_CHARS);expect(cold.experience.last_job.still_open.length).toBeGreaterThan(0);
 // A vague request about another kind of video still hears about the last job.
 expect((await as('Third','p3')('skills_resolve',{intent:'광고 정리'})).experience.last_job.when).toMatch(/^streamer/);
 // Where the same thing is open again, the work state says so on its own stage and asks for nothing.
 const {work_state}=await next('timeline_import',{revision:0,timeline:{heading:'',clips:[{contentId:'local/'+'a'.repeat(64)+'.mp4',id:'a',startMs:0,durationMs:4000,cues:[]}]}});
 expect(work_state.stages.find(s=>s.stage==='captions').before).toContain('2 of 3 clips with sound had no captions');
 expect(work_state.stages.find(s=>s.stage==='source_analysis').before).toBeUndefined();
});
db('shows a blind editor and a blind viewer none of it, and nothing once recall is paused',async({as,start,settle,byHand,m})=>{
 await start('p1','p2');
 const a=as('A');await a('timeline_edit',zoom(1));await byHand('p1',longer);await settle('p1');
 const b=as('B','p2'),blind={blind_source:true};
 const made=await b('timeline_import',{...blind,revision:0,cut_label:'Mine',timeline:{heading:'',clips:[{contentId:'local/'+'a'.repeat(64)+'.mp4',id:'a',startMs:0,durationMs:4000,cues:[]}]}});
 const seen=[made,await b('skills_resolve',{...blind,intent:'자막'}),await b('project_read',{...blind,intent:'자막'}),await b('timeline_read',{...blind,cut_id:made.cut_id,detail:'full'}),
  await b('timeline_edit',{...blind,cut_id:made.cut_id,...zoom(1,'a',1.2)}),await b('timeline_read',{blind_viewer:true}),await b('edit_compare',blind),await b('viewer_packet',blind)];
 for(const r of seen){expect(r).not.toHaveProperty('experience');expect(JSON.stringify(r)).not.toMatch(/"before"|earlier videos|changed by hand|captions stay on screen/)}
 expect((await b('skills_resolve',{intent:'자막'})).experience).toBeTruthy();
 await m.change('p2',{type:'settings',revision:0,channel:'',paused:true});
 expect((await b('project_read')).experience).toBeUndefined();
});
db('holds no count of earlier videos against the newest edit',async({as,start,settle,byHand,stores})=>{
 await start('p1','p2');
 await as('A')('timeline_edit',zoom(1));await byHand('p1',longer);await settle('p1');
 const b=as('B','p2'),shorter=d=>({operation:'caption_direct',revision:1,lines:d.clips.map(c=>({clip_id:c.id,cue_index:0,start_ms:0,end_ms:1000,text:c.cues[0].text}))});
 await b('timeline_edit',shorter(draft()));await settle('p2');
 const cut=async()=>(await b('project_read')).work_state.stages.find(s=>s.stage==='cut').before;
 expect(await cut()).toBeUndefined();expect(JSON.stringify(await b('project_read'))).not.toMatch(/went the other way|newest edit/);
});
db('gives the in-Studio PD the same record before its strategy, and similar jobs again',async({as,start,settle,byHand,chat})=>{
 await start('p1','p2');
 await as('A')('skills_resolve',{intent:'스트리머 하이라이트'});await as('A')('timeline_edit',zoom(1));await byHand('p1',longer);await settle('p1');
 const seen=[];await chat([{collaboration_intent:'discuss',reply:'네',actions:[]}],seen).runTurn('p2','스트리머 하이라이트 어떻게 갈까');
 const system=seen[0].messages[1].content;
 expect(system.indexOf('what happened on earlier videos')).toBeGreaterThan(0);
 expect(system.indexOf('what happened on earlier videos')).toBeLessThan(system.indexOf('production strategy'));
 expect(system).not.toMatch(/changed by hand|seen_so_far|"latest"/);
 expect(system).toContain('similar earlier jobs');
});
db('stays quick on the way of an edit with a long history and a long film',async({as,stores,m,byHand,pg,home})=>{
 const cues=n=>Array.from({length:1500},(_,i)=>({text:'밤 문 열쇠 복도 '+(i*7+n)%97,startMs:i*400,endMs:i*400+300})),film=n=>({version:1,heading:'Long',clips:[{...clip('c1',0),durationMs:600_000,cues:cues(n)}]});
 await stores.edits('timeline').save('p1',0,film(0));
 await pg.db.query("INSERT INTO pd_reviews(account_id,project_id) VALUES('alice','')");
 // An account with 600 items of 40 videos each.
 const sources=JSON.stringify(Array.from({length:40},(_,i)=>({key:'k'+i,kind:'statement',project:'v'+i,at:'2026-0'+(1+i%9)+'-03T00:00:00Z',genre:'streamer',tone:i%2?'tension':'comedy'})));
 await pg.db.query("INSERT INTO pd_lessons(account_id,project_id,rule,scope,state,evidence,genres,strength,sources,origin) SELECT 'alice','','rule number '||n,'creator','formed','{\"role\":\"cut\"}','{}',.8,$1,'creator' FROM generate_series(1,600) n",[sources]);
 // The same edit in a Studio without a memory says how fast this machine is at the moment.
 const plain=createProjectTools({home,stores:{...stores,edits:stores.edits,pdMemory:undefined},readProjects:async()=>({sessions:[{sessionId:'p1',projectName:'x'}]})}),bare=[],middle=x=>x.slice().sort((x,y)=>x-y)[3];
 const a=as('A'),times=[];let revision=1;
 for(let n=0;n<6;n++){
  const start=performance.now(),p=await plain.call('timeline_edit',{project_id:'p1',...zoom(revision,'c1',2+n/10)},{source:'mcp',author:'A'});bare.push(Math.round(performance.now()-start));revision=p.revision;
  const from=performance.now(),r=await a('timeline_edit',{...zoom(revision,'c1',1.1+n/10)});times.push(Math.round(performance.now()-from));
  expect(r.status).toBe('saved');revision=await byHand('p1',d=>{for(const q of d.clips[0].cues)q.endMs=q.startMs+301+n;return d});
 }
 await m.consolidate('p1');
 // Forming runs behind the reply. Idle, an edit takes about 100 ms here and 15 ms without a memory.
 expect(middle(times),times.join()+' without: '+bare.join()).toBeLessThan(Math.max(700,25*middle(bare)));
});

it('holds what happened in meaning, a role page and how the last job ended, inside its space',()=>{
 const last={genre:'streamer',tone:'comedy',at,left_open:[{what:'clips_without_captions',n:4,of:12}]};
 const here=[{id:'e1',line:'공포 게임 방송 · 나눈 이야기와 영상에서: 놀란 뒤의 반응이 잘려 무서움이 살지 않았다 · 제작자가 직접: 컷 길이를 더 길게, 영상 3편에서 직접'},{id:'e2',line:'이 영상 · 제작자가 직접: 자막 문구 고침, 3번'}];
 const {block,here:told,page}=experience({last,here,page:[{id:'k1',line:'도입이 길면 본론 전에 나가서, 도입을 짧게 두었다 · 영상 3편에서 직접'}]});
 expect(block).toEqual({here:here.map(h=>h.line),role_page:[expect.stringContaining('도입을 짧게 두었다')],last_job:{when:'streamer/comedy, 2026-12-03',still_open:['4 of 12 clips with sound had no captions (counted from the edit data)']},note:expect.any(String)});
 expect(told).toEqual(here);expect(page).toHaveLength(1);
 expect(JSON.stringify(block).length).toBeLessThanOrEqual(EXPERIENCE_CHARS);
 // Points and their reactions are no part of it, whatever is passed in: no list of acts, no count per thing changed.
 const none=experience({items:[row('a','captions.on_screen:+',[src('p1',1,{count:7}),src('p2',1),src('p3',-1)])],kind:{genre:'streamer',tone:'tension'},last});
 expect(Object.keys(none.block)).toEqual(['last_job','note']);expect(none).not.toHaveProperty('items');expect(none).not.toHaveProperty('reactions');
 // Space runs out on the lines, never on how the last job ended.
 const tight=experience({last,here:Array.from({length:8},(_,i)=>({id:'e'+i,line:'가'.repeat(150)+i})),limit:SHORT_CHARS}).block;
 expect(JSON.stringify(tight).length).toBeLessThanOrEqual(SHORT_CHARS);expect(tight.last_job).toBeTruthy();
 expect(experience({}).block).toBeNull();expect(experience({last:{genre:'vlog',at,left_open:[]}}).block).toBeNull();
});
it('reads how a video should feel from the request, and says nothing when it names none or several',()=>{
 for(const [text,tone] of [['공포 게임 방송 하이라이트','tension'],['웃긴 리액션 위주로','comedy'],['a funny stream recap','comedy'],['감동적인 가족 브이로그','emotion'],['액션 위주 게임 방송','action'],['정보 전달 위주로','information'],
  ['자막만 다듬어 줘',''],['',''],['공포 게임인데 웃긴 부분만',''],['no action needed',''],['드립커피 브이로그',''],[undefined,'']])expect([text,toneOf(['streamer'],text)]).toEqual([text,tone]);
 expect(toneOf(['streamer','tension'],'웃긴 부분만')).toBe('tension');
});
db('keeps the tone of each video, and gives the next job no count of them',async({as,start,settle,byHand,m,pg,known})=>{
 await known('p1','captions.on_screen:+');
 const add=ms=>d=>{for(const c of d.clips)for(const q of c.cues)q.endMs+=ms;return d};
 const video=async(p,intent,change)=>{await start(p);await as('Claude Code',p)('skills_resolve',{intent,ids:['genre-streamer']});await as('Claude Code',p)('timeline_edit',zoom(1));await byHand(p,change);await settle(p)};
 await video('p1','공포 게임 방송 편집',add(900));await video('p2','공포 게임 방송 편집',add(900));
 await video('p3','웃긴 게임 방송 편집',add(-700));await video('p4','웃긴 게임 방송 편집',add(-700));
 expect((await pg.db.query("SELECT tone FROM pd_reviews WHERE project_id<>'' ORDER BY project_id")).rows.map(r=>r.tone)).toEqual(['tension','tension','comedy','comedy']);
 // Taken together both ways cancel out; a kind of video on its own does not.
 const [row]=(await pg.db.query("SELECT sources FROM pd_lessons WHERE valid_to IS NULL AND evidence->>'subject' LIKE 'captions.on_screen%'")).rows,weigh=tone=>weightOf(foldVideos(row.sources),{genre:'streamer',tone},{rate:.5,talk:.3});
 expect(Math.sign(weigh('tension'))).toBe(-Math.sign(weigh('comedy')));
 // The next job reads no tally of it, in either kind of video.
 await start('q4');
 const {experience:x}=await as('Codex','q4')('skills_resolve',{intent:'웃긴 게임 방송 자막 편집',ids:['genre-streamer']});
 expect(JSON.stringify(x??{})).not.toMatch(/seen_so_far|"latest"|of \d+ videos|none against|changed by hand/);
 expect(await m.experience('q4',{genres:['streamer'],tone:'comedy'})).not.toHaveProperty('looked');
 // A focused request names no tone and changes none.
 await as('Codex','p1')('skills_resolve',{intent:'자막만 다듬기',ids:['genre-streamer']});
 const tone=async()=>(await pg.db.query("SELECT tone FROM pd_reviews WHERE project_id='p1'")).rows[0].tone;
 expect(await tone()).toBe('tension');
});
