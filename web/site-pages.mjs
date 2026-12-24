// Public marketing pages on the root domain: routing, robots.txt, sitemap.xml and llms.txt share this list.
import {readFileSync} from 'node:fs';
import {readFile} from 'node:fs/promises';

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
// The home pair has no file: google-entry.mjs renders it per request (sign-in nonce), with homeHead().
const home=pair('/','/en/');
export const sitePages=[
  ...Object.values(home).map(path=>({path,alternates:home,lastmod:'2026-12-24'})),
  ...[...landing,...guides].flatMap(alternates=>Object.values(alternates).map(path=>({path,file:path.slice(1)+'.html',alternates,lastmod:'2026-12-24'}))),
  ...['index','privacy','terms','data-deletion','contact'].map(slug=>({path:'/site/'+slug+'.html',file:slug+'.html',lastmod:'2026-12-24'})),
];

const byPath=new Map(sitePages.map(page=>[page.path,page]));

/** File under public/site for a clean landing URL, or null. Legal pages keep their existing /site/ route; the home has no file. */
export function landingFile(pathname){
  const page=byPath.get(pathname);
  return page?.alternates&&page.file?page.file:null;
}

/** Hreflang <link> tags for a page with alternates; x-default is the Korean page. */
export function alternateLinks(alternates){
  return [...Object.entries(alternates),['x-default',alternates.ko]].map(([lang,path])=>`<link rel="alternate" hreflang="${lang}" href="${SITE_ORIGIN}${path}">`).join('');
}

/** Indexable only on the root host, at a listed URL, without query parameters (e.g. /?error=login). */
export function isIndexable(rootHost,url){
  return rootHost&&!url.search&&byPath.has(url.pathname);
}

/** Whether a response needs X-Robots-Tag: noindex. Account hosts always; on the root host, everything but pages, site assets and the crawler text files. */
export function noindex(rootHost,url){
  return !rootHost||!(isIndexable(rootHost,url)||url.pathname.startsWith('/site/')||['/robots.txt','/sitemap.xml','/llms.txt','/llms-full.txt'].includes(url.pathname));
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

// Release builds carry the publication dates and public IndexNow proof, never credentials.
let release={};
try { release=JSON.parse(readFileSync(new URL('./search-release.json',import.meta.url),'utf8')); }
catch(error){ if(error.code!=='ENOENT')throw error; }

export function sitemapXml(dates=release.dates??{}){
  const urls=sitePages.map(page=>{
    const links=page.alternates?[...Object.entries(page.alternates),['x-default',page.alternates.ko]]
      .map(([lang,path])=>`\n    <xhtml:link rel="alternate" hreflang="${lang}" href="${SITE_ORIGIN}${path}"/>`).join(''):'';
    return `  <url>\n    <loc>${SITE_ORIGIN}${page.path}</loc>\n    <lastmod>${dates[page.path]??page.lastmod}</lastmod>${links}\n  </url>`;
  });
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n'+urls.join('\n')+'\n</urlset>\n';
}

const readPage=async file=>withSiteOrigin(await readFile(new URL('./public/site/'+file,import.meta.url),'utf8'));
const decode=text=>text.replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#x27;/g,"'").replace(/&amp;/g,'&');
const pageMeta=html=>({title:decode(html.match(/<title>([^<]+)<\/title>/)[1]),description:decode(html.match(/<meta name="description" content="([^"]*)">/)[1])});
const isGuide=path=>/^(\/en)?\/guides(\/|$)/.test(path);
const llmsGroups=[
  ['Guides (Korean)',path=>isGuide(path)&&!path.startsWith('/en/')],['Guides (English)',path=>isGuide(path)&&path.startsWith('/en/')],
  ['Product pages (Korean)',path=>!isGuide(path)&&!path.startsWith('/en/')],['Product pages (English)',path=>!isGuide(path)&&path.startsWith('/en/')],
];
// What the product does and does not do. Keep in line with the facts table in docs/seo/RESEARCH.ko.md.
const LLMS_INTRO=`# Neko Studio

> Neko Studio (NekoChat Co., Ltd.) is a browser video editing studio: a cut timeline, captions, 9:16 vertical output for Shorts and Reels, an in-project AI PD chat that runs on your own LLM API key, and a remote MCP server so agents such as Claude, Codex or Cursor can read projects and edit the timeline (titles, captions, framing, speed, masks, keyframes). Anyone can sign in with a Google account.

Facts for accurate answers:

- Approach: starts from the creator’s intent and the viewer’s experience (scenes, lines, silence, rhythm), not automatic summarising. References, alternative cuts and checks are optional; the creator makes the final choice.
- AI PD chat: edits the video title, caption text (including SRT/VTT replacement), horizontal crop focus, zoom, colour grade, clip audio, cuts, clip and layer speed, masks and keyframes by conversation, saving each change as a new timeline revision it can also restore. It does not render, generate media or publish. It runs on an OpenAI-compatible provider with the user's own key (BYOK).
- Captions: typed by hand or imported from SRT/VTT, exported as SRT/WebVTT, four styles, burned into the MP4. There is no speech-to-text captioning.
- Vertical 9:16: per-shot fill crop around a horizontal focus the user sets, or fit with solid bars. No automatic face tracking or blurred background fill.
- MCP: remote Streamable HTTP endpoint at ${SITE_ORIGIN}/mcp with OAuth 2.1 (PKCE) per account, or a manual Bearer token. Tools read projects, timelines (with layers, keyframes, masks and transitions), revision history, conversations, uploaded reference files, the media list with 10-minute view links, production plans and render job status; build or replace a whole edit in one call (clips, in points, zoom, colour grade, clip audio mute and volume, captions, music and other overlay tracks, markers and an end fade, with a dry run that lists every problem); add, split, trim, move and remove clips and edit title, captions (including SRT/VTT replacement), focus, zoom, grade, clip audio, clip and layer speed, masks, keyframes, markers, tracks and layers; export captions as SRT/WebVTT; restore earlier revisions; and append conversation notes. Edits are versioned, and each tool is annotated read-only or not for the client's approval settings. No starting renders, generation, billing or publishing over MCP. Not an official Anthropic or OpenAI integration.
- Export: FFmpeg MP4 from 720p to 2160p (default 1080p). Publishing sends YouTube uploads as private, TikTok as inbox drafts and Instagram Reels after review.
- Access: open to anyone with a Google account. Sign in at ${SITE_ORIGIN}/. No public pricing.
`;

/** /llms.txt (llmstxt.org): product facts and links to every public page, titles and summaries read from the pages themselves. */
export async function llmsTxt(){
  const pages=await Promise.all(sitePages.filter(page=>page.alternates&&page.file).map(async page=>({...page,...pageMeta(await readPage(page.file))})));
  const sections=llmsGroups.map(([name,test])=>`## ${name}\n\n`+pages.filter(page=>test(page.path)).map(page=>`- [${page.title}](${SITE_ORIGIN}${page.path}): ${page.description}`).join('\n'));
  return LLMS_INTRO+'\n'+sections.join('\n\n')+`\n\n## Optional\n\n- [Full text of all guides and product pages](${SITE_ORIGIN}/llms-full.txt)\n- [About](${SITE_ORIGIN}/site/index.html)\n- [Privacy](${SITE_ORIGIN}/site/privacy.html)\n- [Terms](${SITE_ORIGIN}/site/terms.html)\n- [Contact](${SITE_ORIGIN}/site/contact.html)\n`;
}

/** Article HTML as plain Markdown-ish text for /llms-full.txt. Covers the small tag set the site pages use. */
function articleText(html){
  const article=html.match(/<article>([\s\S]*?)<\/article>/)[1];
  return decode(article
    .replace(/<pre><code>([\s\S]*?)<\/code><\/pre>/g,(_,code)=>'\n```\n'+code+'\n```\n')
    .replace(/<h([1-3])[^>]*>/g,(_,n)=>'\n'+'#'.repeat(Number(n))+' ').replace(/<\/h[1-3]>/g,'\n')
    .replace(/<li[^>]*>/g,'\n- ').replace(/<tr>/g,'\n|').replace(/<\/t[dh]>/g,' |')
    .replace(/<a href="(\/[^"]*)">([^<]*)<\/a>/g,(_,href,text)=>`[${text}](${SITE_ORIGIN}${href})`)
    .replace(/<\/p>|<\/ul>|<\/ol>|<\/table>/g,'\n').replace(/<[^>]+>/g,''))
    .replace(/[ \t]+\n/g,'\n').replace(/\n{3,}/g,'\n\n').trim();
}

/** /llms-full.txt: the same facts plus the visible text of every guide and product page. */
export async function llmsFullTxt(){
  const pages=await Promise.all(sitePages.filter(page=>page.alternates&&page.file).map(async page=>{
    const html=await readPage(page.file);
    return `---\nURL: ${SITE_ORIGIN}${page.path}\n\n${articleText(html)}`;
  }));
  return LLMS_INTRO+'\n'+pages.join('\n\n')+'\n';
}

// IndexNow key: 8-128 letters, digits or dashes (indexnow.org). Served at /<key>.txt only when NEKO_INDEXNOW_KEY is set.
const indexNowPattern=/^[A-Za-z0-9-]{8,128}$/;
export const indexNowKey=(env=process.env)=>indexNowPattern.test(env.NEKO_INDEXNOW_KEY||'')?env.NEKO_INDEXNOW_KEY:null;

const TEXT='text/plain;charset=utf-8';
/** Root-host crawler files: robots.txt, sitemap.xml, llms.txt, llms-full.txt and the IndexNow key. {type, body} or null. */
export async function crawlerFile(pathname,env=process.env){
  if(pathname==='/robots.txt')return {type:TEXT,body:robotsTxt(true)};
  if(pathname==='/sitemap.xml')return {type:'application/xml;charset=utf-8',body:sitemapXml()};
  if(pathname==='/llms.txt')return {type:TEXT,body:await llmsTxt()};
  if(pathname==='/llms-full.txt')return {type:TEXT,body:await llmsFullTxt()};
  const key=indexNowKey(env)??(env.NEKO_DOMAIN==='nekostudio.app'?indexNowKey({NEKO_INDEXNOW_KEY:release.key}):null);
  if(key&&pathname==='/'+key+'.txt')return {type:TEXT,body:key};
  return null;
}

const APP_TEXT={
  ko:{description:'만들고 싶은 이야기에서 시작해 AI PD와 기획하고 다듬는 웹 영상 편집 스튜디오. 컷 타임라인·자막·9:16 세로 출력·MCP 연결을 제공합니다.',
    featureList:['AI PD 채팅과 AI 감독의 씬·샷 기획','컷 타임라인 편집(자르기, 트림, 전환, 레이어)','SRT·VTT 자막 가져오기와 내보내기, 자막을 입힌 출력',
      '9:16 세로 쇼츠·릴스 출력','본인 API 키(BYOK) 모델 연결','원격 MCP 연결(OAuth)','YouTube·TikTok·Instagram 게시 전 확인']},
  en:{description:'A web video editing studio that starts with the story you want to tell: plan and revise with an AI PD, with a cut timeline, captions, 9:16 vertical output and MCP connections.',
    featureList:['AI PD chat and AI director scene and shot planning','Cut timeline editing (cut, trim, transitions, layers)','SRT and VTT caption import and export, captions burned into exports',
      '9:16 vertical Shorts and Reels output','Bring-your-own-key (BYOK) model connections','Remote MCP connection (OAuth)','Review before publishing to YouTube, TikTok and Instagram']},
};
const graphFor=lang=>({
  '@context':'https://schema.org',
  '@graph':[
    {'@type':'Organization','@id':SITE_ORIGIN+'/#org',name:'NekoChat Co., Ltd.',alternateName:'네코챗',url:'https://nekochat.xyz',
      email:'zombcat@nekochat.xyz',logo:SITE_ORIGIN+'/site/og.png'},
    {'@type':'WebSite','@id':SITE_ORIGIN+'/#website',name:'Neko Studio',url:SITE_ORIGIN+'/',inLanguage:['ko','en'],publisher:{'@id':SITE_ORIGIN+'/#org'}},
    {'@type':'SoftwareApplication','@id':SITE_ORIGIN+'/#app',name:'Neko Studio',url:SITE_ORIGIN+'/',applicationCategory:'MultimediaApplication',
      operatingSystem:'Web',inLanguage:['ko','en'],image:SITE_ORIGIN+'/site/og.png',publisher:{'@id':SITE_ORIGIN+'/#org'},
      ...APP_TEXT[lang]},
  ],
});

const verificationToken=/^[A-Za-z0-9_-]{10,100}$/;
/** Search console ownership tags from NEKO_GOOGLE_SITE_VERIFICATION / NEKO_NAVER_SITE_VERIFICATION. Malformed values are ignored. */
function verificationTags(env){
  return [['google-site-verification',env.NEKO_GOOGLE_SITE_VERIFICATION],['naver-site-verification',env.NEKO_NAVER_SITE_VERIFICATION],['msvalidate.01',env.NEKO_BING_SITE_VERIFICATION]]
    .filter(([,token])=>verificationToken.test(token||'')).map(([name,token])=>`<meta name="${name}" content="${token}">\n`).join('');
}

const HOME_HEAD={
  ko:{path:'/',locale:'ko_KR',altLocale:'en_US',
    title:'Neko Studio · AI 영상 편집 스튜디오 | 대화로 기획하고 컷·자막·쇼츠까지',
    description:'AI PD와 이야기를 기획하고, 장면을 고르고, 타임라인에서 컷과 자막을 다듬어 완성하는 웹 영상 스튜디오. 무대사 영상과 광고부터 유튜브·쇼츠까지, 채팅·MCP·직접 편집으로 만드세요.',
    ogTitle:'Neko Studio · 대화로 기획하고 타임라인으로 완성하는 AI 영상 스튜디오',twitterTitle:'Neko Studio · AI 영상 편집 스튜디오',
    imageAlt:'Neko Studio — 대화로 기획하고, 타임라인으로 완성하는 AI 영상 스튜디오'},
  en:{path:'/en/',locale:'en_US',altLocale:'ko_KR',
    title:'Neko Studio · AI Video Editing Studio with Chat, Cuts, Captions and Shorts',
    description:'A web video studio where you plan the story with an AI PD, choose the scenes and finish the cut on a timeline. From wordless films and commercials to YouTube and Shorts, by chat, over MCP or by hand.',
    ogTitle:'Neko Studio · Plan by chat, finish on the timeline',twitterTitle:'Neko Studio · AI video editing studio',
    imageAlt:'Neko Studio — plan by chat, finish on the timeline'},
};

/** <head> metadata for the root landing (sign-in) page, / or /en/. Escaped for embedding in HTML. */
export function homeHead(env={},lang='ko'){
  const h=HOME_HEAD[lang],url=SITE_ORIGIN+h.path;
  const json=JSON.stringify(graphFor(lang)).replace(/</g,'\\u003c');
  return `${verificationTags(env)}<title>${h.title}</title>
<meta name="description" content="${h.description}">
<link rel="canonical" href="${url}">
${alternateLinks(home)}
<meta property="og:type" content="website"><meta property="og:site_name" content="Neko Studio"><meta property="og:locale" content="${h.locale}"><meta property="og:locale:alternate" content="${h.altLocale}">
<meta property="og:url" content="${url}"><meta property="og:title" content="${h.ogTitle}">
<meta property="og:description" content="${h.description}">
<meta property="og:image" content="${SITE_ORIGIN}/site/og.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${h.imageAlt}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${h.twitterTitle}"><meta name="twitter:description" content="${h.description}"><meta name="twitter:image" content="${SITE_ORIGIN}/site/og.png">
<link rel="icon" href="/site/favicon.svg" type="image/svg+xml">
<link rel="preload" href="/site/space-grotesk.woff2" as="font" type="font/woff2" crossorigin>
<script type="application/ld+json">${json}</script>`;
}
