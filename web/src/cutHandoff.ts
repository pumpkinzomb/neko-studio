// A pause queues a final timeupdate. React can deliver it after the next
// clip was selected, even when the old DOM node was current at dispatch.
export type Playhead={index:number;time:number};
export function mediaTick(cursor:Playhead,index:number,time:number):Playhead{
  return cursor.index===index&&cursor.time!==time?{index,time}:cursor;
}
export function enterNext(cursor:Playhead,index:number):Playhead{
  return cursor.index===index?{index:index+1,time:0}:cursor;
}

// Only cut to a decoded frame at the requested source time. A loaded
// metadata event (or a resolved play promise) alone is not a visible frame.
export function hasCutFrame(video:HTMLVideoElement,seconds:number){
  return !video.error&&!video.seeking&&video.readyState>=2&&video.videoWidth>0
    &&Math.abs(video.currentTime-seconds)<=.001;
}

export function waitForCutFrame(video:HTMLVideoElement,seconds:number,commit:()=>void,failed:()=>void){
  let done=false;
  const events=['loadeddata','seeked','canplay','error'];
  const dispose=()=>{
    done=true;
    clearTimeout(timer);
    for(const event of events)video.removeEventListener(event,check);
  };
  const fail=()=>{if(!done){dispose();failed()}};
  const check=()=>{
    if(done)return;
    if(video.error){fail();return}
    if(hasCutFrame(video,seconds)){dispose();commit()}
  };
  const timer=setTimeout(fail,8000);
  for(const event of events)video.addEventListener(event,check);
  check();
  return dispose;
}
