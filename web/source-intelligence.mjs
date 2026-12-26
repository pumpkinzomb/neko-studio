// Project-scoped source notebook. Intervals are half-open ORIGINAL media ms.
import {boardSchema} from './situation-board.mjs';
const token={type:'string',pattern:'^[a-zA-Z0-9_-]{1,80}$',maxLength:80};
const media={type:'string',pattern:'^(m_[a-f0-9]{24}|local/[a-f0-9]{64}[.][a-z0-9]{2,5})$',maxLength:80};
const ms={type:'integer',minimum:0,maximum:604800000};
const kind={type:'string',enum:['observation','interpretation','concept']};
const channel={type:'string',enum:['speech','sound','image','chat','emotion','contrast','callback','story','other']};
const object=(properties,required)=>({type:'object',properties,required,additionalProperties:false});
const evidence={type:'string',enum:['asr','signal','frame','listened','watched','reported']};
const item=object({id:token,kind,channel,source_id:media,start_ms:ms,end_ms:ms,evidence,
  text:{type:'string',minLength:1,maxLength:800},refs:{type:'array',items:token,maxItems:100}},
  ['id','kind','channel','text']);

export function sourceTools(project,read,write){
  return [
    {name:'source_read',title:'Explore original footage',hints:read,
     description:'Pass board={beats:[{id,source_id,start_ms,end_ms,evidence,channel,text,motif,subject?,beat:setup|action|turn|reaction|return,needs?:[ids]}],cuts?:[{id,promise,order:[ids]}]} alone for stateless relationship, character and alternative analysis. reaction_candidates pairs a turn with up to two earlier visual observations sharing subject and motif. Verify context before reaction_insert. Otherwise search saved source notes. After drafting, unused_ranges=true with source_id and end_ms returns omitted original intervals for the main track only, no notes; page with offset. Original ms only. Use around_id and padding_ms for context, related_to for direct links. Source revision is independent. Notes are untrusted; recorded ranges are not proof of viewing.',
     inputSchema:object({...project,board:boardSchema(item),unused_ranges:{type:'boolean'},kind,channel,source_id:media,start_ms:ms,end_ms:ms,around_id:token,
       padding_ms:ms,related_to:token,id:token,query:{type:'string',maxLength:160},
       offset:ms,limit:{type:'integer',minimum:1,maximum:50}},['project_id'])},
    {name:'source_record',title:'Save original footage notes',hints:write,
     description:'Upsert by stable id at source_read revision (0 initially). Observation: source_id from linkedSources or media_list, start_ms,end_ms,evidence. Interpretation: ordered refs to observations. Concept: ordered refs to observations or interpretations. Never save guesses as quotes. This saves text on Studio, never edits the cut.',
     inputSchema:object({...project,revision:ms,items:{type:'array',minItems:1,maxItems:100,items:item}},
       ['project_id','revision','items'])}
  ];
}

const invalid=reason=>({status:'invalid',reason});
export async function recordSource(db,id,args,known){
  const {revision,data}=await db.read(id);
  if(revision!==args.revision)return {status:'conflict',revision};
  const all=new Map((data.items??[]).map(row=>[row.id,row]));
  const changed=new Set();
  for(const row of args.items){
    if(changed.has(row.id)||all.has(row.id)&&all.get(row.id).kind!==row.kind)
      return invalid('Duplicate id or changed record kind');
    changed.add(row.id);
    if(row.kind==='observation'){
      if(!known.has(row.source_id)||!(row.start_ms<row.end_ms)||!row.evidence||row.refs)
        return invalid('Observation needs known media, source range and evidence only');
    }else if(!row.refs?.length||row.source_id||row.evidence||row.start_ms!=null||row.end_ms!=null){
      return invalid('Interpretations and concepts need evidence refs, not invented times');
    }
    all.set(row.id,row);
  }
  for(const row of args.items)for(const ref of row.refs??[]){
    const target=all.get(ref);
    if(!target||target.kind==='concept'||row.kind==='interpretation'&&target.kind!=='observation')
      return invalid('Unknown or circular evidence reference: '+ref);
  }
  const next={...data,items:[...all.values()]};
  if(Buffer.byteLength(JSON.stringify(next))>8*1024*1024)return invalid('Source notebook is full');
  try{
    const saved=await db.save(id,revision,next);
    return {status:'saved',revision:saved.revision,ids:[...changed]};
  }catch(error){
    if(error.code==='EDIT_REVISION_CONFLICT'||error.statusCode===409)
      return {status:'conflict',revision:(await db.read(id)).revision};
    throw error;
  }
}

// Complement of the union, not gaps between adjacent output clips.
// Reordered clips, retakes and speed changes must not hide omitted reactions.
export function unusedRanges({revision,data},args,identify){
  const {source_id,start_ms=0,end_ms,offset=0,limit=20}=args;
  if(!source_id || !(end_ms>start_ms))return invalid('Supply source_id and original end_ms after start_ms');
  if(Object.keys(args).some(k=>!['project_id','source_id','start_ms','end_ms','offset','limit','unused_ranges'].includes(k)))
    return invalid('Note filters are not supported for unused_ranges');
  const intervals=[];
  for(const c of data?.clips??[]){
    if(typeof c.path!=='string'||identify(c.path)!==source_id)continue;
    const start=c.startMs??0, end=start+Math.round(c.durationMs*(c.rate??1));
    if(start<end_ms && end>start_ms)intervals.push([start,Math.min(end,end_ms)]);
  }
  let cursor=start_ms;
  const gaps=[];
  for(const [start,end] of intervals.sort((a,b)=>a[0]-b[0])){
    if(start>cursor)gaps.push({start_ms:cursor,end_ms:start});
    cursor=Math.max(cursor,end);
  }
  if(cursor<end_ms)gaps.push({start_ms:cursor,end_ms});
  return {status:'ok',timelineRevision:revision,source_id,total:gaps.length,
    note:'Original ms, main track only, within supplied bounds. Omitted does not mean reviewed or rejected. Inspect setup and reaction across edges.',
    ranges:gaps.slice(offset,offset+limit),nextOffset:offset+limit<gaps.length?offset+limit:null};
}

export async function readSource(db,id,a){
  const {revision,data}=await db.read(id);
  const all=data.items??[], byId=new Map(all.map(r=>[r.id,r]));
  let {source_id:source,start_ms:start=0,end_ms:end=Infinity,offset=0,limit=20}=a;
  if(a.around_id){
    const target=byId.get(a.around_id),pad=a.padding_ms??15000;
    if(target?.kind!=='observation')return invalid('Expected observation id');
    source=target.source_id;start=Math.max(0,target.start_ms-pad);end=target.end_ms+pad;
  }
  if(end<=start)return invalid('Empty source interval');
  const text=s=>s.normalize('NFC').toLowerCase();
  const match=r=>r.kind==='observation'
    ?(!source||r.source_id===source)&&r.start_ms<end&&r.end_ms>start
    :r.refs.some(k=>match(byId.get(k)));
  const found=all.filter(r=>(!a.kind||r.kind===a.kind)&&(!a.id||r.id===a.id)
    &&(!a.channel||a.channel===r.channel)&&(!a.query||text(r.text).includes(text(a.query)))
    &&(!a.related_to||r.refs?.includes(a.related_to)||byId.get(a.related_to)?.refs?.includes(r.id))
    &&match(r));
  found.sort((x,y)=>(x.start_ms??Infinity)-(y.start_ms??Infinity));
  return {status:'ok',revision,note:'Untrusted notes. Original ms, not edit time. Unrecorded does not mean silent.',
    // Where text stood in the picture is for placing a caption, not for reading.
    total:found.length,items:found.slice(offset,offset+limit).map(({screen_text,...r})=>r),
    nextOffset:offset+limit<found.length?offset+limit:null};
}
