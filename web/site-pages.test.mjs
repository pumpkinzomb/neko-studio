import {it,expect} from 'vitest';
import {readFile} from 'node:fs/promises';
import {SITE_ORIGIN,siteOrigin,withSiteOrigin,sitePages,landingFile,isIndexable,noindex,robotsTxt,sitemapXml,homeHead,crawlerFile,indexNowKey} from './site-pages.mjs';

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

it('indexes listed root-host URLs only, without query strings',()=>{
  const url=path=>new URL(path,'https://studio.nekochat.xyz');
  expect(isIndexable(true,url('/'))).toBe(true);
  expect(isIndexable(true,url('/shorts-editor'))).toBe(true);
  expect(isIndexable(true,url('/?error=login'))).toBe(false);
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
      expect(html).toContain(page.path.startsWith('/en/')?'<a class="cta" href="/en/">Get started</a>':'<a class="cta" href="/">시작하기</a>');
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
  const llms=(await crawlerFile('/llms.txt',{})).body;
  expect(llms).toContain('restore earlier revisions');
  expect(llms).toContain('AI PD chat: edits the video title, caption text (including SRT/VTT replacement)');
  expect(llms).toContain('No starting renders, generation, billing or publishing over MCP.');
  expect(llms).toContain('build or replace a whole edit in one call');
});

it('serves llms.txt and llms-full.txt as plain text with every public page and the product limits',async()=>{
  const llms=await crawlerFile('/llms.txt',{});
  expect(llms.type).toBe('text/plain;charset=utf-8');
  expect(llms.body.startsWith('# Neko Studio\n\n> ')).toBe(true);
  for(const page of sitePages.filter(p=>p.alternates&&p.file))expect(llms.body).toContain('('+SITE_ORIGIN+page.path+'):');
  expect(llms.body).toContain('There is no speech-to-text captioning.');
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
    ko:['만들고 싶은 이야기에서 시작하세요','무대사','광고','단편','유튜브','쇼츠','지금 할 수 있는 일','음성을 받아써 자막을 만드는 기능은 아직 없습니다','앞으로 만들고 싶은 것'],
    en:['Start with the story you want to tell','Wordless','Commercials','Films','YouTube','Shorts','What you can do today','is not available yet','Where we are heading']})){
    const article=html.match(new RegExp('<article lang="'+lang+'">([\\s\\S]*?)</article>'))[1];
    const at=parts.map(part=>article.indexOf(part));
    expect(at,lang).not.toContain(-1);
    expect([...at].sort((a,b)=>a-b),lang).toEqual(at);
  }
  for(const page of sitePages.filter(p=>p.file&&p.file!=='privacy.html'))expect(await read(page.file),page.path).not.toMatch(/Apple (계정|로그인|ID)|Apple (sign-in|account)/);
  expect(await read('privacy.html')).toContain('로그인 화면에 Apple이 표시되는 경우');
  const llms=(await crawlerFile('/llms.txt',{})).body;
  expect(llms).not.toMatch(/invite|\bbeta\b|Apple/i);
});
