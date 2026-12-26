import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import type {Typography} from './Typography';

type Mark={ink?:string;scale?:number};
export type Marks={text:string;runs:(Mark&{from:number;to:number})[]};
type RangeInfo={text:string;from:number;to:number;left:number;top:number;el:HTMLElement};
export function formatSelection(old:Marks|undefined,text:string,from:number,to:number,patch:Mark|null):Marks{
 const runs:Marks['runs']=[];
 Array.from(text).forEach((_,i)=>{
   const current=old?.text===text?old.runs.find(r=>r.from<=i&&i<r.to):undefined;
   const mark=i>=from&&i<to?patch?{...current,...patch}:undefined:current;
   if(!mark?.ink&&!mark?.scale)return;
   const prev=runs.at(-1);
   if(prev&&prev.to===i&&prev.ink===mark.ink&&prev.scale===mark.scale)prev.to++;
   else runs.push({from:i,to:i+1,ink:mark.ink,scale:mark.scale});
 });
 return {text,runs};
}
const drawn=/[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}]/u,sign=/[\p{P}\p{S}]/u,visible=/[\p{L}\p{N}\p{P}\p{S}]/u;
/** keep-all still ends a line at signs inside a word (해줘|~, 100%|라고). Captions move whole words; _WORD in portrait_layout.py is the same rule. */
const glued=(a:string,b:string)=>visible.test(a)&&visible.test(b)&&!/[、。，！？」』）]/.test(a)&&!(drawn.test(a)&&drawn.test(b))
 &&(sign.test(a)||sign.test(b))&&!/[.,!?…:;)"'”’%、。，！？」』）]/.test(b);
/** Zero-width word joiners, for showing only: the text being edited stays as written. */
export const wholeWords=(text:string)=>Array.from(text).map((ch,i,all)=>i&&glued(all[i-1],ch)?'\u2060'+ch:ch).join('');
export function richText(text:string,style?:Typography,whole=false){
 const marks=style?.marks?.text===text?style.marks.runs:[];
 const word=style?.keyword?.trim();
 if(!marks.length&&!word)return whole?wholeWords(text):text;
 const chunks:{text:string;ink?:string;scale?:number}[]=[];
 let pos=0,until=0,before='';
 Array.from(text).forEach((ch,i)=>{
   const mark=marks.find(r=>r.from<=i&&i<r.to);
   if(word&&text.startsWith(word,pos))until=pos+word.length;
   const ink=mark?.ink??(pos<until?style?.accent??'#ffd448':undefined);
   const scale=mark?.scale,prev=chunks.at(-1);
   const shown=whole&&before&&glued(before,ch)?'\u2060'+ch:ch;
   if(prev&&prev.ink===ink&&prev.scale===scale)prev.text+=shown;
   else chunks.push({text:shown,ink,scale});
   before=ch;
   pos+=ch.length;
 });
 return chunks.map((x,i)=>x.ink||x.scale?<span key={i} style={{color:x.ink,fontSize:x.scale?x.scale+'%':undefined}}>{x.text}</span>:x.text);
}

export function useTextRange(style:Typography|undefined,apply?:(text:string,s:Typography)=>void){
 const [r,set]=useState<RangeInfo>();
 const tools=useRef<HTMLDivElement>(null);
 useEffect(()=>{
   if(!r)return;
   const doc=r.el.ownerDocument;
   const clear=(e:Event)=>{if(!tools.current?.contains(e.target as Node))set(undefined)};
   const key=(e:KeyboardEvent)=>{if(e.key==='Escape')set(undefined)};
   doc.addEventListener('pointerdown',clear,true);doc.addEventListener('keydown',key,true);
   return()=>{doc.removeEventListener('pointerdown',clear,true);doc.removeEventListener('keydown',key,true)};
 },[r]);
 function select(el:HTMLElement){
   if(!apply)return;
   const doc=el.ownerDocument,win=doc.defaultView!;
   const box=el.getBoundingClientRect();
   let text:string,from:number,to:number;
   if(el.tagName==='TEXTAREA'){
     const field=el as HTMLTextAreaElement;text=field.value;
     from=Array.from(text.slice(0,field.selectionStart)).length;
     to=Array.from(text.slice(0,field.selectionEnd)).length;
   }else{
     const selected=doc.getSelection();
     if(!selected?.rangeCount||selected.isCollapsed)return set(undefined);
     const range=selected.getRangeAt(0);
     if(!el.contains(range.commonAncestorContainer))return;
     const prefix=range.cloneRange();prefix.selectNodeContents(el);prefix.setEnd(range.startContainer,range.startOffset);
     text=el.innerText;from=Array.from(prefix.toString()).length;to=from+Array.from(range.toString()).length;
   }
   if(to<=from||to>Array.from(text).length)return set(undefined);
   set({text,from,to,el,left:Math.max(6,Math.min(win.innerWidth-278,box.left+box.width/2-136)),top:box.top>60?box.top-48:box.bottom+6});
 }
 const current=r&&style?.marks?.text===r.text?style.marks.runs.find(x=>x.from<=r.from&&x.to>r.from):undefined;
 const scale=current?.scale??100;
 function change(patch:Mark|null){
   if(!r||!apply)return;
   apply(r.text,{...style,marks:formatSelection(style?.marks,r.text,r.from,r.to,patch)});
 }
 const toolbar=r&&createPortal(<div ref={tools} className="selection-tools" role="toolbar" aria-label="선택 글자 · Selected text"
   style={{top:r.top,left:r.left}} onPointerDown={e=>{e.stopPropagation();if((e.target as Element).tagName!=='INPUT')e.preventDefault()}}
   onClick={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()}>
   {['#ffffff','#ffd448','#ff758a','#75e7cf'].map(ink=><button type="button" key={ink} aria-label={ink} style={{background:ink}} onClick={()=>change({ink})}/>)}
   <input type="color" aria-label="선택 색상 / Selection color" value={current?.ink??style?.ink??'#ffffff'} onChange={e=>change({ink:e.target.value})}/>
   <button type="button" onClick={()=>change({scale:Math.max(50,scale-10)})}>A−</button>
   <output>{scale}%</output><button type="button" onClick={()=>change({scale:Math.min(200,scale+10)})}>A+</button>
   <button type="button" title="선택 서식 지우기 / Reset selection" onClick={()=>change(null)}>↺</button>
 </div>,r.el.ownerDocument.body);
 return {select,toolbar,clear:()=>set(undefined)};
}
export function RangeInput({value,style,put,label,limit,disabled}:{value:string;style?:Typography;put:(text:string,s?:Typography)=>void;label:string;limit:number;disabled?:boolean}){
 const selection=useTextRange(style,put);
 return <><textarea aria-label={label} maxLength={limit} disabled={disabled} value={value}
   onChange={e=>{selection.clear();put(e.target.value,style)}} onSelect={e=>selection.select(e.currentTarget)}/>{selection.toolbar}</>;
}
