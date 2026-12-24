import {it,expect} from 'vitest';
import {placeAsset,resolveAsset,editableAsset} from './assetUse';
import type {Artifact} from './types';
const image:Artifact={path:'idea2video/character_portraits/0_A/turnaround.png',url:'/a',kind:'image',name:'turnaround.png',updatedAt:'v1',size:1};
it('shares a generated original and leaves the previous edit intact',()=>{
 const d=placeAsset({version:1,heading:'Draft',clips:[]},image,'clip',5000,0);
 const next=placeAsset(d,image,'layer',2000,450);
 expect(d.clips[0].path).toBe(image.path);
 expect(d.overlays??[]).toHaveLength(0);
 expect(next.overlays?.[0]).toMatchObject({path:image.path,at:450});
 const audio=placeAsset(next,{...image,kind:'audio',path:'uploads/test.wav'},'layer',1000,0);
 expect(audio.overlays?.[1].lane).not.toBe(audio.overlays?.[0].lane);
});
it('rejects stale and cross-project requests',()=>{
 const request={project:'a',file:image,target:'clip' as const,token:'1'};
 expect(resolveAsset(request,'a',[image])).toBe(image);
 expect(resolveAsset(request,'b',[image])).toBeUndefined();
 expect(resolveAsset(request,'a',[{...image,updatedAt:'v2'}])).toBeUndefined();
});
it('restricts workflow paths',()=>{
 expect(editableAsset('production/vimax/shots/1/video.mp4')).toBe(true);
 for(const path of ['idea2video/character_portraits/../test.png','idea2video/other.png','uploads/../test.png','idea2video/shots/0/video.exe'])expect(editableAsset(path)).toBe(false);
});
