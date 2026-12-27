import {it,expect} from 'vitest';
import {studio,cut} from '../test/core-fixture.mjs';
import {cutReceipts} from './cut-receipt.mjs';
import {writeFile} from 'node:fs/promises';
it('connects retention to the uploaded export after editing continues, never a near match',async()=>{
 const draft=cut('Version one',2000,2000),s=await studio({timeline:draft});
 try{
  const file=s.at('p1','uploads','raw.mp4'),video=Buffer.from('fixture only');
  await writeFile(file,video);
  await s.exported('cut-first.mp4',file,null,draft);
  const db=s.stores.edits('timeline'),receipts=cutReceipts(s.home,()=>db);
  const proof=await receipts.verify('p1','cut-first.mp4',video);
  expect(proof.revision).toBe(1);
  expect(await receipts.verify('p1','cut-first.mp4',Buffer.from('different'))).toBeUndefined();
  db.save('p1',1,cut('Version two',4000));
  expect(await receipts.verify('p1','cut-first.mp4',video)).toBeUndefined();
  const report={status:'available',videoId:'video',duration:'PT4S',segments:[{bin:20,audienceWatchRatio:1},{bin:80,audienceWatchRatio:.3}]};
  const receipt={...proof,videoId:'video'};
  expect(await receipts.observe(report,receipt)).toMatchObject({revision:1,segments:[[1],[2]]});
  expect(await receipts.observe({...report,videoId:'other'},receipt)).toBeUndefined();
 }finally{await s.done()}
});
