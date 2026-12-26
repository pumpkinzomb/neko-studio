// Photographs the built example page (see pictures.mjs) for the signed-out home, then the share image with one of those in it.
//   node capture.mjs <page folder> <output folder> [part-of-name]
// Needs only Node and a chrome-headless-shell (browser.mjs), so an image build can run it without node_modules.
// Headless only. No account, server data, network or sound is used.
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import {mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {openBrowser} from './browser.mjs';

// One picture for wide pages. Phones get the editor's own phone layout in two: the edit, then the conversation.
// `height` is the height of the picture; google-entry.mjs reserves exactly this space.
// English tool labels need a second row in the timeline, so it gets the height of that row.
const SIZES={
  wide:{width:1340,height:860,scale:2,timeline:{ko:322,en:350}},
  phone:{width:390,height:571,scale:2.5,mobile:true,from:'.m-monitor'},
  chat:{width:390,height:452,scale:2.5,mobile:true,chat:true},
  // Three moments of the chat (example.ts), without the panel around them. Korean says the same in fewer lines.
  ...Object.fromEntries([1,2,3].map(video=>['video'+video,{width:390,height:{ko:238,en:276},scale:2.5,mobile:true,chat:true,video}])),
};
const SHARE='og.png',QUALITY=88;
const JOBS=['ko','en'].flatMap(lang=>['light','dark'].flatMap(theme=>Object.keys(SIZES).map(size=>({lang,theme,size,name:`editor-${lang}-${theme}-${size}.webp`}))));
/** Every file a complete run writes. */
export const PICTURES=[...JOBS.map(j=>j.name),SHARE];
// With both side panels hidden, src/editor.css leaves the player in a zero-width column. Placed where that grid means it to be.
const STYLE='@media(min-width:761px){.manual.nle .nle-player{grid-column:3}}';
const TYPES={'.html':'text/html;charset=utf-8','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.webp':'image/webp','.woff2':'font/woff2','.ttf':'font/ttf','.wasm':'application/wasm'};

export const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
/** One value for everything that decides the pictures: the built page, its fonts and these scripts. */
export async function fingerprint(folder){
  const files=(await readdir(folder,{recursive:true,withFileTypes:true})).filter(f=>f.isFile())
    .map(f=>path.relative(folder,path.join(f.parentPath,f.name)).split(path.sep).join('/')).sort();
  return sha256(JSON.stringify(await Promise.all(files.map(async f=>[f,sha256(await readFile(path.join(folder,f)))]))));
}

async function serve(folder,shots){
  const films=new Map(),missing=[];
  const server=createServer(async(req,res)=>{
    const {pathname}=new URL(req.url,'http://127.0.0.1');
    if(pathname.startsWith('/example-film/')){
      if(req.method==='PUT'){const parts=[];for await(const part of req)parts.push(part);films.set(pathname,Buffer.concat(parts));return res.end()}
      const film=films.get(pathname);
      if(!film){res.statusCode=404;return res.end()}
      res.setHeader('Content-Type','video/webm');return res.end(film);
    }
    const name=path.basename(pathname),file=path.join(folder,path.normalize(decodeURIComponent(pathname)));
    const bytes=shots.get(name)??await readFile(file).catch(()=>null);
    if(!bytes){if(pathname!=='/favicon.ico')missing.push(pathname);res.statusCode=404;return res.end()}
    res.setHeader('Content-Type',TYPES[path.extname(name)]??'application/octet-stream');res.end(bytes);
  });
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)});
  return {missing,origin:'http://127.0.0.1:'+server.address().port,close:()=>{server.closeAllConnections();server.close()}};
}

/** All pictures as Map(name → bytes), or only those whose name contains `only`. Any page error or missing file fails the run. */
export async function capture(folder,only=''){
  const shots=new Map(),site=await serve(folder,shots);
  let browser;
  const check=page=>{if(page.errors.length||site.missing.length)throw Error([...page.errors,...site.missing.map(f=>'Not in the built page: '+f)].join('\n'))};
  async function editor({lang,theme,size,name}){
    const {width,scale,mobile,timeline,chat,from,video}=SIZES[size],height=SIZES[size].height[lang]??SIZES[size].height;
    const page=await browser.page({url:`${site.origin}/index.html?lang=${lang}&theme=${theme}${video?'&video='+video:''}`,width:video?width+1:width,height:from?height+169:video?844:height,scale,mobile,theme,
      script:`localStorage.setItem('neko.manual.v1.editor-example.template','none');${mobile?'':`localStorage.setItem('neko.editor.layout.v1.hidden','{"media":true,"inspector":true}');`}localStorage.setItem('neko.editor.layout.v1','{"timeline":${timeline?.[lang]??320}}');`});
    await page.until(`document.querySelectorAll('.main-lane .clip-poster').length===4&&document.querySelectorAll('.main-lane .clip-wave path').length>4`,60000);
    // The bars above the monitor are left out. Whatever height they have here, the picture keeps its own.
    const above=()=>from?page.evaluate(`Math.floor(document.querySelector('${from}').getBoundingClientRect().top)`):0;
    let top=await above(),left=0;
    if(from){await page.size(width,top+height);top=await above()}
    // From here on only what a person would do: move the playhead, open the AI PD, read the latest message.
    await page.evaluate(`(()=>{const add=document.head.appendChild(document.createElement('style'));add.textContent=${JSON.stringify(STYLE)};
      const el=document.querySelector('.m-transport input[type=range]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,document.documentElement.dataset.playhead);el.dispatchEvent(new Event('input',{bubbles:true}))})()`);
    if(!mobile||chat)await page.evaluate(`document.querySelector('.nle-ai-toggle').click()`);
    await page.until(`(()=>{const v=document.querySelector('.m-frame video:not([aria-hidden])');return v&&v.readyState>1&&!v.seeking&&document.fonts.status==='loaded'})()`);
    await page.evaluate(`document.activeElement?.blur();document.querySelector('.nle-ai .role-user')?.scrollIntoView({block:'start'})`);
    await new Promise(r=>setTimeout(r,900));
    check(page);
    if(await above()!==top)throw Error(name+': the layout was still moving');
    if(video){
      const [first,last]=await page.evaluate(`(r=>[r[0].top,Math.max(...r.map(x=>x.bottom))])([...document.querySelectorAll('.nle-ai :is(.message-row,.activity-row)')].map(e=>e.getBoundingClientRect()))`);
      top=Math.floor(first)-16;left=1; // Past the line between the panel and the editor.
      if(last>top+height-12)throw Error(name+': the answer does not fit the picture, '+Math.ceil(last-top)+' of '+height);
    }
    shots.set(name,await page.shot({format:'webp',quality:QUALITY,clip:{x:left,y:top,width,height,scale:1}}));
    await page.close();
    console.log(name,width+'x'+height);
  }
  async function share(){
    const page=await browser.page({url:site.origin+'/share.html',width:1200,height:630});
    await page.until(`document.readyState==='complete'&&document.images[0].naturalWidth>0&&document.fonts.status==='loaded'`);
    check(page);
    shots.set(SHARE,await page.shot());
    await page.close();
    console.log(SHARE,'1200x630');
  }
  try{
    browser=await openBrowser();
    const jobs=JOBS.filter(j=>j.name.includes(only)||(SHARE.includes(only)&&j.name==='editor-ko-dark-wide.webp'));
    if(!jobs.length)throw Error('No picture is called '+only);
    // The first page encodes the footage; the rest reuse it, a few at a time.
    await editor(jobs.shift());
    await Promise.all([0,1,2].map(async()=>{while(jobs.length)await editor(jobs.shift())}));
    if(SHARE.includes(only))await share();
    return shots;
  }finally{await browser?.close();site.close()}
}

/** What the pictures were taken from, and what they are. pictures.mjs compares it with the current editor. */
export const record=async(folder,shots)=>JSON.stringify({page:await fingerprint(folder),files:Object.fromEntries(PICTURES.map(name=>[name,sha256(shots.get(name))]))},null,1)+'\n';

if(import.meta.url===pathToFileURL(process.argv[1]??'').href){
  const [folder,out,only='']=process.argv.slice(2);
  const shots=await capture(folder,only);
  // Written only after every picture succeeded.
  await mkdir(path.join(out,'public/site'),{recursive:true});await mkdir(path.join(out,'editor-example'),{recursive:true});
  for(const [name,bytes] of shots)await writeFile(path.join(out,'public/site',name),bytes);
  if(!only)await writeFile(path.join(out,'editor-example/pictures.json'),await record(folder,shots));
}
