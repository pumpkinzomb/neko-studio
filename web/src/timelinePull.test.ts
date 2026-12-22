import {it,expect,vi} from 'vitest';
import {canPull,reviewSource,warnOnUnload,watchTimeline} from './timelinePull';
it('wakes the selected project on new revisions or reconnect only and removes the listener',()=>{
 const target=new EventTarget(),refresh=vi.fn();
 vi.stubGlobal('window',target);
 const stop=watchTimeline('p',()=>3,refresh);
 const fire=(id:string,revision?:number)=>target.dispatchEvent(new CustomEvent('studio-timeline-change',{detail:{id,revision}}));
 try{
   fire('other',4);fire('p',2);fire('p',3);
   expect(refresh).not.toHaveBeenCalled();
   fire('p',4);fire('p');
   expect(refresh).toHaveBeenCalledTimes(2);
   stop();fire('p',5);
   expect(refresh).toHaveBeenCalledTimes(2);
 }finally{stop();vi.unstubAllGlobals()}
});
import type {Draft} from './manualModel';

it('shows a newer Review only over a known clean draft, offering unknown or changed drafts separately',()=>{
 const draft:Draft={version:1,heading:'old',clips:[],overlays:[]};
 const server={...draft,heading:'new'};
 const base=JSON.stringify({revision:2,data:draft});
 expect(reviewSource(null,server,4,null)).toBe('server');
 expect(reviewSource(server,server,4,null)).toBe('server');
 expect(reviewSource(draft,server,4,base)).toBe('server');
 expect(reviewSource({...draft,heading:'mine'},server,4,base)).toBe('both');
 for(const raw of [null,'bad',JSON.stringify({revision:4,data:draft}),JSON.stringify({revision:6,data:draft})])
   expect(reviewSource(draft,server,4,raw)).toBe('both');
 expect(draft.heading).toBe('old');
});
it('requests the native reload guard without saving or discarding the draft',()=>{
 const event=new Event('beforeunload',{cancelable:true});
 warnOnUnload(event as BeforeUnloadEvent);
 expect(event.defaultPrevented).toBe(true);
});
it('only replaces a confirmed, unchanged draft with a newer edit',()=>{
 expect(canPull(1,2,'a','a','a')).toBe(true);
 for(const rev of [undefined,0,2,3])expect(canPull(rev,2,'a','a','a')).toBe(false);
 expect(canPull(1,2,'a','b','a')).toBe(false);
 expect(canPull(1,2,'a','a','b')).toBe(false);
 expect(canPull(1,2,'a','a',null)).toBe(false);
});
