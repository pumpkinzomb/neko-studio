export type PlaybackSize = 0|360|540|720;
export function playbackSize(value:string|null):PlaybackSize {
  return value==='360'||value==='540'||value==='720'?Number(value) as PlaybackSize:0;
}
export function proxyDimensions(width:number,height:number,size:number){
  if(![360,540,720].includes(size)||![width,height].every(v=>Number.isFinite(v)&&v>0))
    throw Error('Invalid playback dimensions');
  const scale=Math.min(size/Math.min(width,height),Math.round(size*16/9)/Math.max(width,height));
  if(scale>=1)return null;
  const even=(value:number)=>Math.max(2,Math.round(value*scale/2)*2);
  return {width:even(width),height:even(height)};
}

export class ProxyCache {
  private files=new Map<string,Blob>();
  private bytes=0;
  constructor(private limit=160*1024**2){}
  get(key:string){
    const file=this.files.get(key);
    if(file){this.files.delete(key);this.files.set(key,file)}
    return file;
  }
  put(key:string,file:Blob){
    if(file.size>this.limit)return;
    this.bytes-=this.files.get(key)?.size??0;
    this.files.delete(key);
    this.files.set(key,file);
    this.bytes+=file.size;
    while(this.bytes>this.limit){
      const [id,old]=this.files.entries().next().value!;
      this.bytes-=old.size;
      this.files.delete(id);
    }
  }
  remove(key:string){
    this.bytes-=this.files.get(key)?.size??0;
    this.files.delete(key);
  }
}
