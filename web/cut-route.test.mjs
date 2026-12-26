import {expect,it} from 'vitest';
import {validateCut} from './cut-route.mjs';
const shot={path:'production/vimax/scene_0/shots/1/video.mp4',startMs:0,durationMs:1000,cues:[{text:'빛',startMs:0,endMs:700}]};
const edit={sessionId:'test-1',portrait:true,preview:false,shots:[shot,shot],transitions:[{type:'black',durationMs:500}]};
it('accepts adjacent cuts and validated captions',()=>expect(validateCut(edit)).toBe(true));
it('rejects invalid sources and empty captions',()=>{
  for(const path of ['../video.mp4','uploads/../a.mp4','uploads/x\\y.mp4','https://example.com/a.mp4','.env'])
    expect(validateCut({...edit,shots:[{...shot,path},shot]})).toBe(false);
  expect(validateCut({...edit,shots:[{...shot,cues:[{startMs:0,endMs:500,text:' '}]},shot]})).toBe(false);
});
it('requires one bounded transition per join',()=>{
  for(const transitions of [[],[{type:'black',durationMs:501}],[{type:'cut',durationMs:10}],[{type:'other',durationMs:100}]])
    expect(validateCut({...edit,transitions})).toBe(false);
});
it('allows only supported export profiles',()=>{
  expect(validateCut({...edit,look:{output:{resolution:2160,fps:60,quality:'high'}}})).toBe(true);
  for(const option of [{resolution:480},{resolution:'1080'},{fps:0},{fps:29.97},{fps:null},{quality:'unknown'}])
    expect(validateCut({...edit,look:{output:option}})).toBe(false);
});

it('allows slow motion down to 0.25x',()=>{
  for(const rate of [.25,.34,.5,2])expect(validateCut({...edit,shots:[{...shot,rate},shot]})).toBe(true);
  for(const rate of [.2,0,2.1,Number.NaN])expect(validateCut({...edit,shots:[{...shot,rate},shot]})).toBe(false);
});
it('checks the replacement soundtrack per export kind',()=>{
  const song='local/'+'c'.repeat(64)+'.m4a';
  expect(validateCut({...edit,music:{path:'uploads/song.mov',startMs:0}})).toBe(true);
  expect(validateCut({...edit,music:{path:song,startMs:0}})).toBe(false);
  expect(validateCut({...edit,music:{path:song,startMs:0}},'mixed')).toBe(true);
  expect(validateCut({...edit,music:{path:'uploads/song.mp4',startMs:250}},'mixed')).toBe(true);
  for(const music of [null,'uploads/song.mov',{path:'uploads/song.mp3',startMs:0},{path:'uploads/song.mov',startMs:-1},
    {path:'uploads/song.mov',startMs:1.5},{path:'uploads/song.mov',startMs:0,extra:1},{path:'production/vimax/scene_0/shots/1/video.mp4',startMs:0}])
    expect(validateCut({...edit,music},'mixed')).toBe(false);
});

it('caps server renders lower than device renders, which follow the timeline cap',()=>{
  const many=n=>({...edit,shots:Array(n).fill({...shot,durationMs:200,cues:[]}),transitions:Array(n-1).fill({type:'cut',durationMs:0}),look:{style:'plain'}});
  const device=n=>({...many(n),shots:many(n).shots.map(s=>({...s,path:'local/'+'b'.repeat(64)+'.mp4'}))});
  expect(validateCut(many(SERVER_SHOTS))).toBe(true);
  expect(validateCut(many(SERVER_SHOTS+1))).toBe(false);
  expect(validateCut(device(SERVER_SHOTS+1),true)).toBe(true);
  expect(validateCut(device(DEVICE_SHOTS),'mixed')).toBe(true);
  expect(validateCut(device(DEVICE_SHOTS+1),'mixed')).toBe(false);
  expect(DEVICE_SHOTS).toBe(5000);
});
it('validates per-shot zoom, grade and clip audio and the end fade',()=>{
  const look=(s,l={})=>validateCut({...edit,shots:[{...shot,...s},shot],look:l});
  expect(look({zoom:1.385,grade:'lift',muted:true,gain:150},{fadeOutMs:1750,fadeOutAudio:true})).toBe(true);
  for(const bad of [{zoom:.5},{zoom:4.1},{grade:'peach-warm'},{muted:'yes'},{gain:201},{gain:1.5}])expect(look(bad)).toBe(false);
  for(const bad of [{fadeOutMs:99},{fadeOutMs:10001},{fadeOutMs:1000,fadeOutAudio:1}])expect(look({},bad)).toBe(false);
});

import {createLocalRenderer,localAllowed,SERVER_SHOTS,DEVICE_SHOTS} from './cut-route.mjs';
import {mkdtemp,mkdir,rm,readFile,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {storyboardEnv} from './production-storyboard.mjs';
it('only offers the native picker on a loopback personal Mac',()=>{
 const r={headers:{host:'localhost:4173'},socket:{remoteAddress:'127.0.0.1'}};
 const allowed=(env={},host='127.0.0.1')=>localAllowed(r,host,'darwin',env);
 expect(allowed()).toBe(true);
 expect(allowed({NEKO_SOCKET:'worker'})).toBe(false);
 expect(allowed({},'0.0.0.0')).toBe(false);
 r.headers.host='example.org';expect(allowed()).toBe(false);
 r.headers.host='localhost';r.socket.remoteAddress='10.0.0.1';expect(allowed()).toBe(false);
});
it.skipIf(!process.env.NEKO_TEST_LOCAL_RENDER)('renders a local preview and export via stdio with one project-specific selection',async()=>{
 const root=await mkdtemp(join(tmpdir(),'studio-render-'));
 try{
  const python={command:process.env.VIMAX_PYTHON_CMD,args:['-B']};
  const env=storyboardEnv(process.env,resolve('..'));
  const photo=join(root,'원본 A.png');
  execFileSync(python.command,['-B','-c','from PIL import Image; import sys; Image.new("RGB",(640,360),"red").save(sys.argv[1])',photo]);
  const hash=b=>createHash('sha256').update(b).digest();
  const path='local/'+hash(hash(await readFile(photo))).toString('hex')+'.png';
  const job={...edit,shots:[{...shot,path}],transitions:[],look:{style:'plain',heading:'',layers:[],safe:{top:.05,bottom:.05,left:.04,right:.04},output:{resolution:720,fps:24,quality:'standard'}}};
  let picks=0;
  const render=createLocalRenderer(async()=>{if(++picks>1)throw Error('select again');return [photo]});
  for(const id of ['test-1','test-2'])await mkdir(join(root,'.working_dir',id),{recursive:true});
  const preview=await render(root,{...job,preview:true},python,env);
  const result=await render(root,{...job,handle:preview.handle},python,env);
  expect(picks).toBe(1);
  expect(JSON.stringify(result)).not.toContain(photo);
  for(const output of [result,preview]){
   const file=join(root,'.working_dir','test-1','exports',output.name);
   expect((await stat(file)).size).toBeGreaterThan(1000);
   expect(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=codec_name',file]).toString()).toContain('h264');
  }
  await expect(render(root,{...job,handle:preview.handle,sessionId:'test-2'},python,env)).rejects.toThrow('select again');
  await expect(render(root,{...job,handle:preview.handle,shots:[{...shot,path:'local/'+'0'.repeat(64)+'.png'}]},python,env)).rejects.toThrow();
 }finally{await rm(root,{force:true,recursive:true})}
},30000);

it('keeps preview sizes separate from export settings',()=>{
  for(const previewResolution of [360,540,720,1080]){
    const job={...edit,preview:true,look:{previewResolution,output:{resolution:2160}}};
    expect(validateCut(job)).toBe(true);
    expect(validateCut({...job,preview:false})).toBe(false);
  }
  for(const previewResolution of [null,0,480,'540',2160])
    expect(validateCut({...edit,preview:true,look:{previewResolution}})).toBe(false);
});

it('validates the camera source interval and travel axis before dispatch',()=>{
 const move={kind:'pan',sourceMs:100,spanMs:700,from:.2};
 const valid=camera=>validateCut({...edit,shots:[{...shot,zoom:1.5,camera},shot]});
 expect(valid(move)).toBe(true);
 for(const bad of [{kind:'crane'},{sourceMs:-1},{spanMs:0},{from:2},{from:'0.4'},{kind:'push'}])
  expect(valid({...move,...bad})).toBe(false);
});
