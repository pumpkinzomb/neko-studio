import {afterEach,expect,it,vi} from 'vitest';
import {observeWave} from './VisibleWave';

afterEach(()=>vi.unstubAllGlobals());

it('batches 77 clips into one viewport read and releases the last listener',()=>{
 const frames=new Map<number,()=>void>();
 let counter=0;
 vi.stubGlobal('requestAnimationFrame',(fn:()=>void)=>{frames.set(++counter,fn);return counter});
 vi.stubGlobal('cancelAnimationFrame',(id:number)=>frames.delete(id));
 const disconnect=vi.fn();
 vi.stubGlobal('ResizeObserver',class{observe(){}unobserve(){}disconnect=disconnect});
 const bounds=vi.fn(()=>({left:10,width:300}));
 const add=vi.fn(),remove=vi.fn(),put=vi.fn();
 const root={getBoundingClientRect:bounds,addEventListener:add,removeEventListener:remove} as unknown as Element;
 const unmount=Array.from({length:77},(_,i)=>observeWave(root,{
   getBoundingClientRect:()=>({left:10+i*100,width:100})
 } as unknown as SVGSVGElement,put));
 expect(add).toHaveBeenCalledTimes(1);
 expect(frames.size).toBe(1);
 const render=frames.get(1)!;
 frames.clear();render();
 expect(bounds).toHaveBeenCalledTimes(1);
 expect(put).toHaveBeenCalledTimes(77);
 expect(put.mock.calls[0][0]).toEqual([0,100,100]);
 expect(put.mock.calls[76][0]).toEqual([0,0,0]);
 const scroll=add.mock.calls[0][1];
 scroll();scroll();
 expect(frames.size).toBe(1);
 for(const off of unmount.slice(1))off();
 expect(remove).not.toHaveBeenCalled();
 unmount[0]();
 expect(remove).toHaveBeenCalledWith('scroll',scroll);
 expect(disconnect).toHaveBeenCalledTimes(1);
 expect(frames.size).toBe(0);
});
