// One Studio on PostgreSQL for the memory tests: any number of clients, the creator's own editor, and time that can pass.
import {it} from 'vitest';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {freshDatabase,testDatabaseUrl} from './pg.mjs';
import {createProjectTools} from '../project-tools.mjs';
import {createPdChat} from '../pd-chat.mjs';
import {saveOpen} from '../open-version.mjs';
import {factLine,factRole} from '../edit-facts.mjs';

export const clip=(id,n,more={})=>({id,path:'uploads/raw.mp4',name:id,startMs:n*10_000,durationMs:4000,fit:true,focusX:.5,cues:[{text:'오늘도 채팅창이 시끄럽네요 여러분 안녕하세요',startMs:0,endMs:1500}],...more});
export const draft=(...clips)=>({version:1,heading:'Night stream',clips:clips.length?clips:[clip('c1',0),clip('c2',1),clip('c3',2)]});
export const studioTest=(name,work,projects=['p1','p2','p3','p4','q4','q5','q23','u1'])=>it.skipIf(!testDatabaseUrl)(name,async()=>{
 const pg=await freshDatabase(),home=await mkdtemp(path.join(tmpdir(),'memory-layer-'));
 try{
  await pg.stores.accounts.ensure('alice');
  // This version came to the database long ago: everything a test does is work done since (db/experiences.mjs).
  await pg.db.query("UPDATE schema_additions SET applied_at=applied_at-interval '10 years'");
  const stores=pg.stores.forAccount('alice'),m=stores.pdMemory();
  const readProjects=async()=>({sessions:projects.map(sessionId=>({sessionId,projectName:'Untitled'}))});
  // A new tool layer per call, as the MCP endpoint makes one: nothing survives in the client or here.
  const as=(author,project='p1',grant)=>(tool,args={})=>createProjectTools({home,stores,readProjects}).call(tool,{project_id:project,...args},{source:'mcp',author,...(grant?{grant}:{})});
  const start=async(...list)=>{for(const p of list)await stores.edits('timeline').save(p,0,draft())};
  const revision=p=>stores.edits('timeline').version(p);
  const settle=async(p='p1')=>{await m.consolidate(p);return (await m.read(p)).lessons.filter(l=>!l.valid_to)};
  /** Rows straight into the store, for sets that would take a dozen jobs to grow. */
  const teach=async(list,project='old',more={})=>{
   await pg.db.query("INSERT INTO pd_reviews(account_id,project_id) VALUES('alice',$1) ON CONFLICT DO NOTHING",[project]);
   const ids={};
   for(const [name,role,genre,rule] of list)ids[name]=(await pg.db.query(`INSERT INTO pd_lessons(account_id,project_id,rule,scope,state,evidence,genres,strength,sources,origin) VALUES('alice',$1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [project,rule,more.scope??'creator',more.state??'approved',{role,scene:'s1',at:1},genre?[genre]:[],more.strength??.6,JSON.stringify(more.sources??[{key:'taught:'+name,kind:'taught',project}]),more.origin??'review'])).rows[0].id;
   return ids;
  };
  const chat=(answers,seen=[])=>createPdChat({home,stores,readProjects,knowledge:null,usageStore:{record:async()=>{}},loadEndpoint:async()=>({baseUrl:'https://llm.example/v1',apiKey:'k',model:'studio-model'}),
   fetchImpl:async(_,init)=>{const body=JSON.parse(init.body);seen.push(body);const a=answers.shift();return Response.json({choices:[{message:{content:typeof a==='string'?a:JSON.stringify(a)}}]})}});
  /** The creator changes the open cut in the editor and saves it, the way the browser does. */
  const byHand=async(p,change)=>{const {revision,data}=await stores.edits('timeline').read(p);return (await saveOpen(stores,p,revision,change(structuredClone(data)),revision)).revision};
  /** Everything of this project happened this many days earlier. */
  const age=async(p,days)=>{
   await pg.db.query("UPDATE pd_traces SET at=at-$2*interval '1 day' WHERE account_id='alice' AND project_id=$1",[p,days]);
   await pg.db.query("ALTER TABLE edit_revisions DISABLE TRIGGER ALL");
   await pg.db.query("UPDATE edit_revisions SET created_at=to_char((created_at::timestamptz-$2*interval '1 day') AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') WHERE account_id='alice' AND project_id=$1",[p,days]);
   await pg.db.query("ALTER TABLE edit_revisions ENABLE TRIGGER ALL");
  };
  /**
   * A point about one thing that changes in a cut, as a server before this version left them. What the creator does by
   * hand or chooses is told as what happened and makes no such point any more; it still counts for one that is there.
   */
  const known=async(project,...subjects)=>{
   // ':own' keeps it in that video, as one that had only been seen there; otherwise it reaches every video.
   const own=project.endsWith(':own'),id=own?project.slice(0,-4):project;
   await pg.db.query("INSERT INTO pd_reviews(account_id,project_id) VALUES('alice',$1),('alice','') ON CONFLICT DO NOTHING",[id]);
   for(const subject of subjects)await pg.db.query(`INSERT INTO pd_lessons(account_id,project_id,rule,scope,state,evidence,genres,strength,sources,origin) VALUES('alice',$1,$2,$3,'formed',$4,$5,0,'[]','hand')`,
    [own?id:'',factLine(subject),own?'project':'creator',{role:factRole(subject),subject},[]]);
  };
  await work({pg,stores,m,as,start,revision,settle,teach,chat,home,byHand,age,known});
 }finally{await rm(home,{recursive:true,force:true});await pg.drop()}
},60_000);
