// The idea sheet: optional fields on the scene design, seen beside the cut. It helps whoever reads it and
// decides nothing: no call here is refused, reordered or held up because of what a sheet says or lacks.
import {afterEach,expect,it} from 'vitest';
import {studio} from './test/core-fixture.mjs';
import {LONG_TALK_MS,beatsOutside,checkDesign,flowFacts,patchDesign,sheetBoard,sheetFacts} from './scene-design.mjs';
import {deviceKinds} from './devices.mjs';
import {draftSheet,intentState,workState} from './work-state.mjs';
import {mediaIdFor} from './project-tools.mjs';

const A='local/'+'a'.repeat(64)+'.mp4',B='local/'+'b'.repeat(64)+'.mp4';
const open=[];
afterEach(async()=>{for(const s of open.splice(0))await s.done()});
const setup=async()=>{const s=await studio({timeline:false});s.stores.sources={list:()=>[A,B],register:()=>false};open.push(s);return s};
const seen=(id,start_ms,end_ms,more={})=>({id,state:'observed',situation:id+' happens',source:{source_id:A,start_ms,end_ms,evidence:'watched'},...more});
const sheet={starting_point:'footage',promise:'문 뒤에 뭐가 있나',runtime_s:60,captions:{policy:'where_needed',note:'속삭임만'},
 opening:{kind:'cold_open',beat:'scream'},ending:{note:'문이 닫힌다',beat:'door'},left_out:[{what:'설정 화면',why:'기다림뿐',source:{source_id:A,start_ms:0,end_ms:5000}}],
 asks:[{id:'q1',q:'얼굴을 가릴까요?',options:['예','아니오']},{id:'q2',q:'욕설은?'}],
 beats:[seen('door',10_000,20_000,{viewer:'문이 이미 열려 있었다',who:['침착맨'],devices:[{kind:'replay',line:'아까 그 문'}],reason:'첫 단서'}),
  seen('chair',40_000,44_000,{viewer:'의자가 움직였다',devices:[{kind:'arrow'}]}),seen('scream',60_000,66_000,{peak:true}),
  {id:'card',state:'planned',situation:'제목 카드',devices:[{kind:'title_card',note:'3초'}]}]};
const clip=(id,startMs,durationMs,more={})=>({id,contentId:A,startMs,durationMs,cues:[],...more});
const stage=(state,name='intent')=>state.stages.find(s=>s.stage===name);

it('keeps every field of the sheet and asks for none of them',async()=>{
 const s=await setup();
 expect(await s.call('design_save',{revision:0,design:sheet})).toMatchObject({status:'saved',revision:1,notes:[]});
 expect((await s.call('design_read')).design).toEqual(sheet);
 for(const kind of deviceKinds)expect((await s.call('design_read',{draft:{starting_point:'idea',beats:[{id:'a',state:'planned',situation:'x',devices:[{kind}]}]}})).status).toBe('ok');
 expect(deviceKinds).toHaveLength(11);
 const wrong=async change=>(await s.call('design_save',{revision:1,design:{...sheet,...change}})).reason;
 expect(await wrong({runtime_s:4})).toMatch(/runtime_s is too small/);
 expect(await wrong({captions:{policy:'some'}})).toMatch(/captions.policy must be one of/);
 expect(await wrong({beats:[seen('a',0,1,{devices:[{kind:'explosion'}]})]})).toMatch(/kind must be one of/);
 // Loose ends of the sheet are notes; the save goes through.
 const loose=await s.call('design_save',{revision:1,design:{...sheet,opening:{kind:'cold_open',beat:'nowhere'},left_out:[{what:'x',why:'y',source:{source_id:'local/'+'c'.repeat(64)+'.mp4'}}],
  beats:[seen('door',0,1000,{viewer:'x',source:{source_id:A,start_ms:0,end_ms:1000,evidence:'asr'}})]}});
 expect(loose).toMatchObject({status:'saved',revision:2});
 expect(loose.notes.map(n=>[n.code,n.ref])).toEqual([['not_seen','door'],['no_such_beat','opening'],['unknown_source','left_out[0]']]);
});
it('changes single rows by beat id and leaves the rest alone',async()=>{
 const before=structuredClone(sheet),{design}=patchDesign(sheet,{top:{runtime_s:90,opening:null},beats:[{id:'chair',viewer:'그림자도 움직였다',devices:null},{id:'end',state:'planned',situation:'끝'}],remove:['card']});
 expect(sheet).toEqual(before);
 expect(design).toMatchObject({runtime_s:90,promise:sheet.promise});
 expect(design).not.toHaveProperty('opening');
 expect(design.beats.map(b=>b.id)).toEqual(['door','chair','scream','end']);
 expect(design.beats[0]).toBe(sheet.beats[0]);
 expect(design.beats[1]).toEqual({...seen('chair',40_000,44_000),viewer:'그림자도 움직였다'});
 const s=await setup();
 const nothing=await s.call('design_save',{revision:0,patch:{beats:[{id:'door',reason:'x'}]}});
 expect(nothing).toMatchObject({status:'invalid',reason:expect.stringContaining('no beat door yet')});
 await s.call('design_save',{revision:0,design:sheet});
 expect(await s.call('design_save',{revision:0,patch:{top:{runtime_s:90}}})).toEqual({status:'conflict',revision:1});
 for(const [args,reason] of [[{patch:{remove:['gone']}},'no beat gone'],[{patch:{beats:[{id:'door',reson:'x'}]}},'unknown argument design.beats[0].reson'],
  [{patch:{top:{beats:[]}}},'patch.beats'],[{patch:{remove:sheet.beats.map(b=>b.id)}},'at least 1'],[{},'Pass design, or patch'],[{design:sheet,patch:{}},'Pass design, or patch']])
  expect(await s.call('design_save',{revision:1,...args})).toMatchObject({status:'invalid',reason:expect.stringContaining(reason)});
 expect((await s.call('design_read')).revision).toBe(1);
});
it('signs reactions and answers with who called, whatever the call claims',async()=>{
 const s=await setup(),studioCall={source:'studio',author:'Studio'},read=async()=>(await s.call('design_read')).design;
 await s.call('design_save',{revision:0,design:sheet});
 await s.call('design_save',{revision:1,patch:{beats:[{id:'chair',reaction:{what:'drop',text:'너무 흔해',by:'creator',at:'yesterday'}}],top:{answers:[{ask:'q1',text:'아니오',by:'creator'}]}}});
 const told=await read();
 expect(told.beats[1].reaction).toEqual({what:'drop',text:'너무 흔해',by:'told',at:expect.stringMatching(/^\d{4}-.*Z$/)});
 expect(told.answers).toEqual([{ask:'q1',text:'아니오',by:'told',at:expect.any(String)}]);
 // The creator in Studio; the other answer stays as it was.
 await s.call('design_save',{revision:2,patch:{beats:[{id:'door',reaction:{what:'keep'}}],top:{answers:[{ask:'q2',text:'살려요'}]}}},studioCall);
 const own=await read();
 expect(own.beats[0].reaction).toMatchObject({what:'keep',by:'creator'});
 expect(own.answers).toEqual([told.answers[0],{ask:'q2',text:'살려요',by:'creator',at:expect.any(String)}]);
 // An agent that sends the whole back does not become the author of what the creator said, and a new word is its own.
 await s.call('design_save',{revision:3,design:own});
 expect(await read()).toEqual(own);
 await s.call('design_save',{revision:4,design:{...own,beats:[{...own.beats[0],reaction:{...own.beats[0].reaction,what:'drop'}},...own.beats.slice(1)]}});
 expect((await read()).beats[0].reaction).toMatchObject({what:'drop',by:'told'});
});
it('hands the open questions to whoever talks with the creator, until either side has the answer',async()=>{
 const s=await setup(),studioCall={source:'studio',author:'Studio'},B2={author:'Another agent'};
 const saved=await s.call('design_save',{revision:0,design:sheet});
 expect(saved.ask_creator).toEqual({questions:sheet.asks,how:expect.stringMatching(/your own conversation.*design_save patch\.top\.answers/)});
 expect(saved.ask_creator.how).not.toMatch(/must|required|mandatory|have to|should/i);
 expect((await s.call('design_read')).ask_creator).toEqual(saved.ask_creator);
 // An agent that joins later has them too, short, beside the count.
 const state=async(who)=>(await s.call('project_read',{},who)).work_state;
 expect((await state(B2)).ask_creator).toEqual({questions:['q1 얼굴을 가릴까요? (예 / 아니오)','q2 욕설은?'],record:'design_save revision 1 patch.top.answers'});
 expect(stage(await state()).detail).toContain('2 questions open');
 // Heard in the conversation: closed, and no news to the agents.
 const told=await s.call('design_save',{revision:1,patch:{top:{answers:[{ask:'q2',text:'살려요'}]}}});
 expect(told.ask_creator.questions).toEqual([sheet.asks[0]]);
 expect(stage(await state()).detail).toContain('1 question open');expect(await state()).not.toHaveProperty('answered');
 // Tapped in Studio: closed, and each agent hears it once, in whichever reply comes first.
 expect(await s.call('design_save',{revision:2,patch:{top:{answers:[{ask:'q1',text:'예'}]}}},studioCall)).not.toHaveProperty('ask_creator');
 const cut=await s.call('timeline_import',{revision:0,timeline:{heading:'',clips:[clip('one',10_000,6000)]}});
 expect(cut.work_state.answered).toEqual(['q1 얼굴을 가릴까요? = 예']);
 expect(cut.work_state).not.toHaveProperty('ask_creator');expect(stage(cut.work_state).detail).not.toContain('open');
 expect(await state()).not.toHaveProperty('answered');
 const other=await s.call('design_read',{},B2);
 expect(other.answered).toEqual(['q1 얼굴을 가릴까요? = 예']);expect(other).not.toHaveProperty('ask_creator');expect(await state(B2)).not.toHaveProperty('answered');
 // Another mind is news again. Somebody working blind hears nothing and uses nothing up.
 await s.call('design_save',{revision:3,patch:{top:{answers:[{ask:'q1',text:'아니오'}]}}},studioCall);
 expect(JSON.stringify(await s.call('project_read',{blind_source:true}))).not.toMatch(/얼굴|answered|ask_creator/);
 expect((await state()).answered).toEqual(['q1 얼굴을 가릴까요? = 아니오']);
});
it('keeps an answer with its question, and takes an id used again for a new one',async()=>{
 const s=await setup(),studioCall={source:'studio',author:'Studio'},read=async()=>(await s.call('design_read')).design;
 await s.call('design_save',{revision:0,design:sheet});
 await s.call('design_save',{revision:1,patch:{top:{answers:[{ask:'q1',text:'예'}]}}},studioCall);
 // A whole sheet without the answer does not ask again.
 expect((await s.call('design_save',{revision:2,design:sheet})).ask_creator.questions).toEqual([sheet.asks[1]]);
 expect((await read()).answers).toMatchObject([{ask:'q1',text:'예',by:'creator'}]);
 const next=await s.call('design_save',{revision:3,patch:{top:{asks:[{id:'q1',q:'제목을 넣을까요?'}]}}});
 expect(next.ask_creator.questions).toEqual([{id:'q1',q:'제목을 넣을까요?'}]);expect(await read()).not.toHaveProperty('answers');
 // Many rounds of questions never fill the list up.
 let design={...sheet,answers:undefined};
 for(let i=0;i<20;i++)design=patchDesign(patchDesign(design,{top:{asks:[{id:'r'+i,q:'?'+i}]}}).design,{top:{answers:[{ask:'r'+i,text:'네'}]}}).design;
 expect(design.answers).toHaveLength(12);expect(design.answers.at(-1).ask).toBe('r19');
});
it('posts the idea to the chat only when it is said, pointing at the version',async()=>{
 const s=await setup(),notes=()=>s.stores.conversations().recent('p1',20);
 await s.call('design_save',{revision:0,design:sheet});
 expect(notes()).toEqual([]);
 const said=await s.call('design_save',{revision:1,patch:{top:{runtime_s:70}},say:'문 하나로 1분.'});
 expect(said).toMatchObject({status:'saved',revision:2,message_id:notes()[0].id});
 expect(notes()).toMatchObject([{role:'note',author:'Agent',text:'문 하나로 1분.',meta:{source:'mcp',kind:'proposal',stage:'proposal',baseRevision:0,sheet:2}}]);
 expect((await s.call('conversation_read')).messages.at(-1)).toMatchObject({stage:'proposal',baseRevision:0,sheet:2});
 // Nothing is posted for a save that did not happen, and a chat that cannot be written does not undo one that did.
 expect((await s.call('design_save',{revision:1,design:sheet,say:'다시'})).status).toBe('conflict');
 expect(notes()).toHaveLength(1);
 const chat=s.stores.conversations;
 s.stores.conversations=()=>{throw Error('down')};
 expect(await s.call('design_save',{revision:2,design:sheet,say:'다시'})).toMatchObject({status:'saved',revision:3,message_id:null});
 s.stores.conversations=chat;
});
it('finds the beats in the cut again after a trim, a split, a new order and another speed',async()=>{
 const s=await setup(),facts=async()=>{const {link,not_in_cut,cut_without_beat}=await s.call('design_read');return {link:Object.fromEntries(link.map(l=>[l.beat,l.in_cut.map(c=>[c.clip_id,c.out_ms,c.ms])])),not_in_cut,cut_without_beat}};
 await s.call('design_save',{revision:0,design:sheet});
 await s.call('timeline_import',{revision:0,timeline:{heading:'',clips:[clip('one',8000,14_000),clip('two',30_000,20_000),clip('other',10_000,3000,{contentId:B})]}});
 expect(await facts()).toEqual({link:{door:[['one',2000,10_000]],chair:[['two',24_000,4000]],scream:[]},not_in_cut:['scream'],cut_without_beat:[{clip_id:'other',out_ms:34_000,ms:3000}]});
 await s.call('timeline_edit',{revision:1,operation:'clip_trim',clip_id:'one',start_ms:15_000,duration_ms:4000});
 expect((await facts()).link).toEqual({door:[['one',0,4000]],chair:[['two',14_000,4000]],scream:[]});
 // Split through the middle of the beat: both halves carry it.
 const split=await s.call('timeline_edit',{revision:2,operation:'clip_split',clip_id:'two',at_ms:12_000});
 expect(split.status,split.reason).toBe('saved');
 const halves=(await facts()).link.chair;
 expect(halves).toHaveLength(2);
 expect(halves.reduce((n,[,,ms])=>n+ms,0)).toBe(4000);
 await s.call('timeline_edit',{revision:3,operation:'clip_move',clip_id:'one',index:2});
 expect((await facts()).link.door).toEqual([['one',20_000,4000]]);
 await s.call('timeline_edit',{revision:4,operation:'speed',clip_id:'one',rate:2});
 const fast=await facts();
 expect(fast.link.door[0][0]).toBe('one');expect(fast.link.door[0][2]).toBeLessThanOrEqual(4000);
 // Trimmed to beside the beat: it is out, and nothing had to be told so.
 await s.call('timeline_edit',{revision:5,operation:'clip_remove',clip_id:'one'});
 expect((await facts()).not_in_cut).toEqual(['door','scream']);
});
it('counts exactly at the edges, for a whole source, for project files and for long lists',()=>{
 const at=(b,c)=>beatsOutside({beats:[b]},[{id:'c',path:A,startMs:5000,durationMs:1000,...c}]);
 expect(at(seen('a',6000,7000),{})).toEqual(['a']);
 expect(at(seen('a',5999,7000),{})).toEqual([]);
 expect(at(seen('a',6000,7000),{rate:2})).toEqual([]);
 expect(at({...seen('a'),source:{source_id:A,evidence:'frame'}},{})).toEqual([]);
 const file='uploads/a.mp4',own={...seen('a',5000,6000),source:{source_id:mediaIdFor('p1',file),start_ms:5000,end_ms:6000,evidence:'frame'}};
 const cut={clips:[{id:'c',path:file,startMs:5000,durationMs:1000,cues:[{text:'x'},{text:'y'},{text:'z'}]}]};
 expect(sheetFacts({beats:[own]},{revision:4,data:cut},p=>mediaIdFor('p1',p))).toMatchObject({timeline_revision:4,not_in_cut:[],captions:{cues:3,per_minute:180}});
 const many={clips:Array.from({length:50},(_,i)=>({id:'c'+i,path:A,startMs:i<25?0:90_000,durationMs:1000,cues:[]}))};
 const facts=sheetFacts({beats:[seen('a',0,1000)]},{revision:1,data:many});
 expect(facts.link[0]).toMatchObject({more:5});expect(facts.link[0].in_cut).toHaveLength(20);
 expect(facts.cut_without_beat).toHaveLength(20);expect(facts.cut_without_beat_total).toBe(25);
});
it('states the sheet as facts, and never lets it set the state or the next step',()=>{
 const data=(...clips)=>({clips:clips.map(([id,startMs,durationMs])=>({id,path:A,startMs,durationMs,cues:[{text:'x',startMs:0,endMs:900}]})),markers:[{id:'m',at:0,label:'door',color:0}]});
 const base={project_id:'p1',revision:2,messages:[],observations:[],linked:[],design:sheet,design_revision:3};
 const part=workState({...base,data:data(['one',10_000,60_000/2],['two',100_000,30_000])}).state;
 expect(stage(part)).toEqual({stage:'intent',state:'done',detail:'문 뒤에 뭐가 있나 · planned 1:00, the cut runs 1:00 · sheet r3 · 4 beats, 2 not in the cut · captions: only where needed, the cut has 2 · 2 questions open'});
 const full=workState({...base,data:data(['one',10_000,60_000])}).state;
 expect(stage(full).detail).toContain('sheet r3 · 4 beats · captions');
 expect(stage(full).state).toBe('done');
 expect(part.next).toMatchObject({stage:'captions',tool:'local_captions'});
 expect(full.next).toEqual(part.next);
 // Before a cut there is nothing to be missing from.
 expect(stage(workState({...base,revision:0,data:{}}).state)).toMatchObject({state:'done',detail:'문 뒤에 뭐가 있나 · sheet r3 · 4 beats · captions: only where needed · 2 questions open'});
 // Marker names still speak for a plan without a design, and no longer for one with it.
 const plan={goal:'g',scenes:[{id:'door',seconds:30},{id:'attic',seconds:30}]},cut=data(['one',10_000,60_000]);
 expect(intentState({revision:2,data:cut,book:{plan}}).detail).toContain('planned beats without a marker: attic');
 expect(intentState({revision:2,data:cut,book:{plan},design:sheet}).detail).not.toContain('marker');
 expect(JSON.stringify([part,full])).not.toMatch(/must|required|mandatory|warning|have to|should/i);
});
it('offers a filled-in sheet only before a cut, when somebody noted what is in the footage',async()=>{
 const s=await setup(),offer=async(args={})=>(await s.call('project_read',{include_progress:true,...args})).work_state.offers.intent;
 const note=(n,channel='image')=>({id:'n'+n,kind:'observation',channel,source_id:A,start_ms:n*10_000,end_ms:n*10_000+3000,evidence:'frame',text:'장면 '+n});
 expect((await offer()).tool).toBe('conversation_append');
 await s.call('source_record',{revision:0,items:[note(99,'speech')]});
 expect((await offer()).tool).toBe('conversation_append');
 await s.call('source_record',{revision:1,items:Array.from({length:20},(_,i)=>note(20-i))});
 const idea=await offer();
 expect(idea).toMatchObject({tool:'design_save',arguments:{project_id:'p1',revision:0,design:{starting_point:'footage'}}});
 const {beats,left_out}=idea.arguments.design;
 expect(beats).toHaveLength(8);expect(left_out).toHaveLength(3);
 expect(beats.map(b=>b.source.start_ms)).toEqual([...beats.map(b=>b.source.start_ms)].sort((a,b)=>a-b));
 expect(beats[0]).toEqual({id:'b1',state:'observed',situation:'장면 1',source:{source_id:A,start_ms:10_000,end_ms:13_000,evidence:'frame'},viewer:'…'});
 expect(JSON.stringify(idea)).not.toMatch(/must|required|mandatory|warning|have to|should/i);
 // A small or delegated request hears nothing of it; a discussion does.
 const small=async collaboration_intent=>(await s.call('skills_resolve',{intent:'편집',collaboration_intent})).work_state;
 for(const kind of ['adjust','direct'])expect(JSON.stringify(await small(kind))).not.toContain('design_save');
 // Without a sheet every tool works as always, and once there is a cut the offer is today's.
 const cut=await s.call('timeline_import',{revision:0,timeline:{heading:'',clips:[clip('one',10_000,6000)]}});
 expect(cut.status).toBe('saved');
 expect((await offer()).tool).toBe('conversation_append');
 // Sent as it is, the draft is a sheet, and nothing offers another one.
 const {project_id,...args}=idea.arguments;
 expect((await s.call(idea.tool,args)).status).toBe('saved');
 expect(await offer()).toBeUndefined();
 expect(draftSheet({observations:[]})).toBeNull();
});
it('lets every edit go against the sheet without a word',async()=>{
 const run=async design=>{
  const s=await setup();
  if(design)await s.call('design_save',{revision:0,design});
  const all=[await s.call('timeline_import',{revision:0,timeline:{heading:'',clips:[clip('one',90_000,6000,{cues:[{text:'전부 자막',startMs:0,endMs:2000}]}),clip('two',120_000,6000)]}}),
   await s.call('timeline_edit',{revision:1,operation:'zoom',clip_id:'one',zoom:2}),await s.call('timeline_edit',{revision:2,operation:'clip_remove',clip_id:'two'})];
  return all.map(({work_state,...reply})=>({reply,next:work_state.next?.stage}));
 };
 expect(await run({...sheet,captions:{policy:'none'}})).toEqual(await run());
});

// ---------------------------------------------------------------- the cut in edit order

const cutOf=(...clips)=>({revision:7,data:{clips:clips.map(([id,startMs,durationMs,more={}])=>({id,path:A,startMs,durationMs,cues:[],...more}))}});
const board=(beats,cut,more={})=>sheetBoard({starting_point:'footage',beats,...more},cut);
it('lists every clip of the cut for the page while an agent still gets twenty',()=>{
 // 41 clips; rows cover the odd ones, so 21 are unlinked: more than a capped list can say.
 const clips=Array.from({length:41},(_,i)=>['c'+i,i*10_000,3000+i]),cut=cutOf(...clips);
 const beats=clips.flatMap(([,at],i)=>i%2?[seen('b'+i,at,at+3000+i)]:[]),b=board(beats,cut);
 expect(b.segments).toHaveLength(41);expect(b.segments.map(s=>s.clip_id)).toEqual(clips.map(c=>c[0]));
 expect(b.totals).toMatchObject({clips:41,linked:{clips:20},unlinked:{clips:21}});
 // Nothing is counted twice or left out: the parts are the whole.
 expect(b.totals.linked.ms+b.totals.unlinked.ms+b.totals.partial.ms).toBe(b.total_ms);
 expect(b.segments.reduce((n,s)=>n+s.ms,0)).toBe(b.total_ms);
 expect(b.segments.at(-1).out_ms+b.segments.at(-1).ms).toBe(b.total_ms);
 const u=b.segments.filter(s=>s.state==='unlinked');
 expect(u).toHaveLength(21);expect(u.every(s=>s.beats.length===0&&Number.isInteger(s.out_ms))).toBe(true);
 // The agent's lists keep their limit, with the same totals beside them.
 const facts=sheetFacts({beats},cut);
 expect(facts.cut_without_beat).toHaveLength(20);expect(facts.cut_without_beat_total).toBe(21);
 expect(facts.flow).toMatchObject({clips:41,unlinked:{clips:21,ms:b.totals.unlinked.ms},total_ms:b.total_ms});
 expect(JSON.stringify(facts.flow).length).toBeLessThan(1200);expect(facts).not.toHaveProperty('board');
 expect(sheetBoard({beats},{revision:0})).toBeNull();expect(flowFacts(null)).toBeUndefined();
});
it('tells a row spread over clips from one only partly in, and footage shown again from both',()=>{
 const b=board([seen('walk',10_000,40_000),seen('half',100_000,120_000),seen('first',200_000,210_000),seen('line',204_000,206_000)],
  cutOf(['a',10_000,12_000],['b',22_000,18_000],['c',100_000,5000],['d',195_000,20_000],['x',500_000,4000],['e',204_000,2000]),{ending:{note:'again',beat:'line'}});
 const row=id=>b.beats.find(x=>x.beat===id),clip=id=>b.segments.find(x=>x.clip_id===id);
 // Two clips that follow each other in the footage: one row, in whole, not a repeat.
 expect(row('walk')).toMatchObject({state:'in',parts:[{clip_id:'a',out_ms:0,ms:12_000},{clip_id:'b',out_ms:12_000,ms:18_000}],go:{clip_id:'a',out_ms:0},covered_ms:30_000});
 expect(row('walk').reused).toBeUndefined();
 expect(row('half')).toMatchObject({state:'partial',source_ms:20_000,covered_ms:5000});
 // The clip shows five seconds before the row and five after it: partly linked, and the row starts inside it.
 expect(clip('d')).toMatchObject({state:'partial',covered_ms:10_000,beats:[{beat:'first',out_ms:40_000,ms:10_000},{beat:'line',out_ms:44_000,ms:2000}],reused_at:[{clip_id:'e',out_ms:59_000}]});
 // Two rows on the same seconds are that footage once.
 expect(clip('e')).toMatchObject({state:'linked',out_ms:59_000,covered_ms:2000,reuse_of:[{clip_id:'d',out_ms:35_000}]});
 expect(row('first')).toMatchObject({reused:true,go:{clip_id:'d',out_ms:40_000}});
 // The ending is where its row is seen last; any other row is where it is seen first.
 expect(row('line')).toMatchObject({reused:true,go:{clip_id:'e',out_ms:59_000}});
 expect(b.totals).toMatchObject({linked:{clips:4,ms:37_000},partial:{clips:1,ms:20_000},unlinked:{clips:1,ms:4000},reused:{clips:1,ms:2000}});
 expect(b.checks).toMatchObject({beats_partial:['half'],beats_out:[]});
 expect(flowFacts(b)).toMatchObject({reused_at:[{clip_id:'e',out_ms:59_000,ms:2000,first_at_ms:35_000}],beats_partly_in_cut:['half']});
});
it('counts a join and a changed speed once, in the time of the cut',()=>{
 // b runs at double speed and dissolves into c for a second.
 const cut=cutOf(['a',0,4000],['b',10_000,6000,{rate:2,join:{to:'c',type:'dissolve',durationMs:1000}}],['c',40_000,5000]);
 const b=board([seen('fast',14_000,22_000),seen('tail',40_000,45_000)],cut),[a,f,c]=b.segments;
 expect(b.total_ms).toBe(14_000);expect([a.ms,f.ms,c.ms]).toEqual([4000,5000,5000]);expect(f).toMatchObject({shown_ms:6000,rate:2,source:{start_ms:10_000,end_ms:22_000}});
 // Four seconds of footage at double speed are two seconds in; the row starts two seconds into the clip.
 expect(f.beats).toEqual([{beat:'fast',out_ms:6000,ms:4000}]);
 // What the join hides behind the next clip belongs to the next clip.
 expect(f).toMatchObject({state:'partial',covered_ms:3000});expect(c).toMatchObject({out_ms:9000,state:'linked',covered_ms:5000});
 expect(b.totals.linked.ms+b.totals.partial.ms+b.totals.unlinked.ms).toBe(14_000);
 const e=b.checks.evidence;expect(e.watched_ms+e.not_watched_ms+e.no_row_ms).toBe(14_000);
 expect(Object.values(b.checks.role_ms).reduce((n,x)=>n+x,0)).toBe(14_000);
});
it('says what a clip is only from what somebody wrote, and never calls a transcript a viewing',()=>{
 const heard=(id,a,z,more)=>seen(id,a,z,{source:{source_id:A,start_ms:a,end_ms:z,evidence:'asr'},...more});
 // Captions on a clip, or none, change nothing.
 const cut=cutOf(['room',0,5000],['bang',10_000,3000,{cues:[{text:'쾅',startMs:0,endMs:900}]}],['face',20_000,2000],['chat',30_000,40_000,{cues:[{text:'말',startMs:0,endMs:900}]}],['more',70_000,30_000],['quiet',200_000,9000]);
 const beats=[seen('room',0,5000,{role:'space'}),seen('bang',10_000,13_000,{role:'event'}),seen('face',20_000,22_000,{role:'reaction',needs:['bang']}),
  heard('chat',30_000,70_000,{role:'talk'}),heard('more',70_000,100_000,{role:'talk'}),heard('late',300_000,301_000,{role:'reaction',needs:['gone']}),seen('gone',400_000,401_000,{role:'event'}),seen('lone',500_000,501_000,{role:'reaction'})];
 const b=board(beats,cut),bare=board(beats.map(({role,...x})=>x),cut);
 expect(b.checks.role_ms).toEqual({space:5000,event:3000,reaction:2000,talk:70_000,unlinked:9000});
 expect(bare.checks.role_ms).toEqual({unknown:80_000,unlinked:9000});expect(bare.checks).toMatchObject({beats_without_role:8,talk_runs:[],reactions:[]});
 expect(b.segments.map(s=>s.role)).toEqual(['space','event','reaction','talk','talk',undefined]);
 // Seventy seconds were only read, and say so.
 expect(b.checks.evidence).toEqual({watched_ms:10_000,not_watched_ms:70_000,no_row_ms:9000});
 expect(b.checks.reactions).toEqual([{beat:'face',out_ms:8000,causes:[{beat:'bang',clip_id:'bang',out_ms:5000}],state:'ok'},
  {beat:'late',causes:[{beat:'gone'}],state:'not_in_cut'},{beat:'lone',causes:[],state:'no_cause'}]);
 // Talk from end to end over two clips is one run; its length is said, and nothing is made of it.
 expect(LONG_TALK_MS).toBe(60_000);expect(b.checks).toMatchObject({talk_runs:[{clip_id:'chat',out_ms:10_000,ms:70_000,clips:2}],longest_talk_ms:70_000});
 expect(flowFacts(b)).toMatchObject({long_talk:[{out_ms:10_000,ms:70_000}],reactions_to_check:[{beat:'late',state:'not_in_cut'},{beat:'lone',state:'no_cause'}]});
 expect(JSON.stringify(flowFacts(b))).not.toMatch(/ratio|percent|must|should|too (long|much)/i);
 // A reaction placed before the picture it answers is said by where both are.
 const early=board([seen('bang',10_000,13_000,{role:'event'}),seen('face',20_000,22_000,{role:'reaction',needs:['bang']})],cutOf(['face',20_000,2000],['bang',10_000,3000]));
 expect(early.checks.reactions[0]).toMatchObject({out_ms:0,causes:[{out_ms:2000}],state:'cause_after'});
 // The sheet itself only notes it, and saves.
 const notes=checkDesign({starting_point:'footage',beats}).notes.map(n=>[n.code,n.ref]);
 expect(notes).toContainEqual(['reaction_no_cause','lone']);expect(notes).not.toContainEqual(['role_not_seen','chat']);
 expect(checkDesign({starting_point:'footage',beats:[heard('x',0,1000,{role:'event'})]})).toMatchObject({status:'ok',notes:[{code:'role_not_seen',ref:'x'}]});
});
it('takes a role like any other optional field, and gives the whole board to the page only',async()=>{
 const s=await setup(),beats=[seen('door',10_000,20_000,{role:'space'}),seen('scream',60_000,66_000,{role:'reaction',needs:['door']})];
 expect(await s.call('design_save',{revision:0,design:{starting_point:'footage',beats}})).toMatchObject({status:'saved',notes:[]});
 expect((await s.call('design_save',{revision:1,design:{starting_point:'footage',beats:[seen('door',0,1,{role:'vibe'})]}})).reason).toMatch(/role must be one of/);
 await s.call('timeline_import',{revision:0,timeline:{heading:'',clips:[clip('one',10_000,6000),clip('two',300_000,2000),clip('three',60_000,6000)]}});
 const agent=await s.call('design_read');
 expect(agent).not.toHaveProperty('board');expect(agent.flow).toMatchObject({clips:3,unlinked:{clips:1,ms:2000},role_ms:{space:6000,reaction:6000,unlinked:2000}});
 const page=await s.tools.call('design_read',{project_id:'p1'},{source:'studio',author:'Studio'});
 expect(page.board.segments.map(x=>[x.clip_id,x.out_ms,x.state])).toEqual([['one',0,'linked'],['two',6000,'unlinked'],['three',8000,'linked']]);
 expect(page.board.checks.reactions).toEqual([{beat:'scream',out_ms:8000,causes:[{beat:'door',clip_id:'one',out_ms:0}],state:'ok'}]);
});
