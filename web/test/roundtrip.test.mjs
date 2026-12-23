import {it, expect} from 'vitest';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import ts from 'typescript';
import {checkProductionAnswer,sampleAnswer,sampleRequest} from '../src/production.ts';
import {readSavedProduction} from '../production-projects.mjs';
import {createEditStore} from '../edit-store.mjs';
import {createProjectTools,DRAFT_OPTIONS} from '../project-tools.mjs';

it('covers every top-level editor Draft field',async()=>{
 const file=await readFile(new URL('../src/manualModel.ts',import.meta.url),'utf8');
 const ast=ts.createSourceFile('manualModel.ts',file,ts.ScriptTarget.Latest);
 const draft=ast.statements.find(n=>ts.isTypeAliasDeclaration(n)&&n.name.text==='Draft');
 const keys=draft.type.members.map(m=>m.name.text);
 expect(['heading','version','clips','tracks','overlays',...DRAFT_OPTIONS].sort()).toEqual(keys.sort());
});

it('round trips a reviewed timeline through real local storage without computed metadata',async()=>{
 const home=await mkdtemp(join(tmpdir(),'studio-roundtrip-'));
 const db=createEditStore(home,'timeline');
 try{
  const tools=createProjectTools({home,readProjects:async()=>({sessions:[{sessionId:'edit1'}]}),stores:{edits:()=>db}});
  const call=(name,args)=>tools.call(name,{project_id:'edit1',...args},{scopes:['read','edit'],projects:['edit1'],source:'mcp'});
  const timeline={heading:'check',fadeOutMs:800,peakNormalize:true,clips:[
    {id:'a',contentId:'local/'+'a'.repeat(64)+'.mp4',durationMs:3000,cues:[{startMs:0,endMs:1200,text:'적었어요'}]}]};
  expect(await call('timeline_import',{revision:0,timeline})).toMatchObject({status:'saved'});
  const before=db.read('edit1').data;
  let n=0;
  const {production}=checkProductionAnswer(sampleAnswer('en'),sampleRequest('en'),kind=>kind+(++n));
  const args={revision:'new',production};
  expect(await tools.call('production_save',{project_id:'edit1',...args},{scopes:['read'],projects:null})).toMatchObject({status:'forbidden'});
  expect(await tools.call('production_save',{project_id:'edit1',...args},{scopes:['edit'],projects:['other']})).toMatchObject({status:'not_found'});
  expect(await call('production_save',{...args,production:{}})).toMatchObject({status:'invalid'});
  const created=await call('production_save',args);
  expect(created.status).toBe('saved');
  expect(await call('production_save',args)).toEqual(created);
  const {status,note,revision,...plan}=await call('production_read',{detail:'full'});
  expect(plan).toEqual(production);
  const update={...plan,title:'Revised'};
  expect(await call('production_save',{revision,production:update})).toMatchObject({status:'saved'});
  expect(await call('production_save',{revision,production})).toMatchObject({status:'conflict'});
  expect((await readSavedProduction(home,'edit1')).production).toEqual(update);
  expect(db.read('edit1').data).toEqual(before);
  const result=await call('timeline_read',{detail:'full',caption_check:{revision:1,lines:[{clip_id:'a',cue_index:0,heard:'썼어요'}]}});
  expect(result.captionComparison[0].result).toBe('relisten');
  expect(await call('timeline_import',{revision:1,timeline:{...result,futureReview:{debug:true}}})).toMatchObject({status:'saved'});
  expect(db.read('edit1').data).toEqual(before);
 }finally{db.close();await rm(home,{recursive:true,force:true})}
});
