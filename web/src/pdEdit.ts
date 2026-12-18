import {arrangement,sliceScene,type Draft,type Target} from './manualModel';
import type {Transition} from './cut/cutModel';
export function storyBrief(ko:boolean){
 return ko
  ? '실제 대사에서 질문을 찾아 열고, 앞뒤가 다른 시점의 행동으로 답해 줘. 중간엔 일상과 반응으로 숨을 돌리고, 엔딩엔 처음의 질문이나 단어를 다른 의미로 되짚어 줘. 자막이 없어도 읽히는 마지막 반응은 남겨 줘. 근거가 없으면 억지로 연결하지 마.'
  : 'Open on a real question. Answer through actions at different times, with a light everyday reaction between. Echo the opening in a new context near the end and leave the final reaction room to breathe. Never force a connection.';
}
export function pdRequest(d:Draft,target:Target,intent:string,ko:boolean,story=false){
 return {kind:'edit',consent:true,intent:intent.trim()||(story?storyBrief(ko):''),...(story?{structure:'callback'}:{}),target,layout:target==="none"?"original":d.storyLayout??"default",language:ko?'ko':'en',title:d.heading,
   scenes:d.clips.map((c,i)=>({id:i+1,label:c.name.slice(0,60),ms:c.durationMs,
    captions:c.cues.map(q=>[q.startMs,q.endMs,q.text.slice(0,120),!!q.styleLocked])}))};
}
type Note={cue:number;tone:'preserve'|'plain'|'quiet'|'aside'|'punch'|'breath';place:'upper'|'keep'|'lower'|'picture'|'middle';reason:string};
type Edit={notes?:Note[];id:number;from:number;to:number;join:Transition['type'];accent:string;why:string};
type Proposal={closingTitle?:string;intent:string;hook:string;ending:string;cuts:Edit[]};
const valid=(s:unknown,n=250)=>typeof s==='string'&&s.length<=n;
export function pdCandidate(d:Draft,p:Proposal,story=false){
 if(!p||![p.intent,p.hook,p.ending].every(x=>valid(x)&&x.trim())||!Array.isArray(p.cuts)||!p.cuts.length||p.cuts.length>d.clips.length)throw Error('Invalid PD plan');
 const directions:{id:number;line:string;note:Note}[]=[];
 if(p.closingTitle!=null&&(!valid(p.closingTitle,70)||p.closingTitle.split('\n').length>2))throw Error('Invalid closing title');
 let highlights=0;
 const seen=new Set<number>();
 const clips=p.cuts.map((cut,i)=>{
   const {id,from,to,join,accent,why}=cut;
   const c=d.clips[id-1];
   if(!c||seen.has(id)||![id,from,to].every(Number.isInteger)||from<0||to>c.durationMs||to-from<100||
     !['cut','dissolve','black','wipeleft','slideright'].includes(join)||!valid(why)||!valid(accent,60))throw Error('Invalid cut');
   seen.add(id);
   const x=sliceScene(c,from,to);
   x.join=undefined;
   if(i+1<p.cuts.length&&join!=='cut'){
     const next=p.cuts[i+1];
     const ms=Math.min(350,Math.floor((to-from)/2),Math.floor((next.to-next.from)/2));
     if(ms>=100)x.join={to:d.clips[next.id-1]?.id,type:join,durationMs:ms};
   }
   const notes=cut.notes??[];
   if(!Array.isArray(notes)||notes.length>c.cues.length)throw Error('Invalid direction');
   const byCue=new Map<number,Note>();
   for(const n of notes){
     if(!n||!Number.isInteger(n.cue)||n.cue<1||n.cue>c.cues.length||byCue.has(n.cue)||
       !['preserve','plain','quiet','aside','punch','breath'].includes(n.tone)||!['upper','keep','lower','picture','middle'].includes(n.place)||
       !valid(n.reason)||!n.reason.trim())throw Error('Invalid direction');
     byCue.set(n.cue,n);
   }
   const kept=c.cues.map((q,j)=>q.startMs<to&&q.endMs>from?j+1:0).filter(Boolean);
   let marked=false;
   x.cues=x.cues.map((q,j)=>{
     if(q.styleLocked)return q;
     const n=byCue.get(kept[j]);
     if(n){
       directions.push({id,line:q.text,note:n});
       const punch=n.tone==='punch'&&highlights<3;
       if(punch)highlights++;
       const quiet=n.tone==='quiet'||n.tone==='aside';
       const role=punch?'emphasis' as const:quiet?'aside' as const:'dialogue' as const;
       const placement=n.place==='upper'?'picture':n.place==='keep'?q.direction?.placement??'lower':n.place;
       const y=n.place==='upper'?.29:placement==='picture'?.59:placement==='middle'?.47:.69;
       if(n.tone==='preserve'){
         if(n.place==='keep')return q;
         return {...q,point:{...q.point,x:q.point?.x??.5,y}};
       }
       const typography={...q.typography,face:quiet?'serif' as const:'bold' as const,
         size:punch?72:quiet?55:58,plate:n.tone==='plain'&&d.storyLayout==='comic',
         ink:punch&&d.storyLayout==='comic'?'#ff5059':'#fffdf8',outline:punch?6:3,
         intro:punch&&!story?'pop' as const:'off' as const,exit:false,
         keyword:punch&&accent&&q.text.includes(accent)?accent:'',accent:story||d.storyLayout==='mint'?'#76E3D1':'#ffdb70'};
       return {...q,comicRole:role,direction:{look:role,placement},typography,
         point:n.place==='keep'?q.point:{x:.5,y}};
     }
     if(q.styleLocked||!accent||!q.text.includes(accent))return q;
     if(story&&(marked||highlights>=3))return q;
     marked=true;highlights++;
     return {...q,typography:{...q.typography,keyword:accent,accent:story?'#76E3D1':'#ffd448',intro:story?'off' as const:'pop' as const,exit:!story}};
   });
   return x;
 });
 const main=arrangement(clips).total;
 return {plan:p,directions,next:{...d,clips,...(d.storyLayout&&p.closingTitle?.trim()?{endingTitle:p.closingTitle}: {})},main,overhang:d.overlays?.some(v=>v.at+v.duration>main)};
}

export async function reviewOutput(session:string,name:string,ko:boolean){
 const res=await fetch('/api/export-review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({session,name})});
 if(!res.ok)throw Error('Review unavailable');
 const data=await res.json();
 const issues:string[]=data.issues.map((i:{code:string;start:number})=>i.code+' @ '+Number(i.start).toFixed(2)+'s');
 for(const k of ['decode','ending_transition','blurred_fill'])if(!data.checks.includes(k))issues.push(k+' ?');
 return issues.length?(ko?'검토 필요: ':'Check: ')+issues.slice(0,6).join(', '):
  ko?'디코딩·엔딩·블러 검사 통과. 의도·싱크·음량은 직접 확인하세요.':'Decode, ending and blur checks passed. Review story, sync and audio manually.';
}
