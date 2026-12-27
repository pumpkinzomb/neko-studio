import {useEffect,useState} from 'react';

/** Reads the existing generation journal. The trace action never calls a provider. */
export function useMotionLineage(projectId:string, refreshKey:unknown) {
  const [record,set] = useState<{id:string;key:unknown;versions?:unknown[];failed?:boolean}>();
  const [attempt,retry] = useState(0);
  useEffect(()=>{
    if(!projectId)return;
    let current:AbortController|undefined;
    async function read(){
      current?.abort();
      const request=current=new AbortController();
      set({id:projectId,key:refreshKey});
      try{
        const response=await fetch('/api/motion',{method:'POST',signal:request.signal,
          headers:{'Content-Type':'application/json','x-neko-billing':'byok'},body:JSON.stringify({session:projectId,action:'lineage'})});
        if(!response.ok)throw Error();
        const {versions}=await response.json();
        if(!Array.isArray(versions))throw Error();
        if(!request.signal.aborted)set({id:projectId,key:refreshKey,versions});
      }catch{if(!request.signal.aborted)set({id:projectId,key:refreshKey,failed:true});}
    }
    void read();
    window.addEventListener('focus',read);
    return()=>{current?.abort();window.removeEventListener('focus',read);};
  },[projectId,refreshKey,attempt]);
  const scoped=record?.id===projectId&&record.key===refreshKey?record:undefined;
  return {versions:scoped?.versions,failed:scoped?.failed,retry:()=>retry(n=>n+1)};
}
