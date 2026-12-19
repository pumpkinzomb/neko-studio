import {expect,it} from 'vitest';
import {previewTimes} from './exportFrames';
it('samples inside both long and subsecond shots without crossing a cut',()=>{
  expect(previewTimes([{startMs:0,endMs:20000},{startMs:20000,endMs:20300}])).toEqual([1.2,20.15]);
  expect(previewTimes([])).toEqual([]);
});

import {afterEach,vi} from 'vitest';
import {decodeExport} from './exportFrames';
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers()});
function fixture(){
  const order:string[]=[];
  const video={crossOrigin:null as string|null,set src(value:string){order.push('src:'+value+':'+video.crossOrigin)},videoWidth:1280,videoHeight:720,duration:200,currentTime:0,
    onloadedmetadata:()=>{},onseeked:()=>{},onerror:()=>{},removeAttribute:vi.fn(),load:vi.fn()};
  const canvas={getContext:()=>({drawImage:vi.fn()}),toDataURL:()=>String(video.currentTime)};
  vi.stubGlobal('document',{createElement:(tag:string)=>tag==='video'?video:canvas});
  const publish=vi.fn();
  const cancel=decodeExport('/a.mp4',Array.from({length:8},(_,i)=>1+i*20),publish);
  video.onloadedmetadata();
  return {video,publish,cancel,order};
}
it('shows each frame before all eight seeks finish and releases the decoder',()=>{
  const {video,publish}=fixture();
  video.onseeked();
  expect(publish).toHaveBeenCalledWith(['1'],true);
  for(let i=1;i<8;i++)video.onseeked();
  expect(publish.mock.calls[0][0]).toEqual(['1']);
  expect(publish.mock.calls[7]).toEqual([['1','21','41','61','81','101','121','141'],false]);
  expect(video.load).toHaveBeenCalledOnce();
});
it('preserves the first image when the next seek stalls',()=>{
  vi.useFakeTimers();
  const {video,publish}=fixture();
  video.onseeked();
  vi.advanceTimersByTime(30001);
  expect(publish).toHaveBeenLastCalledWith(['1'],false);
  expect(video.load).toHaveBeenCalledOnce();
});
it('ignores late events when switching projects',()=>{
  const {video,publish,cancel}=fixture();
  const late=video.onseeked;
  cancel();late();
  expect(publish).not.toHaveBeenCalled();
});
it('requests CORS before the media-origin src so the canvas stays readable',()=>{
  const {video,order}=fixture();
  expect(video.crossOrigin).toBe('anonymous');
  expect(order).toEqual(['src:/a.mp4:anonymous']);
});
