// The director's devices over MCP. Placing one is ordinary edits saved once; taking it away gives the cut back.
// Nothing is refused because of a sheet, a missing sheet or how many there are already.
import {afterEach,expect,it} from 'vitest';
import {studio} from './test/core-fixture.mjs';
import {CARDS,carryDevices,deviceKinds,middle,placeDevice,placeInset,punch,removeDevice} from './devices.mjs';
import {applyTimeline,arrangeTimeline,checkTimeline,shapeIssue} from './timeline.mjs';
import {makeJob} from './src/manualModel.ts';
import {renderLookProblem} from './render-look.mjs';

const A='local/'+'a'.repeat(64)+'.mp4',B='local/'+'b'.repeat(64)+'.mp4',S='local/'+'c'.repeat(64)+'.mp3';
const open=[];
afterEach(async()=>{for(const s of open.splice(0))await s.done()});
const cue=(text,startMs,endMs,more={})=>({text,startMs,endMs,...more});
const clip=(id,startMs,durationMs,more={})=>({id,name:id,path:A,startMs,durationMs,fit:false,focusX:.5,cues:[],...more});
const cut=(...clips)=>({version:1,heading:'',clips});
const base=()=>cut(clip('c1',0,10_000,{cues:[cue('여기는 창문이다',1000,3000)]}),clip('c2',60_000,10_000,{rate:2,cues:[cue('뭐야 저거',4000,6000)]}),clip('c3',30_000,5000));
const setup=async(timeline=base())=>{const s=await studio({timeline});s.stores.sources={list:()=>[A,B,S],register:()=>false};open.push(s);return s};
const edit=(s,revision,operation,more)=>s.call('timeline_edit',{revision,operation,...more});
const saved=s=>s.stores.edits('timeline').read('p1');
const file=v=>v.contentId;
const place=(d,args)=>{const r=placeDevice(d,args,{file,id:'d-1'});checkTimeline(r.next);return r};
const clean=d=>{const {tracks,overlays,nextTrack,markers,...rest}=d;return {...rest,...(tracks?.length?{tracks}:{}),...(overlays?.length?{overlays}:{}),...(markers?.length?{markers}:{})}};

const EVERY={
 reaction_insert:{at_ms:11_000,from:{clip_id:'c1',start_ms:400,duration_ms:900},motion:'lift',line:'아까는…'},
 replay:{at_ms:12_000,from:{clip_id:'c1',start_ms:1200,duration_ms:4000},region:{x:52,y:18,w:30,h:34},line:'창문에 눈빛 보임'},
 arrow:{at_ms:2000,to:{x:70,y:30}},punch_in:{at_ms:2000,duration_ms:1500,region:{x:50,y:20,w:40,h:40}},notice:{at_ms:12_000,text:'큰 소리 주의'},
 title_card:{text:'문 뒤에 뭐가 있나',sub:'공포 게임',backdrop:'dim'},cold_open:{from:{clip_id:'c2',start_ms:3000,duration_ms:4000},line:'3분 뒤'},emphasis:{at_ms:1500,text:'창문'},
 hold:{at_ms:21_000,duration_ms:2000},counter:{items:[{at_ms:1000,text:'1번째'},{at_ms:5000,text:'2번째'}]},sound_cue:{at_ms:4000,sound:'bell'}};

it('has a card for each kind, with a cap in words',()=>{
 expect(deviceKinds).toEqual(['replay','arrow','punch_in','notice','title_card','cold_open','emphasis','hold','counter','reaction_insert','sound_cue']);
 for(const c of Object.values(CARDS)){expect(Object.keys(c)).toEqual(['line','fits','pitfalls','cap','makes']);for(const v of Object.values(c))expect(typeof v).toBe('string')}
 expect(JSON.stringify(CARDS)).not.toMatch(/must|required|mandatory|not allowed|maximum/i);
});
it('checks a shape the same way everywhere',()=>{
 const ok={kind:'arrow',color:'#ffd448',angle:-45,weight:5};
 expect(shapeIssue(ok)).toBe('');expect(shapeIssue({kind:'box',color:'#000000',weight:0,fill:55})).toBe('');
 for(const bad of [{kind:'star'},{color:'red'},{angle:181},{angle:1.5},{weight:13},{weight:0},{fill:101}])expect(shapeIssue({...ok,...bad})).toMatch(/^shape:/);
 let d=applyTimeline(applyTimeline(base(),{type:'trackAdd',kind:'visual'}),{type:'trackAdd',kind:'text'});
 const add=(more,lane=4)=>applyTimeline(d,{type:'layerAdd',layer:{lane,at:0,duration:1000,shape:ok,...more}});
 expect(add({x:70,y:30,size:40}).overlays[0]).toEqual({sourceMs:0,path:'',lane:4,at:0,duration:1000,x:70,y:30,size:40,opacity:100,shape:ok});
 expect(()=>add({path:A})).toThrow('no source');expect(()=>add({},5)).toThrow('visual track');
 for(const more of [{mask:{shape:'circle'}},{crop:{x:0,y:0,w:50,h:50}},{frame:{width:2,color:'#ffffff'}}])expect(()=>add(more)).toThrow('without a source, mask, crop or frame');
 expect(()=>add({size:9})).toThrow('size 10');
 // It moves like any layer, and reaches the renderer as its own kind.
 d=applyTimeline(add({}),{type:'keyframes',index:0,keys:[{ms:0,x:10,y:10,size:40,opacity:100},{ms:900,x:80,y:60,size:40,opacity:100}]});
 const job=makeJob('p1',d,'none');
 expect(job.look.layers[0]).toMatchObject({kind:'shape',shape:ok,timeline:true});
 expect(renderLookProblem(job)).toBeNull();
 expect(renderLookProblem({...job,look:{...job.look,layers:[{kind:'shape',shape:{...ok,color:'red'}}]}})).toBe('look.layers.shape');
});
it('finds places inside the margins and keeps a label beside its inset',()=>{
 expect(middle('top_left',20,10)).toEqual({x:14,y:10});expect(middle('bottom_right',20,10)).toEqual({x:86,y:74});expect(middle({x:99,y:1},20,10)).toEqual({x:90,y:5});
 // 38% box, crop 30x34 -> picture 33.5 x 38; its right edge sits at the 4% margin.
 const {inset,label}=placeInset({place:'top_right',size:'m',region:{x:52,y:18,w:30,h:34},line:'창문에 눈빛 보임'});
 const left=(100-inset.size)*inset.x/100+(inset.size-38*30/34)/2,top=(100-inset.size)*inset.y/100;
 expect(inset.size).toBe(38);expect(left+38*30/34).toBeCloseTo(96,0);expect(top).toBeCloseTo(5,0);
 expect(label.size).toBeGreaterThanOrEqual(18);expect(label.size).toBeLessThanOrEqual(26);
 expect(label.y).toBeGreaterThan(top+38);expect(label.y).toBeLessThan(top+38+7);
 expect(Math.abs(label.x-(left+38*15/34))).toBeLessThan(1.5);
 const low=placeInset({place:'bottom_left',size:'m',line:'라벨'});
 expect(low.label.y).toBeLessThan(80);
 expect(placeInset({place:{x:50,y:90},size:'s',line:'라벨'}).label.y).toBeLessThan(75);
 expect(placeInset({size:100}).inset).toEqual({x:50,y:50,size:100});
});
it('works out zoom and pan so that the region fills the frame',()=>{
 const seen=r=>{const {zoom,pan}=punch(r);return {zoom,x:(1-1/zoom)*pan.x*100,y:(1-1/zoom)*pan.y*100,side:100/zoom}};
 for(const r of [{x:50,y:20,w:40,h:40},{x:0,y:0,w:50,h:50},{x:60,y:70,w:30,h:20},{x:10,y:40,w:20,h:50},{x:90,y:90,w:5,h:5}]){
  const s=seen(r);
  for(const [at,from,length] of [[s.x,r.x,r.w],[s.y,r.y,r.h]]){expect(at).toBeLessThanOrEqual(from+.05);expect(at+s.side).toBeGreaterThanOrEqual(from+length-.05)}
 }
 expect(punch({x:50,y:20,w:40,h:40})).toEqual({zoom:2.5,pan:{x:.8333,y:.3333}});
 expect(punch({x:0,y:0,w:5,h:5}).zoom).toBe(4);
});

it('places a replay in one revision, takes it away in one and restores',async()=>{
 const s=await setup(),before=(await saved(s)).data;
 const r=await edit(s,1,'device',{device:{kind:'replay',beat:'b3',...EVERY.replay}});
 expect(r,r.reason).toMatchObject({status:'saved',revision:2,revisionBefore:1,kind:'replay',device_id:expect.stringMatching(/^d-/),card:{kind:'replay',cap:CARDS.replay.cap},in_cut:1,notes:[],
  layer_count:{layers:2,layer_limit:40,video_and_audio:1,video_and_audio_limit:12}});
 const {data}=await saved(s),[inset,label]=data.overlays;
 expect(inset).toMatchObject({path:A,at:12_000,duration:4000,sourceMs:1200,sourceAudio:false,crop:{x:52,y:18,w:30,h:34},frame:{width:3,color:'#ffffff'},
  device:{id:r.device_id,kind:'replay',beat:'b3',anchor:{clip_id:'c2',source_ms:64_000}}});
 expect(label).toMatchObject({label:'창문에 눈빛 보임',at:12_000,duration:4000,typography:{plate:true},device:{id:r.device_id}});
 expect(data.tracks.map(t=>[t.type,t.name])).toEqual([['text','Direction'],['visual','Direction']]);
 expect(JSON.stringify(r)).not.toContain(A);
 // The reading client sees it, sends the cut back unchanged, and a second one uses the same tracks.
 expect((await s.call('timeline_read')).timeline?.devices??(await s.call('timeline_read')).devices).toMatchObject([{device_id:r.device_id,kind:'replay',out_ms:12_000,ms:4000,beat:'b3'}]);
 const again=await edit(s,2,'device',{device:{kind:'replay',...EVERY.replay,at_ms:18_000}});
 expect(again,again.reason).toMatchObject({status:'saved',revision:3,in_cut:2});
 expect((await saved(s)).data.tracks).toHaveLength(2);
 const full=await s.call('timeline_read',{detail:'full'});
 expect(await s.call('timeline_import',{revision:3,timeline:full})).toMatchObject({status:'saved',revision:4});
 expect((await saved(s)).data.overlays[0].device).toEqual(inset.device);
 expect(await edit(s,4,'device_remove',{device_id:again.device_id})).toMatchObject({status:'saved',revision:5,kind:'replay',in_cut:1});
 expect(await edit(s,5,'device_remove',{device_id:r.device_id})).toMatchObject({status:'saved',revision:6,in_cut:0});
 expect(clean((await saved(s)).data)).toEqual(before);
 expect(await edit(s,6,'device_remove',{device_id:r.device_id})).toMatchObject({status:'invalid',reason:expect.stringContaining('no devices')});
 expect(await s.call('timeline_restore',{revision:2})).toMatchObject({status:'saved',revision:7});
 expect((await saved(s)).data.overlays).toHaveLength(2);
});
it('replay rate: the stretch fills the inset at that speed in one revision; without it nothing is different',async()=>{
 const s=await setup(),from={clip_id:'c1',start_ms:1200,duration_ms:600},device={kind:'replay',at_ms:12_000,from,region:EVERY.replay.region,line:'눈빛',rate:.25};
 const dry=await edit(s,1,'device',{dry_run:true,device});
 expect(dry,dry.reason).toMatchObject({status:'valid',dry_run:true,layers:[{at:12_000,duration:2400,rate:.25,sourceMs:1200},{label:'눈빛',duration:2400}],card:{pitfalls:expect.stringMatching(/a dot.*rate to slow it/)}});
 expect(await edit(s,1,'device',{device})).toMatchObject({status:'saved',revision:2});
 const {data}=await saved(s);
 expect(data.overlays[0]).toMatchObject({duration:2400,rate:.25,sourceMs:1200,sourceAudio:false});
 // The renderer and the player read the same field that layer_speed writes.
 const job=makeJob('p1',data,'none');
 expect(job.look.layers.find(v=>v.path===A)).toMatchObject({rate:.25,duration:2400});expect(renderLookProblem(job)).toBeNull();
 // c2 runs at double speed: 600 ms of it are 1200 ms of footage, and a file is taken as it is.
 const layer=more=>place(base(),{...device,...more}).next.overlays[0];
 expect(layer({from:{...from,clip_id:'c2'},rate:.5})).toMatchObject({rate:.5,duration:2400,sourceMs:62_400});
 expect(layer({from:{contentId:B,source_ms:5000,duration_ms:900},rate:.5})).toMatchObject({rate:.5,duration:1800,sourceMs:5000});
 expect(layer({duration_ms:1000})).toMatchObject({rate:.25,duration:1000});
 expect(layer({rate:1})).not.toHaveProperty('rate');
 expect(layer({rate:undefined})).toEqual(expect.not.objectContaining({rate:expect.anything()}));expect(layer({rate:undefined}).duration).toBe(600);
 expect(layer({from:{...from,clip_id:'c2'},rate:undefined})).toMatchObject({rate:2,duration:600});
 expect(layer({from:{contentId:'uploads/a.png',duration_ms:900}})).toMatchObject({duration:900});
 const late=place(base(),{...device,at_ms:24_000});
 expect(late.next.overlays[0].duration).toBe(1000);expect(late.notes.map(n=>n.code)).toEqual(['ends_with_cut']);
 for(const [rate,why] of [[.2,'too small'],[1.5,'too large']])expect((await edit(s,2,'device',{device:{...device,rate}})).reason).toContain(why);
});
it('says once that captions and an enlarged picture have come together, and saves all the same',async()=>{
 const s=await setup(),note=r=>(r.notes??[]).filter(n=>n.code==='captions_in_zoom');
 const r=await edit(s,1,'zoom',{clip_ids:['c1','c2','c3'],zoom:1.6});
 expect(r).toMatchObject({status:'saved',revision:2,notes:[{code:'captions_in_zoom',count:2,captions:[{clip_id:'c1',cue_index:0},{clip_id:'c2',cue_index:0}]}]});
 // Going on with the same captions says nothing more: grade, less zoom, other words, a place of its own.
 expect(await edit(s,2,'grade',{clip_id:'c1',grade:'warm'})).not.toHaveProperty('notes');
 expect(await edit(s,3,'zoom',{clip_id:'c1',zoom:1.4})).not.toHaveProperty('notes');
 expect(await edit(s,4,'caption',{clip_id:'c1',cue_index:0,text:'여기가 창문이다'})).not.toHaveProperty('notes');
 expect(await edit(s,5,'caption_direct',{lines:[{clip_id:'c1',cue_index:0,point:{x:.75,y:.4}}]})).not.toHaveProperty('notes');
 const line={clip_id:'c3',text:'새 자막',start_ms:0,end_ms:1500};
 expect(note(await edit(s,6,'caption_direct',{dry_run:true,lines:[line]}))).toHaveLength(1);
 expect(await edit(s,6,'caption_direct',{lines:[{...line,point:{x:.2,y:.4}}]})).toMatchObject({status:'saved',revision:7});
 const more=await edit(s,7,'caption_direct',{lines:[{...line,start_ms:2000,end_ms:3500,text:'또 하나'}]});
 expect(more.status).toBe('saved');expect(note(more)).toMatchObject([{count:1,captions:[{clip_id:'c3',cue_index:1}]}]);
 expect(note(await edit(s,8,'subtitles',{clip_id:'c1',subtitles:'1\n00:00:05,000 --> 00:00:07,000\n저기 봐\n'}))).toHaveLength(1);
 // Nothing was moved, and a picture shown whole is not enlarged.
 expect((await saved(s)).data.clips[1].cues).toEqual(base().clips[1].cues);
 const whole=await setup(cut(clip('c1',0,5000,{fit:true,cues:[cue('안녕',0,1000)]})));
 expect(await edit(whole,1,'zoom',{clip_id:'c1',zoom:2})).not.toHaveProperty('notes');
});
it('a caption pass, a plan and an import carry the same note',async()=>{
 const s=await setup(cut(clip('c1',0,10_000,{zoom:1.5}),clip('c2',20_000,5000,{cues:[cue('뭐야',0,1500)]})));
 const pass=await edit(s,1,'caption_pass',{heard:[{clip_id:'c1',from_ms:0,to_ms:10_000,words:[{start_ms:1000,end_ms:1600,text:' 저기',confidence:.95}],speech:[{start_ms:1000,end_ms:1600}]}]});
 expect(pass,pass.reason).toMatchObject({status:'saved',notes:[{code:'captions_in_zoom',count:1}]});
 const edit_plan={revision:2,steps:[{id:'a',operation:'zoom',clip_id:'c2',zoom:1.3}]};
 const plan=await s.call('timeline_read',{edit_plan});
 expect(plan,plan.reason).toMatchObject({status:'planned',notes:[{count:1,captions:[{clip_id:'c2',cue_index:0}]}]});
 expect(await edit(s,2,'workflow',{edit_plan,plan_id:plan.plan_id})).toMatchObject({status:'saved',revision:3,notes:[{count:1}]});
 const timeline=await s.call('timeline_read',{detail:'full'});
 expect(await s.call('timeline_import',{revision:3,timeline})).not.toHaveProperty('notes');
 timeline.clips[0].zoom=2;
 expect(await s.call('timeline_import',{revision:4,timeline})).toMatchObject({status:'saved',notes:[{code:'captions_in_zoom',count:1}]});
});
it('saves every kind as one revision, and removing it gives the cut back',async()=>{
 for(const kind of deviceKinds){
  const s=await setup(),before=(await saved(s)).data;
  const r=await edit(s,1,'device',{device:{kind,...EVERY[kind]}});
  expect(r,kind+' '+r.reason).toMatchObject({status:'saved',revision:2,kind,in_cut:1});
  expect(renderLookProblem(makeJob('p1',(await saved(s)).data,'none')),kind).toBeNull();
  const gone=await edit(s,2,'device_remove',{device_id:r.device_id});
  expect(gone,kind+' '+gone.reason).toMatchObject({status:'saved',revision:3});
  expect(clean((await saved(s)).data),kind).toEqual(before);
 }
});
it('keeps silent about caps: any number goes in, with two facts beside each other',async()=>{
 const s=await setup();
 for(let i=0;i<9;i++)expect(await edit(s,i+1,'device',{device:{kind:'arrow',at_ms:i*2000,to:{x:20,y:20}}})).toMatchObject({status:'saved',in_cut:i+1,card:{cap:'about 6 in a ten-minute video'}});
 expect((await saved(s)).data.overlays).toHaveLength(9);
});

it('arrow: points at the spot from the middle of the frame, at most to the end of the cut',()=>{
 const v=place(base(),{kind:'arrow',at_ms:24_000,duration_ms:5000,to:{x:20,y:80},shape:'arrow',size:'l'}).next.overlays[0];
 expect(v).toMatchObject({x:20,y:80,size:52,at:24_000,duration:1000,shape:{kind:'arrow',angle:135}});
 expect(place(base(),{kind:'arrow',at_ms:0,to:{x:80,y:20},shape:'ring',color:'#ff0000',size:20}).next.overlays[0]).toMatchObject({size:20,duration:1500,shape:{kind:'ring',color:'#ff0000'}});
 expect(()=>place(base(),{kind:'arrow',at_ms:25_000,to:{x:1,y:1}})).toThrow('past the end');
 expect(()=>place(base(),{kind:'arrow',at_ms:0})).toThrow('arrow needs to');
});
it('punch_in: cuts out the stretch, and removal makes one clip of it again unless somebody changed a part',()=>{
 const {next,clips,notes}=place(base(),{kind:'punch_in',at_ms:2000,duration_ms:1500,region:{x:50,y:20,w:40,h:40}});
 expect(next.clips.map(c=>c.durationMs)).toEqual([2000,1500,6500,10_000,5000]);
 expect(next.clips[1]).toMatchObject({startMs:2000,zoom:2.5,pan:{x:.8333,y:.3333},fit:false,device:{kind:'punch_in',was:{look:{focusX:.5,fit:false},left:'c1',right:next.clips[2].id}}});
 expect(clips).toMatchObject([{out_ms:2000,ms:1500,zoom:2.5}]);
 // The caption runs through the cut at 2000, so it is up during the punch-in.
 expect(notes.map(n=>n.code)).toEqual(['soft_picture','captions_in_punch_in']);
 expect(arrangeTimeline(next.clips).total).toBe(25_000);
 const trimmed={...next,clips:next.clips.map((c,i)=>i===2?{...c,startMs:c.startMs+500,durationMs:6000}:c)};
 expect(removeDevice(trimmed,'d-1').next.clips.map(c=>[c.durationMs,c.zoom])).toEqual([[3500,undefined],[6000,undefined],[10_000,undefined],[5000,undefined]]);
 // A clip that had its own zoom gets that back; at the edge of a clip nothing is cut there.
 const own=base();Object.assign(own.clips[2],{zoom:1.3,pan:{x:.2,y:.4},fit:true});
 const whole=place(own,{kind:'punch_in',clip_id:'c3',start_ms:50,duration_ms:4900,region:{x:0,y:0,w:80,h:80}});
 expect(whole.next.clips).toHaveLength(3);expect(whole.next.clips[2]).toMatchObject({zoom:1.25,fit:false});
 expect(removeDevice(whole.next,'d-1').next.clips).toEqual(own.clips);
 expect(place(base(),{kind:'punch_in',at_ms:9000,region:{x:0,y:0,w:60,h:60}}).notes.map(n=>n.code)).toContain('ends_with_clip');
 expect(()=>place(base(),{kind:'punch_in',at_ms:0,region:{x:0,y:0,w:100,h:100}})).toThrow('whole picture');
});
it('notice ends at the moment, title_card dims under its words, counter keeps one corner',()=>{
 expect(place(base(),{kind:'notice',at_ms:12_000,text:'주의'}).next.overlays[0]).toMatchObject({at:9000,duration:3000,label:'주의',typography:{plate:true}});
 expect(place(base(),{kind:'notice',at_ms:1000,text:'주의',lead_ms:5000}).next.overlays[0]).toMatchObject({at:0,duration:1000});
 const {next}=place(base(),{kind:'title_card',text:'제목',sub:'부제',backdrop:'dim',duration_ms:2000}),[dim,title,sub]=next.overlays;
 expect(dim).toMatchObject({size:100,shape:{kind:'box',weight:0,fill:55}});expect(title.y).toBeLessThan(sub.y);expect(sub.size).toBe(32);
 // Two texts at once need two tracks, both drawn over the dimmed picture.
 const order=next.tracks.map(t=>t.id);
 for(const v of [title,sub])expect(order.indexOf(v.lane)).toBeLessThan(order.indexOf(dim.lane));
 const c=place(base(),{kind:'counter',items:[{at_ms:5000,text:'둘'},{at_ms:1000,text:'하나째'}],duration_ms:1000}).next.overlays;
 expect(c.map(v=>[v.label,v.at,v.duration])).toEqual([['하나째',1000,4000],['둘',5000,1000]]);
 expect(new Set(c.map(v=>[v.lane,v.x,v.y,v.size].join())).size).toBe(1);
});
it('cold_open: copies the moment to the front and moves the layers with their picture',async()=>{
 const d=place(base(),EVERY.arrow.at_ms?{kind:'arrow',...EVERY.arrow}:{}).next;
 d.markers=[{id:'m',at:12_000,label:'x',color:0}];
 const s=await setup(d);
 const r=await edit(s,1,'device',{device:{kind:'cold_open',...EVERY.cold_open}});
 expect(r,r.reason).toMatchObject({status:'saved',notes:[{code:'layers_moved'}]});
 const {data}=await saved(s);
 expect(data.clips[0]).toMatchObject({path:A,startMs:66_000,durationMs:4000,rate:2,cues:[{text:'뭐야 저거',startMs:1000,endMs:3000}],device:{kind:'cold_open'}});
 expect(data.overlays[0].at).toBe(6000);expect(data.markers[0].at).toBe(16_000);
 expect(data.overlays[1]).toMatchObject({label:'3분 뒤',at:0,duration:4000});
 await edit(s,2,'device_remove',{device_id:r.device_id});
 expect(clean((await saved(s)).data)).toEqual(clean(d));
});
it('emphasis: one word, the whole line, or a new caption',()=>{
 const word=place(base(),{kind:'emphasis',at_ms:1500,text:'창문'}).next.clips[0].cues[0];
 expect(word).toMatchObject({text:'여기는 창문이다',typography:{marks:{runs:[{from:4,to:6,ink:'#ffd448',scale:130}]}},device:{was:{style:{}}}});
 expect(place(base(),{kind:'emphasis',at_ms:1500}).next.clips[0].cues[0]).toMatchObject({direction:{look:'emphasis',placement:'middle'}});
 const added=place(base(),{kind:'emphasis',at_ms:500,text:'잠깐'}).next.clips[0].cues;
 expect(added.map(q=>[q.text,q.startMs,q.endMs])).toEqual([['잠깐',500,1000],['여기는 창문이다',1000,3000]]);
 expect(()=>place(base(),{kind:'emphasis',at_ms:1500,text:'없는 말'})).toThrow('not in the caption');
 expect(()=>place(base(),{kind:'emphasis',at_ms:500})).toThrow('pass text');
});
it('hold marks source time and says when a caption is still up; sound_cue rings on the clip or takes a file',()=>{
 const {next,notes,markers}=place(base(),{kind:'hold',at_ms:13_000,duration_ms:2000,note:'표정'});
 expect(next.clips[1].quiet).toEqual([{from:66_000,to:70_000,note:'표정'}]);
 expect(markers).toEqual([{marker_id:'d-1',at_ms:13_000,ms:2000}]);
 expect(notes).toMatchObject([{code:'captions_in_hold',count:1}]);
 expect(place(base(),{kind:'sound_cue',at_ms:11_000,sound:'pop'}).next.clips[1].fx).toMatchObject([{kind:'pop',at:1000,duration:350}]);
 const audio=place(base(),{kind:'sound_cue',at_ms:1000,sound:{contentId:S},duration_ms:700}).next;
 expect(audio.overlays[0]).toMatchObject({path:S,at:1000,duration:700,gain:100});expect(audio.tracks.at(-1).type).toBe('audio');
});
it('dry run shows the card, the layers and the notes and saves nothing',async()=>{
 const s=await setup();
 const r=await edit(s,1,'device',{dry_run:true,device:{kind:'replay',...EVERY.replay,at_ms:1000,place:{x:50,y:75}}});
 expect(r).toMatchObject({status:'valid',dry_run:true,revision:1,card:{kind:'replay',fits:expect.any(String),pitfalls:expect.any(String)},notes:[{code:'captions_under_device',count:1,captions:[{clip_id:'c1',cue_index:0,out_ms:1000}]}]});
 expect(r.layers).toHaveLength(2);expect(r).not.toHaveProperty('device_id');
 expect((await saved(s)).revision).toBe(1);
});
it('says when two devices meet and when a render could not take the layers, and saves all the same',async()=>{
 const s=await setup();
 const first=await edit(s,1,'device',{device:{kind:'replay',...EVERY.replay}});
 const second=await edit(s,2,'device',{device:{kind:'counter',items:[{at_ms:12_500,text:'1번'}],place:'top_right'}});
 expect(second).toMatchObject({status:'saved',notes:[{code:'overlaps_device',device_ids:[first.device_id]}]});
 let r;
 for(let i=0;i<12;i++)r=await edit(s,3+i,'device',{device:{kind:'replay',from:{contentId:B,source_ms:0,duration_ms:500},at_ms:i*600,place:'top_left',size:'s'}});
 expect(r).toMatchObject({status:'saved',layer_count:{video_and_audio:13},notes:expect.arrayContaining([expect.objectContaining({code:'render_limit'})])});
});
it('refuses only what cannot be made, with the reason',async()=>{
 const s=await setup(),why=async device=>(await edit(s,1,'device',{device})).reason;
 expect(await why({kind:'replay',at_ms:0})).toBe('replay needs from');
 expect(await why({kind:'replay',at_ms:0,from:{duration_ms:1000}})).toBe('from needs mediaId or contentId');
 expect(await why({kind:'replay',at_ms:0,from:{clip_id:'zz',duration_ms:1000}})).toMatch(/clip_id zz/);
 expect(await why({kind:'arrow',at_ms:0,to:{x:101,y:0}})).toMatch(/device.to.x is too large/);
 expect(await why({kind:'arrow',at_ms:0,to:{x:1,y:0},place:'middle'})).toMatch(/device.place must be one of/);
 expect(await why({kind:'arrow',at_ms:0,to:{x:1,y:0},place:{x:200,y:0}})).toMatch(/device.place.x is too large/);
 expect(await why({kind:'arrow',at_ms:0,to:{x:1,y:0},size:true})).toMatch(/device.size must be/);
 expect(await why({kind:'punch_in',at_ms:0,region:{x:80,y:0,w:30,h:30}})).toMatch(/x\+w/);
 expect(await why({kind:'spin'})).toMatch(/device.kind must be one of/);
 expect((await saved(s)).revision).toBe(1);
});
it('stands beside the sheet: placed, planned and not placed, counted, with the cards it names',async()=>{
 const s=await setup(),beat=(id,start_ms,devices)=>({id,state:'observed',situation:id,source:{source_id:A,start_ms,end_ms:start_ms+2000,evidence:'watched'},devices});
 const design={starting_point:'footage',beats:[beat('b1',1000,[{kind:'arrow'},{kind:'arrow'},{kind:'replay'}]),{id:'card',state:'planned',situation:'제목',devices:[{kind:'title_card'}]}]};
 await s.call('design_save',{revision:0,design});
 await edit(s,1,'device',{device:{kind:'arrow',beat:'b1',at_ms:1000,to:{x:20,y:20}}});
 await edit(s,2,'device',{device:{kind:'notice',at_ms:9000,text:'주의'}});
 const r=await s.call('design_read');
 expect(r.link[0]).toMatchObject({beat:'b1',devices_placed:[{device_id:expect.any(String),kind:'arrow',out_ms:1000}],planned_not_placed:['arrow','replay']});
 expect(r.without_footage).toEqual([{beat:'card',planned_not_placed:['title_card']}]);
 expect(r.not_in_cut).toEqual([]);
 expect(r.devices).toEqual(deviceKinds.map(id=>({id,line:CARDS[id].line})));
 expect(r.devices_in_cut).toEqual({arrow:{in_cut:1,card_suggests:CARDS.arrow.cap},notice:{in_cut:1,card_suggests:CARDS.notice.cap}});
 expect(r.cards.map(c=>c.kind)).toEqual(['replay','arrow','title_card']);
});

// ---------------------------------------------------------------- following the footage

const arrow=(at_ms,more={})=>({device:{kind:'arrow',at_ms,to:{x:70,y:30},...more}});
const step=(d,op)=>{const r=carryDevices(d,applyTimeline(d,op));checkTimeline(r.next);return r};
const meets=d=>d.overlays.some((v,i)=>d.overlays.some((x,j)=>j>i&&x.lane===v.lane&&x.at<v.at+v.duration&&v.at<x.at+x.duration));
const over=(d,a,b)=>{const row=v=>d.tracks.findIndex(t=>t.id===v.lane);return row(a)<row(b)};

it('a device layer follows its clip through trims, speed and moves; a layer placed by hand stays',async()=>{
 const s=await setup(),{device_id}=await edit(s,1,'device',arrow(12_000)),from=(at,to,clip_id='c2')=>[{device_id,kind:'arrow',clip_id,from_ms:at,to_ms:to}];
 await edit(s,2,'track_add',{track_type:'text'});
 const lane=(await saved(s)).data.nextTrack-1;
 await edit(s,3,'layer_add',{layer:{lane,at:12_000,duration:1000,label:'손으로'}});
 const at=async()=>(await saved(s)).data.overlays.map(v=>v.at);
 const r=await edit(s,4,'clip_trim',{clip_id:'c1',duration_ms:6000});
 expect(r,r.reason).toMatchObject({status:'saved',moved:from(12_000,8000)});expect(r).not.toHaveProperty('dropped');
 expect(await at()).toEqual([8000,12_000]);
 // Its moment is source 64 000: 2000 ms into the clip at rate 2, 4000 ms at rate 1.
 expect(await edit(s,5,'speed',{clip_id:'c2',rate:1})).toMatchObject({status:'saved',moved:from(8000,10_000)});
 expect(await edit(s,6,'clip_move',{clip_id:'c2',index:0})).toMatchObject({status:'saved',moved:from(10_000,4000)});
 expect(await edit(s,7,'clip_trim',{clip_id:'c2',start_ms:61_000,duration_ms:9000})).toMatchObject({status:'saved',moved:from(4000,3000)});
 expect(await at()).toEqual([3000,12_000]);
 // What does not touch the place of its footage says nothing.
 const quiet=await edit(s,8,'zoom',{clip_id:'c2',zoom:1.2});
 for(const k of ['moved','dropped','held'])expect(quiet).not.toHaveProperty(k);
});
it('a device whose moment or clip is gone is taken out and named, with its empty track',async()=>{
 for(const [operation,more,why] of [['clip_trim',{clip_id:'c2',start_ms:66_000,duration_ms:5000},/cut out of the clip/],['clip_remove',{clip_id:'c2'},/no longer in the cut/]]){
  const s=await setup(),{device_id}=await edit(s,1,'device',{device:{kind:'replay',...EVERY.replay}});
  const r=await edit(s,2,operation,more);
  expect(r,r.reason).toMatchObject({status:'saved',dropped:[{device_id,kind:'replay',clip_id:'c2',at_ms:12_000,why:expect.stringMatching(why)}]});
  expect(r.dropped).toHaveLength(1);expect(r).not.toHaveProperty('moved');
  const {data}=await saved(s);
  expect(data.overlays).toEqual([]);expect(data.tracks).toEqual([]);
 }
 // A punch-in is the clip itself.
 const s=await setup(),{device_id,clips}=await edit(s,1,'device',{device:{kind:'punch_in',...EVERY.punch_in}});
 expect(await edit(s,2,'clip_remove',{clip_id:clips[0].clip_id})).toMatchObject({status:'saved',dropped:[{device_id,kind:'punch_in',clip_id:clips[0].clip_id}]});
});
it('stays with its footage when the clip is split, also by a punch-in, and when it is joined again',()=>{
 const d=place(base(),{kind:'arrow',...EVERY.arrow,at_ms:5000}).next;
 const split=step(d,{type:'clipSplit',clipId:'c1',at:3000,newId:'tail'});
 expect(split).toMatchObject({moved:[],dropped:[]});
 expect(split.next.overlays[0]).toMatchObject({at:5000,device:{anchor:{clip_id:'tail',source_ms:5000}}});
 expect(step(split.next,{type:'clipRemove',clipId:'c1'})).toMatchObject({moved:[{clip_id:'tail',from_ms:5000,to_ms:2000}],dropped:[]});
 const punched=placeDevice(split.next,{kind:'punch_in',at_ms:4000,duration_ms:2000,region:{x:0,y:0,w:50,h:50}},{file,id:'d-2'}).next;
 const inside=carryDevices(split.next,punched,{placing:true}).next,mid=inside.clips.find(c=>c.device);
 expect(inside.overlays[0]).toMatchObject({at:5000,device:{anchor:{clip_id:mid.id}}});
 const back=carryDevices(inside,removeDevice(inside,'d-2').next,{placing:true,except:'d-2'});
 expect(back).toMatchObject({moved:[],dropped:[],next:{overlays:[{at:5000,device:{anchor:{clip_id:'tail'}}}]}});
});
it('a notice still ends at its moment and is shortened at the start of the cut',()=>{
 const d=place(base(),{kind:'notice',at_ms:12_000,text:'주의'}).next;
 const front=step(d,{type:'clipMove',clipId:'c2',index:0});
 expect(front.next.overlays[0]).toMatchObject({at:0,duration:2000});
 expect(front.moved).toMatchObject([{from_ms:9000,to_ms:0,duration_ms:2000}]);
 // A layer near the end does not make the film longer.
 const last=place(base(),{kind:'arrow',at_ms:10_500,duration_ms:4000,to:{x:1,y:1}}).next;
 const cutShort=step(step(last,{type:'clipRemove',clipId:'c3'}).next,{type:'clipTrim',clipId:'c2',durationMs:2000});
 expect(cutShort.next.overlays[0]).toMatchObject({at:10_500,duration:4000});
 const moved=step(last,{type:'clipMove',clipId:'c2',index:2}).next;
 expect(step(moved,{type:'clipRemove',clipId:'c1'}).next.overlays[0]).toMatchObject({at:5500});
});
it('each count follows its own clip and stays up until the next',()=>{
 const d=place(base(),{kind:'counter',items:[{at_ms:1000,text:'1'},{at_ms:12_000,text:'2'},{at_ms:21_000,text:'3'}],duration_ms:1000}).next;
 expect(d.overlays.map(v=>v.device.anchor)).toEqual([{clip_id:'c1',source_ms:1000},{clip_id:'c2',source_ms:64_000},{clip_id:'c3',source_ms:31_000}]);
 expect(step(d,{type:'clipTrim',clipId:'c1',durationMs:6000}).next.overlays.map(v=>[v.at,v.duration])).toEqual([[1000,7000],[8000,9000],[17_000,1000]]);
 const less=step(d,{type:'clipRemove',clipId:'c2'});
 expect(less.dropped).toHaveLength(1);expect(less.next.overlays.map(v=>[v.label,v.at])).toEqual([['1',1000],['3',11_000]]);
});
it('layers that meet after an edit get a track each, a label stays over its inset, and a locked track is left alone',()=>{
 let d=place(base(),{kind:'replay',...EVERY.replay}).next;
 d=placeDevice(d,{kind:'replay',...EVERY.replay,at_ms:2000},{file,id:'d-2'}).next;
 // c2 now begins at 2000 less than before in front of c1, so both replays run at the same time.
 const {next,moved}=step(d,{type:'clipMove',clipId:'c2',index:0}),pair=id=>next.overlays.filter(v=>v.device.id===id);
 expect(moved.length).toBeGreaterThan(0);expect(meets(next)).toBe(false);
 const trimmed=step(d,{type:'clipTrim',clipId:'c1',durationMs:2500}).next;
 expect(meets(trimmed)).toBe(false);
 for(const t of [next,trimmed])for(const id of ['d-1','d-2']){const [inset,label]=t.overlays.filter(v=>v.device.id===id);expect(over(t,label,inset)).toBe(true)}
 expect(pair('d-1')).toHaveLength(2);
 const fixed={...d,tracks:d.tracks.map(t=>({...t,locked:true}))},r=step(fixed,{type:'clipTrim',clipId:'c1',durationMs:6000});
 expect(r.next.overlays).toEqual(fixed.overlays);expect(r.held.map(v=>v.device_id)).toEqual(['d-1','d-1']);
});
it('an import that kept the clip ids takes the devices along, and keeps a time that was given anew',async()=>{
 const s=await setup(),{device_id}=await edit(s,1,'device',arrow(12_000)),full=await s.call('timeline_read',{detail:'full'});
 const shorter={...full,clips:full.clips.map(c=>c.id==='c1'?{...c,durationMs:7000}:c)};
 const checked=await s.call('timeline_import',{revision:2,timeline:shorter,dry_run:true});
 expect(checked,checked.reason).toMatchObject({status:'valid',moved:[{device_id,clip_id:'c2',from_ms:12_000,to_ms:9000}]});
 expect(await s.call('timeline_import',{revision:2,validated:checked.validated})).toMatchObject({status:'saved',moved:[{device_id,from_ms:12_000,to_ms:9000}]});
 expect((await saved(s)).data.overlays[0].at).toBe(9000);
 const now=await s.call('timeline_read',{detail:'full'}),own={...now,clips:now.clips.map(c=>c.id==='c1'?{...c,durationMs:5000}:c),overlays:now.overlays.map(v=>({...v,at:7500}))};
 expect(await s.call('timeline_import',{revision:3,timeline:own})).not.toHaveProperty('moved');
 expect((await saved(s)).data.overlays[0].at).toBe(7500);
 const last=await s.call('timeline_read',{detail:'full'});
 expect(await s.call('timeline_import',{revision:4,timeline:{...last,clips:last.clips.filter(c=>c.id!=='c2')}})).toMatchObject({status:'saved',dropped:[{device_id,clip_id:'c2'}]});
 expect((await saved(s)).data.overlays).toEqual([]);
});
it('a plan of several steps tells the way of a device once, and may be limited to the scene in front of it',async()=>{
 const s=await setup(),{device_id}=await edit(s,1,'device',arrow(12_000));
 const edit_plan={revision:2,only_clips:['c1'],steps:[{id:'a',operation:'clip_trim',clip_id:'c1',duration_ms:8000},{id:'b',after:['a'],operation:'clip_trim',clip_id:'c1',duration_ms:6000}]};
 const plan=await s.call('timeline_read',{edit_plan}),moved=[{device_id,kind:'arrow',clip_id:'c2',from_ms:12_000,to_ms:8000}];
 expect(plan,plan.reason).toMatchObject({status:'planned',moved});
 expect(await edit(s,2,'workflow',{edit_plan,plan_id:plan.plan_id})).toMatchObject({status:'saved',moved});
 expect((await saved(s)).data.overlays[0].at).toBe(8000);
});

it('flags caption timing for review without assuming speech or extending the pop to the block end',()=>{
 const sound=(at_ms,sound)=>place(base(),{kind:'sound_cue',at_ms,sound}).notes;
 expect(sound(895,'pop')).toEqual([]);
 expect(sound(896,'pop')).toMatchObject([{code:'captions_at_sound',captions:[{clip_id:'c1',cue_index:0}]}]);
 expect(sound(800,'bell')).toMatchObject([{code:'captions_at_sound'}]);
 expect(sound(3000,'bell')).toEqual([]);
 expect(sound(13500,{contentId:S})).toMatchObject([{code:'captions_at_sound',captions:[{clip_id:'c2',out_ms:14000}]}]);
});

it('keeps a callback silent and within its source, with an optional lift and a competing beat note',()=>{
 const d=placeDevice(base(),{kind:'replay',...EVERY.replay},{file,id:'earlier'}).next;
 const r=place(d,{kind:'reaction_insert',at_ms:12000,from:{clip_id:'c2',start_ms:500,duration_ms:700},duration_ms:2000,motion:'lift'});
 const v=r.next.overlays.find(v=>v.device.id==='d-1');
 expect(v).toMatchObject({at:12000,sourceMs:61000,rate:2,duration:700,sourceAudio:false,keyframes:[{ms:0,opacity:0},{ms:150,opacity:100}]});
 expect(r.notes).toContainEqual(expect.objectContaining({code:'competing_reaction',device_ids:['earlier']}));
 expect(r.next.clips).toEqual(d.clips);
 expect(renderLookProblem(makeJob('p1',r.next,'none'))).toBeNull();
});
it('places a still without audio or movement on a short beat and refuses sound files',()=>{
 const args={kind:'reaction_insert',at_ms:24800,motion:'lift',from:{contentId:'local/'+'d'.repeat(64)+'.png',duration_ms:700}};
 const r=place(base(),args);
 expect(r.next.overlays[0].duration).toBe(200);
 expect(r.next.overlays[0]).not.toHaveProperty('sourceAudio');
 expect(r.next.overlays[0]).not.toHaveProperty('keyframes');
 expect(r.notes[0].code).toBe('ends_with_cut');
 expect(()=>place(base(),{...args,from:{...args.from,contentId:S}})).toThrow('picture or video');
});

it('anchors camera motion to source time, exposes a dry run and restores the cut',async()=>{
 for(const motion of ['push','pull','snap','pan','tilt']){
  const device={kind:'punch_in',motion,at_ms:11000,duration_ms:1500,move_ms:900,region:{x:25,y:20,w:60,h:60},
    ...(['pan','tilt'].includes(motion)?{from_percent:10}:{})};
  const s=await setup(),before=(await saved(s)).data;
  const preview=await edit(s,1,'device',{device,dry_run:true});
  expect(preview.clips[0].camera).toMatchObject({kind:motion,sourceMs:62000,spanMs:1800});
  expect((await saved(s)).revision).toBe(1);
  const r=await edit(s,1,'device',{device});
  const job=makeJob('p1',(await saved(s)).data,'none');
  expect(job.shots.find(c=>c.camera).camera).toEqual(preview.clips[0].camera);
  await edit(s,2,'device_remove',{device_id:r.device_id});
  expect(clean((await saved(s)).data)).toEqual(before);
 }
});
it('keeps the default punch instant and declines ambiguous moves',()=>{
 const a={kind:'punch_in',at_ms:1000,region:{x:10,y:10,w:80,h:80}};
 expect(place(base(),a).clips[0]).not.toHaveProperty('camera');
 expect(()=>place(base(),{...a,motion:'pan'})).toThrow('from_percent');
 expect(()=>place(base(),{...a,motion:'pan',from_percent:50})).toThrow('coincide');
 expect(()=>place(base(),{...a,motion:'lift'})).toThrow('motion');
 expect(place(base(),{...a,motion:'snap'}).clips[0].camera.spanMs).toBe(150);
});

it('keeps the same source move through a retime, a split and a timeline round trip',async()=>{
 const s=await setup();
 const r=await edit(s,1,'device',{device:{kind:'punch_in',clip_id:'c2',duration_ms:1500,motion:'push',move_ms:800,region:{x:10,y:10,w:80,h:80}}});
 const id=r.clips[0].clip_id;
 const timeline=await s.call('timeline_read',{detail:'full'});
 expect(await s.call('timeline_import',{revision:2,timeline})).toMatchObject({status:'saved'});
 const d=(await saved(s)).data;
 const slowed=applyTimeline(d,{type:'speed',clipId:id,rate:1});
 const halves=applyTimeline(slowed,{type:'clipSplit',clipId:id,at:800}).clips.filter(c=>c.camera);
 expect(halves.map(c=>c.startMs)).toEqual([60000,60800]);
 expect(halves.map(c=>c.camera)).toEqual(Array(2).fill({kind:'push',sourceMs:60000,spanMs:1600}));
});
