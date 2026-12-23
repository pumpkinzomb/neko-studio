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
it('scans caption-free clips offline; rejects invalid ranges and muted audio before picking',async()=>{
 const clip={id:'one',durationMs:2000,cues:[]};
 const t={status:'ok',revision:5,clips:[clip,{id:'two'}]};
 const a={project_id:'p',revision:5,mode:'speech',clip_id:'one',offset_ms:500};
 let calls=0;
 const pick=async()=>{calls++;return '/private/source.mp4'};
 await assert.rejects(screening({...a,language:'--bad'},t,pick));
 await assert.rejects(screening({...a,offset_ms:2000},t,pick));
 await assert.rejects(screening(a,{...t,clips:[{...clip,muted:true}]},pick));
 assert.equal(calls,0);
 const run=async(cmd,args,input)=>{
  assert.deepEqual(JSON.parse(input).clips,[clip]);
  assert.ok(args.includes('--offline') && args.includes('--speech'));
  assert.equal(args[args.indexOf('--offset-ms')+1],'500');
  assert.equal(args[args.indexOf('--language')+1],calls===1?'auto':'ja');
  return Buffer.from('{"status":"needs_listening","speech_review":{"words":[1],"recheck":[]}}');
 };
 const read=async opts=>JSON.parse((await screening(opts,t,pick,run))[0].text).speech_review;
 assert.deepEqual(await read(a),{recheck:[]});
 assert.deepEqual((await read({...a,language:'ja',include_words:true})).words,[1]);
});
