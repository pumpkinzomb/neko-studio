import {it,expect} from 'vitest';
import {createProjectTools} from './project-tools.mjs';
const source_id='local/'+'a'.repeat(64)+'.mp4';
const observation={id:'miss',source_id,start_ms:1858330,end_ms:1877370,kind:'observation',channel:'speech',evidence:'asr',text:'왜 또 틀렸어?'};
const response={...observation,id:'response',start_ms:1883000,end_ms:1886000,channel:'image',evidence:'frame',text:'천장 얼룩을 보고 웃음'};
const interpretation={id:'turn',kind:'interpretation',channel:'contrast',text:'당황에서 웃음으로',refs:['miss','response']};
const concept={id:'story',kind:'concept',channel:'story',text:'놓친 단서',refs:['turn']};
it('finds unused original intervals in PD and MCP without disclosing cut or lesson text',async()=>{
 const {db,call,save}=setup();
 await save([observation]);
 const args={source_id,unused_ranges:true,end_ms:30000,limit:1};
 const clip=(startMs,durationMs,rate=1,path=source_id)=>({startMs,durationMs,rate,path});
 db.set('timelinep',{revision:7,data:{heading:'secret',clips:[
   clip(20000,4000,.5),clip(5000,5000,2),clip(8000,3000),clip(15000,1000),
   clip(0,30000,1,'local/'+'b'.repeat(64)+'.mp4')]}});
 for(const source of ['mcp','pd']){
   const res=await call('source_read',args,source,['read']);
   expect(res).toMatchObject({timelineRevision:7,total:3,nextOffset:1,ranges:[{start_ms:0,end_ms:5000}]});
   expect(JSON.stringify(res)).not.toContain('secret');
   expect(res.items).toBeUndefined();
 }
 expect(await call('source_read',{...args,offset:1,limit:5})).toMatchObject({nextOffset:null,ranges:[
   {start_ms:16000,end_ms:20000},{start_ms:22000,end_ms:30000}]});
 expect(await call('source_read',{...args,start_ms:6000,end_ms:11000})).toMatchObject({total:0});
 expect(await call('source_read',{...args,project_id:'q'})).toMatchObject({total:1,ranges:[{start_ms:0,end_ms:30000}]});
 expect(await call('source_read',{...args,query:'x'})).toMatchObject({status:'invalid'});
});
it('relates distant observations and tests alternatives without reading or saving history',async()=>{
 const {call,db}=setup();
 const a={...observation,subject:'Player',motif:'bravado',beat:'setup'};
 const b={...response,subject:'player',motif:'Bravado',beat:'action'};
 const c={...b,id:'later',start_ms:3800000,end_ms:3801000,beat:'return',needs:['response']};
 const board={beats:[c,b,a],cuts:[{id:'A',promise:'one',order:['miss','response','later']},
   {id:'B',promise:'two',order:['later','miss']}]};
 for(const role of ['pd','mcp']){
   const r=await call('source_read',{board},role,['read']);
   expect(r.status).toBe('ok');
   expect(r.links.map(l=>l.kind)).toEqual(expect.arrayContaining(['callback_candidate','words_vs_action_candidate']));
   expect(r.characters[0].patterns[0].distinct).toEqual(['miss','response','later']);
   expect(r.seeds[0].order).toEqual(['miss','response','later']);
   expect(r.compare[0].onlyA).toEqual(['response']);
   expect(r.alternatives[1].missingContext).toEqual([{beat:'later',needs:'response',reason:'omitted'}]);
   expect(r.alternatives[0].inspect).toEqual(['miss']);
 }
 const other={...c,id:'clock',motif:'clock',needs:['miss'],subject:'screen'};
 const result=await call('source_read',{board:{beats:[a,b,other]}});
 expect(result.seeds.map(s=>s.order)).toEqual([['miss','response'],['miss','clock']]);
 expect(db.size).toBe(0);
 for(const bad of [{beats:[a,a]},{beats:[c]},{beats:[c,{...b,needs:['later']}]},
  {beats:[a],cuts:board.cuts},{beats:[{...a,start_ms:-1}]}])
   expect(await call('source_read',{board:bad})).toMatchObject({status:'invalid'});
 expect(await call('source_read',{board,query:'past'})).toMatchObject({status:'invalid'});
});
function setup(){
 const db=new Map();
 const tools=createProjectTools({readProjects:async()=>({sessions:[{sessionId:'p'},{sessionId:'q'}]}),
  stores:{sources:{list:async()=>[source_id]},edits:scope=>({
    read:async id=>db.get(scope+id)??{revision:0,data:{}},
    save:async(id,revision,data)=>{const row={revision:revision+1,data};db.set(scope+id,row);return row;}
  })}});
 const call=(name,args={},source='mcp')=>tools.call(name,{project_id:'p',...args},{source});
 return {db,call,save:(items,revision=0)=>call('source_record',{revision,items})};
}
it('links context beyond the trim and reuses one observation in different concepts',async()=>{
 const {db,call,save}=setup();
 expect(await save([observation,response,interpretation,concept,{...concept,id:'alt',refs:['response','miss']}])).toMatchObject({status:'saved',revision:1});
 expect([...db.keys()]).toEqual(['sourcep']);
 expect(await call('source_read',{around_id:'miss',kind:'observation',padding_ms:8000},'pd')).toMatchObject({items:[observation,response]});
 expect(await call('source_read',{kind:'concept',start_ms:1883500,end_ms:1884500,limit:1})).toMatchObject({total:2,nextOffset:1});
 expect(await call('source_read',{query:'얼룩'})).toMatchObject({items:[response]});
 expect(await call('source_read',{related_to:'turn'})).toMatchObject({total:3});
 expect(await call('source_read',{project_id:'q'})).toMatchObject({total:0});
 expect(await save([response])).toMatchObject({status:'conflict',revision:1});
 expect(await save([{...response,text:'웃는 표정'}],1)).toMatchObject({revision:2});
 expect(await call('source_read',{kind:'concept'})).toMatchObject({total:2});
});
it('rejects invalid references, unregistered media and empty ranges',async()=>{
 const {call,save}=setup();
 for(const x of [concept,{...observation,end_ms:0},{...observation,source_id:'local/'+'f'.repeat(64)+'.mp4'},
  {...concept,refs:['story']},{...observation,refs:[]},{...observation,path:'/tmp'}]){
   expect(await save([x])).toMatchObject({status:'invalid'});
 }
 expect(await call('source_read')).toMatchObject({revision:0,total:0});
});

it('suggests only distinct visual callbacks with matching subject and motif, without comparing clocks across files',async()=>{
 const {call}=setup();
 const beat={...response,subject:'Player',motif:'bravado',beat:'setup',start_ms:500,end_ms:1100};
 const target={...beat,id:'payoff',beat:'turn',start_ms:4500,end_ms:5000};
 const other={...beat,id:'other',source_id:'local/'+'b'.repeat(64)+'.mp4',start_ms:8000,end_ms:9000};
 const beats=[beat,other,{...beat,id:'duplicate',end_ms:1000},{...beat,id:'unseen',evidence:'asr'},
  {...beat,id:'different',subject:'Other'},{...beat,id:'later',start_ms:7000,end_ms:8000}];
 const find=async b=>(await call('source_read',{board:{beats:[...beats,b]}})).reaction_candidates.map(v=>v.from);
 expect(await find(target)).toEqual(['response']);
 expect(await find({...target,needs:['other']})).toEqual(['other','response']);
 expect(await find({...target,motif:'unrelated'})).toEqual([]);
});
