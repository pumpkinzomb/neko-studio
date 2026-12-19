import {it,expect} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {measure,usageStore} from './pd-usage.mjs';
import {createDirectorRoute} from './director.mjs';
import {Readable} from 'node:stream';
import {EventEmitter} from 'node:events';
const endpoint={baseUrl:'https://api.openai.com/v1',model:'gpt-6.3-astra',apiKey:'private-value'};
const usage={prompt_tokens:1000,prompt_tokens_details:{cached_tokens:200},completion_tokens:100};
it('counts cached input once; stays unknown outside known pricing',()=>{
  expect(measure(endpoint,{usage}).usd).toBeCloseTo(.01048,8);
  for(const p of [{},{usage,model:'unknown'},{usage,service_tier:'priority'},{usage:{...usage,prompt_tokens:90}}])
    expect(measure(endpoint,p).usd).toBeNull();
  expect(measure({...endpoint,baseUrl:'https://example.org'},{usage}).usd).toBeNull();
  expect(measure({...endpoint,baseUrl:'https://openrouter.ai/api/v1'},{usage:{...usage,cost:.02}}).usd).toBe(.02);
});
it('records paid invalid answers, excludes preflight failures and isolates projects after restart',async()=>{
  const root=mkdtempSync(join(tmpdir(),'pd-meter-'));
  let db=usageStore(root);
  try{
    const route=createDirectorRoute({usageStore:db,loadEndpoint:async()=>endpoint,fetchImpl:async()=>Response.json({usage,choices:[{message:{content:'not JSON'}}]})});
    for(const consent of [false,true]){
      const req=Readable.from([Buffer.from(JSON.stringify({kind:'release',title:'hidden-title',brief:'hidden-brief',consent}))]);
      req.headers={'content-type':'application/json','x-neko-project':'p1'};
      const res=Object.assign(new EventEmitter(),{writeHead(){},end(){}});
      await route.run(req,res,'https://localhost');
    }
    db.close();db=usageStore(root);
    expect(db.summary('p2')).toEqual([]);
    expect(db.summary('p1')).toMatchObject([{calls:1,kind:'release',failed:1,input:1000,output:100}]);
    db.record('p1','edit',endpoint,undefined,'failed');
    expect(db.summary('p1').find(x=>x.kind==='edit').usd).toBeNull();
  }finally{db.close();rmSync(root,{recursive:true,force:true})}
});
