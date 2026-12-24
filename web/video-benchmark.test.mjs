import {afterAll,afterEach,expect,it,vi} from 'vitest';
import {writeFile} from 'node:fs/promises';
import {canDecode,canMatch,cut,dropFilms,endpoint,film,imagesIn,lateFilm,scripted,studio} from './test/core-fixture.mjs';
import {createPdChat} from './pd-chat.mjs';
import {compareUse,createReferenceMatcher} from './reference-compare.mjs';
import {conditionIssues,createRun,judge,runView} from './benchmark.mjs';
import {proposals} from './skill-proposals.mjs';
import {mediaIdFor} from './project-tools.mjs';

vi.setConfig({testTimeout:60_000}); // real decoding
afterAll(dropFilms);
const open=[];
const setup=async options=>{const s=await studio(options);open.push(s);return s};
afterEach(async()=>{for(const s of open.splice(0))await s.done()});

// ---------------------------------------------------------------- reference edits

const original='local/'+'a'.repeat(64)+'.mp4';
const clip=(id,startMs,durationMs,rate=1,path=original)=>({id,path,startMs,durationMs,rate,fit:true,focusX:.5,cues:[]});
const shots=[{start_ms:0,end_ms:2000,source_start_ms:10_000,source_end_ms:12_000,likeness:.98},{start_ms:2000,end_ms:3000,unplaced:'not_found'},
 {start_ms:3000,end_ms:6000,source_start_ms:1000,source_end_ms:4000,likeness:.95}];
it('sets out what two edits of one original share, omit and reorder',()=>{
 const r=compareUse(shots,[clip('a',2000,2000,2),clip('b',30_000,1000)]);
 expect(r.reference).toMatchObject({shots:3,median_ms:2000,placed:2,unplaced:1,jumps_back:1,uses:{total_ms:5000}});
 expect(r.shared).toMatchObject({total_ms:2000,ranges:[{start_ms:2000,end_ms:4000}]});
 expect(r.only_reference.ranges).toEqual([{start_ms:1000,end_ms:2000},{start_ms:10_000,end_ms:12_000}]);
 expect(r.only_cut.ranges).toEqual([{start_ms:4000,end_ms:6000},{start_ms:30_000,end_ms:31_000}]);
 expect(compareUse(shots,[]).cut).toBeNull();
});
it('takes device matches for a linked original only, saves nothing and works before any cut exists',async()=>{
 const s=await setup({timeline:{version:1,heading:'x',clips:[clip('a',2000,2000)]}});
 const args={original,shots};
 const r=await s.call('reference_compare',args,{scopes:['read']});
 expect(r).toMatchObject({status:'ok',use:'evaluation_only',basis:'reported_from_device',shared:{total_ms:2000}});
 expect((await s.call('reference_compare',{original,shots:[{...shots[0],unplaced:'not_found'}]})).status).toBe('invalid');
 expect((await s.call('reference_compare',{...args,project_id:'p2'})).status).toBe('not_found');
 expect((await s.call('reference_compare',{original})).status).toBe('invalid');
 for(const scope of ['source','design','review','benchmark'])expect(s.stores.edits(scope).read('p1').revision).toBe(0);
 s.stores.sources={list:async id=>id==='p2'?[original]:[]};
 expect(await s.call('reference_compare',{...args,project_id:'p2'})).toMatchObject({status:'ok',cut:null});
});

// ---------------------------------------------------------------- blind benchmark

const conditions={brief:'60s cut of the raw take',source_ids:[original],agent:'model A',effort:'3 rounds',skills:'v1'};
const pair=(more={},roles=['before','after'])=>[{role:roles[0],name:'cut-old.mp4',conditions},{role:roles[1],name:'cut-new.mp4',conditions:{...conditions,skills:'v2',...more}}];
const file=(key,more={})=>({file:key,key,duration_ms:6000,output:{fps:25,resolution:720,quality:'standard'},...more});
it('compares edit choices without mistaking a new source for improvement',()=>{
 const entries=pair({skills:'v1',approach:'reaction first'});
 entries[0].conditions={...conditions,approach:'slow build'};
 const make=(v='approach')=>createRun('b-2',entries,v,[file('a'),file('b')],{});
 expect(make().run.comparable).toBe(true);
 expect(make('skills').reason).toContain('approach');
 entries[1].conditions.approach=' slow  build ';
 expect(make().reason).toContain('Nothing varies');
 entries[1].conditions.approach='reaction first';
 entries[1].conditions.source_ids=['other'];
 expect(make().reason).toContain('source_ids');
 entries[0].role='prior';
 expect(make().run).toMatchObject({comparable:false,unequal:['source_ids']});
 delete entries[1].conditions.approach;
 expect(make().reason).toContain('approach');
});
it('accepts before and after only when everything but the tested condition is equal',()=>{
 const make=(entries,files=[file('a'),file('b')],varied='skills')=>createRun('b-1',entries,varied,files,{});
 expect(make(pair()).run).toMatchObject({comparable:true,unequal:[]});
 expect(make(pair({brief:' 60s  cut of the raw take '})).run).toBeTruthy();
 expect(make(pair({agent:'model B'})).reason).toContain('agent');
 expect(make(pair({source_ids:[]})).reason).toContain('source_ids');
 expect(make(pair({skills:'v1'})).reason).toContain('Nothing varies');
 expect(make(pair(),[file('a'),file('b',{output:{fps:30,resolution:720,quality:'standard'}})]).reason).toContain('output');
 expect(make(pair(),[file('a',{output:undefined}),file('b',{output:undefined})]).reason).toContain('output');
 expect(make(pair(),[file('a'),file('a')]).reason).toContain('same file');
 // Someone else's edit or a weak earlier version may be measured against, never credited.
 const loose=make(pair({agent:'studio X'},['reference','after'])).run;
 expect(loose).toMatchObject({comparable:false,unequal:['agent']});
 expect(conditionIssues(pair({effort:'1 round'}),'skills')).toEqual(['effort']);
 const seen=new Set(Array.from({length:60},()=>make(pair()).run.sides.x.role));
 expect(seen.size).toBe(2);
});
it('needs equal exposure and cited moments, and refuses a verdict on unheard sound',()=>{
 const run={id:'b-1',sides:{x:{role:'after',key:'a',duration_ms:6000},y:{role:'before',key:'b',duration_ms:4000}},judgments:[],varied:'skills',comparable:true,unequal:[]};
 const packet=(key,start_ms,end_ms,total_ms)=>({key,start_ms,end_ms,total_ms,frames_ms:[start_ms+500,end_ms-500]});
 const x={...packet('a',0,6000,6000),frames_ms:[500,3500,5500]},y=packet('b',0,4000,4000);
 const seen=[{label:'y',start_ms:300,end_ms:700,text:'a face'},{label:'x',start_ms:300,end_ms:700,text:'empty hallway'}],vote={criterion:'story',choice:'y',seen};
 expect(judge(run,[x,y],[vote]).judgment.votes).toEqual([vote]);
 expect(judge(run,[x,y],[{...vote,seen:seen.slice(0,1)}]).reason).toContain('both labels');
 expect(judge(run,[x,y],[{...vote,seen:[seen[0],{...seen[1],text:' '}]}]).reason).toContain('both labels');
 expect(judge(run,[x],[vote]).reason).toContain('both labels');
 expect(judge(run,[x,packet('c',0,4000,4000)],[vote]).reason).toContain('both labels');
 expect(judge(run,[packet('a',0,2000,6000),y],[vote]).reason).toContain('same windows');
 expect(judge(run,[{...x,planned_ms:[500,3500,5500]},{...y,planned_ms:[500,3500,5500]}],[vote]).judgment).toBeTruthy();
 expect(judge(run,[{...x,planned_ms:[500,3500,5500]},y],[vote]).reason).toContain('same frame times');
 const planned_ms=[500,3500,5500];
 expect(judge(run,[{...x,planned_ms},{...y,planned_ms,frames_ms:[500]}],[vote]).reason).toContain('same frame times');
 expect(judge(run,[{...x,frames_ms:[5500]},{...y,frames_ms:[]}],[vote]).reason).toContain('same frame times');
 expect(judge(run,[x,y],[{criterion:'story',choice:'x'}]).reason).toContain('cite');
 expect(judge(run,[x,y],[{...vote,seen:[{...seen[0],start_ms:50_000,end_ms:51_000}]}]).reason).toContain('no sample');
 expect(judge(run,[x,y],[{criterion:'sound',choice:'x',seen}]).reason).toContain('listened');
 expect(judge(run,[x,y],[{criterion:'sound',choice:'cannot_tell'}]).judgment).toBeTruthy();
 expect(judge(run,[x,y],[vote,vote]).reason).toContain('once');
 const view=runView({...run,revealed:true,judgments:[{votes:[vote]}]});
 expect(view).toMatchObject({use:'evaluation_only',tally:{story:{before:1,after:0}}});
 expect(JSON.stringify(runView({...run,revealed:false}))).not.toMatch(/before|after|skills/);
});
it.skipIf(!canDecode)('looks closer at the same places of both long files, and falls back for both when one cannot be decoded again',async()=>{
 const s=await setup({timeline:cut('x',400_000)});
 await s.exported('cut-old.mp4',lateFilm(),undefined,cut('Weak',400_000));
 await s.exported('cut-new.mp4',lateFilm(200),undefined,cut('x',400_000));
 const {run_id}=await s.call('benchmark_record',{action:'create',revision:0,entries:pair(),varied:'skills'});
 const packets=async(who=s)=>Promise.all(['x','y'].map(async label=>{let p;do p=await who.call('viewer_packet',{run_id,label});while(p.status==='busy'&&await new Promise(r=>setTimeout(r,50,true)));return p}));
 const [x,y]=await packets(),times=p=>p.images.map(f=>f.at_ms);
 expect(x,x.reason).toMatchObject({status:'ok'});
 expect(times(x)).toEqual(times(y));
 expect(times(x).length).toBeLessThanOrEqual(12);
 expect(x.coverage.focus.windows.length).toBeGreaterThan(0);
 expect(x.coverage.focus).toEqual(y.coverage.focus);
 // What was found in a window would tell the two apart.
 expect(JSON.stringify([x.coverage,y.coverage])).not.toMatch(/"changes"|"shown"|leads|unshown|recheck/);
 // Both flashes, one per file, are on the shared list of times.
 for(const at of [129_990,329_990])expect(times(x).some(t=>t>=at-100&&t<at+200),String(at)).toBe(true);
 const {inspectMedia}=s.services;
 let calls=0;
 s.services.inspectMedia=async(id,file,request)=>{calls++;return request.focus?.windows&&request.frames===0?{status:'failed',reason:'decode'}:inspectMedia(id,file,request)};
 const [a,b]=await packets();
 expect([a.status,b.status,calls>0]).toEqual(['ok','ok',true]);
 expect(a.coverage.focus).toBeUndefined();
 expect(times(a)).toEqual(times(b));
});
it.skipIf(!canDecode)('never calls a judge when both decoders return no shared pictures',async()=>{
 const draft=cut('Secret heading',4000,2000),s=await setup({timeline:draft});
 await s.exported('cut-old.mp4',['gray','gray','gray'],undefined,cut('Weak version',6000));
 await s.exported('cut-new.mp4',['red','blue','green'],3,draft);
 const {run_id}=await s.call('benchmark_record',{action:'create',revision:0,entries:pair(),varied:'skills'});
 const inspect=s.services.inspectMedia;
 s.services.inspectMedia=async(...args)=>{
  const r=await inspect(...args);
  if(r.result){r.result.frames=[];r.result.coverage.frames_ms=[]}
  return r;
 };
 const model=scripted({collaboration_intent:'review',reply:'',actions:[{tool:'consult',arguments:{benchmark_id:run_id}}]},
  {collaboration_intent:'review',reply:'No shared frames',actions:[]});
 const chat=createPdChat({home:s.home,stores:s.stores,services:s.services,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl});
 await chat.runTurn('p1','Compare the cuts',{frames:true});
 expect(model.requests).toHaveLength(2);
 expect(JSON.stringify(model.requests[1].messages.at(-1))).toContain('no_shared_frames');
});
it.skipIf(!canDecode)('runs blind through a separate judge in chat, keeps the PD out of the judging and reveals afterwards',async()=>{
 const draft=cut('Secret heading',4000,2000),s=await setup({timeline:draft});
 await s.exported('cut-old.mp4',['gray','gray','gray'],undefined,cut('Weak version',6000));
 await s.exported('cut-new.mp4',['red','blue','green'],3,draft);
 const entries=pair({skills:'v1',approach:'reaction first'});
 entries[0].conditions={...conditions,approach:'slow build'};
 const made=await s.call('benchmark_record',{action:'create',revision:0,entries,varied:'approach'});
 expect(JSON.stringify(await s.call('benchmark_read',{}))).not.toMatch(/approach|tally|reaction first|slow build/);
 expect(made,made.reason).toMatchObject({status:'saved',comparable:true});
 const run_id=made.run_id,blind=await s.call('benchmark_read',{run_id});
 expect(blind.run).toEqual({id:run_id,state:'blind',judgments:0,createdAt:expect.any(String)});
 expect((await s.call('benchmark_record',{action:'reveal',revision:1,run_id})).reason).toContain('Nobody');
 const x=await s.call('viewer_packet',{run_id,label:'x'});
 expect(JSON.stringify({...x,images:[]})).not.toMatch(/cut-|before|after|60s|Secret|Weak/);
 expect((await s.call('benchmark_record',{action:'judge',revision:1,run_id,packets:[x.packet_id,x.packet_id],votes:[{criterion:'story',choice:'x'}]},{source:'pd'})).status).toBe('forbidden');
 const sides=s.stores.edits('benchmark').read('p1').data.runs[0].sides,better=sides.x.role==='after'?'x':'y';
 const model=scripted({collaboration_intent:'review',reply:'',actions:[{tool:'consult',arguments:{benchmark_id:run_id}}]},body=>{
  expect(imagesIn(body).length).toBeGreaterThan(12);
  const words=JSON.stringify(body.messages.map(m=>Array.isArray(m.content)?m.content.filter(c=>c.type==='text'):m));
  expect(words).not.toMatch(/cut-|60s|Secret|Weak|skills|v2|비밀/);
  return {votes:[{criterion:'picture',choice:better,seen:['x','y'].map(label=>({label,start_ms:0,end_ms:6000,text:label===better?'colours change':'gray throughout'}))},{criterion:'sound',choice:'cannot_tell'}],standalone:{x:'weak',y:'weak'}};
 },{collaboration_intent:'review',reply:'판정을 저장했어요.',actions:[]});
 const chat=createPdChat({home:s.home,stores:s.stores,services:s.services,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl,timeoutMs:20_000});
 await chat.runTurn('p1','비밀 의도대로 나아졌는지 봐줘',{frames:true});
 expect(JSON.stringify(model.requests[2].messages.at(-1))).not.toMatch(/before|"after|v2/);
 expect(s.stores.edits('benchmark').read('p1').data.runs[0].judgments).toMatchObject([{isolation:'separate_context',standalone:{x:'weak',y:'weak'}}]);
 const open=await s.call('benchmark_record',{action:'reveal',revision:2,run_id});
 expect((await s.call('benchmark_read',{})).runs).toMatchObject([{varied:'approach',comparable:true,tally:{picture:{after:1}}}]);
 expect(open.run).toMatchObject({state:'revealed',use:'evaluation_only',tally:{picture:{after:1,before:0},sound:{cannot_tell:1}}});
 expect((await s.call('benchmark_record',{action:'judge',revision:3,run_id,packets:[x.packet_id,x.packet_id],votes:[{criterion:'story',choice:'even'}]})).reason).toContain('revealed');
 // Nothing of it reaches another project, a brief or the evidence for an edit.
 expect((await s.call('benchmark_read',{project_id:'p2'})).runs).toEqual([]);
 for(const [name,args] of [['skills_resolve',{intent:'다시 편집'}],['project_read',{intent:'다시 편집'}],['source_read',{}],['design_read',{}],['edit_compare',{}]])
  expect(JSON.stringify(await s.call(name,args)),name).not.toMatch(/60s cut|colours change|b-[0-9a-f]{12}/);
});
it.skipIf(!canDecode)('shows both labels at the same times however different their cuts are, up to the end of the shorter one',async()=>{
 const draft=cut('h',4000,4000),s=await setup({timeline:draft});
 await s.exported('cut-old.mp4',['gray','gray'],1,cut('Weak',4000));
 await s.exported('cut-new.mp4',['red','blue','green','white'],undefined,draft);
 const {run_id}=await s.call('benchmark_record',{action:'create',revision:0,entries:pair(),varied:'skills'});
 const x=await s.call('viewer_packet',{run_id,label:'x'}),y=await s.call('viewer_packet',{run_id,label:'y'});
 const short=Math.min(x.total_ms,y.total_ms),times=p=>p.images.map(f=>f.at_ms).filter(t=>t<short);
 expect(times(x)).toEqual(times(y));
 expect(times(x).length).toBeGreaterThan(3);
 expect(Math.max(x.images.length,y.images.length)).toBe(12);
 for(const p of [x,y]){expect(p.recheck).toBeUndefined();expect(p.coverage.events).toBeUndefined();}
 const votes=[{criterion:'story',choice:'even',seen:['x','y'].map(label=>({label,start_ms:0,end_ms:3000,text:'colour'}))}];
 expect(await s.call('benchmark_record',{action:'judge',revision:1,run_id,packets:[x.packet_id,y.packet_id],votes})).toMatchObject({status:'saved'});
 const loose=await s.call('viewer_packet',{name:'cut-old.mp4'});
 const label=x.total_ms<y.total_ms?y:x;
 expect((await s.call('benchmark_record',{action:'judge',revision:2,run_id,packets:[label.packet_id,loose.packet_id],votes})).reason).toContain('same frame times');
});
it.skipIf(!canDecode)('refuses to judge a file that was replaced after the run was made',async()=>{
 const draft=cut('h',4000,2000),s=await setup({timeline:draft});
 for(const [name,colours] of [['cut-old.mp4',['gray','red','gray']],['cut-new.mp4',['red','blue','green']]])await s.exported(name,colours,3,draft);
 const {run_id}=await s.call('benchmark_record',{action:'create',revision:0,entries:pair(),varied:'skills'});
 for(const name of ['cut-old.mp4','cut-new.mp4'])film(s.at('p1','exports',name),['white','black'],undefined);
 expect((await s.call('viewer_packet',{run_id,label:'x'})).reason).toContain('changed');
});

// ---------------------------------------------------------------- skill proposals

const lesson=(id,rule,more={})=>({id,source:'p1',rule,scope:'project',role:'cut',scene:'s1',seconds:1,verified:true,...more});
const layers={project:{revision:3,rules:{}},personal:{revision:5,rules:{cuts:{guidance:'Keep breaths.'}}}};
const reach=(rows,personal=true,l=layers)=>proposals(rows,l,'p1',personal);
it('proposes only as far as the evidence reaches',()=>{
 const r=reach([lesson('a','Hold the reaction'),lesson('b','Land on the look',{scope:'creator'}),lesson('c','land it',{verified:false}),
  lesson('d','Let the light change first [genre:commercial]',{scope:'creator'}),lesson('e','Trim entries',{scope:'channel',source:'p2'})]);
 expect(r.proposals.map(p=>[p.reach,p.skill,p.change.scope,p.change.revision])).toEqual([['project','cuts','project',3],['genre','genre-commercial','personal',5]]);
 expect(r.proposals[1].change.patch.guidance).toBe('Let the light change first');
 expect(r.held).toEqual([{id:'c',source:'p1',reason:'no_render_proof'},{id:'e',source:'p2',reason:'belongs_to_another_project'},{id:'b',source:'p1',reason:'needs_a_second_project'}]);
 const two=reach([lesson('b','Land on the look',{scope:'creator'}),lesson('f','Land on  the look',{scope:'creator',source:'p2'})]);
 expect(two.proposals).toMatchObject([{reach:'general',projects:2,change:{scope:'personal',patch:{guidance:'Keep breaths.\nLand on the look'}}}]);
});
it('never crosses genres, projects or a connection limited to one project',()=>{
 const genre=lesson('d','Cut on the beat [genre:montage]',{scope:'creator'});
 expect(reach([genre]).proposals.every(p=>p.skill==='genre-montage')).toBe(true);
 expect(reach([genre],false)).toEqual({proposals:[],held:[{id:'d',source:'p1',reason:'needs_account_access'}]});
 expect(reach([lesson('x','r',{source:'p2'})]).proposals).toEqual([]);
 expect(reach([lesson('x','r [genre:opera]')]).held[0].reason).toBe('unknown_genre');
 const off={...layers,project:{revision:1,rules:{'genre-montage':{enabled:false}}}};
 expect(reach([genre],true,off).held[0].reason).toBe('skill_is_off');
 expect(reach([lesson('k','Keep breaths.',{scope:'creator'}),lesson('l','Keep breaths.',{scope:'creator',source:'p2'})]).proposals).toEqual([]);
 expect(reach([lesson('m','x'.repeat(790),{scope:'creator'}),lesson('n','x'.repeat(790),{scope:'creator',source:'p2'})]).held[0].reason).toBe('guidance_is_full');
});
it('changes nothing by itself, in chat or over MCP, and reads no benchmark',async()=>{
 const s=await setup();
 const writes=[];
 s.stores.skills=()=>({read:async()=>layers,change:async(...a)=>{writes.push(a)}});
 s.stores.pdMemory=()=>({adopted:async()=>[lesson('a','Hold the reaction')],recall:async()=>[],read:async()=>({book:null})});
 const edits=s.stores.edits;
 s.stores.edits=scope=>{if(scope==='benchmark')throw Error('benchmark read');return edits(scope)};
 expect((await s.call('skill_proposals',{},{scopes:['read']})).proposals).toHaveLength(1);
 const act=(tool,args)=>({collaboration_intent:'direct',reply:'',actions:[{tool,arguments:args}]});
 const model=scripted(act('skill_proposals',{}),act('skills_update',{scope:'project',key:'cuts',revision:3,action:'patch',patch:{guidance:'x'}}),{collaboration_intent:'direct',reply:'제안이에요.',actions:[]});
 await createPdChat({home:s.home,stores:s.stores,loadEndpoint:async()=>endpoint,fetchImpl:model.fetchImpl}).runTurn('p1','스킬 개선해줘');
 expect(JSON.stringify(model.requests[1].messages.at(-1))).toContain('Hold the reaction');
 expect(JSON.stringify(model.requests[2].messages.at(-1))).toContain('unknown_tool');
 expect(writes).toEqual([]);
 const local=await setup();
 expect((await local.call('skill_proposals')).status).toBe('unavailable');
});
it('gives a reference edit of project files the matcher and never a path back',async()=>{
 const seen=[];
 const s=await setup({services:{compareReference:async(...a)=>{seen.push(a);return {status:'ok',result:{shots,searched_ms:[0,9000]}}}}});
 for(const name of ['raw.mp4','ref.mp4'])await writeFile(s.at('p1','uploads',name),'x');
 const [raw,ref]=['raw.mp4','ref.mp4'].map(n=>mediaIdFor('p1','uploads/'+n));
 const r=await s.call('reference_compare',{original:raw,reference_media_id:ref});
 expect(r).toMatchObject({status:'ok',basis:'decoded',use:'evaluation_only',cut:{shots:2}});
 expect(seen[0].slice(0,2)).toEqual(['p1',['uploads/raw.mp4','uploads/ref.mp4']]);
 expect(JSON.stringify(r)).not.toContain('uploads/');
});
it.skipIf(!canMatch)('decodes two project files through the real matcher',async()=>{
 const {inspectorEnv}=await import('./test/core-fixture.mjs'),match=createReferenceMatcher({python:()=>({command:'python3',args:[]}),env:inspectorEnv});
 const s=await setup({timeline:false,services:{compareReference:(...a)=>match(s.home,...a)}});
 for(const name of ['raw.mp4','ref.mp4'])film(s.at('p1','uploads',name),['red','blue'],undefined);
 const [raw,ref]=['raw.mp4','ref.mp4'].map(n=>mediaIdFor('p1','uploads/'+n));
 // Even colours carry no layout, so an honest matcher places none of them.
 expect(await s.call('reference_compare',{original:raw,reference_media_id:ref})).toMatchObject({status:'ok',cut:null,searched_ms:[0,4000],reference:{shots:2,placed:0},shots:[{unplaced:'no_detail'},{unplaced:'no_detail'}]});
 expect((await s.call('reference_compare',{original:raw,reference_media_id:ref,start_ms:90_000})).status).toBe('invalid');
});
