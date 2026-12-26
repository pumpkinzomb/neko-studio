// Devices and marks on the idea sheet as ordinary records: what an agent placed, what the creator's hand took away
// again, what they tapped on a row. Through the calls everybody uses: the tools of an agent, the save of the editor
// page and the sheet of the Studio page. Nothing here asks anybody anything.
import {expect,it} from 'vitest';
import {clip,draft,studioTest as db} from '../test/memory-studio.mjs';
import {deviceLines} from '../devices.mjs';
import {createProjectTools} from '../project-tools.mjs';
import {createSheetRoute} from '../sheet-route.mjs';
import {createStudioTools} from '../studio-tools.mjs';
import {acceptUnits,codeUnits} from '../compaction.mjs';
import {recordLine} from '../record-lines.mjs';
import {createExperiences} from './experiences.mjs';

const A='local/'+'a'.repeat(64)+'.mp4',origin='http://studio.localhost';
const film=()=>draft(clip('c1',0,{path:A,startMs:1_860_000,durationMs:30_000,cues:[]}),clip('c2',0,{path:A,startMs:0,durationMs:300_000,cues:[]}));
const replay={kind:'replay',at_ms:252_000,beat:'b3',from:{clip_id:'c1',start_ms:5000,duration_ms:10_000},region:{x:52,y:18,w:30,h:34},line:'창문에 눈빛 보임'};
const kit=({stores,home,pg})=>{
 const readProjects=async()=>({sessions:['p1','p2'].map(sessionId=>({sessionId,projectName:'Untitled'}))}),send=(res,status,data)=>Object.assign(res,{status,data}),readBody=async r=>Buffer.from(r.body);
 const page=createStudioTools({root:home,stores,exists:async()=>true,readBody,send}),sheet=createSheetRoute({tools:createProjectTools({home,stores,readProjects}),readBody,send});
 const ask=async(route,method,path,body)=>{const res={setHeader(){}};await route({method,headers:{origin,'content-type':'application/json'},body:JSON.stringify(body)},res,new URL(path,origin));return res};
 const xp=createExperiences(pg.db,'alice',{hold:async()=>{},unsend:async()=>{}});
 return {xp,
  /** The editor page saves what it holds, the way the browser does. */
  byPage:async change=>{const {revision,data}=await stores.edits('timeline').read('p1');expect(await ask(page,'PUT','/api/studio-timeline',{session:'p1',revision,base:revision,data:change(structuredClone(data))})).toMatchObject({status:200})},
  mark:(revision,m)=>ask(sheet,'POST','/api/sheet',{session:'p1',revision,...m}),
  records:async(from={revision:0,message:0,at:null})=>{const r=await xp.recordsOf(pg.db,'p1',from);return {...r,lines:[...r.context,...r.records].map(x=>recordLine(x))}}};
};
const without=(d,...ids)=>({...d,overlays:d.overlays.filter(v=>!ids.includes(v.device?.id))});
const design={starting_point:'footage',promise:'문 뒤에 뭐가 있나',captions:{policy:'where_needed',note:'화면이 말하는 곳은 비움'},beats:[
 {id:'b1',state:'observed',situation:'복도를 걷는다',source:{source_id:A,start_ms:0,end_ms:2000,evidence:'watched'}},
 {id:'b3',state:'observed',situation:'창문을 지나친다',viewer:'눈빛을 놓친다',source:{source_id:A,start_ms:1_865_000,end_ms:1_875_000,evidence:'watched'},devices:[{kind:'replay'},{kind:'arrow'}]}]};

db('a replay an agent placed and the creator took away by hand are two records that name it, its time and its footage',async s=>{
 const {stores,as,m}=s,{byPage,records,xp}=kit(s),agent=as('Claude Code','p1','g1');
 await stores.edits('timeline').save('p1',0,film());await stores.edits('design').save('p1',0,design);
 const {device_id}=await agent('timeline_edit',{operation:'device',revision:1,device:replay});
 await byPage(d=>without(d,device_id));
 await m.measure('p1',{open:true});await s.pg.db.query("UPDATE pd_edit_log SET closed_at=coalesce(closed_at,now())");
 const {records:rows,lines}=await records(),said='다시보기 4:12 ← 원본 31:05–31:15 "창문에 눈빛 보임", b3';
 expect(rows.map(r=>r.kind)).toEqual(['t','h']);
 expect(lines[0]).toBe('[t2] (에이전트가 함 · Claude Code) r1→r2: (연출: '+said+')');
 expect(lines[1]).toBe('[h3] (제작자가 편집기에서 직접 바꿈) r2→r3: (연출 뺌: '+said+')');
 // No file name or path, and nothing about music: a picture track is none.
 expect(rows[0].devices).toEqual([{op:'add',id:device_id,kind:'replay',beat:'b3',at_ms:252_000,source:{id:A,start_ms:1_865_000,end_ms:1_875_000},line:'창문에 눈빛 보임'}]);
 expect(rows[1]).toMatchObject({answers:'t2',on:['layers.count:-']});
 // Read again later, the agent's edit lies behind: it is shown beside the hand that answers it.
 expect((await records({revision:2,message:0,at:null})).lines).toEqual([expect.stringMatching(/^\[t2\] \(앞서 정리됨 · 에이전트가 함/),lines[1]]);
 await s.pg.db.query("UPDATE pd_edit_log SET at=at-interval '2 hours',last_at=last_at-interval '2 hours',closed_at=closed_at-interval '2 hours'");
 const claim=await xp.takeStretch('p1');
 expect(claim.lines).toContain('  다시보기 기획 메모(봄): 창문을 지나친다 / 보는 사람에게: 눈빛을 놓친다');
 expect(claim.header).toContain('자막 방침: 필요한 곳만 (화면이 말하는 곳은 비움)');expect(claim.header).toContain('기획한 연출: 다시보기(b3), 화살표(b3)');
 await xp.storeUnits(claim.claim,{units:[{from:['t2','h3'],situation:'창문을 지나친 뒤',off:'눈빛을 다시 보여 주어 놀랄 틈이 없어진다'}]});
 const [unit]=(await s.pg.db.query('SELECT * FROM pd_experiences')).rows;
 expect(unit).toMatchObject({stage:'director',backing:'hand',gist:'에이전트: 다시보기 넣음. 제작자가 직접: 다시보기 뺌'});
 expect(unit.fact).toContain('제작자가 직접: 다시보기 4:12 ← 원본 31:05–31:15 뺌');
});
db('five arrows placed, three taken away: one hand record, kept by code under the director without any model',async s=>{
 const {stores,as,m}=s,{byPage,records}=kit(s),agent=as('Codex','p1','g2'),ids=[];
 await stores.edits('timeline').save('p1',0,film());
 for(let i=0;i<5;i++)ids.push((await agent('timeline_edit',{operation:'device',revision:1+i,device:{kind:'arrow',at_ms:2000+i*4000,to:{x:30,y:40}}})).device_id);
 await byPage(d=>without(d,ids[0],ids[1],ids[2]));
 await m.measure('p1',{open:true});await s.pg.db.query("UPDATE pd_edit_log SET closed_at=coalesce(closed_at,now())");
 const {records:rows}=await records();
 expect(rows.map(r=>[r.kind,r.devices.map(d=>d.op+' '+d.kind)])).toEqual([['t',Array(5).fill('add arrow')],['h',Array(3).fill('remove arrow')]]);
 // No model and no answer of an agent: code keeps what the hand did, with the edit it answers.
 const units=codeUnits({records:rows},[]).map(({stage,backing,gist})=>({stage,backing,gist}));
 expect(units).toEqual([{stage:'director',backing:'hand',gist:'에이전트: 화살표 넣음. 제작자가 직접: 화살표 뺌'}]);
});
db('trimming what comes before a device, or saving it unchanged, is no change of the device',async s=>{
 const {stores,as,m}=s,{byPage,records}=kit(s),agent=as('Codex','p1','g2');
 await stores.edits('timeline').save('p1',0,film());
 await agent('timeline_edit',{operation:'device',revision:1,device:{kind:'punch_in',at_ms:40_000,duration_ms:2000,region:{x:50,y:20,w:40,h:40}}});
 await byPage(d=>{d.clips[0].durationMs=20_000;return d});await m.measure('p1',{open:true});await s.pg.db.query("UPDATE pd_edit_log SET closed_at=coalesce(closed_at,now())");
 const hand=(await records()).records.at(-1);
 expect(hand).toMatchObject({kind:'h',devices:[]});expect(recordLine(hand)).not.toContain('연출');
});
db('a mark on the sheet is a record of the creator with its place, and never a sentence of theirs that settles something',async s=>{
 const {stores,as}=s,{mark,records}=kit(s);
 await stores.edits('timeline').save('p1',0,film());
 await as('Codex','p1','g2')('design_save',{revision:0,design:{...design,beats:design.beats.map(({source,...b})=>({...b,state:'planned'}))},say:'이렇게 가요'});
 await stores.edits('design').save('p1',1,design);
 expect((await mark(2,{beat:'b3',what:'drop'})).status).toBe(200);
 expect((await mark(3,{beat:'b1',what:'change',text:'걷는 데가 너무 길어: 반만'})).status).toBe(200);
 const {records:rows,lines}=await records();
 expect(lines).toEqual([
  expect.stringMatching(/^\[m\d+\] \(제작자가 시트에서 b3 줄을 뺌: 창문을 지나친다, 원본 31:05–31:15\)$/),
  expect.stringMatching(/^\[m\d+\] \(제작자가 시트에서 b1 줄을 고쳐 달라고 함: 복도를 걷는다, 원본 0:00–0:02\) "걷는 데가 너무 길어: 반만"$/)]);
 const units=rows.map(r=>({from:[r.id],off:'긴장이 풀린다'})),[tap,said]=acceptUnits(units,{records:rows.map(r=>({...r,content:true}))},{writer:'provider'});
 // A tap says what became of a row, not why: no reading is put in the creator's mouth and it stays in this video.
 expect(tap).toMatchObject({off_text:'',reading:'none',backing:'none',gist:'제작자가 시트에서 한 줄을 뺌'});
 expect(said).toMatchObject({reading:'creator',backing:'words'});
 // And it made no lesson and no memory.
 await s.m.consolidate('p1');
 for(const t of ['pd_lessons','pd_memories'])expect((await s.pg.db.query('SELECT 1 FROM '+t)).rowCount).toBe(0);
});
db('a director can leave a finding, and a sheet brings the one-liners along',async s=>{
 const {stores,as}=s,agent=as('Codex','p1','g2');await stores.edits('timeline').save('p1',0,film());
 expect(await agent('skills_resolve',{intent:'컷 정리'})).not.toHaveProperty('devices');
 const {review_revision}=await agent('edit_compare');
 expect((await agent('edit_review',{action:'finding_save',review_revision,revision:1,basis:'timeline_static',role:'director',findings:[{issue:'약속이 지켜졌는지 확인할 수 없음',at_ms:252_000}]})).status).toBe('saved');
 expect(JSON.stringify(await agent('work_trace'))).toContain('"role":"director"');
 await stores.edits('design').save('p1',0,design);
 for(const r of [await agent('skills_resolve',{intent:'컷 정리'}),await agent('design_read')])expect(r.devices).toEqual(deviceLines());
 expect(await agent('skills_resolve',{intent:'연출',blind_source:true})).not.toHaveProperty('devices');
});
db('a paused video leaves no such record',async s=>{
 const {stores,as,m}=s,{byPage,records}=kit(s),agent=as('Codex','p1','g2');
 await stores.edits('timeline').save('p1',0,film());
 await m.change('p1',{type:'settings',channel:'',paused:true,revision:(await m.read('p1')).revision});
 const {device_id}=await agent('timeline_edit',{operation:'device',revision:1,device:replay});await byPage(d=>without(d,device_id));
 await m.measure('p1',{open:true});expect((await records()).records).toEqual([]);
});

db('only a live experience citing the marked plan can ask the next crew to retest it',async s=>{
 const {stores,as,pg,m}=s,{mark,xp}=kit(s),agent=as('PD');
 await stores.edits('timeline').save('p1',0,film());
 const planned={starting_point:'idea',beats:[{id:'face',role:'reaction',state:'planned',situation:'표정이 굳는다'}]};
 const reflection={beat:'face',counter:'원인이 보이지 않는다',alternative:'사건을 먼저 보여준다',reason:'표정이 중심이다',test:'원인을 알아보나'};
 expect(await agent('design_save',{revision:0,design:planned,initial:planned,reflection})).toMatchObject({status:'saved'});
 await stores.edits('timeline').save('p1',1,{...film(),heading:'Second cut'});
 const ask=()=>xp.here('p2',{query:[{text:'공포 게임'}],kind:{}});
 expect(await ask()).toEqual([]);
 expect((await mark(1,{beat:'face',what:'change',text:'공포 게임의 원인이 보이지 않아'})).status).toBe(200);
 await pg.db.query("UPDATE conversation_messages SET created_at=(now()-interval '2 hours')::text WHERE project_id='p1'");
 const claim=await xp.takeStretch('p1');
 const from=claim.ids.filter(id=>id.startsWith('m'));
 expect(from).toHaveLength(1);
 await xp.storeUnits(claim.claim,{units:[{from,off:'공포 게임의 원인이 보이지 않는다'}],named:[0]});
 const [unit]=await ask();
 expect(unit.retest).toContain('Recheck');
 await pg.stores.accounts.ensure('other');
 expect(await createExperiences(pg.db,'other',{}).here('p2',{query:[{text:'공포 게임'}],kind:{}})).toEqual([]);
 await stores.edits('timeline').save('p1',2,{...film(),heading:'Third cut'});
 expect((await ask())[0].retest).toBeUndefined();
 await m.change('p1',{type:'remove_experience',id:unit.id,revision:(await m.read('p1')).revision});
 expect(await ask()).toEqual([]);
});

db('an unanswered replan stays on this account and project, outside shared learning',async({as,pg,home,m})=>{
 const initial={starting_point:'idea',beats:[{id:'face',state:'planned',situation:'A pause'}]};
 const revised={...initial,beats:[{id:'bell',state:'planned',role:'event',situation:'A bell rings'},{...initial.beats[0],role:'reaction',needs:['bell']}]};
 const reflection={beat:'face',counter:'Missing trigger',alternative:'Lead with the bell',reason:'Establish the source',test:'local-bell-hypothesis'};
 const agent=as('First');
 expect(await agent('design_save',{revision:0,initial,design:revised,reflection})).toMatchObject({status:'saved'});
 expect(await agent('design_save',{revision:1,patch:{top:{promise:'A different promise'}}})).toMatchObject({status:'saved'});
 await m.consolidate('p1');
 const args={intent:'Replan the bell scene',role:'writer'};
 const next=await as('Second')('skills_resolve',args);
 expect(next.continuity.planning.recheck).toMatchObject({status:'unverified',scope:'project',choice:'revise',test:reflection.test});
 expect(JSON.stringify(await as('Second','p2')('skills_resolve',args))).not.toContain(reflection.test);
 expect(JSON.stringify(await as('Second')('skills_resolve',{...args,blind_source:true}))).not.toContain(reflection.test);
 await pg.stores.accounts.ensure('other');
 const other=createProjectTools({home,stores:pg.stores.forAccount('other'),readProjects:async()=>({sessions:[{sessionId:'p1',projectName:'Other'}]})});
 const view=await other.call('skills_resolve',{...args,project_id:'p1'},{source:'mcp',author:'Second'});
 expect(view.status).toBe('ok');
 expect(JSON.stringify(view)).not.toContain(reflection.test);
 for(const table of ['pd_experiences','pd_lessons','pd_memories'])expect((await pg.db.query('SELECT 1 FROM '+table)).rowCount).toBe(0);
});
