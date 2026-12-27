import {afterEach,expect,it,vi} from 'vitest';
import {bindingKey,trayKey} from './references';
import {confirmLegacyBindings,checkedReferences,legacyReferences,migrationGaps,projectReferences,shotBinding,type ProjectReferences} from './projectReferences';

const a='uploads/a.png',b='uploads/b.png';
const assets=[a,b].map(path=>({path,kind:'prop' as const,note:'test'}));
const state:ProjectReferences={version:3,assets,imported:true,bindings:{one:[],two:[b]}};
function local(){
  const values=new Map([[trayKey('p'),JSON.stringify({assets})],
    ...['one','two','other','_draft'].map(id=>[bindingKey('p',id),JSON.stringify([a,b])] as [string,string])]);
  return {getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value);},removeItem:(key:string)=>{values.delete(key);}};
}
afterEach(()=>vi.unstubAllGlobals());
it('imports only known production shots and requires resolution for partial and empty results without altering v1',()=>{
  const storage=local(),legacy=legacyReferences(storage,'p',['one','two','_draft']);
  expect(legacy.bindings).toEqual({one:[a,b],two:[a,b]});
  expect(migrationGaps(storage,'p',legacy.bindings,state)).toEqual(['one','two']);
  expect(migrationGaps(storage,'p',legacy.bindings,state)).toEqual(['one','two']);
  migrationGaps(storage,'p',{one:[a,b]},state,true);
  expect(migrationGaps(storage,'p',legacy.bindings,state)).toEqual(['two']);
  expect(shotBinding(state,'one')).toEqual([]);
  expect(legacyReferences(storage,'p',['one','two'])).toEqual(legacy);
  expect(storage.getItem(bindingKey('p',undefined))).toBe(JSON.stringify([a,b]));
});
it('does not revive a migrated binding after a server detach',()=>{
  const storage=local(),legacy=legacyReferences(storage,'p',['one']);
  expect(migrationGaps(storage,'p',legacy.bindings,{...state,bindings:legacy.bindings})).toEqual([]);
  expect(migrationGaps(storage,'p',legacy.bindings,state)).toEqual([]);
  expect(shotBinding(state,'one')).toEqual([]);
});
it('rejects malformed responses and unreadable legacy data',()=>{
  expect(()=>checkedReferences({...state,bindings:{one:[a,a]}})).toThrow();
  expect(()=>checkedReferences({...state,assets:[...assets,assets[0]]})).toThrow();
  expect(()=>legacyReferences(undefined,'p',['one'])).toThrow();
});
it('sends the exact versioned replacement, without replay on conflict',async()=>{
  const request=vi.fn().mockResolvedValueOnce(Response.json(state)).mockResolvedValueOnce(Response.json({error:'conflict'},{status:409}));
  vi.stubGlobal('fetch',request);
  expect(await projectReferences('p')).toEqual(state);
  const edit={action:'replace' as const,from:a,to:b,shots:['one','two'],version:3};
  await expect(projectReferences('p',undefined,edit)).rejects.toThrow('conflict');
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls[1]).toEqual(['/api/shot-references?session=p',expect.objectContaining({method:'POST',mode:'same-origin',body:JSON.stringify(edit)})]);
});

it('leaves changed local lists unconfirmed until the displayed snapshot is reconciled',()=>{
  const storage=local(),seen=legacyReferences(storage,'p',['one','two']);
  storage.setItem(bindingKey('p','one'),JSON.stringify([b]));
  expect(confirmLegacyBindings(storage,'p',['one','two'],seen,state)).toBe(false);
  const current=legacyReferences(storage,'p',['one','two']);
  expect(migrationGaps(storage,'p',current.bindings,state)).toEqual(['one','two']);
  expect(confirmLegacyBindings(storage,'p',['one','two'],current,state)).toBe(true);
  expect(migrationGaps(storage,'p',current.bindings,state)).toEqual([]);
});
