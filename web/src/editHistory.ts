// Adapted from OpenCut CommandManager (MIT, Copyright 2025 OpenCut).
// https://github.com/OpenCut-app/OpenCut/blob/3e89d2998588f8e35c524e523ba2ee853f0f6475/apps/web/src/core/managers/commands.ts
// See public/OpenCut-LICENSE.txt. Studio snapshots replace imperative commands:
// undoing an AI edit must never replay a paid call or touch a media file.
export class EditHistory<T> {
 private history:T[]=[];
 private redoStack:T[]=[];
 private group?:symbol;
 constructor(private readonly limit=60){}
 canUndo(){return this.history.length>0}
 canRedo(){return this.redoStack.length>0}
 /** Another version was opened: its undo steps start with it. */
 clear(){this.history=[];this.redoStack=[];this.group=undefined}
 push(previous:T,group?:symbol){
   if(!group||this.group!==group){
     this.history.push(previous);
     if(this.history.length>this.limit)this.history.shift();
   }
   this.group=group;
   this.redoStack=[];
 }
 restore(direction:'undo'|'redo',current:T,apply:(next:T)=>boolean){
   const [from,to]=direction==='undo'?[this.history,this.redoStack]:[this.redoStack,this.history];
   if(!from.length||!apply(from[from.length-1]))return false;
   from.pop();
   to.push(current);
   this.group=undefined;
   return true;
 }
}

export function historyShortcut(e:Pick<KeyboardEvent,'code'|'metaKey'|'ctrlKey'|'altKey'|'shiftKey'|'isComposing'|'defaultPrevented'>){
 if(e.defaultPrevented||e.isComposing||e.altKey||!(e.metaKey||e.ctrlKey))return;
 if(e.code==='KeyZ')return e.shiftKey?'redo':'undo';
 if(e.ctrlKey&&!e.shiftKey&&e.code==='KeyY')return 'redo';
}
