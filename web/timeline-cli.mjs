// Project is fixed at launch, never taken from an MCP tool argument.
import {createEditStore} from './edit-store.mjs';
import {checkTimeline,applyTimeline} from './timeline.mjs';
import {readFileSync} from 'node:fs';
const id=process.argv[2];
let db;
try{
  const req=JSON.parse(readFileSync(0,'utf8'));
  db=createEditStore(process.cwd(),'timeline');
  const {revision,data}=db.read(id);
  if(revision===0)throw Error('not_shared');
  checkTimeline(data);
  if(req.action==='read'){
    const clips=data.clips.map(c=>({id:c.id,rate:c.rate??1,durationMs:c.durationMs,startMs:c.startMs,focusX:c.focusX,
      cues:c.cues.map(({text,startMs,endMs})=>({text,startMs,endMs}))}));
    const layers=(data.overlays??[]).map((v,index)=>{
      const track=data.tracks?.find(t=>t.id===v.lane);
      const key=({ms,x,y,size,opacity,ease,curve})=>({ms,x,y,size,opacity,ease,curve});
      return {index,rate:v.rate??1,lane:v.lane,type:track?.type??'visual',locked:!!track?.locked,at:v.at,duration:v.duration,
        ...key(v),mask:v.mask?{shape:v.mask.shape,size:v.mask.size,feather:v.mask.feather,cx:v.mask.cx,cy:v.mask.cy,rotation:v.mask.rotation}:null,keyframes:v.keyframes?.map(key)};
    });
    console.log(JSON.stringify({status:'ok',revision,heading:data.heading,clips,layers}));
  }else if(req.action==='edit'){
    if(req.revision!==revision)throw Error('conflict');
    const op=req.op;
    if(!op||Object.keys(op).some(k=>!['type','clipId','text','index','x','keys','mask','rate'].includes(k)))throw Error();
    const next=checkTimeline(applyTimeline(data,op));
    const result=db.save(id,revision,next);
    console.log(JSON.stringify({status:'saved',revision:result.revision}));
  }else throw Error();
}catch(e){
  const status=e.statusCode===409?'conflict':['not_shared','conflict'].includes(e.message)?e.message:'invalid';
  console.log(JSON.stringify({status}));
}finally{db?.close()}
