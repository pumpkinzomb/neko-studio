import type {CSSProperties} from 'react';
import type {Shape} from './videoLayers';

// The figure agent_runtime/edit_layers.py _draw_shape draws. Everything is in hundredths of the ring's width.
const EDGE='#101017';
export const lineOf=(s:Shape)=>{const line=s.weight??4;return {line,edge:line*.3}};
/** Outline of an arrow that points right, tip at 0,0 and 50 long. Same numbers as _arrow in edit_layers.py. */
export function arrowPoints(weight:number){
 const head=3*weight+4,half=1.6*weight+2,shaft=weight/2;
 return [[0,0],[-head,-half],[-head,-shaft],[-50,-shaft],[-50,shaft],[-head,shaft],[-head,half]];
}
/** Fills a layer box with container-type:size, whose middle is the shape's point. */
export function ShapePicture({shape}:{shape:Shape}){
 const {line,edge}=lineOf(shape),fill=(shape.fill??0)/100;
 if(shape.kind==='box'){
  const ring=(n:number,color:string,children?:JSX.Element)=><div style={{boxSizing:'border-box',width:'100%',height:'100%',border:'calc(min(100cqw,100cqh)*'+n/100+') solid '+color}}>{children}</div>;
  const inside=<div style={{width:'100%',height:'100%',background:shape.color,opacity:fill}}/>;
  return line?ring(edge,EDGE,ring(line,shape.color,ring(edge,EDGE,inside))):inside;
 }
 const wide:CSSProperties={position:'absolute',inset:0,width:'100%',height:'100%',overflow:'visible',pointerEvents:'none'};
 return <svg viewBox="-50 -50 100 100" style={wide} aria-hidden="true">{shape.kind==='ring'?<>
   <circle r={50-line-2*edge} fill={shape.color} fillOpacity={fill}/>
   {line>0&&<><circle r={50-edge-line/2} fill="none" stroke={EDGE} strokeWidth={line+2*edge}/><circle r={50-edge-line/2} fill="none" stroke={shape.color} strokeWidth={line}/></>}
  </>:<polygon points={arrowPoints(line).map(p=>p.join()).join(' ')} transform={'rotate('+(shape.angle??45)+')'}
    fill={shape.color} stroke={EDGE} strokeWidth={2*edge} strokeLinejoin="round" style={{paintOrder:'stroke fill'}}/>}</svg>;
}
export function ShapeFields({shape,ko,locked,pause,put}:{shape:Shape;ko:boolean;locked?:boolean;pause:()=>void;put:(s:Shape)=>void}){
 const t=(k:string,e:string)=>ko?k:e;
 const arrow=shape.kind==='arrow';
 return <>
  <label>{t('도형','Shape')}<select disabled={locked} value={shape.kind} onChange={e=>{pause();const kind=e.target.value as Shape['kind'];put({...shape,kind,weight:shape.weight||4})}}>
   <option value="arrow">{t('화살표','Arrow')}</option><option value="ring">{t('원','Ring')}</option><option value="box">{t('상자','Box')}</option></select></label>
  <label className="frame-row">{t('색','Color')}<input type="color" disabled={locked} value={shape.color} onChange={e=>put({...shape,color:e.target.value})}/></label>
  <label>{t('선 굵기','Line')} {shape.weight??4}<input type="range" disabled={locked} min={arrow?1:0} max={12} value={shape.weight??4} onPointerDown={pause} onChange={e=>put({...shape,weight:+e.target.value})}/></label>
  {arrow?<label>{t('가리키는 방향','Points to')} {shape.angle??45}°<input type="range" disabled={locked} min={-180} max={180} value={shape.angle??45} onPointerDown={pause} onChange={e=>put({...shape,angle:+e.target.value})}/></label>:
   <label>{t('안쪽 채움','Fill')} {shape.fill??0}%<input type="range" disabled={locked} min={0} max={100} value={shape.fill??0} onPointerDown={pause} onChange={e=>put({...shape,fill:+e.target.value})}/></label>}
 </>;
}
