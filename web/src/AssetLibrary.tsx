import {useContext,useEffect,useState} from 'react';
import {FileAudio,Film,ImagePlus,Search} from 'lucide-react';
import {useI18n} from './LocaleContext';
import {AssetUse,editableAsset} from './assetUse';
import {mediaUrl} from './useArtifactDocuments';
import {projectReferences} from './direction/projectReferences';
import {REFERENCE_CHANGE} from './direction/useProjectReferences';
import {isReferenceImagePath,trayAdd,type ReferenceKind} from './direction/references';
import type {Artifact} from './types';

export type Usage={clip:number;layer:number;thumbnail:number};
type Props={files:Artifact[];projectId:string;uses?:Record<string,Usage>;focusFile:string;
  onPreview:(file:Artifact)=>void;onFile:(path:string)=>void;onUpload:()=>void;
  onThumbnail:(file:Artifact)=>void;onReview:(file:Artifact)=>void;
  category:(file:Artifact)=>string|undefined};

export function AssetLibrary({files,projectId,uses,focusFile,onPreview,onFile,onUpload,onThumbnail,onReview,category}:Props){
 const ko=useI18n().locale==='ko',t=(a:string,b:string)=>ko?a:b;
 const [query,search]=useState(''),[kind,filter]=useState(''),[notice,report]=useState('');
 const {open}=useContext(AssetUse);
 useEffect(()=>{search('');filter('')},[focusFile]);
 const all=files.filter(f=>f.kind!=='document');
 const visible=all.filter(f=>(!focusFile||focusFile===f.path)&&(!kind||f.kind===kind)&&f.path.toLowerCase().includes(query.trim().toLowerCase()));
 const upload=t('소재 추가','Upload media');
 async function use(file:Artifact,action:string){
   report('');
   if(action==='clip'||action==='layer')open?.(file,action);
   if(action==='thumbnail')onThumbnail(file);
   if(action==='review')onReview(file);
   if(action==='file')onFile(file.path);
   if(action==='reference'){
     const c=category(file);
     const role:ReferenceKind=c==='character'||c==='location'?c:'prop';
     try{
       const current=await projectReferences(projectId);
       const {assets}=trayAdd(current,file.path,role);
       const next=assets===current.assets?current:await projectReferences(projectId,undefined,{action:'save',version:current.version,assets});
       if(!next.assets.some(asset=>asset.path===file.path))throw Error();
       window.dispatchEvent(new CustomEvent(REFERENCE_CHANGE,{detail:{id:projectId}}));
       report(t('프로젝트 샷 참조함에 추가했어요.','Added to project shot references.'));
     }catch{
       const latest=await projectReferences(projectId).catch(()=>undefined);
       report(latest?.assets.some(asset=>asset.path===file.path)?t('프로젝트 참조함에 있습니다.','Already in the project tray.'):
         t('추가를 확인하지 못했어요. 최신 참조함을 확인하세요.','Could not confirm the addition. Check the latest project tray.'));
     }
   }
 }
 return <div className="library-scroll vb-assets asset-library">
   <div className="vb-filters">
    <label className="asset-search"><Search size={14}/><input type="search" aria-label={t('소재 검색','Search assets')} value={query}
     placeholder={t('소재 검색','Search assets')} onChange={e=>search(e.target.value)}/></label>
    <select aria-label={t('유형','Type')} value={kind} onChange={e=>filter(e.target.value)}>
     <option value="">{t('전체','All')} ({all.length})</option>
     <option value="image">{t('이미지','Images')}</option>
     <option value="video">{t('영상','Video')}</option>
     <option value="audio">{t('오디오','Audio')}</option>
    </select>
    <button className="icon-button" title={upload} aria-label={upload} onClick={onUpload}><ImagePlus size={15}/></button>
   </div>
   {focusFile&&<button className="studio-btn" onClick={()=>onFile('')}>{t('전체 소재 보기','Show all assets')}</button>}
   {notice&&<p role="status">{notice}</p>}
   {!visible.length&&<div className="library-empty">{all.length?t('일치하는 소재가 없어요.','No matches.'):t('이미지, 영상, 오디오를 추가하세요.','Add images, video or audio.')}</div>}
   <div className="asset-list">
    {visible.map(f=>{
      const count=uses?.[f.url],image=f.kind==='image',audio=f.kind==='audio',edit=open&&editableAsset(f.path);
      const total=count?count.clip+count.layer+count.thumbnail:0;
      const desc=count?[count.clip&&t('클립 ','Clip ')+count.clip,count.layer&&t('레이어 ','Layer ')+count.layer,
        count.thumbnail&&t('썸네일 ','Cover ')+count.thumbnail].filter(Boolean).join(' · '):'';
      return <article key={f.path}>
        <button className="asset-poster" aria-label={t('미리보기 ','Preview ')+f.name} onClick={()=>onPreview(f)}>
         {image||f.previewUrl?<img alt="" loading="lazy" src={mediaUrl(f,true)}/>:audio?<FileAudio size={21}/>:<Film size={21}/>}
        </button>
        <div className="asset-copy"><strong title={f.path}>{f.name}</strong>
          <small title={desc}>{audio?t('오디오','Audio'):image?t('이미지','Image'):t('영상','Video')}
          {uses&&(' · '+(total?t('사용 ','Used ')+total:t('미사용','Unused')))}</small>
          {!!total&&<small>{desc}</small>}
        </div>
        <select value="" aria-label={t('사용하기 ','Use ')+f.name} onChange={e=>use(f,e.target.value)}>
         <option value="" disabled>{t('사용','Use')}</option>
         {edit&&!audio&&<option value="clip">{t('클립으로 추가','Append clip')}</option>}
         {edit&&<option value="layer">{audio?t('오디오 트랙','Audio track'):t('오버레이 레이어','Overlay layer')}</option>}
         {image&&<option value="thumbnail">{t('썸네일 레이어','Thumbnail layer')}</option>}
         {image&&isReferenceImagePath(f.path)&&<option value="reference">{t('샷 참조함에 추가','Add to shot references')}</option>}
         {image&&<option value="review">{t('비주얼 보드에서 보기','Show on Visual Board')}</option>}
         <option value="file">{t('파일에서 보기','Show in Files')}</option>
        </select>
      </article>
    })}
   </div>
   {uses&&visible.length>0&&<p className="library-note">{t('사용처는 프로젝트에 저장된 편집본과 썸네일 기준입니다.','Usage reflects the saved timeline and thumbnail.')}</p>}
 </div>;
}
