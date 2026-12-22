import {expect,it,vi} from 'vitest';
import {RenderRange,shiftRegion} from './RenderRange';
import {useMarkers} from './MarkerBar';
import {timelineAction} from './timelineKeys';

vi.mock('react',async original=>({...await original<typeof import('react')>(),
 useRef:()=>({current:null}),useState:()=>[undefined,vi.fn()]}));
vi.mock('react-dom',()=>({createPortal:()=>null}));

const region={startFrame:20,endFrame:40};
it('moves without shortening and clamps even a one-frame range',()=>{
 expect(shiftRegion(region,-80,100)).toEqual({startFrame:0,endFrame:20});
 expect(shiftRegion(region,80,100)).toEqual({startFrame:80,endFrame:100});
 expect(shiftRegion(region,80,100,'in')).toEqual({startFrame:39,endFrame:40});
 expect(shiftRegion(region,-80,100,'out')).toEqual({startFrame:20,endFrame:21});
});
it('keeps selection on clicks, moves from original position, cancels and draws backwards',()=>{
 const setRegion=vi.fn();
 const ui=RenderRange({region,ko:true,count:100,fps:25,busy:false,pause:vi.fn(),setRegion}).props;
 const p=(clientX:number,edge?:string)=>({button:0,pointerId:7,clientX,stopPropagation:vi.fn(),
  target:{dataset:{edge}},currentTarget:{setPointerCapture:vi.fn(),getBoundingClientRect:()=>({left:0,width:100})}});
 ui.onPointerDown(p(55));ui.onPointerUp(p(55));
 expect(setRegion).not.toHaveBeenCalled();
 ui.onPointerDown(p(30,'move'));ui.onPointerMove(p(50));
 expect(setRegion).toHaveBeenLastCalledWith({startFrame:40,endFrame:60});
 ui.onPointerCancel(p(50));expect(setRegion).toHaveBeenLastCalledWith(region);
 ui.onPointerDown(p(80));ui.onPointerMove(p(50));
 expect(setRegion).toHaveBeenLastCalledWith({startFrame:50,endFrame:80});
});
it('deletes just the focused marker, never the clip',()=>{
 vi.stubGlobal('document',{body:{}});
 try{
  const commit=vi.fn(),markers=['one','two'].map((id,i)=>({id,label:id,at:i*100,color:0}));
  const {pins}=useMarkers({draft:{markers,clips:[]} as unknown as Parameters<typeof useMarkers>[0]['draft'],
   commit,at:0,total:500,ko:true,jump:vi.fn(),pause:vi.fn(),busy:false,fps:30});
  const stopPropagation=vi.fn();
  pins[1].props.onKeyDown({key:'Backspace',preventDefault:vi.fn(),stopPropagation,currentTarget:{closest:()=>null}});
  expect(stopPropagation).toHaveBeenCalled();
  expect(commit).toHaveBeenCalledWith({markers:[markers[0]],clips:[]});
  expect(timelineAction({key:'Backspace',repeat:true} as KeyboardEvent)).toBeUndefined();
 }finally{vi.unstubAllGlobals()}
});
