// The three moments on the home page (editor-example/example.ts), sent through Studio itself. If this fails, the pictures
// show something the product does not do: change the page, not this test. It proves what is in front of whoever answers,
// not that a model always brings it up; the caption under the pictures says so.
import {existsSync} from 'node:fs';
import {expect,it} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {freshDatabase,testDatabaseUrl} from '../test/pg.mjs';
import {createProjectTools} from '../project-tools.mjs';
import {createPdChat} from '../pd-chat.mjs';
import {videoMessages} from '../editor-example/example.ts';

// The page ships together with what puts earlier videos in front of the next one. Until that is merged there is nothing to run.
const ready=existsSync(new URL('../experience.mjs',import.meta.url));
const cut={version:1,heading:'',clips:[{id:'c1',path:'uploads/raw.mp4',name:'c1',startMs:0,durationMs:4000,fit:true,focusX:.5,cues:[]}]};
it.skipIf(!testDatabaseUrl||!ready).each(['ko','en'])('%s: what was said once, and what was left, is there on the next video, for the AI PD and for Claude',async lang=>{
 const pg=await freshDatabase(),home=await mkdtemp(path.join(tmpdir(),'landing-story-'));
 try{
  await pg.stores.accounts.ensure('alice');
  const stores=pg.stores.forAccount('alice'),readProjects=async()=>({sessions:['v1','v2','v3'].map(sessionId=>({sessionId,projectName:'Untitled'}))});
  const start=id=>stores.edits('timeline').save(id,0,cut);
  const as=(author,id)=>(tool,args={})=>createProjectTools({home,stores,readProjects}).call(tool,{project_id:id,...args},{source:'mcp',author});
  /** One chat turn; returns what the model was given. */
  const turn=async(id,text,said=[])=>{
   let given='';
   await createPdChat({home,stores,readProjects,knowledge:null,usageStore:{record:async()=>{}},loadEndpoint:async()=>({baseUrl:'https://llm.example/v1',apiKey:'k',model:'m'}),
    fetchImpl:async(_,init)=>{given+=init.body;return Response.json({choices:[{message:{content:JSON.stringify({collaboration_intent:'discuss',reply:'ok',actions:[],work:{said}})}}]})}}).runTurn(id,text);
   await stores.pdMemory().consolidate(id);
   return given;
  };
  const [[love],[next],[note,back]]=[1,2,3].map(n=>videoMessages(lang,n)),loved=lang==='ko'?'조금 더 머물러 줘':'Stay on it a little longer',unseen='no record of anybody watching the last version';
  // The first video: said once, in the creator's own words.
  await start('v1');await turn('v1',love.text,[{quote:love.text,role:'cut'}]);
  // The next one: only where to start is asked, and what was said is there.
  await start('v2');
  expect(next.text).not.toContain(loved);
  expect(await turn('v2',next.text)).toContain(loved);
  // A few videos later, first with Claude, which signs its note in the same chat, then back with the AI PD.
  await start('v3');
  // What the creator said comes to an agent among the points (lessons); how the last video was left, in experience.
  const claude=as(note.author,'v3'),{lessons,experience}=await claude('skills_resolve',{intent:next.text}),seen=JSON.stringify({lessons,experience});
  expect(seen).toContain(loved);expect(seen).toContain(unseen);
  await claude('conversation_append',{text:note.text,kind:'note'});
  const given=await turn('v3',back.text);
  for(const part of [note.text,unseen,loved])expect(given).toContain(part);
 }finally{await rm(home,{recursive:true,force:true});await pg.drop()}
},60_000);
