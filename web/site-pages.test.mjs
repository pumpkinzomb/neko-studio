import {it,expect} from 'vitest';
import {runInNewContext} from 'node:vm';

it('bilingual pages respect a link language without changing the saved Studio locale',async()=>{
  const script=await readFile(new URL('./public/site/site.js',import.meta.url),'utf8');
  for(const [search,saved,expected] of [['?lang=ko','en','ko'],['?lang=en','ko','en'],['?lang=xx','ko','ko'],['','en','en']]){
    const root={dataset:{},hasAttribute:()=>false,lang:'ko'};
    const writes=[];
    runInNewContext(script,{document:{documentElement:root,addEventListener(){}},URLSearchParams,
      location:{search},localStorage:{getItem:key=>key==='neko-studio-locale'?saved:null,setItem:(...args)=>writes.push(args)},
      matchMedia:()=>({matches:false}),navigator:{language:'ko'}});
    expect(root.lang).toBe(expected);
    expect(writes).toEqual([]);
  }
});
import {readFile} from 'node:fs/promises';
import {videos} from './google-entry.mjs';
import {SITE_ORIGIN,siteOrigin,withSiteOrigin,sitePages,landingFile,canonicalRedirect,isIndexable,noindex,robotsTxt,sitemapXml,homeHead,crawlerFile,indexNowKey} from './site-pages.mjs';

// The home pages have no file; google-entry.mjs renders them around homeHead() (its own test covers the body).
const homeLang=path=>({'/':'ko','/en/':'en'})[path];
const pageHtml=async page=>page.file?read(page.file):homeHead({},homeLang(page.path));
const hreflangs=html=>Object.fromEntries([...html.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">/g)].map(m=>[m[1],m[2]]));

// As served: pages carry the configured canonical origin.
const read=async file=>withSiteOrigin(await readFile(new URL('./public/site/'+file,import.meta.url),'utf8'));
const meta=(html,attr,name)=>html.match(new RegExp('<meta '+attr+'="'+name+'" content="([^"]*)"'))?.[1];
const jsonLd=html=>[...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m=>JSON.parse(m[1]));
const escText=text=>text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/'/g,'&#x27;').replace(/"/g,'&quot;');
const GUIDES=['claude-video-editing','codex-cursor-video-editing','ai-subtitle-editing','horizontal-to-vertical-video'];

// Google-style robots.txt matching (RFC 9309): rules of the `User-agent: *` group; the longest matching pattern wins,
// Allow wins a tie; `*` matches any run of characters and a trailing `$` anchors the end.
function robotsAllows(txt,path){
  let best={length:-1,allow:true},inGroup=false;
  for(const line of txt.split('\n')){
    const [,key,value]=line.match(/^\s*([A-Za-z-]+)\s*:\s*(.*?)\s*$/)??[];
    if(!key)continue;
    if(key.toLowerCase()==='user-agent'){inGroup=value==='*';continue}
    const allow=key.toLowerCase()==='allow';
    if(!inGroup||(!allow&&key.toLowerCase()!=='disallow')||!value)continue;
    const anchored=value.endsWith('$'),body=anchored?value.slice(0,-1):value;
    const re=new RegExp('^'+body.split('*').map(part=>part.replace(/[.+?^${}()|[\]\\]/g,'\\$&')).join('.*')+(anchored?'$':''));
    if(re.test(path)&&(value.length>best.length||(value.length===best.length&&allow)))best={length:value.length,allow};
  }
  return best.allow;
}

it('robots.txt keeps account hosts out and points the root host at the sitemap',()=>{
  expect(robotsTxt(false)).toBe('User-agent: *\nDisallow: /\n');
  const root=robotsTxt(true);
  for(const path of ['/api/','/auth/','/oauth/','/mcp$','/mcp/'])expect(root).toContain('Disallow: '+path+'\n');
  expect(root).toContain('Sitemap: '+SITE_ORIGIN+'/sitemap.xml');
});

it('robots matcher follows longest-match, Allow-on-tie, * and $',()=>{
  const txt='User-agent: other\nDisallow: /\n\nUser-agent: *\nAllow: /p\nDisallow: /p\nDisallow: /x$\nDisallow: /*.pdf$\nAllow: /a/b\nDisallow: /a/\n';
  expect(robotsAllows(txt,'/p')).toBe(true);
  expect(robotsAllows(txt,'/x')).toBe(false);
  expect(robotsAllows(txt,'/xy')).toBe(true);
  expect(robotsAllows(txt,'/doc/f.pdf')).toBe(false);
  expect(robotsAllows(txt,'/doc/f.pdf?x')).toBe(true);
  expect(robotsAllows(txt,'/a/c')).toBe(false);
  expect(robotsAllows(txt,'/a/b/c')).toBe(true);
});

it('robots.txt allows every sitemap URL and still blocks private endpoints',()=>{
  const root=robotsTxt(true);
  // A bare `Disallow: /mcp` once blocked /mcp-video-editing in production.
  for(const page of sitePages)expect(robotsAllows(root,page.path),page.path).toBe(true);
  for(const path of ['/mcp','/mcp/','/mcp/x','/api/config','/auth/social/google','/oauth/authorize','/oauth/token','/internal/cert','/.well-known/oauth-authorization-server'])
    expect(robotsAllows(root,path),path).toBe(false);
  // Crawlers that ignore `$` still reach the MCP landing through the explicit Allow.
  expect(root).toContain('Allow: /mcp-video-editing\n');
  // Public page slugs must not start with a private prefix.
  for(const page of sitePages)expect(page.path).not.toMatch(/^\/(api|auth|oauth|mcp|internal|\.well-known)(\/|$)/);
});

it('indexes listed root-host URLs only, and no sign-in state of the home',()=>{
  const url=path=>new URL(path,'https://studio.nekochat.xyz');
  expect(isIndexable(true,url('/'))).toBe(true);
  expect(isIndexable(true,url('/shorts-editor'))).toBe(true);
  for(const path of ['/?error=login','/en/?return_to=x','/?utm_source=x&signup=1'])expect(isIndexable(true,url(path)),path).toBe(false);
  // Tracking parameters rely on the canonical, not on noindex.
  for(const path of ['/?utm_source=x','/guides?fbclid=1']){expect(isIndexable(true,url(path)),path).toBe(true);expect(noindex(true,url(path)),path).toBe(false)}
  expect(['/en','/guides/','/en/shorts-editor/','/','/en/','/guides','//','/site/','/nope/'].map(canonicalRedirect)).toEqual(['/en/','/guides','/en/shorts-editor',null,null,null,null,null,null]);
  expect(isIndexable(true,url('/api/config'))).toBe(false);
  expect(isIndexable(false,url('/'))).toBe(false);
  expect(landingFile('/en/mcp-video-editing')).toBe('en/mcp-video-editing.html');
  expect(isIndexable(true,url('/guides/claude-video-editing'))).toBe(true);
  expect(landingFile('/guides')).toBe('guides.html');
  expect(landingFile('/en/guides/ai-subtitle-editing')).toBe('en/guides/ai-subtitle-editing.html');
  expect(landingFile('/guides/')).toBe(null);
  expect(landingFile('/guides/../accounts')).toBe(null);
  expect(landingFile('/site/privacy.html')).toBe(null);
  expect(landingFile('/../accounts.mjs')).toBe(null);
});

it('sitemap lists every page with reciprocal hreflang links',()=>{
  const xml=sitemapXml();
  expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset')).toBe(true);
  expect(xml.match(/<url>/g).length).toBe(sitePages.length);
  expect(xml.match(/<\/url>/g).length).toBe(sitePages.length);
  for(const page of sitePages)expect(xml).toContain('<loc>'+SITE_ORIGIN+page.path+'</loc>');
  expect(xml).toContain('<xhtml:link rel="alternate" hreflang="x-default" href="'+SITE_ORIGIN+'/shorts-editor"/>');
  for(const slug of GUIDES){
    expect(xml).toContain('<loc>'+SITE_ORIGIN+'/guides/'+slug+'</loc>');
    expect(xml).toContain('<xhtml:link rel="alternate" hreflang="en" href="'+SITE_ORIGIN+'/en/guides/'+slug+'"/>');
  }
});

it('every public page has unique metadata, a matching canonical and valid JSON-LD',async()=>{
  const titles=new Set(),descriptions=new Set();
  for(const page of sitePages){
    const html=await pageHtml(page);
    const title=html.match(/<title>([^<]+)<\/title>/)[1],description=meta(html,'name','description');
    expect(html).not.toMatch(/name="robots" content="noindex"/);
    expect(html).toContain('<link rel="canonical" href="'+SITE_ORIGIN+page.path+'">');
    expect(meta(html,'property','og:url')).toBe(SITE_ORIGIN+page.path);
    expect(meta(html,'property','og:image')).toBe(SITE_ORIGIN+'/site/og.png');
    expect(description.length).toBeGreaterThan(50);
    expect(titles.has(title)||descriptions.has(description)).toBe(false);
    titles.add(title);descriptions.add(description);
    if(page.alternates){
      for(const [lang,path] of Object.entries(page.alternates))
        expect(html).toContain('<link rel="alternate" hreflang="'+lang+'" href="'+SITE_ORIGIN+path+'">');
      expect(html).toContain('<link rel="alternate" hreflang="x-default" href="'+SITE_ORIGIN+page.alternates.ko+'">');
    }
    if(page.alternates&&page.file){
      expect(html).toMatch(/<html lang="(ko|en)" data-lang-fixed>/);
      expect(html.match(/<h1>/g).length).toBe(1);
      expect(html).toContain(page.path.startsWith('/en/')?'<a class="cta" href="/en/">Start with your video</a>':'<a class="cta" href="/">내 영상으로 시작하기</a>');
      const [data]=jsonLd(html);
      const types=data['@graph'].map(node=>node['@type']);
      expect(types).toContain('BreadcrumbList');
      const crumbs=data['@graph'].find(node=>node['@type']==='BreadcrumbList').itemListElement;
      expect(crumbs.at(-1).item).toBe(SITE_ORIGIN+page.path);
      // FAQ and HowTo structured data must mirror text visible on the page.
      const faq=data['@graph'].find(node=>node['@type']==='FAQPage');
      for(const q of faq?.mainEntity??[]){
        expect(html).toContain('<h3>'+escText(q.name)+'</h3>');
        expect(html).toContain('<p>'+escText(q.acceptedAnswer.text)+'</p>');
      }
      const howTo=data['@graph'].find(node=>node['@type']==='HowTo');
      for(const step of howTo?.step??[])expect(html).toContain('<li id="step-'+step.position+'">'+escText(step.text)+'</li>');
      if(page.path.includes('/guides/'))expect(howTo&&faq).toBeTruthy();
    }
  }
  const [home]=jsonLd(homeHead());
  expect(homeHead({},'en')).toContain('<link rel="canonical" href="'+SITE_ORIGIN+'/en/">');
  expect(homeHead({},'en')).toContain('<meta property="og:locale" content="en_US">');
  expect(home['@graph'].map(node=>node['@type'])).toEqual(['Organization','WebSite','SoftwareApplication']);
});

it('adds search console verification tags only for well-formed tokens',()=>{
  const head=homeHead({NEKO_GOOGLE_SITE_VERIFICATION:'abcDEF123_-xyz',NEKO_NAVER_SITE_VERIFICATION:'"><script>'});
  expect(head).toContain('<meta name="google-site-verification" content="abcDEF123_-xyz">');
  expect(head).not.toContain('naver-site-verification');
  expect(homeHead()).not.toContain('site-verification');
});

it('the 404 page stays out of the index',async()=>{
  expect(await read('404.html')).toContain('<meta name="robots" content="noindex">');
});

it('canonical URLs follow NEKO_DOMAIN; local runs keep the production origin',async()=>{
  expect(siteOrigin({NEKO_DOMAIN:'studio.example.test'})).toBe('https://studio.example.test');
  expect(siteOrigin({})).toBe('https://nekostudio.app');
  const html=withSiteOrigin(await readFile(new URL('./public/site/shorts-editor.html',import.meta.url),'utf8'),'https://studio.example.test');
  expect(html).toContain('<link rel="canonical" href="https://studio.example.test/shorts-editor">');
  expect(html).not.toContain('studio.nekochat.xyz');
});

it('every hreflang pair is reciprocal and points at indexable pages with their own canonical',async()=>{
  const byUrl=new Map(sitePages.map(page=>[SITE_ORIGIN+page.path,page]));
  const sets=new Map();
  for(const page of sitePages)sets.set(page.path,hreflangs(await pageHtml(page)));
  for(const page of sitePages){
    const set=sets.get(page.path);
    if(!page.alternates){expect(set,page.path).toEqual({});continue}
    // Self-referencing, and the x-default is the Korean page.
    expect(Object.values(set),page.path).toContain(SITE_ORIGIN+page.path);
    expect(set['x-default']).toBe(set.ko);
    for(const [lang,href] of Object.entries(set)){
      const target=byUrl.get(href);
      expect(target,page.path+' → '+href).toBeTruthy();
      // The target lists exactly the same set, so every pair is confirmed from both sides.
      expect(sets.get(target.path),page.path+' ⇄ '+href).toEqual(set);
      if(lang!=='x-default'){
        const html=await pageHtml(target);
        expect(html).toContain('<link rel="canonical" href="'+href+'">');
        if(target.file)expect(html).toContain('<html lang="'+lang+'"');
      }
    }
  }
  expect(sitemapXml()).toContain('<loc>'+SITE_ORIGIN+'/en/</loc>');
  expect(sitemapXml()).toContain('<xhtml:link rel="alternate" hreflang="en" href="'+SITE_ORIGIN+'/en/"/>');
  expect(landingFile('/')).toBe(null);
  expect(landingFile('/en/')).toBe(null);
  expect(landingFile('/en')).toBe(null);
});

it('bilingual /site/ pages keep one Korean-primary URL with both languages tagged and no hreflang',async()=>{
  // Both language versions already ship in one HTML file; separate EN URLs would duplicate the legal text.
  for(const page of sitePages.filter(p=>p.path.startsWith('/site/'))){
    const html=await read(page.file);
    expect(html,page.path).toMatch(/^<!doctype html>\n<html lang="ko" /);
    expect(html).not.toContain('data-lang-fixed');
    expect(html).not.toContain('hreflang');
    expect(html).toContain('<article lang="ko">');
    expect(html).toContain('<article lang="en">');
  }
});

it('every internal link on the public pages points at a page or asset that exists',async()=>{
  const known=new Set(sitePages.map(page=>page.path));
  for(const page of sitePages.filter(p=>p.file)){
    const html=await read(page.file);
    for(const [,href] of html.matchAll(/href="(\/[^"#?]*)/g)){
      if(href==='/'||known.has(href))continue;
      expect(href,page.path+' → '+href).toMatch(/^\/site\/(site\.js|studio\.css|favicon\.svg|space-grotesk\.woff2|og\.png)$/);
    }
  }
});

it('guides are linked from the landings and the hub, and every landing links the guides hub',async()=>{
  const hub=await read('guides.html'),hubEn=await read('en/guides.html');
  for(const slug of GUIDES){
    expect(hub).toContain('href="/guides/'+slug+'"');
    expect(hubEn).toContain('href="/en/guides/'+slug+'"');
  }
  const landings=['ai-video-editor','shorts-editor','mcp-video-editing'];
  const linked=new Set();
  for(const slug of landings)for(const prefix of ['','en/']){
    const html=await read(prefix+slug+'.html');
    expect(html).toContain(prefix?'href="/en/guides"':'href="/guides"');
    expect(html).not.toMatch(/초대제|초대받은|초대 신청|invite-only|invited accounts|Request an invite/);
    for(const g of GUIDES)if(html.includes('/guides/'+g+'"'))linked.add(prefix+g);
  }
  for(const g of GUIDES)expect(linked.has(g)&&linked.has('en/'+g),g).toBe(true);
  // Old #invite links still land on the access section; no public page sends people to an invite form.
  expect(await read('contact.html')).toContain('id="invite"');
  // Privacy names invitation-only installations as a data notice; that is not an invitation to apply.
  const visible=html=>html.replace(/<[^>]+>/g,' ');
  for(const page of sitePages.filter(p=>p.file&&p.file!=='privacy.html'))
    expect(visible(await read(page.file)),page.path).not.toMatch(/초대|베타|테스트 중|\binvit|\bbeta\b|during testing/i);
  expect(await read('privacy.html')).not.toMatch(/초대 신청|초대제|Request an invite|invite-only|nekochat\.xyz Google/);
});

it('guide copy stays inside the product facts',async()=>{
  for(const page of sitePages.filter(p=>p.path.includes('guides'))){
    const text=(await read(page.file)).replace(/<[^>]+>/g,' ');
    // No pricing, no face tracking or blur fill claims, no official-partner claims (see docs/seo/RESEARCH.ko.md).
    expect(text,page.path).not.toMatch(/무료|free trial|공식 지원|officially supported|자동으로 따라갑니다|tracks faces automatically/i);
  }
});

it('MCP copy matches the shipped tool scope',async()=>{
  const files=['mcp-video-editing.html','en/mcp-video-editing.html','guides/claude-video-editing.html','en/guides/claude-video-editing.html',
    'guides/codex-cursor-video-editing.html','en/guides/codex-cursor-video-editing.html'];
  for(const file of files){
    const html=await read(file);
    // Edits no longer need a server-side confirmation flag; approval is the client's setting.
    expect(html,file).not.toMatch(/confirmation flag|확인 표시가 없는 편집|confirm edits with you|확인받은 뒤|확인을 받고|agent confirms/);
    // Rendering and publishing stay unavailable over MCP until they ship.
    expect(html,file).toMatch(/렌더링|render/i);
  }
  for(const file of ['mcp-video-editing.html','en/mcp-video-editing.html','ai-video-editor.html','en/ai-video-editor.html'])expect(await read(file),file).toMatch(/키프레임|keyframes/);
  for(const file of ['guides/claude-video-editing.html','en/guides/claude-video-editing.html'])
    for(const tool of ['timeline_restore','timeline_history','captions_export','media_list','media_link'])expect(await read(file),file+' '+tool).toContain(tool);
  // timeline_edit cuts clips and caption_direct retimes captions, so no page may deny either.
  for(const page of sitePages.filter(p=>p.file))
    expect(await read(page.file),page.path).not.toMatch(/컷을 자르거나 순서를 바꾸지|컷 편집(과|, )렌더링|does not cut or reorder|Cutting(,| and) rendering|자막 문구만 바꿉니다|caption text only/);
  const llms=(await crawlerFile('/llms.txt',{})).body;
  expect(llms).toContain('restore earlier revisions');
  expect(llms).toContain('AI PD chat: edits the video title, caption text (including SRT/VTT replacement)');
  expect(llms).toContain('No starting renders, generation, billing or publishing over MCP.');
  expect(llms).toContain('build or replace a whole edit in one call');
});

// The PD may know somebody. It may not be guaranteed, measured or called a trained model.
const PROMISES=/같은 실수|(똑똑|좋아)해져요|gets? (smarter|better) (every|with)|never (makes?|repeats?|forgets?)|절대 잊|바이럴|viral|(trains|trained on) (an|the|its|your)|모델을 학습/i;
it('says how a PD gets to know its creator, with the practical limits, and never as a guarantee',async()=>{
  for(const [file,lang,parts] of [
    ['ai-video-editor.html','ko',['id="feedback">만들수록, 나를 더 잘 아는 PD</h2>','손에 익은 내 방식도 Studio에 남아 있습니다','지금 하는 요청이 먼저입니다','하나씩 고쳐 쓰거나 지우고','모든 대화를 영구히 기억하지는 않습니다','<b>제작 스타일 및 스킬</b>','내 계정 전체']],
    ['en/ai-video-editor.html','en',['id="feedback">With every video, your PD knows you better</h2>','the way you like to work, stay in Studio','Your current request comes first','rewrite or remove it, one memory at a time','not every conversation is remembered forever','<b>Production style &amp; skills</b>','My account']]]){
    const html=await read(file);
    for(const part of [...parts,videos(lang,true)])expect(html,file).toContain(part);
  }
  for(const page of sitePages){
    const html=await pageHtml(page);
    expect(html,page.path).not.toMatch(PROMISES);
    if(/^(\/|\/en\/|(\/en)?\/ai-video-editor)$/.test(page.path))expect(html,page.path).not.toMatch(/\d+ ?(%|퍼센트|percent)/);
    // Choosing or adopting what carries over is how it used to work.
    expect(html,page.path).not.toMatch(/수정을 채택|저장한 편집 기준|기준 역시 직접 고릅니다|adopt a fix|standards you save/);
  }
});

it('states the footage, frame sharing and export conditions in both languages',async()=>{
  for(const [file,parts] of Object.entries({
    'ai-video-editor.html':['id="footage"','이 PC에서 연결','화면은 보지 못합니다','화면 보여주기','서버에 업로드','아직 설치 프로그램이 없습니다','파일 크기 제한'],
    'en/ai-video-editor.html':['id="footage"','Link from this PC','cannot see the picture','Show pictures','Upload to server','There is no installer yet','file size limit']})){
    const html=await read(file);
    for(const part of parts)expect(html,file).toContain(part);
    // The upload limit is configurable and unverified in production: no figure in public copy.
    expect(html,file).not.toMatch(/\d+ ?(MB|MiB|GB)/);
    expect(html).not.toContain('내 기기에서 연결');
  }
});

it('serves llms.txt and llms-full.txt as plain text with every public page and the product limits',async()=>{
  const llms=await crawlerFile('/llms.txt',{});
  expect(llms.type).toBe('text/plain;charset=utf-8');
  expect(llms.body.startsWith('# Neko Studio\n\n> ')).toBe(true);
  for(const page of sitePages.filter(p=>p.alternates&&p.file))expect(llms.body).toContain('('+SITE_ORIGIN+page.path+'):');
  expect(llms.body).toContain('The web editor and the remote MCP endpoint have no speech-to-text.');
  expect(llms.body).toContain('Captions from speech: on a Mac with the local MCP bridge');
  expect(llms.body).toContain('Anyone can sign in with a Google account.');
  expect(llms.body).toContain('['+'클로드로 영상 편집하기 - MCP 연결 가이드 · Neko Studio]');
  expect(llms.body).not.toContain('studio.nekochat.xyz');
  expect(llms.body).not.toMatch(/&amp;|&#x27;/);
  const full=await crawlerFile('/llms-full.txt',{});
  expect(full.type).toBe('text/plain;charset=utf-8');
  expect(full.body).toContain('URL: '+SITE_ORIGIN+'/guides/claude-video-editing');
  expect(full.body).toContain('# 클로드로 영상 편집하기: MCP 연결 가이드');
  expect(full.body).toContain('claude mcp add --transport http neko-studio '+SITE_ORIGIN+'/mcp');
  expect(full.body).not.toMatch(/<(p|li|h2|a) /);
  const url=path=>new URL(path,SITE_ORIGIN);
  for(const path of ['/llms.txt','/llms-full.txt','/robots.txt','/sitemap.xml'])expect(noindex(true,url(path)),path).toBe(false);
  expect(robotsTxt(true)).not.toMatch(/Disallow: \/llms/);
});

it('serves the IndexNow key file only when NEKO_INDEXNOW_KEY is set and well formed',async()=>{
  const env={NEKO_INDEXNOW_KEY:'3f9a6c2e8b7d4e1fa0c5'};
  expect(await crawlerFile('/3f9a6c2e8b7d4e1fa0c5.txt',env)).toEqual({type:'text/plain;charset=utf-8',body:'3f9a6c2e8b7d4e1fa0c5'});
  expect(await crawlerFile('/3f9a6c2e8b7d4e1fa0c5.txt',{})).toBe(null);
  expect(await crawlerFile('/other1234.txt',env)).toBe(null);
  expect(await crawlerFile('/.txt',{NEKO_INDEXNOW_KEY:''})).toBe(null);
  for(const bad of ['short','has space key','../../etc/passwd','x'.repeat(129)]){
    expect(indexNowKey({NEKO_INDEXNOW_KEY:bad}),bad).toBe(null);
    expect(await crawlerFile('/'+bad+'.txt',{NEKO_INDEXNOW_KEY:bad})).toBe(null);
  }
  expect((await crawlerFile('/robots.txt',env)).body).toBe(robotsTxt(true));
  expect((await crawlerFile('/sitemap.xml',env)).type).toBe('application/xml;charset=utf-8');
});

it('every page directory is shipped in the container image',async()=>{
  const ignore=await readFile(new URL('../.dockerignore',import.meta.url),'utf8');
  for(const dir of new Set(sitePages.filter(p=>p.file).map(p=>p.file.split('/').slice(0,-1).join('/'))))
    expect(ignore,dir||'site root').toContain('!web/public/site/'+(dir?dir+'/':'')+'*.html\n');
});

it('emits only well formed Bing ownership tags',()=>{
  expect(homeHead({NEKO_BING_SITE_VERIFICATION:'A1B2C3D4E5F6'})).toContain('name="msvalidate.01" content="A1B2C3D4E5F6"');
  expect(homeHead({NEKO_BING_SITE_VERIFICATION:'"><script>'})).not.toContain('msvalidate.01');
});

it('the about page leads with the story, keeps goals apart from current features and never claims Apple is live',async()=>{
  const html=await read('index.html');
  for(const [lang,parts] of Object.entries({
    ko:['만들고 싶은 이야기에서 시작하세요','zombcat','AI 에이전트 전문 회사','무대사','광고','단편','유튜브','쇼츠','지금 할 수 있는 일','Mac에서 로컬 MCP 브리지와 Whisper를 설정하고','웹 편집기에서는 자막을 직접 쓰거나 SRT·VTT 파일을 불러옵니다','한 건씩 확인하고 승인합니다','앞으로 만들고 싶은 것'],
    en:['Start with the story you want to tell','zombcat','AI agent company','Wordless','Commercials','Films','YouTube','Shorts','What you can do today','on a Mac with the local MCP bridge and Whisper set up','In the web editor, type captions or import SRT or VTT','reviewing and approving each one','Where we are heading']})){
    const article=html.match(new RegExp('<article lang="'+lang+'">([\\s\\S]*?)</article>'))[1];
    const at=parts.map(part=>article.indexOf(part));
    expect(at,lang).not.toContain(-1);
    expect([...at].sort((a,b)=>a-b),lang).toEqual(at);
  }
  for(const page of sitePages.filter(p=>p.file&&p.file!=='privacy.html'))expect(await read(page.file),page.path).not.toMatch(/Apple (계정|로그인|ID)|Apple (sign-in|account)/);
  // Account help covers both sign-ins conditionally: Apple shows only where it is configured.
  const contact=await read('contact.html');
  expect(contact).toContain('Google과 Apple이 함께 표시되는 경우, 두 방법의 작업 공간은 따로 만들어집니다');
  expect(contact).toContain('Where both Google and Apple are offered, each opens its own workspace');
  expect(await read('privacy.html')).toContain('로그인 화면에 Apple이 표시되는 경우');
  const llms=(await crawlerFile('/llms.txt',{})).body;
  expect(llms).not.toMatch(/invite|\bbeta\b/i);
  expect(llms).toContain('Google or, where available, Apple');
});

const COMPANY='<address><span translate="no">NekoChat Co., Ltd.</span><a href="mailto:zombcat@nekochat.xyz">zombcat@nekochat.xyz</a></address></footer>';
it('every footer keeps the company and its email in one group, apart from the links',async()=>{
  for(const file of [...sitePages.filter(p=>p.file).map(p=>p.file),'404.html']){
    const footer=(await read(file)).match(/<footer>[\s\S]*?<\/footer>/)[0];
    expect(footer.endsWith(COMPANY),file).toBe(true);
    expect(footer.replace(COMPANY,''),file).not.toMatch(/mailto:|NekoChat/);
  }
});
it('data deletion is a section of the terms, still linked from the privacy policy, and its own page stays',async()=>{
  for(const page of sitePages.filter(p=>p.file)){
    const html=await read(page.file);
    for(const menu of [...html.matchAll(/<(nav|footer)[\s>][\s\S]*?<\/\1>/g)])expect(menu[0],page.path).not.toContain('data-deletion');
  }
  const terms=await read('terms.html');
  for(const [lang,title,sign] of [['ko','계정 및 데이터 삭제','Google 또는 Apple 버튼'],['en','Deleting your account and data','Google or Apple']]){
    const article=terms.match(new RegExp('<article lang="'+lang+'">([\\s\\S]*?)</article>'))[1];
    expect(article).toContain(title+'</h2>');
    expect(article).toContain(sign);
    expect(article).toContain('href="data-deletion.html"');
    expect((await read('privacy.html')).match(new RegExp('<article lang="'+lang+'">([\\s\\S]*?)</article>'))[1]).toContain('href="data-deletion.html"');
  }
  expect(sitePages.some(p=>p.path==='/site/data-deletion.html')).toBe(true);
});

const pairOf=async slug=>({ko:await read(slug+'.html'),en:await read('en/'+slug+'.html')});
const aboutArticle=(html,lang)=>html.match(new RegExp('<article lang="'+lang+'">([\\s\\S]*?)</article>'))[1];
it('getting-started copy names the real buttons, for footage and for an idea alone',async()=>{
  // i18n.ts holds English first, then Korean; a renamed button has to be renamed here too.
  const i18n=await readFile(new URL('./src/i18n.ts',import.meta.url),'utf8');
  const labels=key=>{const [en,ko]=[...i18n.matchAll(new RegExp("'"+key.replaceAll('.','\\.')+"': '([^']+)'",'g'))].map(m=>m[1]);return {en,ko}};
  const media=await readFile(new URL('./src/EditorMedia.tsx',import.meta.url),'utf8');
  expect(media).toContain("t('가져오기', 'Import')");
  const page=await pairOf('ai-video-editor'),about=await read('index.html');
  for(const lang of ['ko','en']){
    for(const key of ['nav.newProject','production.videoEdit','production.open']){
      const label='<b>'+labels(key)[lang]+'</b>';
      expect(page[lang],lang+' '+key).toContain(label);
      expect(aboutArticle(about,lang),lang+' '+key).toContain(label);
    }
    for(const key of ['production.apply','director.copyBrief'])expect(page[lang],lang+' '+key).toContain('<b>'+labels(key)[lang]+'</b>');
    expect(page[lang]).toContain('<b>'+{ko:'가져오기',en:'Import'}[lang]+'</b>');
  }
  const review=await readFile(new URL('./src/ProductionReviewPanel.tsx',import.meta.url),'utf8'),memory=await readFile(new URL('./src/PdMemory.tsx',import.meta.url),'utf8');
  expect(review).toContain("t('제작 검토','Production review')");
  expect(memory).toContain("t('PD 기억','PD memory')");
  for(const part of ['<b>제작 검토</b>','<b>PD 기억</b>'])expect(page.ko).toContain(part);
  for(const part of ['<b>Production review</b>','<b>PD memory</b>'])expect(page.en).toContain(part);
});
it('links to a section of a page land on a section that exists',async()=>{
  const files=new Map(sitePages.filter(p=>p.file).map(p=>[p.path,p.file]));
  let seen=0;
  for(const page of sitePages.filter(p=>p.file))for(const [,path,id] of (await read(page.file)).matchAll(/href="(\/[^"#?]*)?#([^"]+)"/g)){
    expect(await read(path?files.get(path):page.file),page.path+' → '+(path??'')+'#'+id).toContain('id="'+id+'"');seen++;
  }
  expect(seen).toBeGreaterThan(8);
});
it('the opening shot example matches the home kitten and uses filmed footage',async()=>{
  const {ko,en}=await pairOf('ai-video-editor');
  for(const part of ['종이봉투','어디 갔지?','빼꼼','촬영본에 있는 컷만으로 고친 예시'])expect(ko).toContain(part);
  for(const part of ['paper bag','Where did you go?','kitten','uses only cuts from existing footage'])expect(en).toContain(part);
  expect(ko+en).not.toMatch(/대답하기 전|표정 2초|before she answers|two-second expression/);
});
it('an agent over MCP needs no AI key in Studio, while the built-in AI PD runs on the creator’s own',async()=>{
  const mcp=await pairOf('mcp-video-editing'),ai=await pairOf('ai-video-editor');
  for(const html of [mcp.ko,mcp.en,ai.ko,ai.en])for(const name of ['Neko Agent','Claude','Codex'])expect(html).toContain(name);
  expect(mcp.ko).toContain('Studio에 AI 키를 따로 넣지 않아도 됩니다');
  expect(mcp.en).toContain('you don’t need to add an AI key to Studio');
  expect(mcp.ko).toContain('그 에이전트의 이용 조건');
  expect(mcp.en).toContain('your agent’s own terms');
  expect(ai.ko).toMatch(/본인의 API 키를 연결하세요\(BYOK\)\. 사용료는 제공자가 별도로 청구할 수 있습니다/);
  expect(ai.en).toContain('connect your own API key. Your provider may charge for usage separately.');
  // The agent works on the saved timeline, so connecting alone is not the last step.
  expect(mcp.ko).toContain('<b>서버에 저장</b>');
  expect(mcp.en).toContain('<b>Save to server</b>');
});
it('search, share and structured descriptions say the same thing on every page',async()=>{
  for(const page of sitePages.filter(p=>p.alternates)){
    const html=await pageHtml(page),description=meta(html,'name','description');
    expect(meta(html,'property','og:description'),page.path).toBe(description);
    expect(meta(html,'name','twitter:description'),page.path).toBe(description);
    if(page.file){
      const described=jsonLd(html)[0]['@graph'].filter(node=>node.description);
      expect(described.length,page.path).toBeGreaterThan(0);
      for(const node of described)expect(escText(node.description),page.path+' '+node['@type']).toBe(description);
    }
    expect(description.length,page.path).toBeLessThanOrEqual(page.path.startsWith('/en/')?170:140);
  }
});
it('privacy names the same sign-in choices as the terms',async()=>{
  const privacy=await read('privacy.html'),terms=await read('terms.html');
  const ko='온라인 서비스는 로그인 화면에 표시되는 Google 또는 Apple 버튼으로 로그인해 이용할 수 있';
  expect(terms).toContain(ko);expect(privacy).toContain(ko);
  expect(terms).toContain('sign in with Google or Apple as offered on the sign-in page');
  expect(privacy).toContain('signs in with Google or Apple, as offered on the sign-in page');
  expect(privacy).not.toMatch(/Google 계정으로 로그인해 이용|signs in with a Google account/);
});
const bothLangs=async slug=>[await read(slug+'.html'),await read('en/'+slug+'.html')];
it('offers transcription only through the Mac bridge, with its conditions and what is shared',async()=>{
  const bridge=await readFile(new URL('../integrations/neko-studio-mcp-bridge/bridge.mjs',import.meta.url),'utf8');
  const review=await readFile(new URL('../integrations/neko-studio-mcp-bridge/local-review.mjs',import.meta.url),'utf8');
  const tools=await readFile(new URL('./project-tools.mjs',import.meta.url),'utf8');
  expect(bridge).toContain("process.platform==='darwin'");
  expect(bridge).toContain('enable-local-projects');
  expect(review).toContain("name:'local_screening'");
  expect(review).toMatch(/enum:\[[^\]]*'speech'/);
  expect(tools).toMatch(/OPERATIONS = \['caption_direct'/);
  const [ko,en]=await bothLangs('guides/ai-subtitle-editing');
  const section=html=>html.match(/<h2 id="speech">[\s\S]*?(?=<h2>)/)[0];
  for(const html of [section(ko),section(en)])for(const part of ['Mac','uv','Python 3.12','FFmpeg','Whisper','enable-local-projects','local_screening','timeline_edit','caption_direct'])expect(html).toContain(part);
  for(const part of ['원격 MCP 주소만으로는 쓸 수 없습니다','<b>이 PC에서 연결</b>','서버에 업로드한 클립에는 쓸 수 없습니다','인식 결과는 초안','원본 영상은 업로드되지 않습니다','받아쓴 글은 연결한 에이전트에 전달'])expect(section(ko)).toContain(part);
  for(const part of ['the remote MCP address alone cannot do this','<b>Link from this PC</b>','Clips uploaded to the server are not supported','The result is a draft','the original video is not uploaded','The transcript goes to your connected agent'])expect(section(en)).toContain(part);
  // No page may still deny it outright, or promise it without the Mac condition.
  for(const page of sitePages.filter(p=>p.file)){
    const html=await read(page.file);
    expect(html,page.path).not.toMatch(/자동 자막은 아직 없|만드는 기능(은|이|도) (아직 )?없|There is no speech-to-text|not available yet|does not transcribe speech into captions/);
    if(/받아쓰|받아쓴|transcri/i.test(html))expect(html,page.path).toContain('Mac');
  }
});
it('describes both caption import timings and the real caption styles',async()=>{
  const source=await readFile(new URL('./src/SubtitleImport.tsx',import.meta.url),'utf8');
  const [ko,en]=await bothLangs('guides/ai-subtitle-editing');
  for(const [k,e] of [['선택 클립','Selected clip'],['전체 영상','Full edit']]){
    expect(source).toContain("t('"+k+"','"+e+"')");
    expect(ko).toContain('<b>'+k+'</b>');expect(en).toContain('<b>'+e+'</b>');
  }
  const track=await readFile(new URL('./src/TrackStack.tsx',import.meta.url),'utf8');
  for(const [k,e] of [['대사','Dialogue'],['강조','Emphasis'],['보조','Aside']])expect(track).toContain("t('"+k+"','"+e+"')");
  for(const page of sitePages.filter(p=>p.file))expect(await read(page.file),page.path).not.toMatch(/4가지 (자막 )?스타일|four (caption )?(looks|styles)/);
});
it('says an approved MCP connection reads and edits every project, with nothing to choose',async()=>{
  const oauth=await readFile(new URL('./oauth.mjs',import.meta.url),'utf8');
  expect(oauth).toContain('모든 Studio 프로젝트를 읽고 편집');
  for(const slug of ['mcp-video-editing','guides/claude-video-editing','guides/codex-cursor-video-editing']){
    const [ko,en]=await bothLangs(slug);
    expect(ko,slug).toContain('내 모든 프로젝트를 읽고 편집할 수 있습니다');
    expect(en,slug).toContain('can read and edit all your projects');
    expect(ko+en,slug).not.toMatch(/체크|프로젝트 범위|선택한 프로젝트만|읽기만|ticked|project scope|selected projects|Read only/);
  }
});
it('limits channel upload to planned projects and discloses what MCP and deletion leave behind',async()=>{
  const panel=await readFile(new URL('./src/ProductionPanel.tsx',import.meta.url),'utf8');
  expect(panel).toContain('<PublishPanel key={projectId}');
  for(const slug of ['shorts-editor','guides/horizontal-to-vertical-video']){
    const [ko,en]=await bothLangs(slug);
    expect(ko,slug).toMatch(/작품 전체 기획(<\/b>)?으로 만든 프로젝트/);
    expect(en,slug).toMatch(/projects made with (<b>)?Plan a full production/);
  }
  const privacy=await read('privacy.html'),deletion=await read('data-deletion.html');
  for(const part of ['MCP로 앱을 연결하면','받아쓴 글은 연결한 앱에 전달','When you connect an app over MCP','the transcript goes to the connected app'])expect(privacy).toContain(part);
  expect(privacy.match(/Wikimedia Commons/g).length).toBe(2);
  for(const part of ['버전 이력, AI PD와의 대화와 요약, 프로젝트 자료에서 추출한 텍스트','데이터베이스에 남을 수 있습니다','“남은 데이터 삭제”','Saved timeline versions, AI PD conversations and summaries, text extracted from project files','may remain on the server','“delete remaining data”'])expect(deletion).toContain(part);
});
it('answers what the AI PD can do with the work itself, never a bare no, on every page and in its FAQ data',async()=>{
  const [ko,en]=await bothLangs('ai-video-editor');
  for(const part of ['AI PD와 어디까지 함께 만들 수 있나요?','초벌 컷을 타임라인에 놓은 뒤','다시 검토하는 일까지'])expect(ko).toContain(part);
  for(const part of ['What can the AI PD help me make?','rough cut laid out on the timeline','review it again'])expect(en).toContain(part);
  for(const page of sitePages.filter(p=>p.alternates&&p.file)){
    const html=await read(page.file);
    expect(html,page.path).not.toMatch(/영상을 자동으로 만들어 주나요|make the video for me/);
    for(const node of jsonLd(html)[0]['@graph'].filter(n=>n['@type']==='FAQPage'))for(const q of node.mainEntity)
      expect(q.acceptedAnswer.text,page.path+' '+q.name).not.toMatch(/^(아니요|네|No|Yes)[.,]/);
  }
});
it('introduces shot generation where it really is, with its key, approval, cost and limits, apart from chat and MCP',async()=>{
  const src=file=>readFile(new URL('./src/'+file,import.meta.url),'utf8');
  const [motion,app,planner,media,i18n]=await Promise.all([src('ShotMotion.tsx'),src('App.tsx'),src('ShotPlanner.tsx'),src('EditorMedia.tsx'),src('i18n.ts')]);
  const {providers}=await import('./motion-providers.mjs'),{buildMotion}=await import('./motion.mjs');
  // The entry point: Shot planner > Shot editor > Generate shot, on an open project.
  expect(app).toContain("onClick={() => openPlanner('shot')}");
  expect(planner).toMatch(/<ShotMotion key=\{JSON\.stringify\(\[projectId,editing\]\)\}[^>]*session=\{projectId\} shot=\{editing\}/);
  for(const pair of ["'planner.open': 'Shot planner'","'planner.open': '샷 기획'","'production.tab.shot': 'Shot editor'","'production.tab.shot': '샷 편집'","'production.planEdit': 'Edit plan'","'production.planEdit': '기획 수정'"])expect(i18n).toContain(pair);
  expect(motion).toContain("t('샷 영상 생성','Generate shot')");
  expect(motion).toContain("t('요청 검토 · 무료','Review request · free')");
  expect(motion).toContain("t('유료 생성 1건 승인','Approve 1 paid generation')");
  expect(motion).toContain('비용 미확정');
  expect(app).toContain("ko?'샷 영상 생성':'Shot generation'");
  expect(media).toContain("ai: t('AI 생성', 'AI')");
  for(const [provider,max] of [['magi',30],['seedance',30]]){
    expect(providers[provider].max).toBe(max);
    const make=duration=>buildMotion({provider,prompt:'x',duration,ratio:'16:9',audio:false});
    expect(()=>make(3)).toThrow();expect(()=>make(4)).not.toThrow();expect(()=>make(max+1)).toThrow();
  }
  const section=html=>html.match(/<h2 id="generate">[\s\S]*?(?=<h2>)/)[0];
  const [ko,en]=(await bothLangs('ai-video-editor')).map(section);
  for(const part of ['<b>샷 기획</b>','<b>기획 수정</b>','<b>샷 편집</b>','<b>샷 영상 생성</b>','<b>요청 검토</b>','<b>유료 생성 1건 승인</b>','<b>AI 생성</b>','Seedance 2.5와 MAGI-2 모두 한 샷에 4~30초','이 시안의 화면비를 그대로','채팅과는 별도','전용 API 키','정확한 금액은 승인 화면에 나오지 않습니다','제공자에게 전송됩니다','OpenRouter'])expect(ko).toContain(part);
  for(const part of ['<b>Shot planner</b>','<b>Edit plan</b>','<b>Shot editor</b>','<b>Generate shot</b>','<b>Review request</b>','<b>Approve 1 paid generation</b>','<b>AI</b>','4–30 seconds with either Seedance 2.5 or MAGI-2','keeps that still’s aspect ratio','separately from the chat','API key','does not show an exact price','sent to the provider','OpenRouter'])expect(en).toContain(part);
  const [mcpKo,mcpEn]=await bothLangs('mcp-video-editing');
  expect(mcpKo).toContain('이 일들과 결제는 MCP로 할 수 없습니다');
  expect(mcpEn).toContain('None of these, nor any payment, can be started over MCP');
  const llms=(await crawlerFile('/llms.txt',{})).body;
  expect(llms).toContain('Shot generation (separate from the chat)');
  expect(llms).toContain('Not available through the AI PD chat or MCP.');
  // The version named in public is the one Studio sends by default.
  expect(providers.seedance).toMatchObject({name:'Seedance 2.5',model:'dreamina-seedance-2-5-260628'});
  for(const text of [...await bothLangs('ai-video-editor'),llms,(await crawlerFile('/llms-full.txt',{})).body]){
    expect(text).toContain(providers.seedance.name);expect(text).not.toContain('Seedance 2.0');
  }
});
it('shows how a style reaches the next video through the setting that really does it',async()=>{
  const skills=await readFile(new URL('./src/SkillSettings.tsx',import.meta.url),'utf8');
  expect(skills).toContain("t('제작 스타일 및 스킬','Production style & skills')");
  expect(skills).toContain("t('내 계정 전체','My account')");
  // Personal guidance reaches any project's brief.
  const {catalog}=await import('./production-skills.mjs');
  expect(catalog({personal:{rules:{dialogue:{guidance:'two lines'}}}}).find(s=>s.id==='dialogue').personal).toBe('two lines');
  for(const slug of ['ai-video-editor','shorts-editor','guides/ai-subtitle-editing']){
    const [ko,en]=await bothLangs(slug);
    expect(ko,slug).toContain('제작 스타일 및 스킬');expect(ko,slug).toContain('내 계정 전체');
    expect(en,slug).toContain('Production style &amp; skills');expect(en,slug).toContain('My account');
  }
});
it('puts the transcription flow before typing and importing on the caption guide',async()=>{
  for(const html of await bothLangs('guides/ai-subtitle-editing')){
    expect(html.indexOf('id="speech"')).toBeGreaterThan(-1);
    expect(html.indexOf('id="speech"')).toBeLessThan(html.indexOf('id="polish"'));
    expect(html.indexOf('caption_direct')).toBeLessThan(html.indexOf('enable-local-projects'));
  }
});

it('shot generation and Mac transcription are named in title, description and heading, and linked from the home, hub and about page',async()=>{
  const about=await read('index.html');
  const home=async lang=>{const {googleEntry}=await import('./google-entry.mjs');let html='';
    await googleEntry('nekostudio.app',{NEKO_GOOGLE_CLIENT_ID:'test.apps.googleusercontent.com',NEKO_LOGIN_MASTER:'ca'.repeat(32)}).handle({req:{method:'GET',headers:{}},
      res:{setHeader(){},getHeader(){}},url:new URL(lang==='en'?'/en/':'/','https://nekostudio.app'),send:(_,body)=>{html=body}});return html};
  for(const [lang,slug,id,title,summary,heading] of [
    ['ko','ai-video-editor','generate',/샷 영상 생성/,/Seedance 2\.5·MAGI-2/,/AI 샷 영상으로 생성/],
    ['en','ai-video-editor','generate',/Shot Generation/,/Seedance 2\.5 or MAGI-2/,/Generate it with AI/],
    ['ko','guides/ai-subtitle-editing','speech',/Mac 영상 대사 받아쓰기/,/Mac에서 .*대사를 받아쓰게/,/Mac에서 영상 대사를 받아써/],
    ['en','guides/ai-subtitle-editing','speech',/Transcribe Video on a Mac/,/on your Mac transcribe/,/Transcribe video dialogue .*on a Mac/]]){
    const prefix=lang==='en'?'en/':'',html=await read(prefix+slug+'.html');
    expect(html.match(/<title>([^<]+)/)[1]).toMatch(title);
    expect(meta(html,'name','description')).toMatch(summary);
    expect(html.match(new RegExp('<h2 id="'+id+'">([^<]+)'))[1]).toMatch(heading);
    const href='href="/'+prefix+slug+'#'+id+'"';
    for(const [name,source] of [['home',await home(lang)],['hub',await read(prefix+'guides.html')],['about',aboutArticle(about,lang)]])expect(source,name+' '+href).toContain(href);
  }
});

it('feature pages and guides show the work on the example cuts, say so, and ship every picture',async()=>{
  const cuts=['hide','peek','paw','out'],accounts=await readFile(new URL('./accounts.mjs',import.meta.url),'utf8'),ignore=await readFile(new URL('../.dockerignore',import.meta.url),'utf8');
  // Every .webp beside the pages is served, and copied into the image by name.
  expect(accounts).toContain("filter(name=>name.endsWith('.webp')).map(name=>[name,'image/webp'])");
  expect(ignore).toContain('!web/public/site/cut-*.webp\n');
  // A picture a page asks for exists beside it (and so is served): one shipped broken when the list was kept by hand.
  const {googleEntry}=await import('./google-entry.mjs');
  const home=async lang=>{let html='';await googleEntry('nekostudio.app',{NEKO_GOOGLE_CLIENT_ID:'test.apps.googleusercontent.com',NEKO_LOGIN_MASTER:'ca'.repeat(32)}).handle({req:{method:'GET',headers:{}},
    res:{setHeader(){},getHeader(){}},url:new URL(lang==='en'?'/en/':'/','https://nekostudio.app'),send:(_,body)=>{html=body}});return html};
  let asked=0;
  for(const lang of ['ko','en'])for(const [,name] of (await home(lang)).matchAll(/["=]\/site\/([\w.-]+\.webp)/g))
    {asked++;expect((await readFile(new URL('./public/site/'+name,import.meta.url))).length,name).toBeGreaterThan(100)}
  expect(asked).toBeGreaterThan(20);
  const size=Object.fromEntries(await Promise.all(cuts.map(async cut=>{
    const bytes=await readFile(new URL('./public/site/cut-'+cut+'.webp',import.meta.url));
    expect(bytes.toString('latin1',8,15)).toBe('WEBPVP8');
    const extended=bytes[15]===0x58;
    return [cut,extended?[bytes.readUIntLE(24,3)+1,bytes.readUIntLE(27,3)+1]:[bytes.readUInt16LE(26)&0x3fff,bytes.readUInt16LE(28)&0x3fff]];
  })));
  for(const page of sitePages.filter(p=>p.alternates&&p.file)){
    const html=await read(page.file),figures=[...html.matchAll(/<figure class="show[\s\S]*?<\/figure>/g)].map(m=>m[0]);
    expect(figures.length,page.path).toBeGreaterThan(0);
    for(const figure of figures){
      expect(figure.match(/<figcaption>([\s\S]*?)<\/figcaption>/)[1],page.path).toMatch(page.path.startsWith('/en/')?/example/:/예시/);
      for(const [,cut,width,height] of figure.matchAll(/cut-(\w+)\.webp" width="(\d+)" height="(\d+)"/g))expect([+width,+height],page.path+' '+cut).toEqual(size[cut]);
      if(page.path.startsWith('/en/'))expect(figure,page.path).not.toMatch(/[가-힣]/);
    }
  }
  // The plain-text version has the words of the page, not the labels inside its pictures.
  const full=(await crawlerFile('/llms-full.txt',{})).body;
  expect(full).not.toMatch(/4\.6(초|s)|어, 차잤다|their you are/);
  expect(full).toContain('원하는 구간을 세로 화면으로');
});
it('one stylesheet carries one wordmark, and motion only answers a pointer or a press',async()=>{
  const css=await readFile(new URL('./public/site/studio.css',import.meta.url),'utf8'),js=await readFile(new URL('./public/site/site.js',import.meta.url),'utf8');
  const wordmark=await readFile(new URL('./public/site/wordmark.svg',import.meta.url),'utf8');
  expect(wordmark).toContain('<title>Neko Studio</title>');
  expect(wordmark).toContain('viewBox="0 -715 6265 731"');
  expect(wordmark).toMatch(/<path id="w-arch" d="M[^"]+Z"\s*\/>/);
  expect(css).toMatch(/\.mark\{[^}]*background:var\(--ink\)/);
  expect(css).toMatch(/\.home \.logo::before\{[^}]*background:var\(--ink\)/);
  expect(css).not.toMatch(/\.home \.mark\{[^}]*background/);
  expect(css).toContain("url('/site/wordmark.svg')");
  expect(await readFile(new URL('./src/main.tsx',import.meta.url),'utf8')).toContain("import './wordmark.css'");
  const appCss=await readFile(new URL('./src/wordmark.css',import.meta.url),'utf8');
  expect(appCss).toMatch(/\.brand-wordmark::before\s*\{[^}]*mask: url\('\/site\/wordmark\.svg'\)/);
  expect(await readFile(new URL('./accounts.mjs',import.meta.url),'utf8')).toContain("'wordmark.svg':'image/svg+xml'");
  // One size on wide screens and one per phone step, on .home alone: no page type sets its own.
  expect(css.match(/\.home\{[^}]*font-size:\d+px/g).length).toBe(3);
  expect(css).not.toMatch(/\.(login|docs|landing)[^{}]*\.home[^{}]*\{/);
  expect(css).not.toMatch(/@keyframes|transition:all|animation:/);
  expect(css).toContain('prefers-reduced-motion:reduce');
  expect(js).not.toMatch(/IntersectionObserver|\.animate\(/);
});
