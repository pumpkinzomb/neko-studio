import type {CSSProperties} from 'react';
export type LayerMask={shape:'circle'|'rect'|'diamond'|'ellipse';cx?:number;cy?:number;rotation?:number;size:number;feather:number};

/** The contained picture inside a layer box with container-type:size. */
export const pictureBox:CSSProperties={position:'absolute',left:'50%',top:'50%',transform:'translate(-50%,-50%)',
   width:'min(100cqw, calc(100cqh * var(--media-ratio, 1)))',
   height:'min(100cqh, calc(100cqw / var(--media-ratio, 1)))'};
// Apply to the actual contained picture, not the surrounding letterbox.
export function maskStyle(mask?:LayerMask):CSSProperties{
 if(!mask)return {};
 const {size,feather}=mask;
 const inner=size*(1-feather/100);
 const box=pictureBox;
 const {cx=50,cy=50,rotation=0}=mask;
 if(mask.shape==='circle')return {...box,maskImage:'radial-gradient(circle min(50cqw,50cqh,calc(50cqh * var(--media-ratio,1)),calc(50cqw / var(--media-ratio,1))) at '+cx+'% '+cy+'%, black '+inner+'%, transparent '+size+'%)'};
 const angles=rotation*Math.PI/180,cs=Math.cos(angles),sn=Math.sin(angles);
 const steps=feather?32:1;
 const shapes=Array.from({length:steps},(_,i)=>{
   const r=(size-(size-inner)*i/steps)/2;
   const attrs=' fill="white" opacity="'+1/(steps-i)+'"';
   if(mask.shape==='ellipse')return '<circle r="'+r+'"'+attrs+'/>';
   if(mask.shape==='diamond')return '<polygon points="0,-'+r+' '+r+',0 0,'+r+' -'+r+',0"'+attrs+'/>';
   return '<rect x="-'+r+'" y="-'+r+'" width="'+r*2+'" height="'+r*2+'"'+attrs+'/>';
 }).join('');
 const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none"><g transform="matrix('+[cs,sn,-sn,cs,cx,cy].join(' ')+')">'+shapes+'</g></svg>';
 return {...box,maskImage:'url("data:image/svg+xml,'+encodeURIComponent(svg)+'")',maskSize:'100% 100%'};
}
