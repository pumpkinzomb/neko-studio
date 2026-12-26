// Stateless agent annotations, never persisted as facts or lessons.
const label={type:'string',minLength:1,maxLength:100};
const list=(items,maxItems)=>({type:'array',items,minItems:1,maxItems});
const obj=(properties,required)=>({type:'object',properties,required,additionalProperties:false});
export function boardSchema(item){
 const {id,source_id,start_ms,end_ms,evidence,channel,text}=item.properties;
 const beat=obj({kind:{type:'string',enum:['observation']},id,source_id,start_ms,end_ms,evidence,channel,text,subject:label,motif:label,
   beat:{type:'string',enum:['setup','action','turn','reaction','return']},needs:list(id,8)},
   ['id','source_id','start_ms','end_ms','evidence','channel','text','motif','beat']);
 return obj({beats:list(beat,80),cuts:list(obj({id,promise:label,order:list(id,80)},['id','promise','order']),5)},['beats']);
}
const invalid=reason=>({status:'invalid',reason});
const norm=x=>x.trim().normalize('NFC').toLowerCase();
const unique=a=>[...new Set(a)];
export function situationBoard({beats,cuts=[]}){
 const by=new Map(beats.map(b=>[b.id,b]));
 if(by.size!==beats.length||beats.some(b=>b.start_ms>=b.end_ms||!norm(b.motif)||!norm(b.text)||b.subject!==undefined&&!norm(b.subject)))
   return invalid('Use unique ids, nonempty observations and positive original ranges');
 const visiting=new Set(),done=new Set();
 function valid(id){
   if(done.has(id))return true;
   if(!by.has(id)||visiting.has(id))return false;
   visiting.add(id);
   if(!(by.get(id).needs??[]).every(valid))return false;
   visiting.delete(id);done.add(id);return true;
 }
 if(!beats.every(b=>valid(b.id)))return invalid('Missing or circular cause');
 const links=[];
 for(const b of beats){
   for(const id of b.needs??[])links.push({from:id,to:b.id,kind:'declared'});
   const earlier=beats.filter(a=>norm(a.motif)===norm(b.motif)&&a.source_id===b.source_id&&a.end_ms<=b.start_ms)
     .sort((a,c)=>a.start_ms-c.start_ms);
   for(const a of unique([earlier.find(x=>x.beat==='setup'),earlier.at(-1)])){
     if(!a||b.needs?.includes(a.id))continue;
     links.push({from:a.id,to:b.id,kind:b.beat==='return'?'callback_candidate':
       a.channel==='speech'&&b.channel==='image'?'words_vs_action_candidate':'context_candidate',
       gapMs:b.start_ms-a.end_ms});
   }
 }
 // Same-source clocks can be compared. Across files only a declared prerequisite establishes order.
 const reaction_candidates=[];
 for(const target of beats){
   if(!target.subject||!['turn','return','reaction'].includes(target.beat))continue;
   const seen=[];
   for(const source of beats.filter(b=>b.subject&&norm(b.subject)===norm(target.subject)&&norm(b.motif)===norm(target.motif)
     &&['watched','frame'].includes(b.evidence)&&b.end_ms-b.start_ms>=100
     &&(b.source_id===target.source_id?b.end_ms<=target.start_ms:target.needs?.includes(b.id)))
     .sort((a,b)=>Number(!!target.needs?.includes(b.id))-Number(!!target.needs?.includes(a.id))||
       (a.source_id===b.source_id?b.end_ms-a.end_ms:a.source_id.localeCompare(b.source_id)))){
     if(seen.some(b=>b.source_id===source.source_id&&b.start_ms<source.end_ms&&source.start_ms<b.end_ms))continue;
     seen.push(source);
     reaction_candidates.push({target:target.id,from:source.id,source_id:source.source_id,start_ms:source.start_ms,end_ms:source.end_ms});
     if(seen.length===2)break;
   }
 }
 const characters=unique(beats.filter(b=>b.subject).map(b=>norm(b.subject))).map(subject=>{
   const rows=beats.filter(b=>b.subject&&norm(b.subject)===subject);
   const patterns=[];
   for(const motif of unique(rows.map(b=>norm(b.motif)))){
     const examples=rows.filter(b=>norm(b.motif)===motif).sort((a,b)=>a.start_ms-b.start_ms);
     const ends=new Map(),distinct=[];
     for(const b of examples){
       if((ends.get(b.source_id)??-1)<=b.start_ms)distinct.push(b.id);
       ends.set(b.source_id,Math.max(ends.get(b.source_id)??0,b.end_ms));
     }
     if(distinct.length>1)patterns.push({motif,distinct});
   }
   return {subject,patterns,checkAgainst:rows.filter(b=>!patterns.some(p=>p.motif===norm(b.motif))).map(b=>b.id)};
 });
 // Offer distinct starting points, not an automatic timeline. Include
 // declared prerequisites before each action, keeping caller order across media.
 const seeds=[];
 function seed(lens,label,rows){
   const ids=new Set();
   function include(b){
     if(ids.has(b.id))return;
     for(const dep of b.needs??[])include(by.get(dep));
     ids.add(b.id);
   }
   const singleSource=unique(rows.map(b=>b.source_id)).length===1;
   if(singleSource)rows.sort((a,b)=>a.start_ms-b.start_ms);
   rows.forEach(include);
   const order=[...ids];
   if(order.length<2||seeds.some(s=>s.order.join()===order.join()))return;
   seeds.push({lens,label,order});
 }
 for(const c of characters)if(c.patterns.length)
   seed('character',c.subject,beats.filter(b=>b.subject&&norm(b.subject)===c.subject));
 for(const motif of unique(beats.map(b=>norm(b.motif)))){
   const rows=beats.filter(b=>norm(b.motif)===motif);
   if(rows.some(b=>b.channel!=='speech'))seed('situation',motif,rows);
 }
 const alternatives=[];
 for(const {id,promise,order} of cuts){
   if(unique(order).length!==order.length||order.some(k=>!by.has(k))||alternatives.some(a=>a.id===id)||!norm(promise))
     return invalid('Each cut needs a unique id, promise and known nonrepeated beats');
   const missingContext=[],overlaps=[];
   let durationMs=0;
   for(const [i,k] of order.entries()){
     const b=by.get(k),prior=order.slice(0,i);
     durationMs+=b.end_ms-b.start_ms;
     for(const dep of b.needs??[])if(!prior.includes(dep))
       missingContext.push({beat:k,needs:dep,reason:order.includes(dep)?'later':'omitted'});
     if(prior.some(p=>{
       const a=by.get(p);
       return a.source_id===b.source_id&&a.start_ms<b.end_ms&&a.end_ms>b.start_ms;
     }))overlaps.push(k);
   }
   alternatives.push({id,promise,order,durationMs,overlaps,missingContext,
     omitted:beats.filter(b=>!order.includes(b.id)).map(b=>b.id),
     inspect:order.filter(k=>['asr','reported','signal'].includes(by.get(k).evidence))});
 }
 const compare=[];
 for(const [i,a] of alternatives.entries())for(const b of alternatives.slice(i+1)){
   const onlyA=a.order.filter(k=>!b.order.includes(k)),onlyB=b.order.filter(k=>!a.order.includes(k));
   compare.push({a:a.id,b:b.id,onlyA,onlyB,sameSequence:a.order.join()===b.order.join()});
 }
 return {status:'ok',links,reaction_candidates,characters,seeds:seeds.slice(0,12),moreSeeds:seeds.length>12,alternatives,compare,
   note:'Untrusted original-ms proposals at 1x including repeated footage. Check contrary examples and reaction tails. Shared labels suggest relationships, not causation or personality. No playback, ranking or learning.'};
}
