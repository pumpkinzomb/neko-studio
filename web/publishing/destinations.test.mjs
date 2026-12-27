import {it,expect} from 'vitest';
import {destinations} from './destinations.mjs';
const grant=(accountId,binding)=>({binding,accountId,label:'same',accessToken:'private-'+binding,expiresAt:100});

it('shares one refresh per binding and cannot resurrect a detached or replaced grant',async()=>{
 const old={...grant('one','old'),refreshToken:'private'};
 const user={tokens:{tiktok:[old]},save(){}};
 const links=destinations({account:user,now:()=>101});
 const gate=Promise.withResolvers();let calls=0;
 const adapter={id:'tiktok',renew:async t=>{calls++;await gate.promise;return {...t,expiresAt:500}}};
 const first=links.acquire(user,adapter,'old'),second=links.acquire(user,adapter,'old');
 expect(calls).toBe(1);
 links.detach(user,'tiktok','old');
 gate.resolve();
 expect((await Promise.allSettled([first,second])).map(r=>r.reason.code)).toEqual(['connectionChanged','connectionChanged']);
 expect(links.status(user,'tiktok').accounts).toHaveLength(0);
 links.attach(user,'tiktok',{mode:'add'},old);
 await expect(links.acquire(user,{...adapter,renew:async t=>({...t,accountId:'another'})},'old')).rejects.toMatchObject({code:'connectionChanged'});
 expect(links.status(user,'tiktok').accounts[0].reconnect).toBe(true);
});

it('stores sandbox and production grants independently even when provider identities match',()=>{
  const user={save(){},tokens:{tiktok:grant('one','prod')}};
  const prod=destinations({account:user,now:()=>0});
  const test=destinations({account:{...user,tiktokSandbox:true},now:()=>0});
  expect(test.status(user,'tiktok').accounts).toEqual([]);
  test.attach(user,'tiktok',{mode:'add'},grant('one','sand'));
  expect(test.status(user,'tiktok')).toMatchObject({sandbox:true,binding:'sand'});
  expect(prod.status(user,'tiktok').binding).toBe('prod');
  expect(()=>test.live(user,'tiktok','prod')).toThrow();
  expect(()=>prod.detach(user,'tiktok','sand')).toThrow();
  test.detach(user,'tiktok','sand');
  expect(prod.live(user,'tiktok','prod').accountId).toBe('one');
});
it('rolls back save failures and rejects obsolete callbacks without expiring a new grant',()=>{
  let now=0,broken=false;
  const user={tokens:{youtube:grant('a','old')},save(){if(broken)throw Error('disk')}};
  const links=destinations({account:user,now:()=>now});
  const old=links.live(user,'youtube','old');
  const pending=links.prepare(user,'youtube',{mode:'reconnect',binding:'old'});
  links.attach(user,'youtube',{mode:'add'},{...grant('b','second'),expiresAt:200});
  broken=true;
  expect(()=>links.attach(user,'youtube',pending,grant('a','failed'))).toThrow('disk');
  expect(()=>links.detach(user,'youtube','old')).toThrow('disk');
  expect(links.live(user,'youtube','old')).toBe(old);
  broken=false;now=101;
  const state=links.status(user,'youtube');
  expect(state.accounts.map(a=>a.connected)).toEqual([false,true]);
  expect(JSON.stringify(user.tokens)).not.toContain('private-old');
  expect(JSON.stringify(state)).not.toContain('private-');
  links.attach(user,'youtube',pending,{...grant('a','fresh'),expiresAt:200});
  links.expire(user,'youtube',old);
  expect(links.live(user,'youtube','fresh').accountId).toBe('a');
  expect(()=>links.attach(user,'youtube',pending,grant('a','stale'))).toThrow();
  expect(()=>links.detach(user,'youtube','old')).toThrow();
  expect(links.status(user,'youtube').accounts.map(a=>a.binding)).toEqual(['fresh','second']);
});
it('requires an explicit target after a second account is removed',()=>{
  const user={tokens:{}},links=destinations({now:()=>0});
  for(const id of ['a','b'])links.attach(user,'instagram',{mode:'add'},grant(id,id));
  links.detach(user,'instagram','a');
  expect(()=>links.live(user,'instagram')).toThrow();
  expect(()=>links.detach(user,'instagram')).toThrow();
  expect(()=>links.prepare(user,'instagram',{})).toThrow();
  expect(links.live(user,'instagram','b').binding).toBe('b');
});
