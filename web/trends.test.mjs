import {it,expect,vi} from 'vitest';
import {analyze,createTrendSearch} from './trends.mjs';
import {createFootageSearch} from './trends.mjs';
import {resolve} from './production-skills.mjs';
import {createProjectTools} from './project-tools.mjs';
it('finds public shots in multiple languages and keeps evidence distinct from resolution',async()=>{
 const row={id:'abcdefghijk',title:'Tailor',channel:'Channel',duration:13,description:'Scene https://example.com private@example.com'};
 const read=vi.fn(async ([dash,q],{probe})=>{
  expect(dash).toBe('--');
  if(q.includes('missing'))throw Error('offline');
  if(probe)return [{...row,width:854,height:480,formats:[{format_id:'244',acodec:'none',vcodec:'vp9',width:854,height:480,tbr:350},{acodec:'aac',vcodec:'none'}]}];
  return [row,{...row,id:'bad'}];
 });
 const search=createFootageSearch(read);
 const tools=createProjectTools({home:'.',stores:{},readProjects:async()=>({sessions:[{sessionId:'mine'}]}),services:{footageSearch:search}});
 const call=args=>tools.call('footage_search',{project_id:'mine',...args},{source:'mcp'});
 expect(resolve({},{intent:'영화 소스 검색해줘'})[0].id).toBe('footage');
 expect((await call({project_id:'other',queries:['public']})).status).toBe('not_found');
 expect((await call({queries:['https://example.com']})).status).toBe('invalid');
 expect((await call({queries:['secret'],blind_source:true})).status).toBe('forbidden');
 expect((await call({video_ids:['bad']})).status).toBe('invalid');
 expect((await call({video_ids:[row.id],queries:['movie']})).status).toBe('invalid');
 expect(read).not.toHaveBeenCalled();
 const result=await call({queries:['양복점','tailor','missing']});
 expect(result).toMatchObject({status:'ok',failed:[2],items:[{matches:[0,1],description:'Scene'}],visual_check:'not_checked'});
 const info=await call({video_ids:[row.id]});
 expect(info.items[0]).toMatchObject({format:{height:480},alternatives:[{id:'244',codec:'vp9'}]});
 expect((await call({queries:['missing']})).status).toBe('unavailable');
});
const now=Date.UTC(2026,11,18);
const xml=(...items)=>'<rss><channel>'+items.join('')+'</channel></rss>';
const item=(title,source,age=1,url='https://news.google.com/rss/articles/'+source)=>'<item><title>'+title+' - '+source+'</title><source url="x">'+source+'</source><link>'+url+'</link><pubDate>'+new Date(now-age*86400000).toUTCString()+'</pubDate></item>';
it('deduplicates titles, excludes irrelevant, future, stale and external URLs',()=>{
 const report=analyze(xml(item('런닝맨 이대호','one'),item('런닝맨 이대호!','two'),item('런닝맨 출연','bad',8),item('런닝맨 내일','bad',-1),item('런닝맨 외부','bad',1,'https://invalid/'),item('예능','bad')),'런닝맨',7,now);
 expect(report.total).toBe(1);
 expect(report.signals).toEqual([]);
});
it('counts outlets rather than articles, keeps examples',()=>{
 const r=analyze(xml(item('블랙홀 중력파 관측','a'),item('블랙홀 중력파 실험','a'),item('블랙홀 중력파 연구','b')),'블랙홀',7,now);
 expect(r.signals.map(x=>[x.word,x.count,x.examples.length])).toEqual([['중력파',2,2]]);
});
it('empty feed is not a failed request',async()=>{
 const run=createTrendSearch(async()=>new Response(xml()));
 expect((await run({topic:'리센느',days:30}))[1].total).toBe(0);
 for(const content of ['bad','x'.repeat(2000001)])expect((await createTrendSearch(async()=>new Response(content))({topic:'abc',days:7}))[0]).toBe(502);
});
it('only sends the selected query and window',async()=>{
 const get=vi.fn(async()=>new Response(xml()));
 const run=createTrendSearch(get);
 for(const body of [null,{days:7,topic:' '},{days:8,topic:'abc'},{days:7,topic:'site:abc'}])expect((await run(body))[0]).toBe(400);
 await run({topic:'예능',days:7,idea:'private'});
 expect(get).toHaveBeenCalledTimes(1);
 const url=new URL(get.mock.calls[0][0]);
 expect(url.hostname).toBe('news.google.com');
 expect(url.searchParams.get('q')).toBe('예능 when:7d');
 expect(url.href).not.toContain('private');
});

import {createReleaseSearch} from './trends.mjs';
it('compares unique videos with real view counts and localizes only the top three',async()=>{
  const rows=[1,4,2,3,4,null].map(n=>({id:'v'+String(n).padStart(10,'0'),view_count:n,title:'title '+n}));
  const search=createReleaseSearch(async args=>args.includes('--extractor-args')?
    [{id:rows[1].id,title:'한국어 제목',description:'한 줄 https://example.com'}]:rows);
  const [status,data]=await search({topic:'film',language:'ko'});
  expect(status).toBe(200);expect(data.sample).toBe(4);
  expect(data.items.map(i=>i.views)).toEqual([4,3,2]);
  expect(data.items[0]).toMatchObject({title:'한국어 제목',excerpt:'한 줄'});
});
it('does not invent references on empty, invalid or failed searches',async()=>{
  expect((await createReleaseSearch(async()=>[])({topic:'abc'}))[0]).toBe(404);
  expect((await createReleaseSearch()({topic:' '}))[0]).toBe(400);
  expect((await createReleaseSearch(async()=>{throw Error()})({topic:'abc'}))[0]).toBe(503);
});
