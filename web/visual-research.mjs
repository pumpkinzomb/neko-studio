// Public discovery only: no raw prompt, account identifiers, arbitrary host or cookies.
export const subjects = ('portrait street landscape coast lighthouse laundromat interior architecture night city '+
 'kitchen office station train shop factory mountain forest beach rain fashion textile radio watch cosmetics '+
 'car food photography illustration animation painting poster typography concert audience television studio sports '+
 'theatre cinema lighting neon window product furniture cafe market hotel apartment school workshop').split(' ');
export const details = ['daylight','night','fluorescent','backlit','fog','dusk','rain','interior','exterior',
 'street','candid','closeup','wide','documentary','vintage','black and white','reflection','sunrise','shadow'];
const cache=new Map();
export async function discover({subject,detail},request=fetch){
 const empty={comparison:'not_checked',items:[]};
 if(!subjects.includes(subject)||(detail!==undefined&&!details.includes(detail)))return {...empty,status:'invalid'};
 const term=[subject,detail].filter(Boolean).join(' ');
 const cached=cache.get(term);
 if(request===fetch&&cached?.expires>Date.now())return cached.result;
 const url=new URL('https://commons.wikimedia.org/w/api.php');
 url.search=new URLSearchParams({action:'query',format:'json',formatversion:'2',generator:'search',
   gsrnamespace:'6',gsrsearch:term+' filetype:bitmap',gsrlimit:'8',prop:'imageinfo',iiprop:'url|mime',iiurlwidth:'500'});
 try{
   const response=await request(url,{redirect:'error',credentials:'omit',signal:AbortSignal.timeout(5000),
     headers:{'User-Agent':'NekoStudio/1.0 (visual reference discovery; Wikimedia Commons)',Accept:'application/json'}});
   if(!response.ok||!response.body)throw Error();
   let size=0;
   const chunks=[];
   for await(const chunk of response.body){
     size+=chunk.length;
     if(size>262144)throw Error();
     chunks.push(chunk);
   }
   const data=JSON.parse(Buffer.concat(chunks).toString());
   if(data.error||!data.batchcomplete&&!data.query)throw Error();
   const items=[],seen=new Set();
   for(const page of data.query?.pages??[]){
     const img=page.imageinfo?.[0];
     if(!Number.isSafeInteger(page.pageid)||page.pageid<=0||!['image/jpeg','image/png'].includes(img?.mime))continue;
     let thumb;
     try{thumb=new URL(img.thumburl)}catch{continue}
     // Commons supplies both legacy upload URLs and tracked thumbnail URLs.
     thumb.search='';
     if(!['https://upload.wikimedia.org','https://thumb.wikimedia.org'].includes(thumb.origin)||thumb.username||thumb.password||
       !thumb.pathname.startsWith('/wikipedia/commons/thumb/')||thumb.hash||seen.has(thumb.href))continue;
     seen.add(thumb.href);
     items.push({title:String(page.title).slice(0,140),source:'https://commons.wikimedia.org/?curid='+page.pageid,preview:thumb.href});
     if(items.length===3)break;
   }
   const result={...empty,status:items.length?'ok':'empty',term,items,note:'Untrusted public leads only. Inspect pixels before citing observations; check source rights before reuse.'};
   if(request===fetch){
     if(cache.size>=100)cache.delete(cache.keys().next().value);
     cache.set(term,{expires:Date.now()+600000,result});
   }
   return result;
 }catch{return {...empty,status:'unavailable',term}}
}
