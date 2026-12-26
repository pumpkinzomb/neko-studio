// The provider run: when a stretch of a project's work is due, the creator's own model reads its records and
// answers with a few units of what was off for the viewer (compaction.mjs keeps what may be kept). It runs in the
// per-account worker, where the key is, after work that reached the worker anyway. Nobody waits for it: a run that
// fails, has no key or is not funded stores nothing and says nothing.
// After it, when enough has happened that nobody has put together yet, one merge (memory-merge.mjs): one call and one
// second reading of the sentences it wrote.
import {completeChat} from './director.mjs';
import {MERGE,MERGE_CHECK} from './memory-merge.mjs';

/** Tokens one answer may take. Hand-set. */
const MAX_TOKENS=1800;
export const WRITE=`당신은 한 영상의 편집 작업 기록을 읽고, 다음에 이 제작자와 일할 사람이 알아야 할 것을 짧게 남긴다. 남길 것은 제작자가 한 말 자체가 아니라 그 말과 손에서 드러난 뜻이다: 편집의 무엇이 이 영상을 보는 사람에게 어긋났고, 이런 종류의 영상에서 왜 그것이 문제인가.

일은 제작자가 직접 고치거나 되돌리거나 고르거나 말한 것에서만 나온다. 에이전트가 하고 제작자가 아무 반응도 하지 않은 편집은 일이 아니다. 에이전트 줄의 "요청:"과 "이유:"는 에이전트가 적은 것이다. 제작자가 한 말로 옮기지 않고, 그것만으로 일을 만들지 않는다. 에이전트가 자기 편집을 평가한 말은 읽지 않는다.

일마다 적는다.
- from: 그 일의 기록 id. 제작자의 기록(h, c, m으로 시작하는 id)이 하나 이상 있어야 한다. 제작자가 고친 에이전트의 편집(t)이 있으면 함께 넣는다. 한 가지 일에 대한 편집, 손, 말은 한 일로 묶는다.
- situation: 영상 안에서 그 순간이 어떤 곳인지만, 짧은 구로.
- off: 그 편집이 보는 사람에게 무엇을 어긋나게 했고, 이런 영상에서 왜 문제인지. 한두 문장. 제작자의 짧은 말을 되풀이하지 않는다. 그 자리에 무엇이 있었는지(기획 메모, 클립 내용)와 제작자가 손으로 한 일을 함께 보고, 그 말이 가리킨 것을 쓴다. 제작자가 손으로 바꿔 놓은 쪽이 제작자가 바란 쪽이고, 어긋났던 것은 그 전에 있던 편집이다. 누가 무엇을 했는지와 값은 쓰지 않는다. 그것은 기록에서 따로 붙는다. off는 있었던 일과 그 까닭까지다. 다음에 어떻게 해야 한다는 말은 쓰지 않는다. 그것은 다음에 일하는 사람이 정한다.
  그 자리에 무엇이 있었는지 받지 못했고 제작자의 말도 이유를 알려 주지 않으면 off를 비운다. 짐작으로 채우지 않는다. 제작자가 하지 않은 말을 제작자가 했다고 쓰지 않는다. "(영상 속 대사, 자료)"는 옮기지 않는다. 숫자와 인용은 쓰지 않는다. 기록의 수치는 읽기 위한 자료이고, 목표로 삼을 값이 아니다.
- 이유가 없는 단순 수정(자막 한 곳의 시간, 오타, 잘못 들어간 클립)은 일로 만들지 않는다. 제작자가 같은 종류의 작은 수정을 여러 번 했으면 tally: true인 일 하나로 묶고 off는 비운다. 다른 일과 섞지 않는다.
- 제작자가 "이번만"이라고 했으면 once: true.

character: 영상의 성격이 아직 없거나 달라졌으면 쓴다. 다섯 줄이고, 줄마다 아래 이름과 쌍점으로 시작한다. 숫자는 쓰지 않는다.
무엇: 어떤 영상인가
보러 오는 것: 보는 사람이 무엇을 보러 오는가
리듬: 어떤 호흡으로 가는가
재료: 무엇으로 만들었는가
끌고 가는 것: 무엇이 끝까지 보게 하는가
앞선 영상 가운데 같은 종류의 작품이 있으면 like에 그 id를 적는다.

JSON만: {"units":[{"from":["id"],"situation":"","off":"","once":false,"tally":false}],"character":{"text":"무엇: …\\n보러 오는 것: …\\n리듬: …\\n재료: …\\n끌고 가는 것: …","like":null}}`;
export const CHECK=`아래는 한 영상의 작업 기록과, 그 기록에서 줄여 적은 일들이다. off는 그 편집이 보는 사람에게 무엇을 어긋나게 했는지를 읽은 것이다. 기록에 있는 제작자의 말, 제작자가 손으로 한 일, 주어진 클립 내용(기획 메모)을 함께 보고 읽어낸 것이면 괜찮다. 기록의 말을 그대로 옮긴 것이 아니어도 된다.
다음 가운데 하나에 분명히 해당하는 일의 번호만 고른다. 번호는 1부터 센다. 애매하면 고르지 않는다. 제작자가 손으로 바꿔 놓은 쪽이 제작자가 바란 쪽이고, 어긋났던 것은 그 전에 있던 편집이다.
- 제작자의 메시지에 없는 말을 제작자가 했다고 적었다.
- 에이전트 줄의 "요청:"이나 "이유:"에만 있는 것을 제작자의 뜻으로 적었다.
- 기록에도 클립 내용에도 없는 것을 있었다고 적었다.
- 제작자가 손으로 바꿔 놓은 쪽을 어긋난 것으로 읽었다.
"(클립 내용 없음)"이 붙은 일은 그 자리에 무엇이 있었는지 아무도 적어 두지 않은 일이다. 그런 일 가운데, 제작자의 메시지가 무엇이 어긋났는지를 스스로 말하고 있고 off가 그 말이 가리킨 것에서 벗어나지 않은 일의 번호를 named에 적는다. 메시지가 바라는 것만 말하거나, 이상하다고만 하고 무엇이 왜 그런지는 말하지 않았으면 적지 않는다. 애매하면 적지 않는다.
JSON만: {"wrong":[번호],"named":[번호]}`;
export const REWRITE=`아래 기록만 보고 이 일의 off를 다시 쓴다. off는 그 편집이 보는 사람에게 무엇을 어긋나게 했고 이런 영상에서 왜 문제인지를 읽은 한두 문장이다. 제작자가 손으로 한 일, 제작자의 메시지, 주어진 클립 내용에서 읽을 수 있는 것만 쓴다. 제작자가 손으로 바꿔 놓은 쪽이 제작자가 바란 쪽이고, 어긋났던 것은 그 전에 있던 편집이다. 누가 무엇을 했는지, 값이 얼마였는지, 기록에 무엇이 있고 없는지는 쓰지 않는다. 다음에 어떻게 해야 한다는 말도 쓰지 않는다. 에이전트 줄의 "요청:"과 "이유:"는 제작자의 말이 아니다. 숫자와 인용은 쓰지 않는다. 읽을 수 있는 것이 없으면 비운다.
JSON만: {"off":""}`;

/** The first JSON object in a model's answer, or null. */
function json(text){
 const s=String(text??''),from=s.indexOf('{'),to=s.lastIndexOf('}');
 if(from<0||to<=from)return null;
 try{return JSON.parse(s.slice(from,to+1))}catch{return null}
}
/**
 * stores: the worker's stores. loadEndpoint: the account's configured LLM. checkFunding(): throws unless the creator's own
 * key pays. usageStore: where chat records its calls too.
 */
export function createCompactor({stores,loadEndpoint,checkFunding=()=>{},usageStore,listProjects,fetchImpl=fetch,timeoutMs=60_000}){
 // One run at a time for the whole account: a little at a time, never a burst.
 let running=false;
 async function work(memory,projectId){
  const endpoint=await Promise.resolve(loadEndpoint()).catch(()=>null);
  if(!endpoint?.apiKey||!endpoint.model)return 'no_model';
  try{checkFunding()}catch{return 'not_funded'}
  await memory.sweep?.();
  await memory.workerSeen();
  // Which videos there are is known here, not in the database: one that is gone is marked, and only living ones are looked at.
  // A list that could not be read, or came back empty, says nothing about which videos are gone.
  const listed=listProjects?await Promise.resolve().then(()=>listProjects()).catch(()=>undefined):undefined,projects=Array.isArray(listed)&&listed.length?listed:undefined;
  if(projects)await memory.known?.(projects);
  const stretch=await memory.takeStretch(projectId,{projects});
  if(!stretch)return 'nothing_due';
  const ask=async messages=>{
   const trace={};
   let raw;
   try{return raw=await completeChat(endpoint,messages,{fetchImpl,timeoutMs,trace,maxTokens:MAX_TOKENS})}
   finally{if(trace.sent&&usageStore)try{await usageStore.record(stretch.project,'memory',endpoint,trace.payload,raw?'ok':'failed')}catch{/* The run goes on without the record. */}}
  };
  try{
   const records=[...stretch.header,'',...stretch.lines].join('\n');
   const answer=json(await ask([{role:'system',content:WRITE},{role:'user',content:records}]));
   if(!answer||!Array.isArray(answer.units))throw Error('no units');
   const units=answer.units.slice(0,5).filter(u=>u&&typeof u==='object');
   // The second reader. A unit it names is rewritten once from its own lines; named again, it is kept without a reading.
   // A unit that cites no record with a note of what is in its clips has only the creator's words to go on.
   const known=new Set(stretch.known??[]),bare=u=>!(Array.isArray(u.from)?u.from:[]).some(id=>known.has(String(id).replace(/^\[|\]$/g,'')));
   const numbered=()=>units.map((u,i)=>`${i+1}. from ${JSON.stringify(u.from)} · ${u.situation??''}${bare(u)?' · (클립 내용 없음)':''} · off: ${u.off??''}`).join('\n');
   let named=[];
   const check=async()=>{
    const r=json(await ask([{role:'system',content:CHECK},{role:'user',content:records+'\n\n일:\n'+numbered()}]));
    if(!Array.isArray(r?.wrong))return null;
    named=(Array.isArray(r.named)?r.named:[]).map(n=>Number(n)-1).filter(i=>units[i]&&bare(units[i]));
    return r.wrong.map(n=>Number(n)-1).filter(i=>units[i]);
   };
   const objected=[];
   let unchecked=false;
   if(units.some(u=>u.off)){
    const wrong=await check().catch(()=>null);
    if(wrong===null)unchecked=true;
    else if(wrong.length){
     for(const i of wrong){
      // A record's line and the lines about its clips that follow it.
      let on=false;
      const mine=stretch.lines.filter(l=>l.startsWith('  ')?on:on=(units[i].from??[]).some(id=>l.startsWith('['+String(id).replace(/^\[|\]$/g,'')+']')));
      units[i]={...units[i],off:String(json(await ask([{role:'system',content:REWRITE},{role:'user',content:[...mine,...(bare(units[i])?['(이 자리에 무엇이 있었는지는 아무도 적어 두지 않았다. 제작자의 메시지가 스스로 말한 것만 쓴다.)']:[])].join('\n')}]).catch(()=>''))?.off??'')};
     }
     const again=await check().catch(()=>null);
     if(again===null)named=[];
     for(const i of wrong)if(again===null||again.includes(i)){units[i]={...units[i],off:''};objected.push(i)}
    }
   }
   const stored=await memory.storeUnits(stretch.claim,{units,character:answer.character&&typeof answer.character==='object'?{text:answer.character.text,like:answer.character.like}:undefined,objected,named,unchecked});
   return {project:stretch.project,stored};
  }catch(error){
   await memory.failStretch(stretch.claim,error?.code??error?.message??'failed').catch(()=>{});
   return 'failed';
  }
 }
 /** One merge for the account, when one is due: the writer's answer, then a second reading of its sentences. */
 async function merge(memory,projectId){
  const endpoint=await Promise.resolve(loadEndpoint()).catch(()=>null);
  if(!endpoint?.apiKey||!endpoint.model||!memory.takeMerge)return 'no_model';
  try{checkFunding()}catch{return 'not_funded'}
  const due=await memory.takeMerge();
  if(!due)return 'nothing_due';
  const ask=async messages=>{
   const trace={};
   let raw;
   try{return raw=await completeChat(endpoint,messages,{fetchImpl,timeoutMs,trace,maxTokens:MAX_TOKENS})}
   finally{if(trace.sent&&usageStore)try{await usageStore.record(projectId,'memory',endpoint,trace.payload,raw?'ok':'failed')}catch{/* The run goes on without the record. */}}
  };
  try{
   const answer=json(await ask([{role:'system',content:MERGE},{role:'user',content:due.text}]));
   if(!answer||!Array.isArray(answer.links))throw Error('no links');
   const key=x=>String(x??'').replace(/^\[|\]$/g,''),texts=(Array.isArray(answer.texts)?answer.texts:[]).filter(t=>t&&typeof t.text==='string'&&t.text.trim());
   let refused=[],noLead=[];
   if(texts.length){
    // Each sentence against what would stand under it: what was there before and what this answer puts there.
    const shown=texts.map(t=>`[${key(t.memory)}] ${t.text}\n`+(typeof t.lead==='string'&&t.lead.trim()?`  → ${t.lead.trim()}\n`:'')+[...(due.under[key(t.memory)]??[]),...answer.links.filter(l=>key(l?.memory)===key(t.memory)).map(l=>due.units[key(l.unit)]).filter(Boolean)].map(l=>'  '+l).join('\n')).join('\n');
    const checked=json(await ask([{role:'system',content:MERGE_CHECK},{role:'user',content:shown}]).catch(()=>''));
    // A second reading that could not be had refuses every sentence: the readings underneath stand in for them.
    refused=Array.isArray(checked?.wrong)?checked.wrong.map(key):texts.map(t=>key(t.memory));
    noLead=Array.isArray(checked?.lead)?checked.lead.map(key):[];
   }
   return {merged:await memory.storeMerge(due.claim,answer,{refused,noLead})};
  }catch(error){
   await memory.failMerge(due.claim,error?.code??error?.message??'failed').catch(()=>{});
   return 'failed';
  }
 }
 return {
  /** One merge, when one is due. Never throws; resolves to what it did. */
  async merge(projectId){
   const memory=stores.pdMemory?.();
   if(!memory?.takeMerge||running)return 'busy';
   running=true;
   try{return await merge(memory,projectId)}catch{return 'failed'}finally{running=false}
  },
  /** One run for this project, or for the one that has waited longest. Never throws; resolves to what it did. */
  async run(projectId){
   const memory=stores.pdMemory?.();
   if(!memory?.takeStretch||running)return 'busy';
   running=true;
   try{
    const done=await work(memory,projectId);
    // Then one merge, when enough has happened since the last. What it did is not what this run answers with.
    if(done!=='no_model'&&done!=='not_funded')await merge(memory,projectId).catch(()=>{});
    return done;
   }catch{return 'failed'}finally{running=false}
  },
 };
}
