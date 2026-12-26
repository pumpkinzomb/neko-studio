// Which version the creator went with, on PostgreSQL. Only what they opened and rendered themselves is a choice,
// and a choice of a whole cut shares its credit among everything that differed.
import {expect,it} from 'vitest';
import {clip,draft,studioTest as db} from '../test/memory-studio.mjs';
import {createProjectTools} from '../project-tools.mjs';
import {pickFacts,pickOf} from '../reactions.mjs';

const at=n=>new Date(Date.UTC(2026,10,n)).toISOString();
it('takes a version for chosen only when the creator opened and rendered it',()=>{
 const turns=[{at:4,from:'a',hand:true},{at:7,from:'b',hand:true}],active={id:'a'};
 expect(pickOf({turns,active,renders:[{revision:8,at:at(2)}]})).toMatchObject({revision:8,over:[6]});
 expect(pickOf({turns,active,renders:[{revision:5,at:at(2)}]})).toMatchObject({revision:5,over:[3]});
 // The render before the other version was ever opened compares nothing.
 expect(pickOf({turns,active,renders:[{revision:2,at:at(2)}]})).toBe(null);
 // The last render counts, whatever order the rows come in.
 expect(pickOf({turns,active,renders:[{revision:8,at:at(5)},{revision:5,at:at(3)}]})).toMatchObject({revision:8});
 // An agent switched, nobody rendered, the render came from no saved revision, or nothing ever switched.
 expect(pickOf({turns:turns.map(({hand,...t})=>t),active,renders:[{revision:8,at:at(2)}]})).toBe(null);
 for(const x of [{turns,active,renders:[]},{turns,active,renders:[{revision:null,at:at(2)}]},{turns:[],active,renders:[{revision:8,at:at(2)}]}])expect(pickOf(x)).toBe(null);
 // The creator left b for c; a was only ever replaced by an agent.
 expect(pickOf({turns:[{at:4,from:'a'},{at:7,from:'b',hand:true}],active:{id:'c'},renders:[{revision:9,at:at(2)}]})).toMatchObject({over:[6]});
});
it('credits only what sets the chosen version apart from every other one, and counts all that differed',()=>{
 const cues=ms=>[{text:'오늘도 채팅창이 시끄럽네요 여러분 안녕하세요',startMs:0,endMs:ms}],cut=(ms,zoom=1)=>draft(clip('c1',0,{cues:cues(ms),zoom}),clip('c2',1,{cues:cues(ms),zoom}));
 const one=pickFacts(cut(2600),[cut(1500)]);
 expect([one.facts.map(f=>f.subject),one.differ]).toEqual([['captions.on_screen:+'],1]);
 const two=pickFacts(cut(2600,1.4),[cut(1500),cut(1500,1.4)]);
 expect([two.facts.map(f=>f.subject),two.differ]).toEqual([['captions.on_screen:+'],2]);
 // The other side of the same comparison is the opposite.
 expect(pickFacts(cut(1500),[cut(2600)]).facts.map(f=>f.subject)).toEqual(['captions.on_screen:-']);
 // Whole cuts without a clip in common are compared by their averages, and equal ones differ in nothing.
 const other=draft(clip('x1',5,{cues:cues(3000)}),clip('x2',6,{cues:cues(3000)}));
 expect(pickFacts(other,[cut(1500)]).facts.map(f=>f.subject)).toEqual(['captions.on_screen:+']);
 expect(pickFacts(cut(1500),[cut(1500)])).toEqual({facts:[],differ:0});
});

const line=(n,zoom,ms)=>clip('c'+n,n-1,{zoom,cues:[{text:'오늘도 채팅창이 시끄럽네요 여러분 안녕하세요',startMs:0,endMs:ms}]});
const version=(zoom,ms)=>draft(line(1,zoom,ms),line(2,zoom,ms),line(3,zoom,ms));
const rows=async(pg,where='true')=>(await pg.db.query('SELECT * FROM pd_lessons WHERE valid_to IS NULL AND '+where)).rows;
/** An agent makes version B next to A. Whoever is `who` opens B; `render` is where the creator renders. */
async function twoVersions({as,home,stores,readProjects,p='p1',zoom=1.4}){
 const studio=(tool,args={})=>createProjectTools({home,stores,readProjects}).call(tool,{project_id:p,...args},{source:'studio',author:'Studio'}),agent=as('A',p);
 const now=async()=>(await studio('edit_compare')).review_revision;
 await stores.edits('timeline').save(p,0,version(1,1500));
 const a=await agent('edit_review',{action:'cut_save',review_revision:await now(),label:'A'});
 let made=await agent('timeline_edit',{operation:'caption_direct',revision:1,lines:['c1','c2','c3'].map(clip_id=>({clip_id,cue_index:0,start_ms:0,end_ms:2600,text:'오늘도 채팅창이 시끄럽네요 여러분 안녕하세요'}))});
 if(zoom!==1)for(const clip_id of ['c1','c2','c3'])made=await agent('timeline_edit',{operation:'zoom',clip_id,zoom,revision:made.revision});
 expect(made.status).toBe('saved');
 const kept=await agent('edit_review',{action:'cut_save',review_revision:await now(),label:'B'});
 return {studio,agent,a,kept,made,now,open:async(id,by=studio)=>{const done=await by('edit_review',{action:'cut_switch',review_revision:await now(),cut_id:id});expect(done).toEqual(expect.objectContaining({status:'saved',revision:expect.any(Number)}))}};
}
const projects=ids=>async()=>({sessions:ids.map(sessionId=>({sessionId,projectName:'Untitled'}))});

db('learns from the version the creator rendered, sharing the credit, and follows a change of mind',async({as,home,stores,settle,m,pg,revision,known})=>{
 await known('p1','captions.on_screen:+','framing.zoom:+');
 const v=await twoVersions({as,home,stores,readProjects:projects(['p1'])});
 expect(v.a.status).toBe('saved');expect(v.kept.status).toBe('saved');
 // Kept and switched by an agent, rendered by the creator: no choice between the two.
 await v.open(v.a.id,v.agent);await v.open(v.kept.id,v.agent);await m.rendered('p1',await revision('p1'));await settle();
 expect(await rows(pg,"origin='chosen'")).toEqual([]);
 // The creator opens A, looks, goes back to B and renders that.
 await v.open(v.a.id);await v.open(v.kept.id);await settle();
 expect(await rows(pg,"origin='chosen'")).toEqual([]);
 await m.rendered('p1',await revision('p1'));await settle();
 const learned=await rows(pg);
 const picks=()=>learned.flatMap(r=>r.sources.filter(s=>s.kind==='chose'&&!s.void).map(s=>[r.evidence.subject,s.for,s.share]));
 expect(picks().map(p=>p[0]).sort()).toEqual(['captions.on_screen:+','framing.zoom:+']);
 for(const [,side,share] of picks()){expect(side).toBe(1);expect(share).toBeCloseTo(1/3)}
 // A third of a reaction is far below what one direct edit does.
 for(const r of learned)expect(r.strength).toBeLessThan(.15);
 // Then the creator renders A after all: one choice per video, now the other way.
 await v.open(v.a.id);await m.rendered('p1',await revision('p1'));await settle();
 const turned=(await rows(pg)).flatMap(r=>r.sources.filter(s=>s.kind==='chose'&&!s.void).map(s=>(r.evidence.subject.endsWith('+')?1:-1)*s.for));
 expect(turned).toEqual([-1,-1]);
 // Nothing new happened, so nothing is written.
 const state=async()=>(await pg.db.query('SELECT xmin::text FROM pd_lessons')).rows.map(r=>r.xmin).join();
 const before=await state();await settle();expect(await state()).toBe(before);
 expect(JSON.stringify((await m.ledger('p1')).map(t=>t.reactions))).not.toMatch(/채팅창|"A"|"B"/);
});
db('says that two things always chosen together cannot be told apart, until one is chosen alone',async({as,home,stores,settle,m,pg,revision,known})=>{
 await known('p1','captions.on_screen:+','framing.zoom:+');
 const readProjects=projects(['p1','p2','p3','p4']);
 for(const p of ['p1','p2']){
  const v=await twoVersions({as,home,stores,readProjects,p});
  await v.open(v.a.id);await v.open(v.kept.id);await m.rendered(p,await revision(p));await settle(p);
 }
 const mixed=async p=>{await stores.edits('timeline').save(p,0,draft()).catch(()=>{});return (await m.learned(p)).weighed.filter(r=>r.mixed).length};
 expect(await mixed('p3')).toBe(2);
 const v=await twoVersions({as,home,stores,readProjects,p:'p4',zoom:1});
 await v.open(v.a.id);await v.open(v.kept.id);await m.rendered('p4',await revision('p4'));await settle('p4');
 const by=Object.fromEntries((await rows(pg)).map(r=>[r.evidence.subject,r]));
 expect(by['captions.on_screen:+'].strength).toBeGreaterThan(by['framing.zoom:+'].strength);
 expect(await mixed('p3')).toBe(0);
});
db('takes nothing from a render while learning is paused',async({as,home,stores,settle,m,pg,revision})=>{
 const v=await twoVersions({as,home,stores,readProjects:projects(['p1'])});
 await v.open(v.a.id);await v.open(v.kept.id);
 await m.change('p1',{type:'settings',revision:(await m.read('p1')).revision,channel:'',paused:true});
 await m.rendered('p1',await revision('p1'));await settle();
 expect(await rows(pg)).toEqual([]);
});
db('shares the credit of an alternative the creator applied, and takes it back when it is undone',async({as,home,stores,settle,m,pg,byHand,known})=>{
 await known('p1','framing.zoom:+','sound.level:-');
 const studio=(tool,args={})=>createProjectTools({home,stores,readProjects:projects(['p1'])}).call(tool,{project_id:'p1',...args},{source:'studio',author:'Studio'}),agent=as('A');
 await stores.edits('timeline').save('p1',0,version(1,1500));
 expect((await agent('timeline_edit',{operation:'zoom',clip_id:'c3',zoom:1.1,revision:1})).status).toBe('saved');
 const edit_plan={revision:2,steps:[{id:'a',operation:'zoom',clip_id:'c1',zoom:1.5},{id:'b',operation:'clip_audio',clip_id:'c2',muted:true}]};
 const {plan_id,...preview}=await agent('timeline_read',{edit_plan});expect(plan_id,JSON.stringify(preview)).toMatch(/^[a-f0-9]{64}$/);
 expect((await studio('timeline_edit',{operation:'workflow',revision:2,edit_plan,plan_id})).status).toBe('saved');
 // Rendered afterwards: something has to have happened since.
 await m.rendered('p1',3);await settle();
 // The choice counts for the points that were there. It makes none: no row comes from having chosen.
 expect(await rows(pg,"origin='chosen'")).toEqual([]);
 const chose=(await rows(pg)).flatMap(r=>r.sources).filter(s=>s.kind==='chose');
 expect(chose.length).toBe(2);for(const s of chose){expect(s).toMatchObject({kind:'chose',for:expect.any(Number)});expect(s.share).toBeCloseTo(1/3)}
 expect((await m.ledger('p1')).flatMap(t=>t.reactions??[]).filter(r=>r.what==='chose')).toHaveLength(1);
});
