// Fixed public feed. No cookies, API keys, project files or model calls.
const day=86400000;
const clean=s=>s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/&(amp|quot|lt|gt|apos|#39|#x27|#34);/gi,(_,k)=>({amp:'&',quot:'"',lt:'<',gt:'>',apos:"'",'#39':"'",'#x27':"'",'#34':'"'}[k.toLowerCase()])).trim();
const norm=s=>s.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
export function analyze(xml,topic,days,now=Date.now()){
  if(!xml.includes('<channel>')||!xml.includes('</rss>'))throw Error('feed');
  const items=[],seen=new Set(),outlets=new Set();
  const terms=topic.split(/\s+/).map(norm).filter(Boolean);
  for(const fragment of xml.split('<item>').slice(1,151)){
    const field=k=>clean(fragment.match(new RegExp('<'+k+'(?: [^>]*)?>([\\s\\S]*?)</'+k+'>'))?.[1]||'');
    const source=field('source'),url=field('link'),at=Date.parse(field('pubDate'));
    let title=field('title');
    if(!source||!title||!Number.isFinite(at)||at>now||at<now-days*day)continue;
    if(!/^https:\/\/news\.google\.com\/rss\/articles\/[\w-]+(?:\?[^\s]*)?$/.test(url))continue;
    if(title.endsWith(' - '+source))title=title.slice(0,-3-source.length);
    const key=norm(title);
    if(!terms.length||!terms.every(t=>key.includes(t))||seen.has(key))continue;
    seen.add(key);
    items.push({title:title.slice(0,180),url,source:source.slice(0,80),at});
  }
  items.sort((a,b)=>b.at-a.at);
  const groups=new Map();
  for(const item of items){
    outlets.add(item.source);
    for(const word of new Set(item.title.toLowerCase().match(/[가-힣a-z]{2,}/gu)||[])){
      if(terms.some(t=>word.includes(t)||t.includes(word))||/^(가장|지난|이번|오는|대한|이후|위해|통해|광년|발견|영상|포토|공식|종합|사진|단독|이유|공개|방송|오늘|다시보기|화제|뉴스|the|and|for|with|from|this|that)$/.test(word))continue;
      if(!groups.has(word))groups.set(word,new Set());
      groups.get(word).add(item.source);
    }
  }
  const signals=[...groups].filter(([,set])=>set.size>=2).sort((a,b)=>b[1].size-a[1].size).slice(0,4)
    .map(([word,set])=>({word,count:set.size,examples:items.filter(x=>x.title.toLowerCase().includes(word)).filter((x,i,a)=>a.findIndex(y=>y.source===x.source)===i).slice(0,3)}));
  return {checkedAt:now,total:items.length,outlets:outlets.size,signals,items:items.slice(0,8)};
}

export function createTrendSearch(get=fetch){
  let active=0;
  return async body=>{
    const topic=typeof body?.topic==='string'?body.topic.trim():'';
    const days=body?.days;
    if(!topic||topic.length>80||!/[\p{L}\p{N}]/u.test(topic)||/[\x00-\x1f:]/.test(topic)||![7,30].includes(days))return [400,{error:'query'}];
    if(active>=3)return [429,{error:'busy'}];
    active++;
    try{
      const params=new URLSearchParams({q:topic+' when:'+days+'d',hl:'ko',gl:'KR',ceid:'KR:ko'});
      const result=await get('https://news.google.com/rss/search?'+params,{redirect:'error',signal:AbortSignal.timeout(9000)});
      if(!result.ok||!result.body)throw Error('feed');
      let size=0;
      const parts=[];
      for await(const chunk of result.body){
        size+=chunk.length;
        if(size>2000000)throw Error('limit');
        parts.push(chunk);
      }
      return [200,analyze(Buffer.concat(parts).toString(),topic,days)];
    }catch{return [502,{error:'feed'}]}
    finally{active--}
  };
}

// Only public metadata. Fixed extractor inputs, no cookies, media, user configs or plugins.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const runTool=promisify(execFile);
async function metadata(args){
  const {stdout}=await runTool('yt-dlp',['--ignore-config','--js-runtimes','node','--no-plugin-dirs','--no-warnings','--skip-download','--flat-playlist','--socket-timeout','5','--retries','0','--print','%(.{id,title,view_count,description,channel})j',...args],
    {timeout:22000,maxBuffer:1024*1024,env:{PATH:process.platform==='darwin'?[process.env.PATH,'/opt/homebrew/bin','/usr/local/bin'].filter(Boolean).join(':'):process.env.PATH,LANG:'en_US.UTF-8'}});
  return stdout.trim().split('\n').filter(Boolean).map(line=>JSON.parse(line));
}
export function createReleaseSearch(read=metadata){
  let busy=false;
  return async ({topic,language,planning=false,candidatePool=false})=>{
    if(typeof topic!=='string'||!topic.trim()||topic.length>100||/[\x00-\x1f]/.test(topic))return [400,{error:'topic'}];
    if(busy)return [429,{error:'busy'}];
    busy=true;
    try{
      const rows=await read(['--','ytsearch20:'+topic.trim()]);
      const unique=new Map();
      for(const r of rows)if(/^[\w-]{11}$/.test(r.id)&&r.title&&Number.isSafeInteger(r.view_count)&&r.view_count>0)unique.set(r.id,r);
      const candidates=[...unique.values()];
      // For planning, preserve search relevance, keep different creators and
      // avoid treating the biggest view count as a creative recommendation.
      const top=planning?candidates.filter((v,i)=>!v.channel||candidates.findIndex(x=>x.channel===v.channel)===i).slice(0,candidatePool?12:3)
        :candidates.sort((a,b)=>b.view_count-a.view_count).slice(0,3);
      if(!top.length)return [404,{error:'empty'}];
      const localized=language==='ko'?await read(['--extractor-args','youtube:lang=ko','--',...top.map(r=>'https://www.youtube.com/watch?v='+r.id)]).catch(()=>[]):[];
      const items=top.map(r=>{
        const src=localized.find(item=>item.id===r.id&&item.title)??r;
        return {id:r.id,title:src.title.slice(0,100),views:r.view_count,channel:String(r.channel||'').slice(0,60),
          excerpt:String(src.description||'').replace(/https?:\/\/\S+|\S+@\S+/g,'').replace(/\s+/g,' ').trim().slice(0,130)};
      });
      return [200,{items,checkedAt:Date.now(),sample:unique.size}];
    }catch(e){return [503,{error:e.code==='ENOENT'?'missingTool':'unavailable'}]}
    finally{busy=false}
  };
}
