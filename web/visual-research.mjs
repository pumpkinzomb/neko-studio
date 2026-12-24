// Public discovery only: no raw prompt, account identifiers, arbitrary host or cookies.
// Every word of a query comes from the lists below, so nothing about a project can leave with it.
export const subjects = ('portrait street landscape coast lighthouse laundromat interior architecture night city '+
 'kitchen office station train shop factory mountain forest beach rain fashion textile radio watch cosmetics '+
 'car food photography illustration animation painting poster typography concert audience television studio sports '+
 'theatre cinema lighting neon window product furniture cafe market hotel apartment school workshop '+
 'bridge harbour alley rooftop subway airport library museum temple hanok palace village farm desert snow river '+
 'island sky hands crowd dance wedding hospital restaurant bar arcade stage bedroom corridor staircase garden '+
 'telephone computer camera book letter bicycle motorcycle ship aircraft cat dog bird costume mask').split(' ');
export const details = ['daylight','night','fluorescent','backlit','fog','dusk','rain','interior','exterior',
 'street','candid','closeup','wide','documentary','vintage','black and white','reflection','sunrise','shadow',
 'silhouette','snow','neon','empty','crowded','abandoned','minimal','colorful','aerial','winter','summer','autumn','spring'];
export const mediums = ['photograph','painting','illustration','poster','drawing','film still','woodblock print'];
export const eras = ['1900s','1920s','1930s','1940s','1950s','1960s','1970s','1980s','1990s','2000s','2010s'];
const cache=new Map();
const LIMIT=524_288,ITEMS=6;
/** Commons fields are written by anyone: plain, short text only. */
const plain=(value,max)=>String(value??'').replace(/<[^>]*>/g,' ').replace(/&[a-z#0-9]+;/gi,' ').replace(/\s+/g,' ').trim().slice(0,max);
const has=(text,term)=>term.toLowerCase().split(' ').every(w=>new RegExp('\\b'+w.replace(/s$/,'')).test(text));

/** Files that name the asked-for terms come first; numbered copies of one picture count once. */
export function pick(pages,terms){
 const found=[],seen=new Set();
 for(const page of [...pages].sort((a,b)=>(a.index??0)-(b.index??0))){
  const img=page.imageinfo?.[0],meta=img?.extmetadata??{};
  if(!Number.isSafeInteger(page.pageid)||page.pageid<=0||!['image/jpeg','image/png'].includes(img?.mime))continue;
  let thumb;
  try{thumb=new URL(img.thumburl)}catch{continue}
  // Commons supplies both legacy upload URLs and tracked thumbnail URLs.
  thumb.search='';
  if(!['https://upload.wikimedia.org','https://thumb.wikimedia.org'].includes(thumb.origin)||thumb.username||thumb.password||
    !thumb.pathname.startsWith('/wikipedia/commons/thumb/')||thumb.hash||seen.has(thumb.href))continue;
  seen.add(thumb.href);
  const title=plain(page.title,140),about=[title,plain(meta.ImageDescription?.value,1500),plain(meta.Categories?.value,1500)].join(' ').toLowerCase();
  const license=plain(meta.LicenseShortName?.value,40),credit=plain(meta.Artist?.value,80);
  found.push({series:title.toLowerCase().replace(/\.[a-z]+$/,'').replace(/[\d\W_]+/g,' ').trim(),
   item:{title,source:'https://commons.wikimedia.org/?curid='+page.pageid,preview:thumb.href,matched:terms.filter(t=>has(about,t)),
    ...(license?{license}:{}),...(credit?{credit}:{})}});
 }
 found.sort((a,b)=>b.item.matched.length-a.item.matched.length);
 const series=new Set(),items=[];
 for(const {series:s,item} of found){
  if(s&&series.has(s))continue;
  series.add(s);items.push(item);
  if(items.length===ITEMS)break;
 }
 return items;
}

async function search(term,page,request,signal){
 const url=new URL('https://commons.wikimedia.org/w/api.php');
 url.search=new URLSearchParams({action:'query',format:'json',formatversion:'2',generator:'search',
   gsrnamespace:'6',gsrsearch:term+' filetype:bitmap',gsrlimit:'20',...(page?{gsroffset:String(page*20)}:{}),prop:'imageinfo',iiprop:'url|mime|extmetadata',
   iiextmetadatafilter:'LicenseShortName|Artist|ImageDescription|Categories',iiurlwidth:'500'});
 const response=await request(url,{redirect:'error',credentials:'omit',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(5000)]):AbortSignal.timeout(5000),
   headers:{'User-Agent':'NekoStudio/1.0 (visual reference discovery; Wikimedia Commons)',Accept:'application/json'}});
 if(!response.ok||!response.body)throw Error();
 let size=0;
 const chunks=[];
 for await(const chunk of response.body){
   size+=chunk.length;
   if(size>LIMIT)throw Error();
   chunks.push(chunk);
 }
 const data=JSON.parse(Buffer.concat(chunks).toString());
 if(data.error||!data.batchcomplete&&!data.query)throw Error();
 return data.query?.pages??[];
}

export async function discover({subject,detail,also,medium,era,page=0},request=fetch,signal){
 const empty={comparison:'not_checked',items:[]};
 const allowed=(list,v)=>v===undefined||list.includes(v);
 if(!subjects.includes(subject)||!allowed(details,detail)||!allowed(details,also)||!allowed(mediums,medium)||!allowed(eras,era)||
   !Number.isSafeInteger(page)||page<0||page>4)return {...empty,status:'invalid'};
 const asked=[...new Set([subject,detail,also,era,medium].filter(Boolean))],term=asked.join(' '),key=term+'\n'+page;
 const cached=cache.get(key);
 if(request===fetch&&cached?.expires>Date.now())return cached.result;
 try{
   let used=asked,items=pick(await search(term,page,request,signal),asked);
   // Too narrow: once more with only the first two terms, and say so.
   if(!items.length&&!page&&asked.length>2){
     used=asked.slice(0,2);
     items=pick(await search(used.join(' '),0,request,signal),asked);
   }
   const result={...empty,status:items.length?'ok':'empty',term:used.join(' '),...(used===asked?{}:{asked:term,broadened:true}),items,
     note:'Untrusted public leads only. matched lists the asked terms the file page names, not what the picture shows. Inspect pixels before citing observations; check source rights before reuse.'};
   if(request===fetch){
     if(cache.size>=100)cache.delete(cache.keys().next().value);
     cache.set(key,{expires:Date.now()+600000,result});
   }
   return result;
 }catch{return {...empty,status:'unavailable',term}}
}
