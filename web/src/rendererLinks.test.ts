import {afterEach,expect,it,vi} from 'vitest';
import {fromRenderer,projectSourceIds,registerProjectSources} from './rendererLinks';
import {connectFile,localId} from './localMedia';

afterEach(()=>vi.unstubAllGlobals());
it('shares only device ids and filters invalid or duplicate entries',async()=>{
  const id='local/'+'1'.repeat(64)+'.mp4';
  const fetcher=vi.fn().mockResolvedValueOnce(Response.json({added:true}))
    .mockResolvedValueOnce(Response.json({ids:[id,id,'/Users/private.mp4',null,'local/invalid.mp4']}));
  vi.stubGlobal('fetch',fetcher);
  await registerProjectSources('p1',[id]);
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({project:'p1',ids:[id]});
  expect(await projectSourceIds('p1',new AbortController().signal)).toEqual([id]);
});
it('accepts only missing local files, using ephemeral loopback URLs without credentials',async()=>{
  const file=new File(['sample'],'A.mp4');
  const id=await localId(file), token='a'.repeat(64);
  const fetcher=vi.fn().mockResolvedValueOnce(Response.json({port:55123,token,ids:[id,'../x']}))
    .mockResolvedValueOnce(new Response(file,{headers:{'content-length':'6','x-source-name':'A.mp4'}}));
  vi.stubGlobal('fetch',fetcher);
  const attach=vi.fn(async(f:File,key:string)=>{
    const a=await connectFile(f,new Set([key]));
    expect(a?.path).toBe(id);
    if(a)URL.revokeObjectURL(a.url);
  });
  await fromRenderer('p1',[id],new AbortController().signal,attach);
  expect(attach).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[1]).toEqual(['http://127.0.0.1:55123/source/'+token+'/'+id.slice(6),
    expect.objectContaining({cache:'no-store',credentials:'omit',redirect:'error'})]);
});
it('distinguishes changed and missing without mistaking an offline device for loss',async()=>{
  const ids=['a','b','c'].map(x=>'local/'+x.repeat(64)+'.mp4');
  const fetcher=vi.fn().mockResolvedValueOnce(Response.json({port:50123,token:'a'.repeat(64),ids}));
  for(const status of [409,410,503])fetcher.mockResolvedValueOnce(new Response(null,{status}));
  vi.stubGlobal('fetch',fetcher);
  const report=vi.fn(),attach=vi.fn();
  await fromRenderer('p',ids,new AbortController().signal,attach,report);
  expect(report.mock.calls).toEqual([[ids[0],'changed'],[ids[1],'missing']]);
  expect(attach).not.toHaveBeenCalled();
});
it('ignores a malformed port and an aborted project switch',async()=>{
  const fetcher=vi.fn().mockResolvedValueOnce(Response.json({port:'443/other',token:'a'.repeat(64),ids:[]}));
  vi.stubGlobal('fetch',fetcher);
  const c=new AbortController(), attach=vi.fn();
  await fromRenderer('p1',['a'],c.signal,attach);
  c.abort();
  await fromRenderer('p2',['b'],c.signal,attach);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(attach).not.toHaveBeenCalled();
});

it('attaches a 12 GiB original without downloading it or accepting a remote URL',async()=>{
  const id='local/'+'c'.repeat(64)+'.mp4',key='d'.repeat(64);
  for(const value of [key,'https://other.test/stream']){
    const res=new Response(null,{status:204,headers:{'X-Source-Stream':value,'X-Source-Name':'long.mp4','X-Source-Size':String(12*1024**3)}});
    const blob=vi.spyOn(res,'blob');
    const fetcher=vi.fn().mockResolvedValueOnce(Response.json({port:55123,token:'a'.repeat(64),ids:[id]})).mockResolvedValueOnce(res);
    vi.stubGlobal('fetch',fetcher);
    const attach=vi.fn(),stream=vi.fn();
    await fromRenderer('p1',[id],new AbortController().signal,attach,undefined,stream);
    expect(fetcher.mock.calls[1][0]).toMatch(/\?stream=1$/);
    expect(blob).not.toHaveBeenCalled();
    expect(attach).not.toHaveBeenCalled();
    if(value===key)expect(stream).toHaveBeenCalledWith(expect.objectContaining({size:12*1024**3,path:id,kind:'video',url:'http://127.0.0.1:55123/stream/'+key+'/'+id.slice(6)}));
    else expect(stream).not.toHaveBeenCalled();
  }
});
