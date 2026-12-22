import assert from 'node:assert/strict';
import {it} from 'node:test';
import {screening} from '../local-review.mjs';
it('checks revision before opening the picker, returns actual frame bytes and limits speech to one clip',async()=>{
  const t={status:'ok',revision:5,totalMs:2000,clips:[{id:'one',cues:[{}]},{id:'two'}]};
  const a={project_id:'p',revision:5,mode:'frames',times_ms:[500]};
  let calls=0;
  const pick=async()=>{calls++;return '/private/source.mp4'};
  await assert.rejects(screening({...a,revision:4},t,pick));
  await assert.rejects(screening({...a,times_ms:[2000]},t,pick));
  assert.equal(calls,0);
  const out=await screening(a,t,pick,async()=>Buffer.from('frame'));
  assert.equal(out[1].data,Buffer.from('frame').toString('base64'));
  await screening({...a,mode:'dialogue',clip_id:'one'},t,pick,async(cmd,args,input)=>{
    assert.equal(JSON.parse(input).clips.length,1);
    assert.ok(args.includes('--offline'));
    return Buffer.from('{}');
  });
});
