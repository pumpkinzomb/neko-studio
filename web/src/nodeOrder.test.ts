import {it,expect} from 'vitest';
import {linkMove} from './nodeOrder';
it('connecting either direction produces one chain without duplicate or dropped shots',()=>{
 const ids=['a','b','c','d'];
 for(const a of ids)for(const b of ids){
  const m=linkMove(ids,a,b),x=[...ids];
  if(m)x.splice(m.to,0,...x.splice(m.from,1));
  expect([...x].sort()).toEqual(ids);
  if(a!==b)expect(x[x.indexOf(a)+1]).toBe(b);
  else expect(m).toBeUndefined();
 }
 expect(linkMove(ids,'missing','a')).toBeUndefined();
 expect(linkMove(ids,'a','b')).toBeUndefined();
});
