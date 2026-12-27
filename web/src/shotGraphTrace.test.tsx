import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it} from 'vitest';
import {ShotPlanner} from './ShotPlanner';
import {graphCutPoint,graphCutPosition,traceParts} from './shotGraphTrace';
import {sheetBoard} from '../scene-design.mjs';
import type {Beat} from './IdeaSheet';
import type {Board} from './CutBoard';
import {bindingKey,readReferenceSnapshot,replaceReferenceBindings,trayKey,type RefStorage} from './direction/references';

const project='test-graph';
const A='uploads/a.png', B='uploads/b.webp', X='uploads/other.png';
function store(fail:string[]=[]){
  const values=new Map<string,string>();
  const storage:RefStorage={getItem:key=>values.get(key)??null,
    setItem:(key,value)=>{if(fail.includes(key))throw Error('quota');values.set(key,value);},
    removeItem:key=>{values.delete(key);}};
  values.set(trayKey(project),JSON.stringify({assets:[A,B,X].map(path=>({path,kind:'prop',note:''}))}));
  return {storage,values};
}
describe('generation graph bindings',()=>{
  const ids=['s1','s2','s3','s4','s5'];
  it('changes only two of five shots, preserving input order, the registry and generated results',()=>{
    const {storage,values}=store();
    for(const id of ids)storage.setItem(bindingKey(project,id),JSON.stringify([X,A]));
    values.set('motion-results','existing.png');
    const before=readReferenceSnapshot(storage,project,ids)!;
    expect(replaceReferenceBindings(storage,project,ids.slice(0,2),A,B,before.bindings)).toEqual(['s1','s2']);
    const after=readReferenceSnapshot(storage,project,ids)!;
    expect([...after.bindings.values()]).toEqual([[X,B],[X,B],[X,A],[X,A],[X,A]]);
    expect(after.tray).toEqual(before.tray);
    expect(values.get('motion-results')).toBe('existing.png');
  });

  it('reports partial writes, permits a fresh retry, and skips a stale shot without overwriting the newer order',()=>{
    const second=bindingKey(project,'s2'),refused=[second];
    const {storage,values}=store(refused);
    for(const id of ids)values.set(bindingKey(project,id),JSON.stringify([A,X]));
    const before=readReferenceSnapshot(storage,project,ids)!;
    expect(replaceReferenceBindings(storage,project,ids.slice(0,2),A,B,before.bindings)).toEqual(['s1']);
    expect(readReferenceSnapshot(storage,project,ids)?.bindings.get('s2')).toEqual([A,X]);
    refused.pop();
    values.set(bindingKey(project,'s2'),JSON.stringify([X,A]));
    expect(replaceReferenceBindings(storage,project,['s2'],A,B,before.bindings)).toEqual([]);
    const fresh=readReferenceSnapshot(storage,project,ids)!;
    expect(replaceReferenceBindings(storage,project,['s2'],A,B,fresh.bindings)).toEqual(['s2']);
    expect(readReferenceSnapshot(storage,project,ids)?.bindings.get('s2')).toEqual([X,B]);
  });

  it('distinguishes an intentionally empty binding from unavailable or corrupt storage',()=>{
    const {storage,values}=store();
    expect(readReferenceSnapshot(storage,project,ids)?.bindings.get('s1')).toEqual([]);
    expect(readReferenceSnapshot({...storage,getItem:()=>{throw Error('blocked');}},project,ids)).toBeUndefined();
    values.set(bindingKey(project,'s1'),'broken');
    expect(readReferenceSnapshot(storage,project,ids)).toBeUndefined();
  });

  it('preserves duplicate and over-limit raw bindings and still updates another selected shot',()=>{
    const {storage,values}=store();
    const s1=bindingKey(project,'s1'),s2=bindingKey(project,'s2'),s3=bindingKey(project,'s3');
    values.set(s1,JSON.stringify([A,X]));
    values.set(s2,JSON.stringify([A,X,A]));
    values.set(s3,JSON.stringify([A,...Array.from({length:9},(_,i)=>`uploads/${i}.png`)]));
    const before=[values.get(s2),values.get(s3)];
    expect(readReferenceSnapshot(storage,project,['s2'])).toBeUndefined();
    expect(readReferenceSnapshot(storage,project,['s3'])).toBeUndefined();
    expect(replaceReferenceBindings(storage,project,ids.slice(0,3),A,B,new Map(ids.map(id=>[id,[A,X]])))).toEqual(['s1']);
    expect([values.get(s2),values.get(s3)]).toEqual(before);
  });

  it('never opens a standalone generation form for a missing requested shot',()=>{
    const html=renderToStaticMarkup(<ShotPlanner projectId={project} initialShotId="missing" initialGeneration
      onClose={()=>{}} onSaveProduction={async()=>{}} onCreateProject={async()=>{}}/>);
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('motion-box');
    expect(html).not.toContain('planner-prompt');
  });
});

it('uses server beat-cut edges and recomputes the location in the current draft by exact cut identity and source',()=>{
  const file='uploads/recording.mp4';
  const clip=(id:string,startMs=1000)=>({id,path:file,startMs,durationMs:4000,name:'Same title',fit:true,focusX:.5,cues:[]});
  const beats:Beat[]=[{id:'seen',state:'observed',situation:'Reaction',source:{source_id:file,start_ms:2000,end_ms:3000}},
    {id:'planned',state:'planned',situation:'Same title'}];
  const board=sheetBoard({beats},{revision:4,data:{clips:[clip('one'),clip('repeat'),clip('unlinked',8000)]}}) as Board;
  const parts=traceParts(board,'seen');
  expect(parts.map(part=>[part.clip_id,part.out_ms])).toEqual([['one',1000],['repeat',5000]]);
  expect(traceParts(board,'planned')).toEqual([]);
  expect(board.segments[1].reuse_of?.[0]?.clip_id).toBe('one');
  const point=graphCutPoint(parts[0].segment,parts[0].out_ms);
  expect(graphCutPosition([clip('repeat'),clip('one')],point)).toBe(5000);
  expect(graphCutPosition([clip('repeat')],point)).toBeUndefined();
  expect(graphCutPosition([clip('one',2500)],point)).toBeUndefined();
  expect(graphCutPosition([{...clip('one'),path:'uploads/changed.mp4'}],point)).toBeUndefined();
  expect(graphCutPosition([clip('one'),clip('one')],point)).toBeUndefined();
});
