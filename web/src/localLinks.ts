import {currentAccount} from './accountStorage';
// Persist read-only references, never file bytes or object URLs. Only a user
// gesture may grant access. A new file at an old location must match its hash.
type Handle = FileSystemFileHandle & {queryPermission():Promise<PermissionState>};
type Picker = (options:{multiple:boolean})=>Promise<Handle[]>;
const picker=()=> (window as Window & {showOpenFilePicker?:Picker}).showOpenFilePicker;
export const canRemember=()=>!!picker() && 'indexedDB' in window;
const handles=new WeakMap<File,Handle>();
export async function pickLocalFiles(){
  const selected=await picker()!.call(window,{multiple:true});
  return Promise.all(selected.map(async handle=>{
    const file=await handle.getFile();handles.set(file,handle);return file;
  }));
}
export function droppedHandles(data:DataTransfer){
  // The drag data store is protected after the drop handler returns.
  const dropped=Array.from(data.items??[]).map(item=>{
    const source=item as DataTransferItem & {getAsFileSystemHandle?:()=>Promise<Handle|null>};
    const file=item.getAsFile();
    let handle:Promise<Handle|null>|undefined;
    try{handle=source.getAsFileSystemHandle?.().catch(()=>null)}catch{/* file-only browser */}
    return {file,handle};
  });
  // Some embedded browsers provide FileList but no usable DataTransferItems.
  return dropped.filter(item=>item.file).length<data.files.length
    ?Array.from(data.files,file=>({file,handle:undefined})):dropped;
}
export async function filesWithHandles(items:ReturnType<typeof droppedHandles>){
  const files:File[]=[];
  for(const {file,handle} of items){
    if(!file)continue;
    const h=await handle;
    if(h?.kind==='file')handles.set(file,h);
    files.push(file);
  }
  return files;
}
async function links<T>(mode:IDBTransactionMode,operation:(store:IDBObjectStore)=>IDBRequest<T>){
  return new Promise<T>((resolve,reject)=>{
    const open=indexedDB.open('neko.local-links.v1',1);
    open.onupgradeneeded=()=>open.result.createObjectStore('files');
    open.onerror=()=>reject(open.error);
    open.onsuccess=()=>{
      const db=open.result;
      try{
        const tx=db.transaction('files',mode);
        const request=operation(tx.objectStore('files'));
        tx.oncomplete=()=>resolve(request.result);
        tx.onabort=()=>reject(tx.error);
      }catch(error){reject(error)}finally{db.close()}
    };
  });
}
export async function rememberFile(project:string,path:string,file:File){
  const handle=handles.get(file);
  if(handle)await links('readwrite',s=>s.put(handle,[currentAccount()??'',project,path]));
}
export async function rememberedVideoPaths(project:string):Promise<string[]>{
 if(!project||typeof indexedDB==='undefined')return [];
 const owner=currentAccount()??'';
 const range=IDBKeyRange.bound([owner,project,'local/'],[owner,project,'local/\uffff']);
 const keys=await links('readonly',store=>store.getAllKeys(range));
 return keys.flatMap(k=>Array.isArray(k)&&k[0]===owner&&k[1]===project&&typeof k[2]==='string'&&/^local\/[a-f0-9]{64}\.(mp4|mov|m4v|webm)$/.test(k[2])?[k[2]]:[]);
}

export async function reopenFile(project:string,path:string):Promise<File|undefined>{
  const handle:Handle|undefined=await links('readonly',s=>s.get([currentAccount()??'',project,path]));
  if(handle && await handle.queryPermission()==='granted')return handle.getFile();
}


type Directory=FileSystemDirectoryHandle & {values():AsyncIterableIterator<Handle|Directory>};
const directoryPicker=()=> (window as Window & {showDirectoryPicker?:(options:{mode:'read'})=>Promise<Directory>}).showDirectoryPicker;
export const canPickFolder=()=>!!directoryPicker()&&'indexedDB' in window;
export async function pickProjectFolder(){
 const root=await directoryPicker()!.call(window,{mode:'read'});
 const files:File[]=[];
 let count=0;
 async function visit(dir:Directory,depth:number){
   for await(const item of dir.values()){
     if(++count>5000||files.length>=500)throw Error('Folder too large');
     if(item.name.startsWith('.'))continue;
     if(item.kind==='directory'){
       if(depth<6&&!['cache','exports','node_modules'].includes(item.name.toLowerCase()))await visit(item,depth+1);
     }else if(/[.](mp4|mov|m4v|webm|png|webp|gif|jpe?g|wav|mp3|aac|m4a|ogg|flac)$/i.test(item.name)){
       const file=await item.getFile();handles.set(file,item);files.push(file);
     }
   }
 }
 await visit(root,0);
 return {name:root.name,files};
}
