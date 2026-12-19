// Public marketing pages on the root domain: routing, robots.txt and sitemap.xml share this list.

/** Canonical origin: the configured NEKO_DOMAIN; local runs (no domain) keep the production one. */
export function siteOrigin(env=process.env){
  return env.NEKO_DOMAIN?'https://'+env.NEKO_DOMAIN:'https://nekostudio.app';
}
export const SITE_ORIGIN=siteOrigin();
// Pages under public/site are written with this origin and served with SITE_ORIGIN instead.
const AUTHORED_ORIGIN='https://studio.nekochat.xyz';
export const withSiteOrigin=(html,origin=SITE_ORIGIN)=>html.replaceAll(AUTHORED_ORIGIN,origin);

const pair=(ko,en)=>({ko,en});
const landing=[pair('/ai-video-editor','/en/ai-video-editor'),pair('/shorts-editor','/en/shorts-editor'),pair('/mcp-video-editing','/en/mcp-video-editing')];
// Slugs come from the keyword research in docs/seo/RESEARCH.ko.md. Never start one with a private prefix (see robotsTxt).
const guides=[pair('/guides','/en/guides'),...['claude-video-editing','codex-cursor-video-editing','ai-subtitle-editing','horizontal-to-vertical-video']
  .map(slug=>pair('/guides/'+slug,'/en/guides/'+slug))];

// file: path under public/site. Bump lastmod when a page's visible content changes.
export const sitePages=[
  {path:'/',lastmod:'2026-12-19'},
  ...[...landing,...guides].flatMap(alternates=>Object.values(alternates).map(path=>({path,file:path.slice(1)+'.html',alternates,lastmod:'2026-12-19'}))),
  ...['index','privacy','terms','data-deletion','contact'].map(slug=>({path:'/site/'+slug+'.html',file:slug+'.html',lastmod:'2026-12-19'})),
];

const byPath=new Map(sitePages.map(page=>[page.path,page]));

/** File under public/site for a clean landing URL, or null. Legal pages keep their existing /site/ route. */
export function landingFile(pathname){
  const page=byPath.get(pathname);
  return page?.alternates?page.file:null;
}

/** Indexable only on the root host, at a listed URL, without query parameters (e.g. /?error=login). */
export function isIndexable(rootHost,url){
  return rootHost&&!url.search&&byPath.has(url.pathname);
}

/** Whether a response needs X-Robots-Tag: noindex. Account hosts always; on the root host, everything but pages, site assets, robots and sitemap. */
export function noindex(rootHost,url){
  return !rootHost||!(isIndexable(rootHost,url)||url.pathname.startsWith('/site/')||['/robots.txt','/sitemap.xml'].includes(url.pathname));
}

export function robotsTxt(rootHost){
  // Per-account hosts (id-*.studio…) also send X-Robots-Tag: noindex on every response.
  if(!rootHost)return 'User-agent: *\nDisallow: /\n';
  // Every Disallow ends in '/' or '$' so it never prefix-matches a page slug: a bare 'Disallow: /mcp' also blocked
  // /mcp-video-editing. Crawlers without '$' support read '/mcp$' literally (matches nothing); the explicit Allow
  // keeps the landing open for them while '/mcp/' still covers subpaths. site-pages.test.mjs checks every sitemap URL.
  return ['User-agent: *','Allow: /','Allow: /mcp-video-editing','Disallow: /api/','Disallow: /auth/','Disallow: /oauth/',
    'Disallow: /mcp$','Disallow: /mcp/','Disallow: /internal/','Disallow: /.well-known/','','Sitemap: '+SITE_ORIGIN+'/sitemap.xml',''].join('\n');
}

export function sitemapXml(){
  const urls=sitePages.map(page=>{
    const links=page.alternates?[...Object.entries(page.alternates),['x-default',page.alternates.ko]]
      .map(([lang,path])=>`\n    <xhtml:link rel="alternate" hreflang="${lang}" href="${SITE_ORIGIN}${path}"/>`).join(''):'';
    return `  <url>\n    <loc>${SITE_ORIGIN}${page.path}</loc>\n    <lastmod>${page.lastmod}</lastmod>${links}\n  </url>`;
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n'+urls.join('\n')+'\n</urlset>\n';
}

const graph={
  '@context':'https://schema.org',
  '@graph':[
    {'@type':'Organization','@id':SITE_ORIGIN+'/#org',name:'NekoChat Co., Ltd.',alternateName:'네코챗',url:'https://nekochat.xyz',
      email:'zombcat@nekochat.xyz',logo:SITE_ORIGIN+'/site/og.png'},
    {'@type':'WebSite','@id':SITE_ORIGIN+'/#website',name:'Neko Studio',url:SITE_ORIGIN+'/',inLanguage:['ko','en'],publisher:{'@id':SITE_ORIGIN+'/#org'}},
    {'@type':'SoftwareApplication','@id':SITE_ORIGIN+'/#app',name:'Neko Studio',url:SITE_ORIGIN+'/',applicationCategory:'MultimediaApplication',
      operatingSystem:'Web',inLanguage:['ko','en'],image:SITE_ORIGIN+'/site/og.png',publisher:{'@id':SITE_ORIGIN+'/#org'},
      description:'AI PD 채팅으로 기획과 수정을 돕고, 컷 타임라인·자막·9:16 세로 출력·MCP 연결을 제공하는 웹 영상 편집 스튜디오.',
      featureList:['AI PD 채팅과 AI 감독의 씬·샷 기획','컷 타임라인 편집(자르기, 트림, 전환, 레이어)','SRT·VTT 자막 가져오기와 내보내기, 자막을 입힌 출력',
        '9:16 세로 쇼츠·릴스 출력','본인 API 키(BYOK) 모델 연결','원격 MCP 연결(OAuth)','YouTube·TikTok·Instagram 게시 전 확인']},
  ],
};

const verificationToken=/^[A-Za-z0-9_-]{10,100}$/;
/** Search console ownership tags from NEKO_GOOGLE_SITE_VERIFICATION / NEKO_NAVER_SITE_VERIFICATION. Malformed values are ignored. */
function verificationTags(env){
  return [['google-site-verification',env.NEKO_GOOGLE_SITE_VERIFICATION],['naver-site-verification',env.NEKO_NAVER_SITE_VERIFICATION]]
    .filter(([,token])=>verificationToken.test(token||'')).map(([name,token])=>`<meta name="${name}" content="${token}">\n`).join('');
}

/** <head> metadata for the root landing (sign-in) page. Escaped for embedding in HTML. */
export function homeHead(env={}){
  const title='Neko Studio · AI 영상 편집 스튜디오 | 대화로 기획하고 컷·자막·쇼츠까지';
  const description='AI PD와 대화하며 영상을 기획하고, 타임라인에서 컷 편집과 자막을 다듬어 9:16 쇼츠까지 출력하는 웹 영상 스튜디오. 본인 API 키로 AI를 연결하고 MCP로 AI 에이전트와 함께 편집하세요.';
  const json=JSON.stringify(graph).replace(/</g,'\\u003c');
  return `${verificationTags(env)}<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${SITE_ORIGIN}/">
<meta property="og:type" content="website"><meta property="og:site_name" content="Neko Studio"><meta property="og:locale" content="ko_KR"><meta property="og:locale:alternate" content="en_US">
<meta property="og:url" content="${SITE_ORIGIN}/"><meta property="og:title" content="Neko Studio · 대화로 기획하고 타임라인으로 완성하는 AI 영상 스튜디오">
<meta property="og:description" content="${description}">
<meta property="og:image" content="${SITE_ORIGIN}/site/og.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="Neko Studio — 대화로 기획하고, 타임라인으로 완성하는 AI 영상 스튜디오">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="Neko Studio · AI 영상 편집 스튜디오"><meta name="twitter:description" content="${description}"><meta name="twitter:image" content="${SITE_ORIGIN}/site/og.png">
<link rel="icon" href="/site/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/site/space-grotesk.woff2" as="font" type="font/woff2" crossorigin>
<script type="application/ld+json">${json}</script>`;
}
