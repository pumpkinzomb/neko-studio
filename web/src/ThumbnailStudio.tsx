import {useEffect,useRef,useState} from 'react';
import {Camera,Download,Eye,EyeOff,ArrowUp,ArrowDown,Trash2,Type,Image as Picture,ImagePlus,ChevronDown,Sparkles,RefreshCw} from 'lucide-react';
import {useI18n} from './LocaleContext';
import {type Layer,type Art,coverCrop,loadImage,moveLayer,paint,still} from './thumbnailLayers';
export {coverCrop} from './thumbnailLayers';
import './thumbnailStudio.css';

type Asset={name:string;url:string;mediaId:string};
let ruler:CanvasRenderingContext2D|null|undefined;
/** Where paint() puts a layer, as percentages of the canvas, for the outline around the selected one. Display only. */
function outline(l:Layer,image?:Art){
 let w=0,h=0;
 if(l.kind==='image'){
  if(!image?.width)return;
  w=(l.cover?coverCrop(image.width,image.height,.5)[2]:1280)*l.size/100;h=w*image.height/image.width;
 }else{
  ruler??=document.createElement('canvas').getContext('2d');
  if(!ruler)return;
  ruler.font='900 '+l.size+'px system-ui,sans-serif';
  const lines=(l.text||'').split('\n'),edge=l.stroke??10;
  w=Math.min(1210,Math.max(1,...lines.map(line=>ruler!.measureText(line).width)))+edge;h=lines.length*l.size*1.15+edge;
 }
 return {left:l.x+'%',top:l.y+'%',width:w/12.8+'%',height:h/7.2+'%',transform:'translate(-50%,-50%) rotate('+(l.rotation||0)+'deg)'};
}
export function ThumbnailStudio({projectId,active=true,incoming,consumed}:{projectId:string;active?:boolean;incoming?:Asset;consumed?:()=>void}){
 const ko=useI18n().locale==='ko',t=(a:string,b:string)=>ko?a:b;
 const [layers,set]=useState<Layer[]>([]),[selected,pick]=useState(''),[revision,rev]=useState(-1);
 const [assets,list]=useState<Asset[]>([]),[refs,reference]=useState<string[]>([]);
 const [concept,brief]=useState(''),[cut,pin]=useState<number>(),[latest,track]=useState<number>();
 const [prompt,describe]=useState(''),[busy,wait]=useState(false),[msg,say]=useState('');
 const [dirty,mark]=useState(false),art=useRef(new Map<string,Art>()),preview=useRef<HTMLCanvasElement>(null);
 const drag=useRef<{x:number;y:number;id:string}>();
 const current=layers.find(l=>l.id===selected);
 const url='/api/thumbnail?session='+encodeURIComponent(projectId);
 async function request(body?:object){
  const res=await fetch(url,body?{method:'POST',headers:{'Content-Type':'application/json','x-neko-billing':'byok'},body:JSON.stringify(body)}:{cache:'no-store'});
  const data=await res.json();
  if(!res.ok)throw Error(data.error||data.status);
  return data;
 }
 async function run(fn:()=>Promise<void>){
  if(busy)return;
  wait(true);say('');
  try{await fn()}catch(e){
   const reason=e instanceof Error?e.message:'';
   say(reason==='configure'?t('설정에서 OpenRouter 이미지 모델과 키를 연결하세요.','Configure an OpenRouter image model and key in Settings.'):
    reason==='conflict'?t('새 버전이 있어요. 변경을 유지한 채 저장을 중단했어요.','New version available. Local changes kept.'):
    ['generation','duplicate'].includes(reason)?t('생성 결과를 확인할 수 없어요. 재요청 전에 OpenRouter 과금 내역을 확인하세요.','Check OpenRouter billing before requesting another image.'):
    t('작업 실패 · 프로젝트 연결과 이미지 형식을 확인하세요.','Check the project connection and image format.'));
  }finally{wait(false)}
 }
 async function refresh(){
  const data:{revision:number;layers:Layer[];images:Asset[];concept?:string;timeline_revision?:number;current_timeline_revision?:number}=await request();
  list(data.images);track(data.current_timeline_revision);
  if(data.revision===revision)return;
  const next=new Map<string,Art>();
  for(const l of data.layers)if(l.kind==='image'){
   const file=data.images.find(a=>a.mediaId===l.mediaId);
   if(!file)throw Error('missing');
   next.set(l.id,still(await loadImage(file.url)));
  }
  brief(data.concept??'');pin(data.timeline_revision??data.current_timeline_revision);
  art.current=next;set(data.layers);pick(data.layers.at(-1)?.id||'');rev(data.revision);mark(false);
 }
 useEffect(()=>{if(active&&!dirty&&(!incoming||revision<0))void run(refresh)},[active]);
 const taken=useRef<Asset>();
 useEffect(()=>{
  if(!incoming){taken.current=undefined;return}
  if(!active||busy||revision<0||taken.current===incoming)return;
  taken.current=incoming;
  consumed?.();
  void run(async()=>add(still(await loadImage(incoming.url)),incoming.mediaId));
 },[active,busy,revision,incoming]);
 useEffect(()=>{const ctx=preview.current?.getContext('2d');if(ctx)paint(ctx,layers,art.current)},[layers]);
 function update(next:Layer[]){set(next);mark(true);say('')}
 function patch(id:string,fields:Partial<Layer>){update(layers.map(l=>l.id===id?{...l,...fields}:l))}
 function add(image?:Art,mediaId?:string){
  const id=crypto.randomUUID(),background=image&&!layers.some(l=>l.kind==='image');
  const layer:Layer={id,x:50,y:image?50:78,opacity:100,kind:image?'image':'text',size:image?(background?100:42):95,
   ...(image?{cover:!!background,mediaId}:{text:t('제목','Headline'),color:'#ffdf61',stroke:10})};
  if(image)art.current.set(id,image);
  update(background?[layer,...layers]:[...layers,layer]);pick(id);
 }
 function capture(){
  const source=Array.from(document.querySelectorAll<HTMLVideoElement|HTMLImageElement>('[data-cover-source]'))
   .find(el=>el.dataset.coverSource===projectId&&el.getClientRects().length);
  if(!source||(source instanceof HTMLVideoElement&&(source.readyState<2||source.seeking)))return say(t('편집본이나 출력본을 먼저 열어 주세요.','Open a frame in the edit or export first.'));
  add(still(source));
 }
 async function save(){
  const next:Layer[]=[];
  for(const layer of layers){
   if(layer.kind!=='image'||layer.mediaId){next.push(layer);continue}
   const canvas=still(art.current.get(layer.id)!);
   const base64=canvas.toDataURL('image/png').split(',')[1];
   const {mediaId}=await request({action:'asset',base64});
   next.push({...layer,mediaId});
  }
  const result=await request({action:'save',revision,layers:next,concept,timeline_revision:cut});
  set(next);rev(result.revision);mark(false);say(t('프로젝트에 저장했어요.','Saved to project.'));
 }
 async function generate(){
  if(!confirm(t('영상 콘셉트, 설명과 참고 이미지 '+refs.length+'장을 OpenRouter로 보냅니다. 이미지 모델 요금이 발생할 수 있어요.','Send the concept, brief and '+refs.length+' references to OpenRouter? Provider charges may apply.')))return;
  const {image}=await request({action:'generate',requestId:crypto.randomUUID(),prompt:[concept,prompt].filter(Boolean).join('\n'),refs,consent:true});
  add(still(await loadImage(image)));
 }
 function download(){
  const link=document.createElement('a');
  link.href=preview.current!.toDataURL('image/jpeg',.92);
  link.download=projectId+'-thumbnail.jpg';link.click();
 }
 const button=(label:string,icon:React.ReactNode,click:()=>void,disabled=false)=><button type="button" className="studio-btn" title={label} aria-label={label} disabled={disabled} onClick={click}>{icon}</button>;
 const point=(e:React.PointerEvent<HTMLCanvasElement>)=>{
  const r=e.currentTarget.getBoundingClientRect();return {x:100*(e.clientX-r.left)/r.width,y:100*(e.clientY-r.top)/r.height};
 };
 const clamp=(n:number)=>Math.min(100,Math.max(0,Math.round(n)));
 // The save row stays at the foot of the panel. A control reached by keyboard is scrolled clear of it. Layout only.
 const foot=useRef<HTMLDivElement>(null);
 const clear=(e:React.FocusEvent<HTMLElement>)=>{
  const row=foot.current,target=e.target;
  if(!row||row.contains(target))return;
  requestAnimationFrame(()=>{
   const hidden=target.getBoundingClientRect().bottom+8-row.getBoundingClientRect().top;
   if(hidden<=0)return;
   let port=row.parentElement;
   while(port&&!/auto|scroll/.test(getComputedStyle(port).overflowY))port=port.parentElement;
   if(port)port.scrollTop+=hidden;
  });
 };
 const saved=t('프로젝트에 저장했어요.','Saved to project.');
 const name=(l:Layer,order:number)=>l.kind==='text'?(l.text||'').trim().split('\n')[0]||t('빈 글자','Empty text'):(l.cover?t('배경','Background'):t('이미지','Image'))+' '+order;
 const frame=current&&!current.hidden?outline(current,art.current.get(current.id)):undefined;
 return <section className="thumbnail-studio">
  <div className="thumb-head"><strong>{t('썸네일','Thumbnail')}</strong><span>1280 × 720{revision>0?' · r'+revision:''}</span>
   {dirty&&<em>{t('저장 안 됨','Unsaved')}</em>}
   {button(t('새로고침','Reload'),<RefreshCw size={14}/>,()=>{if(!dirty||confirm(t('저장하지 않은 변경을 버리고 다시 불러올까요?','Discard local changes and reload?')))void run(refresh)},busy)}
  </div>
  <div className="thumb-stage"><canvas ref={preview} width={1280} height={720} aria-label={t('썸네일 미리보기','Thumbnail preview')}
   onPointerDown={e=>{if(!current||busy||current.hidden)return;const p=point(e);drag.current={id:current.id,x:p.x-current.x,y:p.y-current.y};e.currentTarget.setPointerCapture(e.pointerId)}}
   onPointerMove={e=>{const d=drag.current;if(!d||busy)return;const p=point(e);patch(d.id,{x:clamp(p.x-d.x),y:clamp(p.y-d.y)})}}
   onLostPointerCapture={()=>{drag.current=undefined}}/>
   {frame&&<i className="thumb-pick" aria-hidden="true" style={frame}/>}
   {!layers.length&&<span><ImagePlus size={20}/>{t('이미지나 글자를 추가하세요','Add an image or text')}</span>}
  </div>
  {msg&&<p role="status" className="thumb-note" data-tone={msg===saved?'ok':'warn'}>{msg}</p>}
  <fieldset disabled={busy} onFocus={clear}>
   {cut!=null&&latest!=null&&cut!==latest&&<p role="status" className="thumb-note" data-tone="warn"><span>{t('편집본 변경 · 썸네일 재검토 필요','Edit changed · review thumbnail')} r{cut} → r{latest}</span>
    <button type="button" className="studio-btn" onClick={()=>{pin(latest);mark(true)}}>{t('새 편집본과 대조했어요','Checked against latest edit')}</button></p>}
   <div className="thumb-group">
    <h4>{t('레이어','Layers')}{!!layers.length&&<small>{layers.length}</small>}</h4>
    <div className="thumb-tools">
     {button(t('글자 추가','Add text'),<><Type size={14}/><span>{t('글자','Text')}</span></>,()=>add())}
     <label className="studio-btn" title={t('이미지 추가','Add image')}><ImagePlus size={14}/><span>{t('이미지','Image')}</span><input aria-label={t('이미지 추가','Add image')} className="thumb-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={e=>{
      const file=e.target.files?.[0];e.target.value='';if(!file)return;
      void run(async()=>{const src=URL.createObjectURL(file);try{add(still(await loadImage(src)))}finally{URL.revokeObjectURL(src)}})
     }}/></label>
     {button(t('현재 장면','Current frame'),<><Camera size={15}/><span>{t('장면','Frame')}</span></>,()=>void run(async()=>capture()))}
    </div>
    {assets.length>0&&<select className="studio-select" aria-label={t('프로젝트 이미지','Project image')} value="" onChange={e=>{
     const file=assets.find(a=>a.mediaId===e.target.value);if(file)void run(async()=>add(still(await loadImage(file.url)),file.mediaId));
    }}><option value="">{t('프로젝트에서 추가…','Add from project…')}</option>{assets.map(a=><option key={a.mediaId} value={a.mediaId}>{a.name}</option>)}</select>}
    {!!layers.length&&<div className="thumb-layers">
    {[...layers].reverse().map((l,i)=><div key={l.id} className="thumb-row" data-selected={l.id===selected} data-hidden={l.hidden||undefined}>
     <button type="button" aria-pressed={l.id===selected} title={name(l,layers.length-i)} onClick={()=>pick(l.id)}>{l.kind==='text'?<Type size={14} aria-hidden="true"/>:<Picture size={14} aria-hidden="true"/>}<span>{name(l,layers.length-i)}</span></button>
     {button(t('표시 전환','Visibility'),l.hidden?<EyeOff size={14}/>:<Eye size={14}/>,()=>patch(l.id,{hidden:!l.hidden}))}
     {button(t('앞으로','Raise'),<ArrowUp size={14}/>,()=>update(moveLayer(layers,l.id,1)),i===0)}
     {button(t('뒤로','Lower'),<ArrowDown size={14}/>,()=>update(moveLayer(layers,l.id,-1)),i===layers.length-1)}
     {button(t('삭제','Remove'),<Trash2 size={14}/>,()=>{art.current.delete(l.id);update(layers.filter(a=>a!==l));if(selected===l.id)pick('')})}
    </div>)}
    </div>}
    {!!layers.length&&!current&&<p>{t('편집할 레이어를 목록에서 선택하세요.','Select a layer in the list to edit it.')}</p>}
   </div>
   {current&&<div className="thumb-group thumb-props">
    <h4>{t('선택한 레이어','Selected layer')}<small>{name(current,layers.indexOf(current)+1)}</small></h4>
    {current.kind==='text'?<>
     <textarea rows={2} aria-label={t('문구','Headline')} maxLength={160} value={current.text} onChange={e=>patch(selected,{text:e.target.value})}/>
     <label className="thumb-color">{t('글자색','Color')}<input type="color" value={current.color??'#ffdf61'} onChange={e=>patch(selected,{color:e.target.value})}/><code>{(current.color??'#ffdf61').toUpperCase()}</code></label>
    </>:<label className="thumb-check"><input type="checkbox" checked={!!current.cover} onChange={e=>patch(selected,{cover:e.target.checked})}/>{t('배경 채우기','Cover canvas')}</label>}
    {(['size','rotation','opacity','stroke'] as const).map((key,i)=>key==='stroke'&&current.kind!=='text'?null:
     <label className="thumb-range" key={key}>{[t('크기','Size'),t('회전','Rotation'),t('불투명도','Opacity'),t('외곽선','Outline')][i]}
      <input type="range" min={[1,-180,0,0][i]} max={[300,180,100,32][i]} value={current[key]??(i===3?10:0)} onChange={e=>patch(selected,{[key]:+e.target.value})}/>
      <output>{current[key]??(i===3?10:0)}</output></label>)}
    <p>{current.hidden?t('숨긴 레이어는 캔버스에서 옮길 수 없어요.','A hidden layer cannot be moved on the canvas.'):t('캔버스에서 선택한 레이어를 드래그하세요.','Drag the selected layer on the canvas.')}</p>
   </div>}
   <div className="thumb-group">
    <h4><label htmlFor={'thumb-concept-'+projectId}>{t('콘셉트','Concept')}</label></h4>
    <textarea id={'thumb-concept-'+projectId} rows={2} maxLength={600} value={concept} onChange={e=>{brief(e.target.value);mark(true)}} placeholder={t('영상과 썸네일의 공통 콘셉트 · 제목과 핵심 장면','Video and thumbnail concept · title and key moment')}/>
    <details open={!layers.length||refs.length>0}>
     <summary><Sparkles size={14}/>{t('AI 이미지 생성','Generate artwork')}<ChevronDown size={14}/></summary>
     <div className="thumb-generation">
     <textarea value={prompt} maxLength={2300} onChange={e=>describe(e.target.value)} placeholder={t('주제, 표정, 구도와 제목을 비워둘 공간','Subject, expression, layout and space for the headline')}/>
     <p>{t('참고할 이미지 레이어를 선택해 아래에 추가하세요.','Select an image layer to add as a reference.')}</p>
     {!!refs.length&&<div>{refs.map((src,i)=><button className="studio-btn" key={i} type="button" title={t('참조 제거','Remove reference')} onClick={()=>reference(refs.filter((_,j)=>j!==i))}><img src={src} alt={'Ref '+(i+1)} width={48}/> ×</button>)}</div>}
     <div className="thumb-actions">
      {button(t('참조로 추가','Use as reference'),t('참조 +','Reference +'),()=>reference([...refs,still(art.current.get(selected)!,960).toDataURL('image/jpeg',.87)]),current?.kind!=='image'||refs.length>=4)}
      {button(t('새 이미지 생성','Generate image'),t('생성 · OpenRouter','Generate · OpenRouter'),()=>void run(generate),!prompt.trim()&&!concept.trim())}
     </div>
     </div>
    </details>
   </div>
   <div className="thumb-footer" ref={foot}>
    {dirty&&<p>{t('저장하면 레이어 이미지도 프로젝트에 업로드돼요.','Saving uploads layer images to the project.')}</p>}
    {!!layers.length&&button(t('JPG 저장','Save JPG'),<><Download size={14}/> JPG</>,download)}
    {button(t('프로젝트 저장','Save to project'),t('프로젝트 저장','Save to project'),()=>void run(save),!dirty||revision<0)}
   </div>
  </fieldset>
 </section>;
}
