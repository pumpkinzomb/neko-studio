// A project without an idea sheet gets the replies it got before there was one, byte for byte. The recorded
// replies in test/no-sheet-replies.json were written by the code of 444c2b8, the commit before the sheet.
// They are only ever written again (NEKO_RECORD_NO_SHEET=1) when one of these replies changes for another reason.
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {readFileSync,writeFileSync} from 'node:fs';
import {studio} from './test/core-fixture.mjs';
import {workState} from './work-state.mjs';

const A='local/'+'a'.repeat(64)+'.mp4',file=new URL('./test/no-sheet-replies.json',import.meta.url),recording=process.env.NEKO_RECORD_NO_SHEET==='1';
const open=[];
beforeEach(()=>{vi.useFakeTimers({toFake:['Date'],now:Date.UTC(2026,11,26,9)})});
afterEach(async()=>{vi.useRealTimers();for(const s of open.splice(0))await s.done()});
const setup=async linked=>{const s=await studio({timeline:false});s.stores.sources={list:()=>linked,register:()=>false};open.push(s);return s};
const clip=(id,startMs,more={})=>({id,contentId:A,startMs,durationMs:6000,cues:[],...more});
const note=(id,channel,text,start_ms)=>({id,kind:'observation',channel,source_id:A,start_ms,end_ms:start_ms+4000,evidence:'watched',text});

/** name -> the exact text of a reply, on projects that never had a design. */
async function replies(){
 const out={},keep=(name,value)=>{out[name]=JSON.stringify(value)};
 const look=async(s,at)=>{
  keep(at+' design_read',await s.call('design_read'));
  keep(at+' project_read',await s.call('project_read'));
  keep(at+' project_read progress',await s.call('project_read',{include_progress:true}));
  keep(at+' work_state in skills_resolve',(await s.call('skills_resolve',{intent:'영상 편집'})).work_state);
  keep(at+' work_state for a small request',(await s.call('skills_resolve',{intent:'이 컷만 짧게',collaboration_intent:'adjust'})).work_state);
 };
 await look(await setup([]),'empty');
 const s=await setup([A]);
 await look(s,'footage');
 await s.call('source_record',{revision:0,items:[note('talk','speech','오늘은 이 문을 열어 볼게요',1000)]});
 await look(s,'footage with speech notes');
 keep('import',await s.call('timeline_import',{revision:0,timeline:{heading:'문',clips:[clip('one',0,{cues:[{text:'문 뒤에',startMs:0,endMs:2000}]}),clip('two',20_000,{rate:2})],
  markers:[{id:'m1',at:0,label:'정적',color:0},{id:'m2',at:6000,label:'비명',color:0}]}}));
 await s.call('source_record',{revision:1,items:[note('chair','image','빈 의자가 움직인다',60_000),note('door','image','문이 열린다',1000)]});
 await look(s,'cut');
 keep('edit',await s.call('timeline_edit',{revision:1,operation:'zoom',clip_id:'one',zoom:1.2}));
 await s.call('conversation_append',{kind:'proposal',revision:2,text:'문 뒤에 뭐가 있나. 정적, 비명, 끝. 3분.'});
 keep('trim',await s.call('timeline_edit',{revision:2,operation:'clip_trim',clip_id:'two',start_ms:20_000,duration_ms:2000}));
 await look(s,'cut with a proposal');
 // The other places an idea can come from, without a server around them.
 const data={clips:[{id:'c',path:A,startMs:0,durationMs:118_000,cues:[]}],markers:[{id:'m',at:0,label:'정적',color:0}]};
 const plan={goal:'문 뒤에 뭐가 있나',scenes:[{id:'정적',intent:'x',seconds:60},{id:'비명',intent:'y',seconds:60}]};
 const base={project_id:'p',revision:3,data,messages:[],observations:[],linked:[A]};
 for(const [name,more] of Object.entries({plan:{book:{plan}},'plan and empty design':{book:{plan},design:{}},'plan and what to avoid':{book:{plan},design:{avoid:'해설'}},
  production:{production:{idea:'문',targetSeconds:300,scenes:[{id:'s1',title:'정적'},{id:'s2',title:'비명'}]}},rejected:{rejected:['느린 줌']},'no cut':{revision:0,data:undefined}}))
  keep('stages from '+name,workState({...base,...more}));
 return out;
}
it('answers a project without a sheet exactly as before there was one',async()=>{
 const now=await replies();
 if(recording)writeFileSync(file,JSON.stringify(now,null,1)+'\n');
 const before=JSON.parse(readFileSync(file,'utf8'));
 expect(Object.keys(now)).toEqual(Object.keys(before));
 for(const [name,text] of Object.entries(before))expect(now[name],name).toBe(text);
 expect(before['empty design_read']).toContain('"design":null');
});
