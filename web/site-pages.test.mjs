import {it,expect} from 'vitest';
import {readFile} from 'node:fs/promises';
import {SITE_ORIGIN,siteOrigin,withSiteOrigin,sitePages,landingFile,isIndexable,robotsTxt,sitemapXml,homeHead} from './site-pages.mjs';

// As served: pages carry the configured canonical origin.
const read=async file=>withSiteOrigin(await readFile(new URL('./public/site/'+file,import.meta.url),'utf8'));
const meta=(html,attr,name)=>html.match(new RegExp('<meta '+attr+'="'+name+'" content="([^"]*)"'))?.[1];
const jsonLd=html=>[...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m=>JSON.parse(m[1]));

it('robots.txt keeps account hosts out and points the root host at the sitemap',()=>{
  expect(robotsTxt(false)).toBe('User-agent: *\nDisallow: /\n');
  const root=robotsTxt(true);
  for(const path of ['/api/','/auth/','/oauth/','/mcp'])expect(root).toContain('Disallow: '+path+'\n');
  expect(root).toContain('Sitemap: '+SITE_ORIGIN+'/sitemap.xml');
});

it('indexes listed root-host URLs only, without query strings',()=>{
  const url=path=>new URL(path,'https://studio.nekochat.xyz');
  expect(isIndexable(true,url('/'))).toBe(true);
  expect(isIndexable(true,url('/shorts-editor'))).toBe(true);
  expect(isIndexable(true,url('/?error=login'))).toBe(false);
  expect(isIndexable(true,url('/api/config'))).toBe(false);
  expect(isIndexable(false,url('/'))).toBe(false);
  expect(landingFile('/en/mcp-video-editing')).toBe('en/mcp-video-editing.html');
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
});

it('every public page has unique metadata, a matching canonical and valid JSON-LD',async()=>{
  const titles=new Set(),descriptions=new Set();
  for(const page of sitePages){
    const html=page.file?await read(page.file):homeHead();
    const title=html.match(/<title>([^<]+)<\/title>/)[1],description=meta(html,'name','description');
    expect(html).not.toMatch(/name="robots" content="noindex"/);
    expect(html).toContain('<link rel="canonical" href="'+SITE_ORIGIN+page.path+'">');
    expect(meta(html,'property','og:url')).toBe(SITE_ORIGIN+page.path);
    expect(meta(html,'property','og:image')).toBe(SITE_ORIGIN+'/site/og.png');
    expect(description.length).toBeGreaterThan(50);
    expect(titles.has(title)||descriptions.has(description)).toBe(false);
    titles.add(title);descriptions.add(description);
    if(page.alternates){
      expect(html).toMatch(/<html lang="(ko|en)" data-lang-fixed>/);
      for(const [lang,path] of Object.entries(page.alternates))
        expect(html).toContain('<link rel="alternate" hreflang="'+lang+'" href="'+SITE_ORIGIN+path+'">');
      expect(html).toContain('<link rel="alternate" hreflang="x-default" href="'+SITE_ORIGIN+page.alternates.ko+'">');
      expect(html.match(/<h1>/g).length).toBe(1);
      const [data]=jsonLd(html);
      const faq=data['@graph'].find(node=>node['@type']==='FAQPage');
      // FAQ structured data must mirror questions visible on the page.
      for(const q of faq.mainEntity)expect(html).toContain('<h3>'+q.name.replace(/&/g,'&amp;').replace(/'/g,'&#x27;').replace(/"/g,'&quot;')+'</h3>');
    }
  }
  const [home]=jsonLd(homeHead());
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
