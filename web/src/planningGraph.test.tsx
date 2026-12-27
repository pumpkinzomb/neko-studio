import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {describe,expect,it} from 'vitest';
import {sheetBoard} from '../scene-design.mjs';
import type {Board} from './CutBoard';
import type {Beat,Sheet} from './IdeaSheet';
import {PlanningGraph,type GraphFocus} from './PlanningGraph';
import {nextOf,partKey,planIssues,planScenes,planShots,span} from './planningModel';

const file='uploads/take.mp4';
const clip=(id:string,startMs:number,durationMs=2000)=>({id,path:file,startMs,durationMs,name:id,fit:true,focusX:.5,cues:[]});
const seen=(id:string,start_ms:number,more:Partial<Beat>={}):Beat=>({id,state:'observed',situation:id+' happens',source:{source_id:file,start_ms,end_ms:start_ms+1000},...more});
const clips=[clip('react-cut',5000),clip('cause-cut',0),clip('again',5000),clip('extra',20000)];
const beats=[seen('cause',0),seen('react',5500,{role:'reaction',needs:['cause','erased']}),{id:'plan',state:'planned',situation:'plan happens',needs:['react']} as Beat,seen('out',40000)];
const sheet=(rows=beats,cut=clips):Sheet=>({revision:3,design:{promise:'promise',beats:rows},link:[],not_in_cut:[],
  board:(sheetBoard({beats:rows},{revision:cut.length?2:0,data:{clips:cut}})??undefined) as Board|undefined});
const html=(value:Sheet|undefined,focus?:GraphFocus,more={})=>renderToStaticMarkup(<PlanningGraph sheet={value} clips={clips as never} projectId="p" focus={focus}
  select={()=>{}} cutShots={new Map()} shotIds={new Set()} onShot={()=>{}} t={(_,en)=>en} {...more}/>);

describe('plan and cut graph',()=>{
  it('joins scenes only by what the sheet names, both ways, and keeps an erased cause apart',()=>{
    const [cause,react,plan]=planScenes(sheet());
    expect([cause.effects,react.causes,react.unknown,react.effects,plan.causes]).toEqual([['react'],['cause'],['erased'],['plan'],['react']]);
    expect(react.check).toBe('cause_after');
    expect(react.parts.map(part=>[part.clip_id,part.out_ms])).toEqual([['react-cut',500],['again',4500]]);
  });

  it('lists what needs a look, and says nothing is missing before there is a cut',()=>{
    const full=sheet(),issues=planIssues(planScenes(full),full.board!.segments);
    expect(issues).toEqual({cause:['react'],missing:['plan','out'],partial:[],unlinked:['extra'],reused:['again']});
    expect([nextOf(issues.missing),nextOf(issues.missing,'plan'),nextOf(issues.missing,'out')]).toEqual(['plan','out','plan']);
    expect(planIssues(planScenes(sheet(beats,[])),[]).missing).toEqual([]);
  });

  it('takes a scene’s picture from the footage that shows it, not from the start of its cut',()=>{
    const full=sheet(),shot=planShots(planScenes(full),full.board!.segments).find(row=>row.clip_id===partKey('react',{clip_id:'again',out_ms:4500}));
    expect(shot).toMatchObject({path:file,start_ms:5500,end_ms:6500});
    expect(span(2000,2000,8000)).toEqual({from:.25,size:.25,mid:.375});
  });

  it('shows cause, scene, cuts and result together with places in the open edit',()=>{
    const page=html(sheet(),{kind:'beat',id:'react'});
    for(const text of ['Cause appears after its reaction.','Cause scene missing from sheet · erased','Go to cut · 0:00.500','Go to cut · 0:04.500','No footage','Viewer understanding unverified'])expect(page).toContain(text);
    expect(html(sheet(),{kind:'beat',id:'react'},{clips:[]})).toContain('Position unavailable in current edit');
    expect(html(sheet(),{kind:'beat',id:'react'},{clips:undefined})).toContain('Checking current edit');
  });

  it('starts on the first scene, but never puts another one in place of a choice that is gone',()=>{
    expect(html(sheet())).toMatch(/<h3[^>]*>cause happens/);
    for(const focus of [{kind:'beat',id:'gone'},{kind:'cut',id:'gone'},{kind:'shot',id:'gone'}] as GraphFocus[])expect(html(sheet(),focus)).not.toContain('<h3');
    expect(html(sheet(),{kind:'shot',id:'s1'},{cutShots:new Map([['extra','s1']])})).toMatch(/<h3[^>]*>extra/);
    expect(html(undefined,undefined,{sheetStatus:'error'})).toContain('Could not verify');
  });

  it('keeps one tab stop per lane and list however many scenes there are',()=>{
    const many=Array.from({length:34},(_,i)=>seen('s'+i,(i%6)*1000,i?{needs:['s'+(i-1)]}:{}));
    const page=html(sheet(many),{kind:'beat',id:'s20'});
    expect(page.match(/data-stop="true"/g)).toHaveLength(34+4+34);
    expect(page.match(/data-stop="true"[^>]*tabindex="0"|tabindex="0"[^>]*data-stop="true"/gi)).toHaveLength(3);
  });
});
