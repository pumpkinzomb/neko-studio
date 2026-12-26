// How the creator's reactions add up. Pure: no database, no model, no clock of its own, and nothing here knows
// what kind of reaction it was. A reaction has a side (for or against a subject) and a share; everything else,
// how much it still counts and what it says about another kind of video, follows from time and repetition.
//
//   weight = (for - against + 2 * wider) / (for + against + 2)
//
// for/against are sums over videos, one entry of at most 1 per video, older entries counting less. `wider` is the
// same weight read from other kinds of video, so it only fills in what this kind has not said itself.

/**
 * Two neutral videos before anything is known. Not from data: it is the uniform prior, and one creator has far too
 * few subjects to estimate it. It is what keeps a single video at 1/3.
 */
const PRIOR=2;
/** One video can never pass this. What must not rest on a single one asks for more. */
export const ONE_VIDEO=1/3;
/** Ageing per year that is tried out. Their middle, half a year's worth of forgetting, is where an account starts. */
export const RATES=[.0625,.125,.25,.5,1,2,4];
export const START={rate:.5,talk:.5};
const YEAR=365.25*86_400_000;

// ---------------------------------------------------------------- which side a piece of evidence is on

/** Words that an agent says the creator said. Nobody checked them here, so they are a record and never a reaction. */
export const isRelayed=s=>s?.kind==='reported'||s?.seen==='relayed';
/**
 * 1 for the item as it is written, -1 against it, 0 a record without a side. Only the creator takes sides. What
 * agents found, fixed, took back, passed on or repeated stays readable and moves nothing, whatever its row says.
 * Neither does what came before the creator wrote the point anew (`old`): that was about another sentence.
 * That something the creator said speaks against an earlier point (`contradicted`) is the opinion of whoever noted it.
 * Rows from before reactions were recorded carry no `for`; their kind says it.
 */
export function sideOf(s){
 if(!s||s.void||s.old||isRelayed(s)||s.kind==='contradicted')return 0;
 if(s.for!==undefined)return Math.sign(s.for)||0;
 if(['taught','statement'].includes(s.kind))return 1;
 if(s.kind==='pair')return s.signed?1:0;
 return 0;
}
const time=s=>{const t=Date.parse(s.at??'');return Number.isFinite(t)?t:0};
/** Videos are compared within a genre first, and within a tone of it before that. */
export const kindKey=({genre='',tone=''}={})=>genre+'/'+tone;

/**
 * One entry per video, oldest first: {project, at, kind, a, b} with a + b <= 1. Reactions within one video are not
 * independent, so many of them say no more than one clear one. A video where the item was followed and the creator
 * came back without a word about it is `silent`: no side, but it slows ageing.
 */
export function foldVideos(sources=[]){
 const by=new Map();
 for(const s of sources){
  if(s.void||s.old)continue;
  const side=sideOf(s);
  if(!side&&s.kind!=='followed')continue;
  const v=by.get(s.project)??{project:s.project,at:0,quiet:0,a:0,b:0,way:0,kind:kindKey(s)};
  by.set(s.project,v);
  if(!side){v.quiet=Math.max(v.quiet,time(s));v.way=s.way??1;continue}
  v.at=Math.max(v.at,time(s));
  v[side>0?'a':'b']+=Math.min(1,Math.max(0,s.share??1));
 }
 const list=[...by.values()].map(({quiet,way,...v})=>{
  const n=Math.max(1,v.a+v.b);
  return v.a+v.b>0?{...v,a:v.a/n,b:v.b/n}:{...v,at:quiet,silent:true,way};
 });
 // Following the item only counts as following it while the item still says so.
 const lean=Math.sign(list.reduce((n,v)=>n+v.a-v.b,0));
 return list.filter(v=>!v.silent||lean&&v.way===lean).sort((x,y)=>x.at-y.at||!!x.silent-!!y.silent||(x.project<y.project?-1:1));
}

// ---------------------------------------------------------------- the weight

function sums(list,{now,rate,talk}){
 let a=0,b=0,last=null;
 const age=ms=>{const keep=Math.exp(-rate*Math.max(0,ms)/YEAR);a*=keep;b*=keep};
 for(const v of list){
  // Silence of somebody who usually says something is worth a little: that stretch fades more slowly.
  if(last!==null)age((v.at-last)*(v.silent?1-talk:1));
  last=v.at;a+=v.a;b+=v.b;
 }
 if(last!==null)age(now-last);
 return {a,b};
}
const own=(list,opt,wider=0)=>{const {a,b}=sums(list,opt);return (a-b+PRIOR*wider)/(a+b+PRIOR)};
const groups=(list,key)=>Object.values(Object.groupBy(list,key));
/** Every other kind votes with its own weight, so one kind alone cannot lend more than a third. */
const pool=(votes,wider)=>(votes.reduce((n,v)=>n+v,0)+PRIOR*wider)/(votes.reduce((n,v)=>n+Math.abs(v),0)+PRIOR);
const genreOf=v=>v.kind.split('/')[0];
/**
 * -1..1 for one kind of video {genre, tone}. Without a tone it is read for the genre, with null for all videos.
 * Evidence counts once: the kind that is asked about is left out of what is borrowed for it.
 */
export function weightOf(videos,kind,{now=Date.now(),rate=START.rate,talk=START.talk}={}){
 const opt={now,rate,talk},kinds=list=>groups(list,v=>v.kind).map(l=>own(l,opt));
 const rest=list=>pool(groups(list,genreOf).map(l=>pool(kinds(l),0)),0);
 if(!kind)return rest(videos);
 const genre=kind.genre??'',all=rest(videos.filter(v=>genreOf(v)!==genre)),mine=videos.filter(v=>genreOf(v)===genre);
 if(kind.tone===undefined)return pool(kinds(mine),all);
 const key=kindKey(kind);
 return own(mine.filter(v=>v.kind===key),opt,pool(kinds(mine.filter(v=>v.kind!==key)),all));
}
/** The largest weight in any scope, for ordering only. The one that applies is read for the job at hand. */
export function strongest(videos,opt){
 const kinds=[...new Set(videos.map(v=>v.kind))].map(k=>{const [genre,tone]=k.split('/');return {genre,tone}});
 return [...kinds,null].map(k=>weightOf(videos,k,opt)).reduce((m,w)=>Math.abs(w)>Math.abs(m)?w:m,0);
}

// ---------------------------------------------------------------- learned about this creator

/** How fast this creator's taste moves: the rates averaged by how well each foresaw the next reaction. */
export function tuneRate(items,{talk=START.talk}={}){
 const lists=items.flatMap(videos=>groups(videos.filter(v=>!v.silent),v=>v.kind)).filter(l=>l.length>1);
 const fit=RATES.map(rate=>lists.reduce((n,l)=>n+l.reduce((m,v,i)=>{
  if(!i)return m;
  const yes=(1+own(l.slice(0,i),{rate,talk,now:v.at}))/2;
  return m+v.a*Math.log(yes)+v.b*Math.log(1-yes);
 },0),0));
 const best=Math.max(...fit),p=fit.map(x=>Math.exp(x-best)),all=p.reduce((a,b)=>a+b,0);
 return Math.exp(p.reduce((n,x,i)=>n+x/all*Math.log(RATES[i]),0));
}
/** The share of results this creator says something about, starting from one half. */
export const talkShare=(reacted,results)=>(reacted+1)/(results+2);

/**
 * Do the weights mean anything? The first reaction of a video keeps the weight that applied before it. One video is
 * one answer, however many things it touched: how much of what was foreseen for it came true.
 *
 * flat: among the half of the videos with the larger weights, they were right no more often than a coin. It has to
 * have been so before the latest video as well, so no save can switch anything off by itself, and a change of mind
 * after a long agreement is not mistaken for weights that foresee nothing.
 * 20: with fewer videos a working engine looks flat by chance too often, and there is nobody to learn it from.
 */
export function healthOf(sources){
 const by=new Map();
 for(const s of sources){
  if(!s.before||!sideOf(s))continue;
  const v=by.get(s.project)??{n:0,size:0,right:0,at:0},size=Math.abs(s.before);
  v.n++;v.size+=size;v.at=Math.max(v.at,time(s));if(Math.sign(s.before)===sideOf(s))v.right+=size;
  by.set(s.project,v);
 }
 const videos=[...by.values()].map(v=>({size:v.size/v.n,right:v.right/v.size,at:v.at})).sort((a,b)=>a.size-b.size),agreed=videos.filter(v=>v.right>.5).length;
 const flat=list=>{const high=list.slice(list.length>>1);return high.reduce((n,v)=>n+v.right,0)<=high.length/2};
 const latest=videos.reduce((m,v,i)=>v.at>=videos[m].at?i:m,0),nothing=videos.length>=20&&flat(videos)&&flat(videos.toSpliced(latest,1));
 return {videos:videos.length,agreed,state:videos.length<20?'too_few':nothing?'flat':'rises'};
}

// ---------------------------------------------------------------- for a reader

/** The same count on every screen and in every brief: videos, not events. */
export function countVideos(videos){
 const reacted=videos.filter(v=>!v.silent);
 return {for:reacted.filter(v=>v.a>v.b).length,against:reacted.filter(v=>v.b>v.a).length,both:reacted.filter(v=>v.a===v.b).length,quiet:videos.length-reacted.length};
}
/** A choice between two cuts that differ in `n` measured things. One more share stays with what nobody measured. */
export const sharedCredit=n=>1/(n+1);
/** Items that only ever moved together, in the same choices and the same direction. Which of them mattered cannot be told. */
export function inseparable(items){
 const by=new Map();
 for(const i of items){
  const sides=i.sources.filter(s=>sideOf(s));
  if(!sides.length||sides.some(s=>s.share===undefined||s.share>=1))continue;
  // Which way it is written does not matter, whether both turned at the same time does.
  const acts=sides.map(s=>[s.event??s.key,s.share,sideOf(s)]).sort((a,b)=>a[0]<b[0]?-1:1);
  const key=JSON.stringify(acts.map(([event,share,side])=>[event,share,side*acts[0][2]]));
  by.set(key,[...by.get(key)??[],i]);
 }
 return [...by.values()].filter(l=>l.length>1);
}
/**
 * An item keeps about 40 sources. What says least goes first: struck out, without a side, then the earlier reactions
 * of a video that has several, longest list first. The last one of a video never goes, so no video can push out
 * another, and neither does what the creator said while anything else of that video is left.
 */
export function keepSources(sources,most=40){
 const out=[...sources],own=s=>['taught','statement'].includes(s.kind);
 while(out.length>most){
  const count=new Map();for(const s of out)if(sideOf(s))count.set(s.project,(count.get(s.project)??0)+1);
  const rank=s=>s.void?0:!sideOf(s)?1:count.get(s.project)>1?2:3,less=(a,b)=>rank(a)-rank(b)||(rank(a)===2&&(count.get(b.project)-count.get(a.project)||own(a)-own(b)))||time(a)-time(b);
  const drop=out.reduce((m,s)=>less(s,m)<0?s:m);
  if(rank(drop)===3)break;
  out.splice(out.indexOf(drop),1);
  // The weight that applied before this video belongs to the video, not to the one act that is dropped here.
  if(rank(drop)===2&&drop.before){const heir=out.findIndex(s=>s.project===drop.project&&sideOf(s));if(!out[heir].before)out[heir]={...out[heir],before:drop.before}}
 }
 return out;
}
