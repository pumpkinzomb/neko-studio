import type {Caption} from './captionDirection';
export const storyTitle={face:'serif' as const,size:78,leading:110,shadow:false,outline:0};
export const comicTitle={face:'bold' as const,size:72,leading:120,shadow:false,outline:0};
export function storyCue(q:Caption,comic=false):Caption{
 if(q.styleLocked)return q;
 // Story defaults must not move a directed line back to the dialogue slot.
 const placed=q.direction&&q.direction.placement!=='lower';
 if(comic){
  const role=q.comicRole??q.direction?.look??'dialogue';
  const style=role==='emphasis'?{ink:'#ff5059',outline:7,size:76,face:'bold' as const}:
   role==='aside'?{ink:'#fffdf8',outline:4,size:68,face:'serif' as const}:
   {ink:'#ffffff',plate:true,outline:0,size:54,face:'regular' as const};
  return {...q,point:q.point??(placed?undefined:{x:.5,y:.641}),typography:{shadow:false,leading:114,...style,...q.typography}};
 }
 return {...q,point:q.point??(placed?undefined:{x:.5,y:.829}),typography:{
   face:'bold',size:57,leading:114,shadow:false,outline:0,accent:'#76E3D1',
   ...q.typography
 }};
}
export function endingAt(total:number){
 return Math.max(total/2,total-4000);
}
