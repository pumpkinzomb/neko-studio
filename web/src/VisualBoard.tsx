import {AssetLibrary,type Usage} from './AssetLibrary';
import {AssetUse} from './assetUse';
import {useContext} from 'react';
import {Library} from 'lucide-react';
import {uploadWorkspaceFile} from './api';
import {useEffect,useRef,useState} from 'react';
import {Columns2,Image as Cover,ImagePlus,Images,RefreshCw} from 'lucide-react';
import {ThumbnailStudio} from './ThumbnailStudio';
import type {Artifact} from './types';
import {useI18n} from './LocaleContext';
import {mediaUrl} from './useArtifactDocuments';
import './visualBoard.css';

const kinds={reference:['레퍼런스','References'],character:['인물','Characters'],prop:['소품','Props'],
 location:['공간','Locations'],look:['영상미','Look & feel'],keyframe:['키프레임','Keyframes'],other:['기타','Other']};
const states={pending:['미검토','Unreviewed'],adopted:['채택','Adopted'],hold:['보류','On hold'],rejected:['반려','Rejected']};
type Item={mediaId:string;updatedAt:string;name:string;url:string;category:keyof typeof kinds;decision:keyof typeof states;scene?:string;shot?:string};
type Board={revision:number;items:Item[];uses?:Record<string,Usage>};
type Props={library:boolean;focusFile:string;onFile:(path:string)=>void;projectId:string;files:Artifact[];active:boolean;cover:boolean;onPreview:(a:Artifact)=>void;onChange:(tab:'assets'|'visual'|'thumbnail')=>void};

export function VisualBoard({projectId,files,active,cover,library,focusFile,onFile,onPreview,onChange}:Props){
 const {refresh:refreshFiles}=useContext(AssetUse);
 const [reviewPath,review]=useState('');
 const lang=useI18n().locale==='ko'?0:1;
 const t=(ko:string,en:string)=>lang?en:ko;
 const [board,set]=useState<Board>(),[kind,filter]=useState(''),[state,narrow]=useState('');
 const [selected,choose]=useState<string[]>([]),[compare,show]=useState(false);
 const [busy,wait]=useState(false),[error,warn]=useState(''),[tick,reload]=useState(0);
 const [incoming,send]=useState<Item>();
 const url='/api/thumbnail?view=board&session='+encodeURIComponent(projectId);
 const images=files.filter(f=>f.kind==='image');
 const manifest=JSON.stringify(images.map(f=>[f.url,f.updatedAt]));
 useEffect(()=>{
  if(!active||cover||busy)return;
  const abort=new AbortController();
  fetch(url,{cache:'no-store',signal:abort.signal}).then(async r=>{
   const b=await r.json();
   if(!r.ok||!Array.isArray(b.items))throw Error();
   if(!abort.signal.aborted)set(b);
  }).catch(()=>{if(!abort.signal.aborted)warn(t('소재를 불러올 수 없어요.','Could not load assets.'))});
  return ()=>abort.abort();
 },[active,cover,url,manifest,tick,busy]);
 async function change(item:Item,category:Item['category'],decision:Item['decision']){
  if(!board||busy)return;
  wait(true);warn('');
  try{
   const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({action:'board',revision:board.revision,mediaId:item.mediaId,updatedAt:item.updatedAt,category,decision})});
   if(r.status===409){warn(t('새 버전을 확인한 후 다시 선택하세요.','Board changed. Review and retry.'));return}
   const data=await r.json();
   if(!r.ok||data.status!=='saved')throw Error();
   set({revision:data.revision,items:board.items.map(i=>i===item?{...item,category,decision}:i)});
  }catch{warn(t('변경을 저장하지 못했어요.','Could not save changes.'))}
  finally{wait(false)}
 }
 const byUrl=new Map(images.map(f=>[f.url,f]));
 const items=board?.items??[];
 const subset=items.filter(i=>(!reviewPath||i.url===reviewPath)&&(!kind||kind===i.category)&&(!state||state===i.decision));
 const pair=selected.flatMap(id=>items.filter(i=>i.mediaId===id));
 const comparing=compare&&pair.length===2;
 const options=(dict:Record<string,string[]>)=>Object.entries(dict).map(([id,label])=><option key={id} value={id}>{label[lang]}</option>);
 const add=t('썸네일 레이어로 추가','Add to thumbnail');
 const refresh=t('새로고침','Refresh');
 const picker=useRef<HTMLInputElement>(null);
 const upload=t('이미지 추가','Upload images');
 async function importImages(list:File[]){
  if(!list.length||busy)return;
  wait(true);warn('');filter('');narrow('');show(false);
  try{for(const file of list)await uploadWorkspaceFile(projectId,file)}
  catch{warn(t('업로드가 중단됐어요. 추가된 이미지를 확인하세요.','Upload interrupted. Check the imported assets.'))}
  finally{refreshFiles?.();wait(false)}
 }
 const pickFile=<input hidden ref={picker} type="file" accept={library?'image/png,image/webp,image/jpeg,image/gif,video/mp4,video/webm,video/quicktime,audio/*':'image/jpeg,image/png,image/webp,image/gif'} multiple
   onChange={e=>{const list=Array.from(e.target.files??[]);e.target.value='';void importImages(list)}}/>;
 return <section hidden={!active} className="thumbnail-library visual-board">
  {pickFile}
  <div className="vb-nav" role="group" aria-label={t('에셋','Assets')}>
   <button aria-pressed={library} onClick={()=>{onFile('');onChange('assets')}}><Library size={15}/>{t('라이브러리','Library')}</button>
   <button aria-pressed={!cover&&!library} onClick={()=>{review('');onChange('visual')}}><Images size={15}/>{t('비주얼 보드','Visual Board')}</button>
   <button aria-pressed={cover} onClick={()=>onChange('thumbnail')}><Cover size={15}/>{t('썸네일','Thumbnail')}</button>
  </div>
  {active&&library&&<>
   {error&&<p role="alert">{error}</p>}
   <AssetLibrary files={files} projectId={projectId} uses={board?.uses} onPreview={onPreview} focusFile={focusFile} onFile={onFile}
    onUpload={()=>{if(!busy)picker.current?.click()}}
    category={f=>items.find(i=>i.url===f.url)?.category}
    onReview={file=>{review(file.url);filter('');narrow('');show(false);choose([]);onChange('visual')}}
    onThumbnail={file=>{
     const item=items.find(i=>i.url===file.url);
     if(!item||incoming){warn(t('소재를 확인 중입니다. 다시 선택하세요.','Checking assets. Please retry.'));reload(n=>n+1);return}
     warn('');send({...item,url:mediaUrl(file)});onChange('thumbnail');
    }}/>
  </>}
  {active&&!cover&&!library&&<div className="library-scroll vb-assets">
   {reviewPath&&<button className="studio-btn" onClick={()=>review('')}>{t('모든 시안 보기','Show all options')}</button>}
   <div className="vb-filters">
    <select disabled={comparing} value={kind} aria-label={t('소재 분류','Category')} onChange={e=>filter(e.target.value)}>
     <option value="">{t('전체 소재','All assets')} ({items.length})</option>{options(kinds)}
    </select>
    <select disabled={comparing} value={state} aria-label={t('검토 상태','Decision')} onChange={e=>narrow(e.target.value)}>
     <option value="">{t('전체 상태','All states')}</option>{options(states)}
    </select>
    <button className="icon-button" title={upload} aria-label={upload} disabled={busy} onClick={()=>picker.current?.click()}><ImagePlus size={15}/></button>
    <button className="icon-button" title={refresh} aria-label={refresh} disabled={busy} onClick={()=>{warn('');reload(n=>n+1)}}><RefreshCw size={14}/></button>
   </div>
   {error&&<p role="alert">{error}</p>}
   {items.length>0&&<div className="vb-tools">
    <span>{comparing?t('나란히 보기','Side by side'):t('비교할 시안 선택','Select to compare')} · {pair.length}/2</span>
    {pair.length>0&&<button onClick={()=>{show(false);choose([])}}>{t('해제','Clear')}</button>}
    <button className="studio-btn" disabled={pair.length!==2} aria-pressed={comparing} onClick={()=>show(!comparing)}>
     <Columns2 size={14}/>{comparing?t('목록','Gallery'):t('비교','Compare')}
    </button>
   </div>}
   {!comparing&&!subset.length&&!error&&<div className="library-empty"><Images size={24}/>
    {!board?t('불러오는 중…','Loading…'):items.length?t('조건에 맞는 소재가 없어요.','No matching assets.'):
      t('프로젝트에 이미지를 추가하거나 생성하면 여기에 표시돼요.','Uploaded and generated project images appear here.')}
   </div>}
   <div className={'vb-grid'+(comparing?' is-pair':'')}>
    {(comparing?pair:subset).map(item=>{
     const {mediaId:id,name,category,decision,shot,scene}=item;
     const file=byUrl.get(item.url)??{...item,path:name,kind:'image' as const,size:0};
     const checked=pair.some(i=>i.mediaId===id);
     const label=shot==null?name:[scene!=null?'S'+scene:'','#'+shot,name].filter(Boolean).join(' · ');
     return <article key={id} className="vb-card" data-state={decision}>
      <button className="vb-preview" title={label} onClick={()=>onPreview(file)}>
       <img loading="lazy" decoding="async" src={mediaUrl(file,!comparing)} alt={label}/>
      </button>
      <div className="vb-title">
       {!comparing&&<input type="checkbox" aria-label={t('비교 선택 ','Compare ')+label} checked={checked} disabled={!checked&&pair.length>=2}
        onChange={()=>{show(false);choose(checked?selected.filter(k=>k!==id):[...pair.map(i=>i.mediaId),id])}}/>}
       <span title={file.path}>{label}</span>
       <button className="icon-button" title={add} aria-label={add+' · '+label} disabled={!!incoming}
        onClick={()=>{send({...item,url:mediaUrl(file)});onChange('thumbnail')}}><ImagePlus size={15}/></button>
      </div>
      <div className="vb-meta">
       <select disabled={busy} aria-label={t('분류 ','Category ')+label} value={category}
        onChange={e=>change(item,e.target.value as Item['category'],decision)}>{options(kinds)}</select>
       <select disabled={busy} aria-label={t('상태 ','Decision ')+label} value={decision}
        onChange={e=>change(item,category,e.target.value as Item['decision'])}>{options(states)}</select>
      </div>
     </article>
    })}
   </div>
  </div>}
  <div className="library-scroll vb-cover" hidden={!cover}>
   <ThumbnailStudio projectId={projectId} active={active&&cover} incoming={incoming} consumed={()=>send(undefined)}/>
  </div>
 </section>;
}
