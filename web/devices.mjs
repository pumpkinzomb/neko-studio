// The director's devices: ways to point a viewer at something. The cards are advice, printed when a device is
// chosen; a cap is a sentence on a card and a count in a reply, and nothing here reads it as a limit.
// Placing a device is the ordinary edits of timeline.mjs applied one after another and saved once. What it made
// carries device {id, kind}, so it can be counted, found beside a beat and taken away again.
import {isDeepStrictEqual} from 'node:util';
import {cameraKinds,applyTimeline,arrangeTimeline,MAX_ZOOM,MIN_RATE,sliceClip,TEXT_MIN} from './timeline.mjs';
import {cueSize,directBatch} from './cueDirection.mjs';

const card=(line,fits,pitfalls,cap,makes)=>({line,fits,pitfalls,cap,makes});
const often=n=>'about '+n+' in a ten-minute video';
export const CARDS={
 replay:card('Show again what the viewer could not have caught.','The performer walked past it, or the thing is small or brief.',
  'Several seconds at full frame, where a thing seen for under a second is a dot: take only the stretch where it is visible, region where it passes, rate to slow it. Replaying what was obvious; covering the face during the reaction; sound doubled.',often(4),'A framed video inset, cropped to region, without its sound, and a small plated label under it. With rate it runs as long as the slowed footage.'),
 arrow:card('Put the eye on one spot.','The thing is on screen now but lost in clutter.','Pointing at what is already in the centre, or at what the performer is about to go up to and fill the frame with; a swinging camera, which leaves it pointing beside the thing; staying after the eye has arrived.',often(6),
  'A drawn arrow, ring or box; 0.8 to 2.5 seconds is usually enough.'),
 punch_in:card('Bring a region close for a moment.','A reveal, a face turning, small text that matters.','Zooming through a punchline; enlarged chat colliding with the captions; a soft picture above 2x.',often(5),
  'Isolate the moment. Use motion push for discovery, pull for context, snap for surprise. Pan or tilt from from_percent to the region. Leave time to read the landing.'),
 notice:card('Tell the viewer something is coming.','Scares, loud sound, spoilers.','Announcing every one, so that none lands; too early.','one rule for the video, then one per scare',
  'A plated text that ends at the moment, 3 seconds long unless lead_ms says otherwise.'),
 title_card:card('Say what this video is in the first seconds.','Any upload that stands alone.','Long; covering the hook.','1','A title, optionally a second line and a dimmed picture behind them.'),
 cold_open:card('Start on a later moment, so the viewer stays.','A strong peak exists and its answer can be withheld.','Spoiling the payoff; spending the moment that was being kept.','1',
  'A copy of that stretch as the first clip; everything after it moves back by its length.'),
 emphasis:card('Make one word land.','A punchline, or the one rule the viewer needs.','Decorating every line.',often(8),'The caption there is restyled, only the word in text when given; without a caption one is added.'),
 hold:card('Let a reaction finish in quiet.','The expression is the joke or the fear.','Reading as dead air when nothing changes.',often(4),'A stretch marked as meant to have no caption, and a marker.'),
 counter:card('Keep count for the viewer.','Repeated passes, attempts, deaths.','Counting what does not matter.','1 series','Small plated texts in the same corner, each until the next.'),
 reaction_insert:card('Recall an earlier expression.','A past boast makes the reversal funnier. Use source_read board reaction_candidates, check the source and mark a flashback with line when needed.','Inventing a reaction, hiding the payoff, echoing a caption, or competing with a replay. Compare at 1× without the insert.', 'Only when it adds context.', 'Silent project picture or clip over continuing dialogue. Optional lift, crop and label.'),
 sound_cue:card('Mark a silent reveal.','At the first visible clue, try bell for recognition or pop for a light turn. Compare against the original at 1×.','Covering the performer\'s voice; doubling game audio; breaking suspense or a reaction pause.',often(4),'A bell or pop on the clip, or an audio layer.'),
};
export const deviceKinds=Object.keys(CARDS);
export const cardOf=kind=>({kind,...CARDS[kind]});
/** One line each, for somebody choosing. The whole card comes with the choice. */
export const deviceLines=()=>deviceKinds.map(id=>({id,line:CARDS[id].line}));

// ---------------------------------------------------------------- where things go, in percent of the frame

/** Track name devices.mjs reuses, and removes again when nothing is left on it. */
export const TRACK='Direction';
export const PLACES=['top_left','top_right','bottom_left','bottom_right','center'];
// The bottom margin leaves the usual caption line free.
const SAFE={left:4,right:4,top:5,bottom:21};
const SIZES={inset:{s:28,m:38,l:52},shape:{s:24,m:36,l:52},text:{s:24,m:30,l:40},title:{s:48,m:64,l:84}};
const PLATE={face:'bold',plate:true,shadow:false,outline:0},TITLE={face:'bold',outline:3,shadow:true};
// Frames are taken as 16:9: a timeline does not say how it will be put out. On a tall one text only takes less height.
const ASPECT=16/9;
const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
const sizeOf=(size,kind,min=10)=>typeof size==='number'?clamp(size,min,100):SIZES[kind][size??'m'];
/** Width of text in letter heights: a full square for Korean and the like, about half for Latin. */
const ems=s=>Math.max(...s.split('\n').map(line=>Array.from(line).reduce((n,c)=>n+(c===' '?.3:c.codePointAt(0)>0x2e7f?.95:.58),0)));
/** Rough box of a text layer; it wraps at 66% as both renderers do. */
function textBox(label,size){
 const wide=ems(label)*size/10+size*.02,lines=Math.max(label.split('\n').length,Math.ceil(wide/66));
 return {w:Math.min(66,wide),h:lines*size*ASPECT*.123};
}
/** Middle of a w x h thing at a named place inside the safe margins, or at a given middle kept inside the frame. */
export function middle(place,w,h){
 if(typeof place==='object')return {x:clamp(place.x,Math.min(50,w/2),Math.max(50,100-w/2)),y:clamp(place.y,Math.min(50,h/2),Math.max(50,100-h/2))};
 if(place==='center')return {x:50,y:50};
 const [side,edge]=place.split('_');
 return {x:edge==='left'?SAFE.left+w/2:100-SAFE.right-w/2,y:side==='top'?SAFE.top+h/2:100-SAFE.bottom-h/2};
}
/** An inset and its label: layer numbers for both. The picture of a crop is narrower than its layer box and hugs the corner anyway. */
export function placeInset({place='top_right',size,region,line}){
 const box=sizeOf(size,'inset'),shape=region?region.w/region.h:1;
 const w=box*Math.min(1,shape),h=box*Math.min(1,1/shape);
 const label=line&&clamp(Math.floor(w*10/ems(line)),TEXT_MIN,26),text=line?textBox(line,label):{w:0,h:0},gap=line?1:0;
 // A raw point is the middle of the inset itself; a named place holds inset and label together.
 const at=typeof place==='object'?middle(place,w,h):middle(place,w,h+gap+text.h),cy=typeof place==='object'?at.y:at.y-(gap+text.h)/2;
 const free=n=>box===100?50:clamp(Math.round((n-box/2)*100/(100-box)),0,100);
 const under=cy+h/2+gap+text.h/2,y=under+text.h/2>97?cy-h/2-gap-text.h/2:under;
 return {inset:{x:free(at.x),y:free(cy),size:box},...(line?{label:{x:Math.round(clamp(at.x,2+text.w/2,98-text.w/2)),y:Math.round(clamp(y,0,100)),size:label}}:{})};
}
/** Zoom and pan (0..1 of the free room) that bring a region of the picture to fill the frame. */
export function punch({x,y,w,h}){
 const zoom=Math.floor(Math.min(100/w,100/h,MAX_ZOOM)*1000)/1000;
 const pan=(from,length)=>zoom===1?.5:Math.round(clamp(((from+length/2)/100-1/(2*zoom))/(1-1/zoom),0,1)*10_000)/10_000;
 return {zoom,pan:{x:pan(x,w),y:pan(y,h)}};
}
/** What a layer covers. A picture is taken to have the shape of the frame before its crop. */
function layerBox(v,text){
 if(v.shape){
  if(v.shape.kind==='box')return {x:v.x-v.size/2,y:v.y-v.size/2,w:v.size,h:v.size};
  const r=v.size/2,wide=r/ASPECT;
  if(v.shape.kind==='ring')return {x:v.x-wide,y:v.y-r,w:2*wide,h:2*r};
  const turn=(v.shape.angle??45)*Math.PI/180,tail={x:v.x-Math.cos(turn)*wide,y:v.y-Math.sin(turn)*r};
  return {x:Math.min(v.x,tail.x),y:Math.min(v.y,tail.y),w:Math.abs(v.x-tail.x),h:Math.abs(v.y-tail.y)};
 }
 if(text){const {w,h}=textBox(v.label??'',v.size);return {x:v.x-w/2,y:v.y-h/2,w,h}}
 const shape=v.crop?v.crop.w/v.crop.h:1,w=v.size*Math.min(1,shape),h=v.size*Math.min(1,1/shape);
 return {x:(100-v.size)*v.x/100+(v.size-w)/2,y:(100-v.size)*v.y/100+(v.size-h)/2,w,h};
}
// Lower edge of a caption without a point of its own, as social_frame.py social_layer puts it on a plain 16:9 cut.
const CAPTION_FOOT={lower:88,picture:49,middle:40};
function cueBox(q){
 const {w,h}=textBox(q.text,cueSize(q));
 return q.point?{x:q.point.x*100-w/2,y:q.point.y*100-h/2,w,h}:{x:50-w/2,y:(CAPTION_FOOT[q.direction?.placement]??88)-h,w,h};
}
const meet=(a,b)=>a.x<b.x+b.w&&b.x<a.x+a.w&&a.y<b.y+b.h&&b.y<a.y+a.h;
const during=(a,b)=>a.at<b.at+b.duration&&b.at<a.at+a.duration;

// ---------------------------------------------------------------- placing

const refuse=why=>{throw Error(why)};
const without=(o,...keys)=>{const out={...o};for(const k of keys)delete out[k];return out};
const patchClip=(d,id,change)=>({...d,clips:d.clips.map(c=>c.id===id?change(c):c)});
const STILL=/\.(png|jpe?g|webp|gif)$/i;
/** The clip on screen at an output time and the time inside it. */
function onScreen(d,ms){
 const {starts,total}=arrangeTimeline(d.clips);
 if(ms>=total)refuse('at_ms '+ms+' is past the end of the cut ('+total+' ms)');
 let i=starts.length-1;
 while(i>0&&starts[i]>ms)i--;
 return {clip:d.clips[i],at:ms-starts[i],start:starts[i],total};
}
/** The source moment at an output time, written while it is known, so that a layer can follow it. */
function anchorAt(d,ms){
 const {clip,at}=onScreen(d,ms);
 return {clip_id:clip.id,source_ms:clip.startMs+Math.round(at*(clip.rate??1))};
}
/** A free Direction track for this stretch, added when there is none. above: a track it must be drawn over. */
function lane(d,type,span,above){
 const rows=d.tracks??[],limit=above===undefined?rows.length:rows.findIndex(t=>t.id===above);
 const row=rows.find((t,i)=>i<limit&&t.type===type&&t.role==='overlay'&&t.name===TRACK&&!t.locked&&!t.hidden&&!d.overlays?.some(v=>v.lane===t.id&&during(v,span)));
 if(row)return {d,id:row.id};
 const next=applyTimeline(d,{type:'trackAdd',kind:type,name:TRACK});
 return {d:next,id:next.nextTrack-1};
}
const put=(d,type,layer,above)=>{
 const at=lane(d,type,layer,above);
 return {d:applyTimeline(at.d,{type:'layerAdd',layer:{...layer,lane:at.id}}),lane:at.id};
};
const wordsAt=(label,place,size,more)=>{const {w,h}=textBox(label,size),{x,y}=middle(place,w,h);return {label,x:Math.round(x),y:Math.round(y),size,typography:PLATE,...more}};
/** Cut the clip so that a stretch of it stands alone. {d, id, left, right}: the ids this cut made neighbours of. */
function isolate(d,id,a,b){
 const c=d.clips.find(x=>x.id===id);
 if(a<100)a=0;
 if(c.durationMs-b<100)b=c.durationMs;
 const ids=new Set(d.clips.map(x=>x.id)),fresh=next=>{const x=next.clips.find(x=>!ids.has(x.id));ids.add(x.id);return x.id};
 let right,left;
 if(b<c.durationMs){d=applyTimeline(d,{type:'clipSplit',clipId:id,at:b});right=fresh(d)}
 if(a){d=applyTimeline(d,{type:'clipSplit',clipId:id,at:a});left=id;id=fresh(d)}
 return {d,id,left,right};
}
const NEEDS={reaction_insert:['at_ms','from'],replay:['at_ms','from'],arrow:['at_ms','to'],punch_in:['region'],notice:['at_ms','text'],title_card:['text'],cold_open:['from'],emphasis:['at_ms'],hold:['at_ms'],counter:['items'],sound_cue:['at_ms','sound']};
const PLACING={
 reaction_insert(d,a,ref,{footage,notes}){
  const {path,sourceMs,rate,duration}=footage(d,a.from);
  const still=STILL.test(path);
  if(!still&&!/\.(mp4|mov|m4v|webm)$/i.test(path))refuse('reaction_insert needs a picture or video');
  if(a.rate!==undefined)refuse('rate belongs to replay; use layer_speed after placing a reaction');
  const room=onScreen(d,a.at_ms).total-a.at_ms;
  const span={at:a.at_ms,duration:Math.min(room,duration,a.duration_ms??duration)};
  if(span.duration<Math.min(duration,a.duration_ms??duration))notes.push({code:'ends_with_cut',say:'The cut ends before this reaction finishes.'});
  const {inset,label}=placeInset(a),{region,line}=a;
  // Settle early and leave the expression still. Avoid motion on a very short flash.
  const lift=a.motion==='lift'&&span.duration>=400&&inset.size<100&&inset.y<100;
  const key={...inset,opacity:100};
  const keyframes=lift?[{...key,ms:0,y:Math.min(100,inset.y+6),opacity:0,ease:'out'},{...key,ms:Math.min(150,Math.floor(span.duration/4))}]:undefined;
  const shown=put(d,'visual',{path,...span,...key,sourceMs:still?0:sourceMs,...(still?{}:{sourceAudio:false,rate}),
   ...(region?{crop:region}:{}),...(lift?{keyframes}:{}),device:ref});
  return line?put(shown.d,'text',{...span,label:line,...label,typography:PLATE,device:ref},shown.lane).d:shown.d;
 },
 replay(d,a,ref,{footage,notes}){
  const {place,size,region,line}=a,clipped=footage(d,a.from),{path,sourceMs}=clipped,slow=a.rate!==undefined&&!STILL.test(path);
  // rate is that of the footage itself, so the same stretch of a sped-up clip still fills the inset.
  const rate=slow?a.rate:clipped.rate,duration=slow?Math.round(clipped.duration*clipped.rate/rate):clipped.duration;
  const room=onScreen(d,a.at_ms).total-a.at_ms,span={at:a.at_ms,duration:Math.min(a.duration_ms??duration,room)};
  if(slow&&a.duration_ms===undefined&&duration>room)notes.push({code:'ends_with_cut',say:'The cut ends '+room+' ms into the replay, which needs '+duration+' ms at this rate; the last part is not shown.'});
  const {inset,label}=placeInset({place,size,region,line});
  const shown=put(d,'visual',{path,sourceMs,...span,...inset,opacity:100,...(rate!==1?{rate}:{}),...(STILL.test(path)?{}:{sourceAudio:false}),
   ...(region&&(region.w<100||region.h<100)?{crop:region}:{}),frame:{width:3,color:'#ffffff'},device:ref});
  return line?put(shown.d,'text',{...span,label:line,...label,typography:PLATE,device:ref},shown.lane).d:shown.d;
 },
 arrow(d,a,ref){
  const {to,shape='arrow'}=a,{total}=onScreen(d,a.at_ms);
  // The shaft comes from the middle of the frame, so that it stays inside.
  const angle=a.angle??(to.x<50?(to.y<50?-135:135):to.y<50?-45:45);
  return put(d,'visual',{at:a.at_ms,duration:Math.min(a.duration_ms??1500,total-a.at_ms),x:to.x,y:to.y,size:sizeOf(a.size,'shape'),opacity:100,
   shape:{kind:shape,color:a.color??'#ffd448',weight:shape==='arrow'?5:3,...(shape==='arrow'?{angle}:{})},device:ref}).d;
 },
 punch_in(d,a,ref,{notes}){
  let clip,at;
  if(a.clip_id!==undefined){clip=d.clips.find(c=>c.id===a.clip_id)??refuse('clip_id '+a.clip_id+' is not in this timeline');at=a.start_ms??0}
  else if(a.at_ms!==undefined)({clip,at}=onScreen(d,a.at_ms));
  else refuse('punch_in needs at_ms, or clip_id with start_ms');
  if(clip.durationMs-at<100)refuse('start_ms '+at+' leaves less than 100 ms of clip '+clip.id+' ('+clip.durationMs+' ms)');
  const {zoom,pan}=punch(a.region),length=a.duration_ms??2000;
  if(zoom===1)refuse('region covers the whole picture, so there is nothing to bring closer');
  if(at+length>clip.durationMs)notes.push({code:'ends_with_clip',say:'The clip ends '+(clip.durationMs-at)+' ms after the start; the punch-in ends there too.'});
  if(zoom>2)notes.push({code:'soft_picture',say:'Enlarged '+zoom+' times. Above 2 the picture may look soft.'});
  const move=a.motion;
  if(move&&!cameraKinds.includes(move))refuse('punch_in motion: '+cameraKinds.join(', '));
  const travel=move==='pan'||move==='tilt';
  if(travel&&a.from_percent===undefined)refuse('pan or tilt needs from_percent, the starting crop position');
  if(travel&&Math.abs(a.from_percent/100-pan[move==='pan'?'x':'y'])<.001)refuse('the starting and ending crop positions coincide');
  const cut=isolate(d,clip.id,at,Math.min(clip.durationMs,at+length));
  const ms=Math.min(length,clip.durationMs-at);
  const camera=move?{kind:move,sourceMs:clip.startMs+Math.round(at*(clip.rate??1)),
   spanMs:Math.max(1,Math.round(Math.min(ms,a.move_ms??(move==='snap'?150:ms*.75))*(clip.rate??1))),
   ...(travel?{from:a.from_percent/100}:{})}:undefined;
  if(move&&a.move_ms>ms)notes.push({code:'short_camera_move',say:'The move was shortened to fit the shot. Check the landing at 1×.'});
  return patchClip(cut.d,cut.id,c=>({...without(c,'camera'),...(camera?{camera}:{}),zoom,pan,focusX:pan.x,fit:false,
   device:{...ref,was:{look:Object.fromEntries(LOOK.filter(k=>c[k]!==undefined).map(k=>[k,c[k]])),...(cut.left?{left:cut.left}:{}),...(cut.right?{right:cut.right}:{})}}}));
 },
 notice(d,a,ref){
  onScreen(d,a.at_ms);
  const at=Math.max(0,a.at_ms-(a.lead_ms??3000)),{total}=onScreen(d,at);
  return put(d,'text',{at,duration:Math.min(a.duration_ms??Math.max(1000,a.at_ms-at),total-at),...wordsAt(a.text,a.place??'top_left',sizeOf(a.size,'text',TEXT_MIN)),device:ref}).d;
 },
 title_card(d,a,ref){
  const at=a.at_ms??0,span={at,duration:Math.min(a.duration_ms??2500,onScreen(d,at).total-at)},size=sizeOf(a.size,'title',TEXT_MIN),small=clamp(Math.round(size/2),TEXT_MIN,100);
  const main=textBox(a.text,size),sub=a.sub?textBox(a.sub,small):{w:0,h:0},all=middle(a.place??'center',Math.max(main.w,sub.w),main.h+sub.h);
  let over;
  if(a.backdrop==='dim')({d,lane:over}=put(d,'visual',{...span,x:50,y:50,size:100,opacity:100,shape:{kind:'box',color:'#000000',weight:0,fill:55},device:ref}));
  const text=(d,label,size,y)=>put(d,'text',{...span,label,x:Math.round(all.x),y:Math.round(clamp(y,0,100)),size,opacity:100,typography:TITLE,device:ref},over).d;
  d=text(d,a.text,size,all.y-sub.h/2);
  return a.sub?text(d,a.sub,small,all.y+main.h/2):d;
 },
 cold_open(d,a,ref,{footage,notes}){
  const {clip,at,path,sourceMs,duration}=footage(d,a.from),length=a.duration_ms??duration;
  const fresh='open-'+ref.id,copy=clip?{...without(sliceClip(clip,at,at+length),'join','device'),id:fresh}:{path,startMs:sourceMs,durationMs:length,name:'Cold open'};
  if(copy.cues?.some(q=>q.device))copy.cues=copy.cues.map(q=>without(q,'device'));
  if(copy.fx?.some(f=>f.device))copy.fx=copy.fx.map(f=>without(f,'device'));
  const before=arrangeTimeline(d.clips).total;
  d=applyTimeline(d,{type:'clipAdd',index:0,clip:{...copy,id:fresh,device:ref}});
  const moved=shift(d,arrangeTimeline(d.clips).total-before,()=>true);
  if(moved.count)notes.push({code:'layers_moved',say:moved.count+' layers moved back with the picture they belong to.'});
  if(moved.held)notes.push({code:'layers_not_moved',say:moved.held+' layers on locked tracks stayed where they were.'});
  d=moved.d;
  const line=a.line??a.text;
  return line?put(d,'text',{at:0,duration:length,...wordsAt(line,a.place??'top_left',sizeOf(a.size,'text',TEXT_MIN)),device:{...ref,anchor:anchorAt(d,0)}}).d:d;
 },
 emphasis(d,a,ref){
  const {clip,at}=onScreen(d,a.at_ms),j=clip.cues.findIndex(q=>q.startMs<=at&&at<q.endMs),old=clip.cues[j];
  const line={clip_id:clip.id};
  if(old){
   line.cue_index=j;
   const from=a.text?Array.from(old.text.split(a.text)[0]).length:0;
   if(a.text&&!old.text.includes(a.text))refuse('text is not in the caption there: "'+old.text.slice(0,60)+'"');
   if(a.text&&a.text!==old.text)line.spans=[{from,to:from+Array.from(a.text).length,ink:'#ffd448',scale:130}];
   else line.profile='beat';
  }else{
   if(!a.text)refuse('no caption at '+a.at_ms+' ms; pass text to add one');
   const next=Math.min(clip.durationMs,...clip.cues.filter(q=>q.startMs>at).map(q=>q.startMs));
   Object.assign(line,{text:a.text,start_ms:at,end_ms:Math.min(next,at+(a.duration_ms??1500)),profile:'beat'});
  }
  const start=old?.startMs??at,was=old?{style:Object.fromEntries(STYLE.filter(k=>old[k]!==undefined).map(k=>[k,old[k]]))}:{added:true};
  return patchClip(directBatch(d,[line]),clip.id,c=>({...c,cues:c.cues.map(q=>q.startMs===start?{...q,device:{...ref,was}}:q)}));
 },
 hold(d,a,ref){
  const {clip,at}=onScreen(d,a.at_ms),length=Math.min(a.duration_ms??2000,clip.durationMs-at),rate=clip.rate??1;
  const was={from:clip.startMs+Math.round(at*rate),to:clip.startMs+Math.round((at+length)*rate),ms:length};
  d=applyTimeline(d,{type:'silence',clipId:clip.id,at,length,note:a.note??'hold'});
  return {...d,markers:[...d.markers??[],{id:ref.id,at:a.at_ms,label:'hold'+(a.note?': '+a.note.slice(0,90):''),color:2,device:{...ref,was}}].sort((x,y)=>x.at-y.at)};
 },
 counter(d,a,ref){
  const items=[...a.items].sort((x,y)=>x.at_ms-y.at_ms),{total}=onScreen(d,items.at(-1).at_ms),size=sizeOf(a.size,'text',TEXT_MIN);
  if(items.some((v,i)=>i&&v.at_ms===items[i-1].at_ms))refuse('items: two counts at the same at_ms');
  // One spot for the whole series, wide enough for its longest text.
  const spot=wordsAt(items.reduce((n,v)=>ems(v.text)>ems(n)?v.text:n,''),a.place??'top_right',size),end=Math.min(total,items.at(-1).at_ms+(a.duration_ms??3000));
  const free=lane(d,'text',{at:items[0].at_ms,duration:end-items[0].at_ms});
  return items.reduce((d,v,i)=>applyTimeline(d,{type:'layerAdd',layer:{...spot,lane:free.id,label:v.text,at:v.at_ms,duration:(items[i+1]?.at_ms??end)-v.at_ms,device:{...ref,anchor:anchorAt(d,v.at_ms)}}}),free.d);
 },
 sound_cue(d,a,ref,{file}){
  const {clip,at,total}=onScreen(d,a.at_ms);
  if(typeof a.sound==='object')return put(d,'audio',{path:file(a.sound),at:a.at_ms,duration:Math.min(a.duration_ms??1000,total-a.at_ms),sourceMs:0,gain:100,device:ref}).d;
  if(d.tracks?.some(t=>t.locked&&(t.role==='main'||t.id===1)))refuse('the main track is locked');
  return patchClip(d,clip.id,c=>({...c,fx:[...c.fx??[],{kind:a.sound,at,duration:Math.max(1,Math.min(350,c.durationMs-at)),device:ref}]}));
 },
};
const LOOK=['camera','zoom','pan','focusX','fit'],STYLE=['typography','direction','point'];
/** Layers later or earlier by ms, on tracks that are not locked. */
function shift(d,ms,which){
 const locked=new Set((d.tracks??[]).filter(t=>t.locked).map(t=>t.id));
 let count=0,held=0;
 const overlays=(d.overlays??[]).map(v=>!which(v)?v:locked.has(v.lane)?(held++,v):(count++,{...v,at:v.at+ms}));
 return {d:count?{...d,overlays}:d,count,held};
}
/**
 * The cut with the device in it: {next, device_id, layers, notes}. Throws with a reason when it cannot be made.
 * file({mediaId|contentId}): the project path of a file. id: only tests choose it.
 */
export function placeDevice(d,args,{file,id='d-'+globalThis.crypto.randomUUID().slice(0,8)}){
 if(args.motion&&!(args.kind==='reaction_insert'&&args.motion==='lift'||args.kind==='punch_in'&&cameraKinds.includes(args.motion)))refuse('motion does not fit this device');
 if(args.move_ms!==undefined&&(!args.motion||args.kind!=='punch_in'))refuse('move_ms needs punch_in motion');
 if(args.from_percent!==undefined&&!['pan','tilt'].includes(args.motion))refuse('from_percent needs pan or tilt');
 const {kind,beat,note}=args,missing=NEEDS[kind].filter(k=>args[k]===undefined);
 if(missing.length)refuse(kind+' needs '+missing.join(', '));
 if(args.region&&(args.region.x+args.region.w>100||args.region.y+args.region.h>100))refuse('region: x+w and y+h are at most 100');
 const {starts}=arrangeTimeline(d.clips),notes=[];
 const moment=args.at_ms??args.items?.[0]?.at_ms??(args.clip_id!==undefined?starts[d.clips.findIndex(c=>c.id===args.clip_id)]+(args.start_ms??0):0);
 const anchor=Number.isFinite(moment)?anchorAt(d,moment):refuse('clip_id '+args.clip_id+' is not in this timeline');
 const ref={id,kind,...(beat?{beat}:{}),...(note?{note}:{}),...(kind==='cold_open'?{}:{anchor})};
 const footage=(d,from)=>{
  if(from.clip_id===undefined)return {path:file(from),sourceMs:from.source_ms??0,rate:1,duration:from.duration_ms};
  const clip=d.clips.find(c=>c.id===from.clip_id)??refuse('from.clip_id '+from.clip_id+' is not in this timeline'),at=from.start_ms??0,rate=clip.rate??1;
  if(at+from.duration_ms>clip.durationMs)refuse('from: start_ms and duration_ms must stay inside the '+clip.durationMs+' ms clip');
  return {clip,at,path:clip.path,sourceMs:clip.startMs+Math.round(at*rate),rate,duration:from.duration_ms};
 };
 const next=PLACING[kind](d,args,ref,{footage,file,notes});
 return {next,device_id:id,...made(next,id),notes:[...notes,...observe(next,id,kind)]};
}
const typeOf=(d,v)=>d.tracks?.find(t=>t.id===v.lane)?.type??'visual';
/** What carries the device, in words a caller can use in the next edit. */
function made(d,id){
 const {starts}=arrangeTimeline(d.clips);
 const layers=(d.overlays??[]).flatMap((v,layer_index)=>v.device?.id===id?[{layer_index,...without(v,'path','device')}]:[]);
 const clips=d.clips.flatMap((c,i)=>c.device?.id===id?[{clip_id:c.id,out_ms:starts[i],ms:c.durationMs,...(c.zoom?{zoom:c.zoom,pan:c.pan,...(c.camera?{camera:c.camera}:{})}:{})}]:[]);
 const captions=d.clips.flatMap(c=>c.cues.flatMap((q,cue_index)=>q.device?.id===id?[{clip_id:c.id,cue_index,text:q.text}]:[]));
 const sounds=d.clips.flatMap(c=>(c.fx??[]).flatMap(f=>f.device?.id===id?[{clip_id:c.id,at_ms:f.at,kind:f.kind}]:[]));
 const markers=(d.markers??[]).filter(m=>m.device?.id===id).map(m=>({marker_id:m.id,at_ms:m.at,ms:m.device.was?.ms}));
 return Object.fromEntries(Object.entries({layers,clips,captions,sounds,markers}).filter(([,v])=>v.length));
}
/** Every device of the cut, in order: [{device_id, kind, out_ms, ms, beat?, note?}]. */
export function placedDevices(d){
 const found=new Map(),{starts}=arrangeTimeline(d?.clips??[]);
 const add=(ref,at,ms)=>{
  if(!ref)return;
  const old=found.get(ref.id),from=Math.min(at,old?.out_ms??at),to=Math.max(at+ms,old?old.out_ms+old.ms:0);
  found.set(ref.id,{device_id:ref.id,kind:ref.kind,out_ms:from,ms:to-from,...(ref.beat?{beat:ref.beat}:{}),...(ref.note?{note:ref.note}:{})});
 };
 for(const v of d?.overlays??[])add(v.device,v.at,v.duration);
 for(const [i,c] of (d?.clips??[]).entries()){
  add(c.device,starts[i],c.durationMs);
  for(const q of c.cues??[])add(q.device,starts[i]+q.startMs,q.endMs-q.startMs);
  for(const f of c.fx??[])add(f.device,starts[i]+f.at,f.duration);
 }
 for(const m of d?.markers??[])add(m.device,m.at,m.device?.was?.ms??0);
 return [...found.values()].sort((a,b)=>a.out_ms-b.out_ms);
}
const sourceOf=(c,from=0,ms=c.durationMs)=>({path:c.path,start_ms:c.startMs+Math.round(from*(c.rate??1)),end_ms:c.startMs+Math.round((from+ms)*(c.rate??1))});
// What of a layer somebody can see or hear. Browser and server may write the same thing with or without its default.
const SEEN={duration:0,x:50,y:50,size:100,opacity:100,rate:1,hidden:false,label:'',path:'',sourceMs:0,crop:null,frame:null,shape:null,typography:null,keyframes:null,mask:null,gain:100};
const look=(v,keys)=>Object.fromEntries(Object.entries(keys).map(([k,plain])=>[k,v[k]??plain]));
/**
 * One entry per device: where it is, which footage it shows or stands over, the words it puts up, and `parts`, what
 * two cuts are compared by. off: how long after the picture it was put over a layer starts. One that was carried along
 * with that picture has not changed; what sits on a clip has only its place in the footage.
 */
function described(d){
 const out=new Map(),clips=d?.clips??[],{starts}=arrangeTimeline(clips),rows=new Map((d?.tracks??[]).map(t=>[t.id,t.type]));
 for(const {device_id:id,kind,beat,out_ms} of placedDevices(d))out.set(id,{id,kind,...(beat?{beat}:{}),at_ms:out_ms,parts:[],words:[]});
 const under=ref=>{const i=clips.findIndex(c=>c.id===ref.anchor?.clip_id);return i<0?null:{c:clips[i],ms:starts[i]+Math.round((ref.anchor.source_ms-clips[i].startMs)/(clips[i].rate??1))}};
 const put=(ref,part,at)=>{const e=out.get(ref.id),base=under(ref);e.parts.push({...part,at,...(base&&at!==undefined?{off:at-base.ms}:{})});return {e}};
 for(const v of d?.overlays??[])if(v.device){
  const {e}=put(v.device,look(v,SEEN),v.at);
  if(v.label)e.words.push(v.label);
  if(v.path&&v.sourceMs!==undefined&&!STILL.test(v.path)&&rows.get(v.lane)!=='audio')e.source=sourceOf({path:v.path,startMs:v.sourceMs,durationMs:v.duration,rate:v.rate});
 }
 for(const c of clips){
  if(c.device){const {e}=put(c.device,{startMs:c.startMs,durationMs:c.durationMs,zoom:c.zoom??1,pan:c.pan??null,camera:c.camera??null});e.source=sourceOf(c)}
  // Captions and sounds sit on their clip: their place is a place of the footage. Words of the film are not told.
  for(const q of c.cues??[])if(q.device){put(q.device,{text:q.text,typography:q.typography??null,direction:q.direction??null,point:q.point??null,from:Math.round(c.startMs+q.startMs*(c.rate??1))}).e.source=sourceOf(c,q.startMs,q.endMs-q.startMs)}
  for(const f of c.fx??[])if(f.device)put(f.device,{kind:f.kind,from:Math.round(c.startMs+f.at*(c.rate??1))}).e.source=sourceOf(c,f.at,f.duration);
 }
 for(const m of d?.markers??[])if(m.device)put(m.device,{label:m.label},m.at);
 // What it stands over, where it shows no footage of its own. Taken from the note made when it was placed.
 const refs=[...(d?.overlays??[]),...(d?.markers??[])].filter(v=>v.device);
 for(const e of out.values())if(!e.source){
  const v=refs.find(v=>v.device.id===e.id),base=v&&under(v.device),ms=v&&(v.duration??v.device.was?.ms??0);
  if(base)e.source={path:base.c.path,start_ms:v.device.anchor.source_ms,end_ms:v.device.anchor.source_ms+Math.round(ms*(base.c.rate??1))};
 }
 return out;
}
const moved=(a,b)=>a.length!==b.length||a.some((p,i)=>{
 const {at,off,...x}=p,{at:then,off:was,...y}=b[i];
 return !isDeepStrictEqual(x,y)||(off===undefined||was===undefined?at!==then:off!==was&&at!==then);
});
const RECORDED=20;
/**
 * The devices that came, went or changed between two cuts, in output order: [{op, id, kind, beat?, at_ms, source?:
 * {id, start_ms, end_ms}, line?}]. media(path): the id a file is known by outside; no path leaves this file.
 */
export function changedDevices(before,after,media=x=>x){
 const [x,y]=[described(before),described(after)],rows=[];
 for(const id of new Set([...x.keys(),...y.keys()])){
  const p=x.get(id),q=y.get(id),op=!p?'add':!q?'remove':moved(p.parts,q.parts)?'change':'';
  if(!op)continue;
  const {parts,words,source,...e}=q??p,line=Array.from([...new Set(words)].join(' / ').replace(/\s+/g,' ')).slice(0,40).join('');
  rows.push({op,...e,...(source?{source:{id:media(source.path),start_ms:source.start_ms,end_ms:source.end_ms}}:{}),...(line?{line}:{})});
 }
 return rows.sort((a,b)=>a.at_ms-b.at_ms).slice(0,RECORDED);
}
/** {replay:{in_cut:3, card_suggests:'about 4 in a ten-minute video'}}: two facts side by side, compared by nobody. */
export function deviceCounts(d){
 const out={};
 for(const {kind} of placedDevices(d))if(CARDS[kind])(out[kind]??={in_cut:0,card_suggests:CARDS[kind].cap}).in_cut++;
 return out;
}
// What one render takes: web/src/tracks.ts outputItems and agent_runtime/edit_layers.py video_stack.
export const RENDER_LIMIT={layers:40,media:12};
export function layerCount(d){
 const hidden=new Set((d.tracks??[]).filter(t=>t.hidden).map(t=>t.id)),shown=(d.overlays??[]).filter(v=>!v.hidden&&!hidden.has(v.lane));
 return {layers:shown.length,layer_limit:RENDER_LIMIT.layers,video_and_audio:shown.filter(v=>v.path&&(typeOf(d,v)==='audio'||!STILL.test(v.path))).length,video_and_audio_limit:RENDER_LIMIT.media};
}
const LISTED=8;
/** What is worth a look after placing. Boxes of words are estimates; the frames decide. */
function observe(d,id,kind){
 const notes=[],{starts}=arrangeTimeline(d.clips),box=v=>({at:v.at,duration:v.duration,...layerBox(v,typeOf(d,v)==='text')});
 const visible=(d.overlays??[]).filter(v=>typeOf(d,v)!=='audio'&&!v.hidden),own=visible.filter(v=>v.device?.id===id).map(box);
 const cues=d.clips.flatMap((c,i)=>c.cues.map((q,cue_index)=>({clip:c,cue_index,q,at:starts[i]+q.startMs,duration:q.endMs-q.startMs})));
 const lines=list=>({count:list.length,captions:list.slice(0,LISTED).map(({clip,cue_index,at,q})=>({clip_id:clip.id,cue_index,out_ms:at,text:q.text.slice(0,40)}))});
 const sound=kind==='sound_cue'&&placedDevices(d).find(v=>v.device_id===id&&v.kind==='sound_cue');
 if(sound){
  // The pop occupies a 350 ms block but its rendered tail ends at 105 ms.
  const pop=d.clips.some(c=>c.fx?.some(f=>f.device?.id===id&&f.kind==='pop'));
  const shared=cues.filter(q=>during(q,{at:sound.out_ms,duration:pop?Math.min(105,sound.ms):sound.ms}));
  if(shared.length)notes.push({code:'captions_at_sound',say:'A caption shares this cue. Listen at 1× with and without it for masked words or reactions. Caption timing alone cannot establish speech.',...lines(shared)});
 }
 const under=cues.filter(q=>own.some(v=>during(v,q)&&meet(v,cueBox(q.q))));
 if(under.length)notes.push({code:'captions_under_device',say:'Captions share the place with this device.',...lines(under)});
 const inside=cues.filter(q=>q.clip.device?.id===id&&q.clip.device.kind==='punch_in');
 if(inside.length)notes.push({code:'captions_in_punch_in',say:'Captions run while the picture is enlarged. Text in the picture, such as chat, is enlarged too and may come up behind them; worth a look on the real frame.',...lines(inside)});
 const hold=d.markers?.find(m=>m.device?.id===id),quiet=hold?cues.filter(q=>during(q,{at:hold.at,duration:hold.device.was.ms})):[];
 if(quiet.length)notes.push({code:'captions_in_hold',say:'Captions are still up during the quiet.',...lines(quiet)});
 if(kind==='reaction_insert'){
  const competing=placedDevices(d).filter(v=>['replay','hold','emphasis','reaction_insert'].includes(v.kind)&&v.device_id!==id&&own.some(o=>during(o,{at:v.out_ms,duration:v.ms})));
  if(competing.length)notes.push({code:'competing_reaction',say:'Another beat needs attention here. Compare with the original before keeping this insert.',device_ids:competing.slice(0,LISTED).map(v=>v.device_id)});
 }
 const others=[...new Set(visible.filter(v=>v.device&&v.device.id!==id&&own.some(o=>during(o,v)&&meet(o,box(v)))).map(v=>v.device.id))];
 if(others.length)notes.push({code:'overlaps_device',say:'Another device is on screen in the same place.',device_ids:others.slice(0,LISTED)});
 const n=layerCount(d);
 if(n.layers>n.layer_limit||n.video_and_audio>n.video_and_audio_limit)notes.push({code:'render_limit',say:'More layers than one render takes ('+n.layer_limit+', of them '+n.video_and_audio_limit+' video or audio). A shorter render range or fewer layers would fit.'});
 return notes;
}

// ---------------------------------------------------------------- taking away

const same=(a,b)=>JSON.stringify(a??null)===JSON.stringify(b??null);
/** Two clips that were one: the second goes on where the first ends and nothing about them differs. */
function joined(a,b){
 if(a.path!==b.path||(a.rate??1)!==(b.rate??1)||Math.abs(a.startMs+Math.round(a.durationMs*(a.rate??1))-b.startMs)>1||a.join)return null;
 const own=['id','startMs','durationMs','cues','fx','join'];
 if([...new Set([...Object.keys(a),...Object.keys(b)])].some(k=>!own.includes(k)&&!same(a[k],b[k])))return null;
 const later=b.cues.map(q=>({...q,startMs:q.startMs+a.durationMs,endMs:q.endMs+a.durationMs})),cues=a.cues.slice(),last=cues.at(-1),first=later[0];
 // A caption the cut went through is one caption again.
 if(last&&first&&last.endMs===a.durationMs&&first.startMs===a.durationMs&&same(without(last,'startMs','endMs'),without(first,'startMs','endMs')))cues[cues.length-1]={...last,endMs:later.shift().endMs};
 const fx=[...a.fx??[],...(b.fx??[]).map(f=>({...f,at:f.at+a.durationMs}))];
 return {...a,durationMs:a.durationMs+b.durationMs,cues:[...cues,...later],...(fx.length||a.fx?{fx}:{}),...(b.join?{join:b.join}:{})};
}
/** The cut without the device: {next, kind, notes}. */
export function removeDevice(d,id){
 const known=placedDevices(d),kind=known.find(v=>v.device_id===id)?.kind,notes=[];
 if(!kind)refuse('device_id '+id+' is not in this cut'+(known.length?'; there are '+known.slice(0,12).map(v=>v.device_id+' ('+v.kind+')').join(', '):', which has no devices'));
 const own=v=>v.device?.id===id,lanes=new Set((d.overlays??[]).filter(own).map(v=>v.lane)),tracks=d.tracks??[];
 const locked=tracks.find(t=>t.locked&&(lanes.has(t.id)||(t.role==='main'||t.id===1)&&d.clips.some(c=>own(c)||c.fx?.some(own)||c.cues.some(own))));
 if(locked)refuse('track '+locked.id+' is locked');
 let next={...d,...(d.overlays?{overlays:d.overlays.filter(v=>!own(v))}:{}),...(d.markers?{markers:d.markers.filter(m=>!own(m))}:{})};
 // Its tracks go with it when it was the last thing on them.
 for(const t of tracks)if(t.name===TRACK&&!t.customName&&lanes.has(t.id)&&!next.overlays.some(v=>v.lane===t.id))next={...next,tracks:next.tracks.filter(x=>x!==t)};
 const hold=d.markers?.find(own)?.device.was,cuts=new Set();
 for(const c of next.clips)if(own(c)&&c.device.was)for(const x of [c.id,c.device.was.left,c.device.was.right])if(x)cuts.add(x);
 const opening=next.clips.filter(c=>own(c)&&c.device.kind==='cold_open');
 if(opening.length){
  const before=arrangeTimeline(next.clips).total,clips=next.clips.filter(c=>!opening.includes(c)),length=before-arrangeTimeline(clips).total;
  if(!clips.length)refuse('it is the only clip of this cut');
  next={...next,clips};
  // Whatever somebody put over the opening itself stays, and then its track cannot move.
  const busy=new Set((next.overlays??[]).filter(v=>v.at<length).map(v=>v.lane)),moved=shift(next,-length,v=>!busy.has(v.lane));
  next=moved.d;
  const stayed=moved.held+(next.overlays??[]).filter(v=>busy.has(v.lane)&&v.at>=length).length;
  if(stayed)notes.push({code:'layers_not_moved',say:stayed+' layers stayed at their times, because their track is locked or has something over the opening.'});
 }
 next={...next,clips:next.clips.map(c=>{
  if(own(c)&&c.device.was)c={...without(c,'device',...LOOK),...c.device.was.look};
  if(c.fx?.some(own)){const fx=c.fx.filter(f=>!own(f));c=fx.length?{...c,fx}:without(c,'fx')}
  if(c.cues.some(own))c={...c,cues:c.cues.flatMap(q=>!own(q)?[q]:q.device.was?.added?[]:[{...without(q,'device',...STYLE),...q.device.was?.style}])};
  if(hold&&c.quiet?.some(q=>q.from===hold.from&&q.to===hold.to)){const quiet=c.quiet.filter(q=>q.from!==hold.from||q.to!==hold.to);c=quiet.length?{...c,quiet}:without(c,'quiet')}
  return c;
 })};
 if(cuts.size)next={...next,clips:next.clips.reduce((out,c)=>{
  const one=out.length&&cuts.has(c.id)&&cuts.has(out.at(-1).id)&&joined(out.at(-1),c);
  if(one)out[out.length-1]=one;else out.push(c);
  return out;
 },[])};
 return {next,kind,notes};
}

// ---------------------------------------------------------------- following the footage

const TOLD=20;
const outOf=(c,start,m)=>start+Math.round((m-c.startMs)/(c.rate??1));
/** Does the clip show this source moment? slack: rounding of a slow clip, in source ms. */
const shows=(c,m,slack=0)=>{const t=(m-c.startMs)/(c.rate??1),s=slack/(c.rate??1);return t>=-s&&t<c.durationMs+s};
/** The clip that shows an anchor's moment: its own, else one of the same footage that did not show it in `before` (the other part of a split, a joined clip). */
function holder(d,{clip_id,source_ms},path,before){
 const own=d.clips.find(c=>c.id===clip_id&&c.path===path);
 if(own&&shows(own,source_ms))return own;
 return d.clips.find(c=>c!==own&&c.path===path&&c.device?.kind!=='cold_open'&&shows(c,source_ms)&&!before?.clips.some(b=>b.id===c.id&&b.path===path&&shows(b,source_ms)))
  ??(own&&shows(own,source_ms,1)?own:undefined);
}
/** Moved layers that now meet another one on their track go to a free one, and stay above what they were drawn over. */
function settle(d,moved){
 const row=(d,lane)=>(d.tracks??[]).findIndex(t=>t.id===lane),first=d,was=v=>row(first,v.lane);
 for(const i of [...moved].sort((a,b)=>was(first.overlays[b])-was(first.overlays[a]))){
  const v=d.overlays[i],type=typeOf(d,v),others=d.overlays.filter((x,j)=>j!==i&&during(x,v));
  const below=type==='audio'?[]:d.overlays.flatMap((x,j)=>j!==i&&x.device?.id===v.device.id&&during(x,v)&&was(first.overlays[j])>was(first.overlays[i])?[x.lane]:[]);
  const top=below.sort((a,b)=>row(d,a)-row(d,b))[0];
  if(!others.some(x=>x.lane===v.lane)&&(top===undefined||row(d,v.lane)<row(d,top)))continue;
  const free=lane(d,type,v,top);
  d={...free.d,overlays:free.d.overlays.map((x,j)=>j===i?{...x,lane:free.id}:x)};
 }
 return d;
}
/**
 * After clips changed: each device layer goes where the source moment it is anchored to went. Without that moment it is
 * taken out and named. A layer that was given a new time in `after` keeps that time. {next, moved, dropped, held}.
 * placing: the edit moved the layers itself (device, device_remove); only the anchors are brought up to date.
 */
export function carryDevices(before,after,{placing=false,except}={}){
 const out={next:after,moved:[],dropped:[],held:[]};
 if(before.clips===after.clips)return out;
 const starts=d=>{const {starts,total}=arrangeTimeline(d.clips);return {at:new Map(d.clips.map((c,i)=>[c.id,starts[i]])),total}},old=starts(before),now=starts(after);
 const key=v=>JSON.stringify([v.device.id,v.label??'',v.path??'',v.at]),known=new Map();
 for(const v of before.overlays??[])if(v.device){const k=key(v);known.set(k,[...known.get(k)??[],v])}
 const locked=new Set((after.tracks??[]).filter(t=>t.locked).map(t=>t.id)),gone=new Set(),lanes=new Set(),shifted=new Set(),changed=new Map();
 const why=id=>after.clips.some(c=>c.id===id)?'the moment it points at was cut out of the clip':'its clip is no longer in the cut';
 (after.overlays??[]).forEach((v,i)=>{
  if(!v.device)return;
  const anchor=(placing?v:known.get(key(v))?.shift())?.device.anchor,path=before.clips.find(c=>c.id===anchor?.clip_id)?.path;
  const from=path&&holder(before,anchor,path);
  if(!from)return;
  const m=anchor.source_ms,to=holder(after,{clip_id:from.id,source_ms:m},path,before),told={device_id:v.device.id,kind:v.device.kind,clip_id:(to??from).id};
  const drop=reason=>{gone.add(i);lanes.add(v.lane);out.dropped.push({...told,at_ms:v.at,why:reason})};
  const stay=()=>out.held.push({...told,at_ms:v.at,why:'its track is locked'});
  if(!to)return locked.has(v.lane)?stay():drop(why(from.id));
  let next=to.id===v.device.anchor?.clip_id?v:{...v,device:{...v.device,anchor:{clip_id:to.id,source_ms:m}}};
  const at=v.at+outOf(to,now.at.get(to.id),m)-outOf(from,old.at.get(from.id),m);
  if(!placing&&at!==v.at){
   if(locked.has(v.lane))return stay();
   // What would hang over either end of the cut is shortened. Past the end it would make the film longer.
   const cut=Math.max(0,-at),end=Math.max(now.total,v.at+v.duration>old.total?at+v.duration:0),duration=Math.min(at+v.duration,end)-at-cut;
   if(duration<=0)return drop('it would play outside the cut');
   next={...next,at:at+cut,duration,...(cut&&v.path&&!STILL.test(v.path)?{sourceMs:(v.sourceMs??0)+Math.round(cut*(v.rate??1))}:{}),
    ...(cut&&v.keyframes?{keyframes:v.keyframes.map(k=>({...k,ms:k.ms-cut}))}:{})};
   shifted.add(i);
   out.moved.push({...told,from_ms:v.at,to_ms:next.at,...(duration<v.duration?{duration_ms:duration}:{})});
  }
  if(next!==v)changed.set(i,next);
 });
 // A count stays up until the next one.
 const counts=(after.overlays??[]).map((v,i)=>({v,i})).filter(x=>x.v.device?.kind==='counter'&&!gone.has(x.i));
 if(shifted.size)for(const {v,i} of counts){
  const follower=counts.find(x=>x.v.device.id===v.device.id&&x.v.at===v.at+v.duration);
  if(!follower)continue;
  const own=changed.get(i)??v,length=(changed.get(follower.i)??follower.v).at-own.at;
  if(length>0&&length!==own.duration&&!locked.has(v.lane))changed.set(i,{...own,duration:length});
 }
 if(changed.size||gone.size){
  let d={...after,overlays:after.overlays.map((v,i)=>changed.get(i)??v)};
  // Taken out last, so that the numbers above stay right.
  const lost=new Set([...gone].map(i=>d.overlays[i])),empty=d=>d.tracks?.filter(t=>!(t.name===TRACK&&!t.customName&&lanes.has(t.id)&&!d.overlays.some(v=>v.lane===t.id)));
  const movers=[...shifted].map(i=>d.overlays[i]);
  d={...d,overlays:d.overlays.filter(v=>!lost.has(v))};
  d=settle(d,movers.map(v=>d.overlays.indexOf(v)));
  out.next=d.tracks&&lost.size?{...d,tracks:empty(d)}:d;
 }
 // Devices that are part of a clip (a punch-in, a marked word, a bell) go with it.
 const left=new Set([...placedDevices(out.next).map(v=>v.device_id),...out.dropped.map(v=>v.device_id),except]);
 for(const c of before.clips)for(const ref of [c.device,...c.cues.map(q=>q.device),...(c.fx??[]).map(f=>f.device)])if(ref&&!left.has(ref.id)){
  left.add(ref.id);
  out.dropped.push({device_id:ref.id,kind:ref.kind,clip_id:c.id,at_ms:old.at.get(c.id),why:after.clips.some(x=>x.id===c.id)?'it is no longer on its clip':'its clip is no longer in the cut'});
 }
 return out;
}
/** What a reply says about carried devices, over one or more edits in a row. Empty when nothing happened. */
export function carriedReply(list){
 const moved=[],dropped=list.flatMap(r=>r.dropped),held=list.at(-1)?.held??[];
 for(const r of list){
  const open=moved.slice();
  for(const m of r.moved){
   const i=open.findIndex(p=>p.device_id===m.device_id&&p.to_ms===m.from_ms);
   if(i<0){moved.push({...m});continue}
   const [p]=open.splice(i,1);
   Object.assign(p,m,{from_ms:p.from_ms});
  }
 }
 const rows={moved:moved.filter(m=>m.from_ms!==m.to_ms&&!dropped.some(p=>p.device_id===m.device_id&&p.at_ms===m.to_ms)),dropped,held},short=Object.entries(rows).map(([k,v])=>[k,v.filter((x,i)=>v.findIndex(y=>isDeepStrictEqual(x,y))===i)]).filter(([,v])=>v.length);
 return Object.fromEntries(short.flatMap(([k,v])=>[[k,v.slice(0,TOLD)],...(v.length>TOLD?[[k+'_more',v.length-TOLD]]:[])]));
}

// ---------------------------------------------------------------- the arguments of timeline_edit operation=device

export function deviceSchema({source,ms,percent}){
 const object=(properties,required=[],description)=>({type:'object',...(description?{description}:{}),properties,required,additionalProperties:false});
 const spot=object({x:percent,y:percent},['x','y']),part={type:'integer',minimum:5,maximum:100},words=maxLength=>({type:'string',minLength:1,maxLength}),length={type:'integer',minimum:100,maximum:3_600_000};
 return object({kind:{type:'string',enum:deviceKinds},motion:{type:'string',enum:['lift',...cameraKinds],description:'lift for reaction_insert. For punch_in use push, pull, snap, pan or tilt. Omit for an instant crop.'},move_ms:length,from_percent:{...percent,description:'Starting crop position in available space: left/top 0, right/bottom 100.'},at_ms:ms,duration_ms:length,beat:words(48),note:words(120),
  place:{anyOf:[{type:'string',enum:PLACES},spot],description:'Or the middle, in percent of the frame.'},size:{anyOf:[{type:'string',enum:['s','m','l']},{type:'integer',minimum:10,maximum:100}]},
  from:object({clip_id:words(150),start_ms:ms,...source,source_ms:ms,duration_ms:length},['duration_ms'],'Footage to show: a clip of the cut (start_ms clip-relative) or a file (source_ms).'),
  region:object({x:percent,y:percent,w:part,h:part},['x','y','w','h'],'Part of the picture, percent.'),line:words(40),
  rate:{type:'number',minimum:MIN_RATE,maximum:1,description:'replay: speed of the footage; from.duration_ms fills the inset at it.'},
  to:spot,shape:{type:'string',enum:['arrow','ring','box']},angle:{type:'integer',minimum:-180,maximum:180},color:{type:'string',pattern:'#[0-9a-fA-F]{6}'},
  clip_id:words(150),start_ms:ms,text:words(80),sub:words(80),backdrop:{type:'string',enum:['none','dim']},lead_ms:{type:'integer',minimum:0,maximum:60_000},
  items:{type:'array',minItems:1,maxItems:40,items:object({at_ms:ms,text:words(40)},['at_ms','text'])},
  sound:{anyOf:[{type:'string',enum:['bell','pop']},object(source)]}},['kind']);
}
