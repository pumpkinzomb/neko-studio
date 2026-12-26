import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {afterEach,expect,test} from 'vitest';
import {createLocalStores} from './local-stores.mjs';

let home;
afterEach(async()=>{if(home)await rm(home,{recursive:true,force:true})});

// The card in Studio is open while an agent writes the sheet: a saved sheet is announced, like a saved timeline.
test('a saved idea sheet is announced to the open Studio, apart from the timeline',async()=>{
  home=await mkdtemp(path.join(tmpdir(),'sheet-event-'));
  const timeline=[],sheet=[];
  const stores=createLocalStores(home,(id,revision)=>timeline.push([id,revision]),id=>sheet.push(id));
  await stores.edits('design').save('p1',0,{beats:[]});
  expect(sheet).toEqual(['p1']);
  expect(timeline).toEqual([]);
  await stores.edits('timeline').save('p1',0,{version:1,clips:[]});
  expect(timeline).toEqual([['p1',1]]);
  expect(sheet).toEqual(['p1']);
  await stores.edits('snapshot').save('p1',0,{});
  expect(sheet).toEqual(['p1']);
});
