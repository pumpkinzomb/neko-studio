import {createContext,useState,type ReactNode} from 'react';
export function snapAxis(value:number,pixels:number,enabled:boolean,centers:number[]=[]){
 if(!enabled||pixels<=0)return value;
 let result=value, distance=Infinity;
 for(const center of [.5,...centers]){
   const gap=Math.abs(value-center)*pixels;
   if(gap<=Math.min(center===.5?5:3,pixels*.02)&&gap<distance){
     result=center;distance=gap;
   }
 }
 return result;
}

// Sample once per drag, in painted frame coordinates, not timeline or source coordinates.
export function lowerCenters(node:HTMLElement){
 const frame=node.parentElement!, rect=frame.getBoundingClientRect();
 const level=(el:Element)=>Number.parseInt(getComputedStyle(el).zIndex)||0;
 const z=level(node), x=[.5],y=[.5];
 for(const el of frame.children){
   if(el===node||!el.matches('.stage-item,.stage-base,.mx-badge,.mx-sticker'))continue;
   if(level(el)>z||(level(el)===z&&!(el.compareDocumentPosition(node)&4)))continue;
   const style=getComputedStyle(el),r=el.getBoundingClientRect();
   if(!r.width||!r.height||style.visibility==='hidden'||Number(style.opacity)===0)continue;
   let cx=r.left+r.width/2,cy=r.top+r.height/2;
   if(el.matches('.stage-base')){
     const media=el.querySelector<HTMLImageElement|HTMLVideoElement>('video,img');
     if(!media)continue;
     const w='videoWidth' in media?media.videoWidth:media.naturalWidth;
     const h='videoHeight' in media?media.videoHeight:media.naturalHeight;
     if(!w||!h)continue;
     const css=getComputedStyle(media);
     const scale=(css.objectFit==='contain'?Math.min:Math.max)(r.width/w,r.height/h);
     const [px,py]=css.objectPosition.split(' ').map(n=>parseFloat(n)/100);
     cx+=(r.width-w*scale)*(px-.5);cy+=(r.height-h*scale)*(py-.5);
   }
   const a=(cx-rect.left)/rect.width,b=(cy-rect.top)/rect.height;
   if(a>0&&a<1&&b>0&&b<1){x.push(a);y.push(b)}
 }
 return {x,y};
}
type Guides={x?:number;y?:number};
export const GridContext=createContext({enabled:false,lines:(_value:Guides)=>{}});
export function GridSnap({enabled,children}:{enabled:boolean;children:ReactNode}){
 const [position,lines]=useState<Guides>({});
 return <GridContext.Provider value={{enabled,lines}}>{children}
 {enabled&&position.x!=null&&<div aria-hidden className="snap-axis x" style={{left:position.x*100+'%'}}/>}
 {enabled&&position.y!=null&&<div aria-hidden className="snap-axis y" style={{top:position.y*100+'%'}}/>}
 </GridContext.Provider>
}
