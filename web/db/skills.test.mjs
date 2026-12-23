import {expect,it} from 'vitest';
import {freshDatabase,testDatabaseUrl} from '../test/pg.mjs';
import {catalog,resolve} from '../production-skills.mjs';
it('matches the task, honors exclusions and never assigns unrelated work to a specialist',()=>{
 const layers={personal:{rules:{dialogue:{enabled:false}}},project:{rules:{dialogue:{enabled:true}}}};
 expect(resolve(layers,{intent:'대사와 자막'}).map(s=>s.id)).toContain('dialogue');
 expect(resolve(layers,{intent:'자막',role:'designer'}).map(s=>s.id)).toEqual(['typography']);
 expect(resolve(layers,{role:'editor',ids:['layout']})).toEqual([]);
 expect(resolve({personal:layers.personal},{ids:['dialogue']})).toEqual([]);
 const ids=catalog({}).map(s=>s.id);
 expect(ids).toEqual(expect.arrayContaining(['analysis','channel','planning','cuts','reaction','camera','dialogue','typography','layout','sound','screening']));
 expect(new Set(ids).size).toBe(ids.length);
});
it.skipIf(!testDatabaseUrl)('persists custom skills and serializes simultaneous changes without sharing history',async()=>{
 const pg=await freshDatabase();
 try{
  await pg.stores.accounts.ensure('alice');
  const s=pg.stores.forAccount('alice').skills();
  const a={action:'patch',revision:0,key:'custom-comedy',patch:{name:'호흡',role:'editor',triggers:'티키타카, 호흡',guidance:'웃음 직전 컷을 비교'}};
  const changes=await Promise.allSettled([s.change('p',a),s.change('p',a)]);
  expect(changes.filter(x=>x.status==='fulfilled')).toHaveLength(1);
  expect(changes.find(x=>x.status==='rejected').reason.statusCode).toBe(409);
  expect(resolve(await s.read('p'),{intent:'티키타카'})[0].id).toBe(a.key);
  expect((await s.read('b')).project.rules).toEqual({});
  await expect(s.change('p',{...a,revision:1,patch:{script:'not a field'}})).rejects.toMatchObject({statusCode:400});
  await s.change('p',{action:'reset',revision:1,key:a.key});
  expect(resolve(await s.read('p'),{ids:[a.key]})).toEqual([]);
  await s.change('p',{action:'restore',revision:2,key:a.key,target:2});
  expect(resolve(await s.read('p'),{ids:[a.key]})).toHaveLength(1);
  await s.clear('p');
  expect((await s.history('p')).history).toEqual([]);
 }finally{await pg.drop()}
});
