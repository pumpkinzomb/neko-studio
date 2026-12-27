import {useCallback,useEffect,useRef,useState,type MutableRefObject} from 'react';
import {confirmLegacyBindings,legacyReferences,migrationGaps,projectReferences,type ProjectReferences,type ReferenceEdit} from './projectReferences';
import type {RefStorage} from './references';

export const REFERENCE_CHANGE='studio-shot-references-change';
type RecordState={scope:string;data?:ProjectReferences;legacy?:ReturnType<typeof legacyReferences>;missing:string[];error?:string;busy:boolean};
const pending=(scope:string):RecordState=>({scope,missing:[],busy:true});

export function useProjectReferences(id:string,ids:string[],storage:RefStorage|undefined,uploading:MutableRefObject<boolean>){
  const scope=JSON.stringify([id,ids]);
  const [record,set]=useState(()=>pending(scope));
  const view=record.scope===scope?record:pending(scope);
  const request=useRef<AbortController>();
  const writing=useRef(false);
  const missedEdit=useRef(false);
  const current=useRef(view);
  current.current=view;

  const load=useCallback(async(allowImport:boolean,warning?:string)=>{
    if(!id||writing.current)return;
    request.current?.abort();
    const controller=request.current=new AbortController();
    const {signal}=controller;
    set(previous=>previous.scope===scope?{...previous,busy:true}:pending(scope));
    try{
      let data=await projectReferences(id,signal);
      if(signal.aborted)return;
      const [,shots]=JSON.parse(scope) as [string,string[]];
      const local=legacyReferences(storage,id,shots);
      if(!data.imported&&shots.length&&(local.assets.length||Object.keys(local.bindings).length)&&allowImport){
        try{
          data=await projectReferences(id,signal,{action:'import',version:data.version,...local});
          if(!data.imported)throw Error('invalid');
        }catch(error){
          if(signal.aborted)return;
          warning=error instanceof Error?error.message:'unavailable';
          data=await projectReferences(id,signal);
        }
      }
      if(signal.aborted)return;
      if(!storage)throw Error('local');
      const missing=migrationGaps(storage,id,local.bindings,data);
      set({scope,data,legacy:local,missing,busy:false,error:warning});
    }catch(error){
      if(!signal.aborted)set(previous=>({...previous,busy:false,error:error instanceof Error?error.message:'unavailable'}));
    }
  },[id,scope,storage]);

  useEffect(()=>{
    void load(true);
    const refresh=()=>{if(!uploading.current)void load(false,current.current.error)};
    const changed=(event:Event)=>{
      const detail=(event as CustomEvent).detail;
      if(detail?.id===id&&detail.origin!==current)refresh();
    };
    window.addEventListener('focus',refresh);
    window.addEventListener(REFERENCE_CHANGE,changed);
    return()=>{
      request.current?.abort();
      writing.current=false;
      window.removeEventListener('focus',refresh);
      window.removeEventListener(REFERENCE_CHANGE,changed);
    };
  },[id,load,uploading]);

  async function save(edit:ReferenceEdit){
    const active=current.current;
    if(active.scope!==scope||request.current?.signal.aborted)return;
    if(writing.current){missedEdit.current=true;return;}
    if(!view.data||active.busy||active.error||active.data?.version!==view.data.version){
      await load(false,'conflict');
      return;
    }
    writing.current=true;
    missedEdit.current=false;
    request.current?.abort();
    const controller=request.current=new AbortController();
    set({...view,busy:true});
    try{
      const data=await projectReferences(id,controller.signal,{...edit,version:view.data.version});
      if(controller.signal.aborted)return;
      set({...active,data,busy:false,error:missedEdit.current?'conflict':undefined});
      window.dispatchEvent(new CustomEvent(REFERENCE_CHANGE,{detail:{id,origin:current}}));
      return data;
    }catch(error){
      if(controller.signal.aborted)return;
      writing.current=false;
      await load(false,error instanceof Error?error.message:'unavailable');
    }finally{if(request.current===controller)writing.current=false;}
  }

  function accept(ids:string[]){
    if(!view.data||!storage||view.error||view.busy)return;
    try{
      if(!view.legacy||!confirmLegacyBindings(storage,id,ids,view.legacy,view.data)){
        void load(false,'conflict');
        return;
      }
      set({...view,missing:view.missing.filter(id=>!ids.includes(id))});
      window.dispatchEvent(new CustomEvent(REFERENCE_CHANGE,{detail:{id,origin:current}}));
    }catch{set({...view,error:'local'});}
  }

  return {...view,save,accept,recheck:()=>void load(true),
    isCurrent:()=>current.current===view&&!writing.current&&!view.busy&&!view.error&&!!view.data};
}
