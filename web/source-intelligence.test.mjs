import {it,expect} from 'vitest';
import {createProjectTools} from './project-tools.mjs';
const source_id='local/'+'a'.repeat(64)+'.mp4';
const observation={id:'miss',source_id,start_ms:1858330,end_ms:1877370,kind:'observation',channel:'speech',evidence:'asr',text:'왜 또 틀렸어?'};
const response={...observation,id:'response',start_ms:1883000,end_ms:1886000,channel:'image',evidence:'frame',text:'천장 얼룩을 보고 웃음'};
const interpretation={id:'turn',kind:'interpretation',channel:'contrast',text:'당황에서 웃음으로',refs:['miss','response']};
const concept={id:'story',kind:'concept',channel:'story',text:'놓친 단서',refs:['turn']};
function setup(){
 const db=new Map();
 const tools=createProjectTools({readProjects:async()=>({sessions:[{sessionId:'p'},{sessionId:'q'}]}),
  stores:{sources:{list:async()=>[source_id]},edits:scope=>({
    read:async id=>db.get(scope+id)??{revision:0,data:{}},
    save:async(id,revision,data)=>{const row={revision:revision+1,data};db.set(scope+id,row);return row;}
  })}});
 const call=(name,args={},source='mcp',scopes=['read','edit'])=>tools.call(name,{project_id:'p',...args},{scopes,source,projects:['p','q']});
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
it('rejects invalid references, unregistered media, empty ranges and read-only writes',async()=>{
 const {call,save}=setup();
 for(const x of [concept,{...observation,end_ms:0},{...observation,source_id:'local/'+'f'.repeat(64)+'.mp4'},
  {...concept,refs:['story']},{...observation,refs:[]},{...observation,path:'/tmp'}]){
   expect(await save([x])).toMatchObject({status:'invalid'});
 }
 expect(await call('source_record',{revision:0,items:[observation]},'mcp',['read'])).toMatchObject({status:'forbidden'});
 expect(await call('source_read')).toMatchObject({revision:0,total:0});
});
