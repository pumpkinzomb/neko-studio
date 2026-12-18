import {it,expect} from 'vitest';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {request} from 'node:http';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

it('separates accounts, provider settings, media, edits and project access via HTTP',async()=>{
  const cwd=await mkdtemp(path.join(tmpdir(),'studio-account-'));
  const child=spawn(process.execPath,[fileURLToPath(new URL('./accounts.mjs',import.meta.url))],{
    cwd,env:{NEKO_ACCOUNT_HOME:cwd,PATH:process.env.PATH,NEKO_ACCOUNT_PORT:'0',VIMAX_PYTHON_CMD:process.env.VIMAX_PYTHON_CMD||'python3',VIMAX_API_KEY:'not-for-accounts'},stdio:['ignore','pipe','inherit']});
  try{
    const port=Number(String((await once(child.stdout,'data'))[0]).trim().split(':').at(-1));
    const call=(who,route,cookie='',method='GET',payload='',origin=who)=>new Promise((resolve,reject)=>{
      const host=who+'.localhost:'+port;
      const req=request({hostname:'127.0.0.1',port,method,path:route,headers:{host,cookie,origin:'http://'+origin+'.localhost:'+port,
        'content-type':route.startsWith('/auth/')?'application/x-www-form-urlencoded':'application/json'}},res=>{
        let text='';res.on('data',c=>text+=c);res.on('end',()=>resolve({status:res.statusCode,text,cookie:res.headers['set-cookie']?.[0].split(';')[0],json:()=>JSON.parse(text)}));
      });req.on('error',reject);req.end(typeof payload==='string'?payload:JSON.stringify(payload));
    });
    expect((await call('127.0.0.1','/healthz')).status).toBe(403);
    expect((await fetch('http://127.0.0.1:'+port+'/healthz')).status).toBe(200);
    const pass='password='+randomUUID();
    const a=(await call('alice','/auth/create','','POST',pass)).cookie;
    const b=(await call('bobby','/auth/create','','POST','password='+randomUUID())).cookie;
    expect(a).toBeTruthy();expect(b).toBeTruthy();
    expect((await call('alice','/api/config')).status).toBe(401);
    expect((await call('alice','/api/config',b)).status).toBe(401);
    const A=(...args)=>call('alice',args[0],a,...args.slice(1));
    const B=(...args)=>call('bobby',args[0],b,...args.slice(1));
    expect((await call('alice','/api/publishing/status',b)).status).toBe(401);
    expect(Object.keys((await A('/api/publishing/status')).json().channels).sort()).toEqual(['instagram','tiktok','youtube']);
    const marker=randomUUID();
    const config=await A('/api/config','PUT',{sections:{llm:{api_key:marker,model:'account-a'}}});
    expect(config.status).toBe(200);expect(config.text).not.toContain(marker);
    expect((await A('/api/config')).json().sections.llm.has_api_key).toBe(true);
    expect((await B('/api/config')).json().sections.llm.has_api_key).toBe(false);
    expect((await B('/api/config','PUT',{},'alice')).status).toBe(403);
    const enc=await readFile(path.join(cwd,'.vimax/accounts/alice/work/configs/providers.enc'),'utf8');
    expect(enc).not.toContain(marker);
    expect((await A('/api/director','POST',{billing:'credits'})).status).toBe(409);
    expect((await B('/api/director')).json().configured).toBe(false);
    const created=await A('/api/agent/start','POST',{projectName:'Test film',newSession:true});
    expect(created.status,created.text).toBe(200);
    const id=created.json().sessionId;
    expect((await A('/api/sessions')).text).toContain(id);
    expect((await B('/api/sessions')).json().sessions).toEqual([]);
    const file='/api/artifact?session='+id+'&path=uploads/demo.txt';
    expect((await A('/api/uploads?session='+id+'&name=demo.txt','POST','only A')).status).toBeLessThan(300);
    expect((await A(file)).text).toBe('only A');
    expect((await B(file)).status).toBe(404);
    expect((await B('/api/sessions?session='+id,'DELETE')).status).toBe(404);
    const fields=Object.fromEntries(['captions','transitions','look','links','music','offset','review','layout'].map(k=>[k,null]));
    const snapshot={session:id,revision:0,data:{work:'work',fields}};
    expect((await A('/api/studio-edits','PUT',snapshot)).status).toBe(200);
    expect((await B('/api/studio-edits','PUT',snapshot)).status).toBe(404);
    expect((await A('/api/studio-edits','PUT',snapshot)).status).toBe(409);
    expect((await A('/auth/logout','POST')).status).toBe(303);
    expect((await A('/api/config')).status).toBe(401);
    expect((await call('alice','/auth/login','','POST','password='+randomUUID())).status).toBe(401);
    const fresh=(await call('alice','/auth/login','','POST',pass)).cookie;
    expect((await call('alice','/api/sessions',fresh)).text).toContain(id);
    expect((await call('alice','/api/config',fresh)).json().sections.llm.model).toBe('account-a');
    expect((await call('alice','/api/director',fresh)).json().configured).toBe(true);
    expect((await call('alice','/api/config',fresh,'PUT',{sections:{llm:{remove_key:'yes'}}})).json().sections.llm.has_api_key).toBe(false);
    expect((await call('alice','/api/director',fresh)).json().configured).toBe(false);
  }finally{
    if(child.exitCode===null){const end=once(child,'exit');child.kill();await end}
    await rm(cwd,{recursive:true,force:true});
  }
},30000);
