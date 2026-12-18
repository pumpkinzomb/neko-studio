export const defaultSizes = {v3:38,v2:38,v1:52,text:34,image:24,sound:24,audio:68};
export type Row=keyof typeof defaultSizes | `v${number}`;
export const minimum=(row:Row)=>row.startsWith('v')?32:row==='audio'?30:22;
export const maximum=(row:Row)=>row==='audio'?260:row==='text'?150:180;
export const clampSize=(row:Row,n:number)=>Math.min(maximum(row),Math.max(minimum(row),Math.round(n)));
export function readSizes(raw:string|null){
 const result:Record<string,number>={...defaultSizes};
 try{
  const saved=JSON.parse(raw||'{}');
  for(const row of Object.keys(saved??{}).filter(k=>Object.hasOwn(defaultSizes,k)||/^v[0-9]+$/.test(k)) as Row[]){
    if(Number.isFinite(saved?.[row]))result[row]=clampSize(row,saved[row]);
  }
 }catch{/* Legacy or invalid layout: keep the defaults. */}
 return result;
}
