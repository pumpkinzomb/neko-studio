export type Tone='conflict'|'mismatch'|'affected'|'unverified'|'none';
export type RenderState='pass'|'fail'|'unverified';
export type Alternative={id:string;label:string;note?:string;revision:number;plan_id?:string;edit_plan?:unknown;state:'ready'|'applied'|'stale'|'broken';reason?:string;applied_revision?:number;
 only_clips?:string[];affected_clips?:string[];conflicts?:string[];differences?:{clip:string;fields:string[]}[];
 before?:{duration_ms:number;rows:{captionIssues:number}[];joins:{flags:string[]}[]};after?:{duration_ms:number;rows:{captionIssues:number}[];joins:{flags:string[]}[]};
 evidence?:{render:RenderState;viewer:'matched'|'differs'|'unverified'};also_open?:[string,string]};
type Channel={status:string;reason?:string;checked?:number;total?:number;matched?:number;measuredMs?:number;expectedMs?:number;
 attention?:{clip?:string;before?:string;after?:string;at:number;status:string;reason?:string}[]};
export type RenderCheck={id:string;hash?:string;name:string;revision?:number;variant_id?:string;verdict:RenderState;identity:string;current:boolean;createdAt:string;
 channels:Record<'duration'|'frames'|'captions'|'audio',Channel>;scenes:{clip:string;mismatch:string[];unverified:string[]}[]};
export type ViewerNote={id:string;revision:number;basis:string;isolation:string;observations:number;current:boolean;comparison:{status:'matched'|'differs'|'unverified';outdated:boolean}|null};
/** The name to show. The edit somebody had before opening another cut is kept under an automatic name. */
export const cutName=(label:string,ko:boolean)=>{const auto=/^Cut at r(\d+)( \d+)?$/.exec(label);return auto?(ko?'편집하던 편집본':'Earlier edit')+' · r'+auto[1]+(auto[2]??''):label};
export type KeptCut={id:string;label:string;revision:number;current?:boolean;note?:string;createdAt:string};
type CutNumbers={totalMs:number;clips:number;beats:{atMs:number;label:string}[];captions:{cues:number;needs_check:number;noted?:number}};
export type CutComparison={a:CutNumbers;b:CutNumbers;footage:{shared_ms:number;only_a_ms:number;only_b_ms:number}};
export type Comparison={cuts:KeptCut[];revision:number;review_revision:number;variants:Alternative[];pairs:{a:string;b:string;duration_delta_ms:number;differences:{clip:string;fields:string[]}[]}[];
 renders:RenderCheck[];viewers:ViewerNote[];intent:{scenes:number}|null;available:{render_check:boolean}};

/** What each scene of the current cut needs attention for. The strongest reason wins; no mark means nothing is known. */
export function sceneTones(ids:string[],view:Comparison,chosen?:string):Tone[]{
 const v=view.variants.find(x=>x.id===chosen);
 // Evidence of an older cut or of another alternative says nothing about these scenes.
 const check=view.renders.filter(r=>v?r.variant_id===v.id:r.current).at(-1);
 const failed=new Set(check?.scenes.filter(s=>s.mismatch.length).map(s=>s.clip));
 const open=new Set(check?.scenes.filter(s=>s.unverified.length).map(s=>s.clip));
 return ids.map(id=>v?.conflicts?.includes(id)?'conflict':failed.has(id)?'mismatch':v?.affected_clips?.includes(id)?'affected':open.has(id)?'unverified':'none');
}
export const issueCount=(s?:Alternative['after'])=>s?s.rows.reduce((n,r)=>n+r.captionIssues,0)+s.joins.filter(j=>j.flags.length).length:0;

/** A single-scene plan. only_clips makes the server refuse anything that would spill over. */
export function scenePlan(revision:number,clip:string,op:'clip_trim'|'zoom'|'speed',value:number){
 const fields=op==='clip_trim'?{duration_ms:Math.round(value*1000)}:op==='zoom'?{zoom:value}:{rate:value};
 return {revision,only_clips:[clip],steps:[{id:'edit',operation:op,clip_id:clip,...fields}]};
}
