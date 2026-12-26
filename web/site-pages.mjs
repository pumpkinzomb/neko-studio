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

// file: path under public/site. Bump lastmod when a page's main content, links or structured data change
// significantly. Page files also take a later git date at release; the home uses only this date, because its source file
// is shared with sign-in code (google-entry.test.mjs notices content changes).
// The home pair has no file: google-entry.mjs renders it per request (sign-in nonce), with homeHead().
const home=pair('/','/en/');
export const sitePages=[
  ...Object.values(home).map(path=>({path,alternates:home,lastmod:'2026-12-25'})),
  ...[...landing,...guides].flatMap(alternates=>Object.values(alternates).map(path=>({path,file:path.slice(1)+'.html',alternates,lastmod:'2026-12-24'}))),
  ...['index','privacy','terms','data-deletion','contact'].map(slug=>({path:'/site/'+slug+'.html',file:slug+'.html',lastmod:slug==='index'?'2026-12-25':'2026-12-24'})),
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

/** Permanent redirect target for another spelling of a public page (/en, /guides/), or null. */
export function canonicalRedirect(pathname){
  if(pathname==='/en')return '/en/';
  const bare=pathname.endsWith('/')?pathname.slice(0,-1):'';
  return landingFile(bare)?bare:null;
}

// Home states that belong to one visitor's sign-in, not to search results.
const SIGN_IN_PARAMS=['error','return_to','signup'];
/**
 * Listed URLs on the root host. Shared links with tracking parameters (?utm_source=, ?fbclid=) stay indexable: their
 * canonical folds them into the clean URL, while noindex would drop them from Search before that happens.
 */
export function isIndexable(rootHost,url){
  if(!rootHost||!byPath.has(url.pathname))return false;
  return !Object.values(home).includes(url.pathname)||!SIGN_IN_PARAMS.some(name=>url.searchParams.has(name));
}

/** Whether a response needs X-Robots-Tag: noindex. Account hosts always; on the root host, everything but pages, redirects to them, site assets and the crawler text files. */
export function noindex(rootHost,url){
  return !rootHost||!(isIndexable(rootHost,url)||canonicalRedirect(url.pathname)||url.pathname.startsWith('/site/')||['/robots.txt','/sitemap.xml','/llms.txt','/llms-full.txt'].includes(url.pathname));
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

> Neko Studio (NekoChat Co., Ltd.) is a browser video editing studio: for people who keep putting off footage they already have and creators who edit alone. An in-project AI PD suggests an opening, lays out a rough cut from existing footage and refines cuts and captions by chat (on your own LLM API key), and what they fix together carries over to the next video, whichever AI agent is connected. It also has a cut timeline for editing by hand, 9:16 vertical output for Shorts and Reels, shot-by-shot video generation through outside providers, and a remote MCP server so agents such as Neko Agent, Claude, Codex or Cursor can, without an AI key in Studio, read projects and edit the timeline (titles, captions, framing, speed, masks, keyframes). Anyone can sign in with a Google account.

Facts for accurate answers:

- Approach: starts from the creator’s intent and the viewer’s experience (scenes, lines, silence, rhythm), not automatic summarising. References, alternative cuts and checks are optional; the creator makes the final choice.
- Getting started: with footage, create a New project, open Edit video and press Import. With only an idea, use Plan a full production; applying the plan creates a new project with scenes and shots to film, fill with existing media or generate one by one.
- Roles: the AI director plans scenes and shots, the AI PD edits the timeline in Studio, and an MCP agent is the creator's own client working on the same project. Hand editing and export need no AI.
- What to ask the AI PD: "I don't know where to start" (it proposes an opening and order), "make a 45-second rough cut in this order", "hold on the reaction", "make another version that opens on the reaction", "where would a first-time viewer get lost?". The creator can discuss a proposal before any edit.
- Shot generation (separate from the chat): for a shot that was never filmed, open Shot planner in a project, describe the shot in the Shot editor, press Review request under Generate shot, then approve one paid generation. Seedance 2.5 (BytePlus, selected by default) and MAGI-2 (Sand AI) each make 4-30 seconds per shot; a creator's own BytePlus endpoint runs whatever model it was set up with, at 4-15 seconds. It needs that provider's own API key saved under Settings › Model providers › Shot generation; the exact price is not shown and the provider bills the key's owner. With linked reference images, a still is made first through an OpenRouter image model, with its own key and approval. The result appears in the editor's media for the creator to place on the timeline. Not available through the AI PD chat or MCP.
- AI PD chat: edits the video title, caption text (including SRT/VTT replacement), horizontal crop focus, zoom, colour grade, clip audio, cuts, clip and layer speed, masks and keyframes by conversation, saving each change as a new timeline revision it can also restore. It adds and arranges cuts from existing footage. Rendering, shot generation and publishing are started by the creator on their own screens, not by the chat. It runs on an OpenAI-compatible provider with the user's own key (BYOK). Any other AI feature inside Studio also uses the creator's own key, and the provider may charge for usage. It works on the timeline saved to the server. It sees frames of server-side files only while the creator turns on Show pictures, and those frames go to that provider; it cannot see footage that is only linked from the creator's PC.
- Memory across videos: it forms from the work itself, with no save button or approval step. What the creator says in the Studio chat, edits by hand, undoes or picks is kept with the account and is in front of the AI PD when the next video starts. A single remark counts once and gains weight with repetition. What suits one kind of video is not assumed for another. What was left open on the last video comes up when the next one starts. It is stored in Studio rather than in one assistant, so the built-in AI PD and any agent connected over MCP read the same record, and a new agent can pick up a video halfway. The current request always comes first.
- Limits of that memory: it is a record of this creator's own edits and words, not a judgement of what makes a good or popular video, and no AI model is trained. Dialogue, captions and uploaded files are kept out of it. The creator can see it in Production review › PD memory, open each point to see what it came from, correct or remove it one at a time, and pause or delete all of it. Not every conversation is remembered forever. A standard to follow from day one, such as "leave one beat on the face after an answer", is written in Settings › Production style & skills for the whole account or one project.
- Footage: linking from the PC uploads no media; saving the timeline stores file names, content identifiers, cuts and captions on the server. Uploading copies the file to the server, and general uploads have a file size limit.
- Captions from speech: on a Mac with the local MCP bridge signed in, local projects turned on and a separate Whisper setup, an agent can transcribe a clip whose original is linked from that PC (local_screening, speech mode). The creator checks the draft, and a separate timeline_edit caption_direct call adds it as captions. The original is not uploaded; the transcript goes to the connected agent. The web editor and the remote MCP endpoint have no speech-to-text.
- Captions on the web: typed by hand or imported from SRT/VTT, with per-caption dialogue, emphasis and aside styles, burned into the MP4. Import times count from the selected clip (replaces its captions) or the full edit (adds captions). An MCP agent can export SRT/WebVTT.
- Vertical 9:16: per-shot fill crop around a horizontal focus the user sets, or fit with solid bars. No automatic face tracking or blurred background fill.
- MCP: remote Streamable HTTP endpoint at ${SITE_ORIGIN}/mcp with OAuth 2.1 (PKCE) per account, or a manual Bearer token. An approved connection can read and edit all of the account's projects until the creator disconnects it. Tools read projects, timelines (with layers, keyframes, masks and transitions), revision history, conversations, uploaded reference files, the media list with 10-minute view links, frames and sound levels of files on the server, production plans and render job status; build or replace a whole edit in one call (clips, in points, zoom, colour grade, clip audio mute and volume, captions, music and other overlay tracks, markers and an end fade, with a dry run that lists every problem); add, split, trim, move and remove clips and edit title, captions (including SRT/VTT replacement), focus, zoom, grade, clip audio, clip and layer speed, masks, keyframes, markers, tracks and layers; export captions as SRT/WebVTT; restore earlier revisions; and append conversation notes. Edits are versioned, and each tool is annotated read-only or not for the client's approval settings. No starting renders, generation, billing or publishing over MCP. Not an official Anthropic or OpenAI integration.
- Export: FFmpeg MP4 from 720p to 2160p (default 1080p). Server export needs every source uploaded. A cut with PC-linked footage needs a separately installed renderer on that PC (source checkout, Node 24, Python, FFmpeg; there is no installer yet). Channel upload is available in projects made with Plan a full production: YouTube (private by default, visibility can be changed), TikTok inbox drafts and Instagram Reels, each after the creator confirms. Other projects download the MP4 and upload it by hand.
- Access: sign in with Google or, where available, Apple. Sign in at ${SITE_ORIGIN}/. No public pricing.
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
  return decode(article.replace(/<figure[\s\S]*?<\/figure>\n?/g,'') // Pictures of what the text already says.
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
  ko:{description:'찍어 둔 영상의 첫 장면부터 AI PD와 정하고, 초벌 컷과 자막을 말로 고치는 웹 영상 편집기. 함께 고친 내용이 다음 영상으로 이어지고, 직접 편집하거나 쓰던 AI 에이전트를 MCP로 연결할 수 있습니다.',
    featureList:['AI PD와 첫 장면 정하기, 초벌 컷 놓기, 대화로 다듬기','함께 고친 내용을 어떤 AI를 연결해도 다음 영상에서 참고','AI 감독의 씬·샷 기획','외부 제공자 API 키로 한 건씩 승인하는 샷 영상 생성','컷 타임라인 편집(자르기, 트림, 전환, 레이어)','Mac 로컬 MCP 브리지와 Whisper를 설정해 에이전트로 대사 받아쓰기','SRT·VTT 가져오기, MCP로 자막 내보내기, 자막을 입힌 영상 출력',
      '9:16 세로 쇼츠·릴스 출력','편집안 비교와 이전 버전 복원','본인 API 키(BYOK) 모델 연결','쓰던 AI 에이전트를 잇는 원격 MCP 연결(OAuth)','작품 전체 기획 프로젝트에서 YouTube·TikTok·Instagram 전송 전 확인']},
  en:{description:'A web video editor where you choose the opening with an AI PD, get a rough cut from footage you have and refine cuts and captions by chat. What you fix together carries into the next video. Edit by hand, or connect the AI agent you already use over MCP.',
    featureList:['Choose an opening, get a rough cut and refine it with the AI PD','What you fix together carries into the next video, whichever AI you connect','AI director scene and shot planning','Shot video generation with an outside provider API key, approved one at a time','Cut timeline editing (cut, trim, transitions, layers)','Dialogue transcription by your agent on a Mac with the local MCP bridge and Whisper set up','Import SRT or VTT, export captions via MCP, or burn them into video',
      '9:16 vertical Shorts and Reels output','Alternative cuts to compare and earlier versions to restore','Bring-your-own-key (BYOK) model connections','Remote MCP connection for the AI agent you already use (OAuth)','Review uploads to YouTube, TikTok and Instagram in projects created with Plan a full production']},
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
    title:'네코스튜디오(Neko Studio) · 쉽게 시작하는 AI 영상 편집 스튜디오',
    description:'찍어 둔 영상을 첫 컷부터 내 담당 AI PD와 함께 다듬는 웹 영상 편집 스튜디오입니다. 말로 고치거나 직접 편집하고, 쓰던 Claude·Codex를 MCP로 연결할 수도 있어요. 만들수록 나를 더 잘 아는 PD와 다음 영상을 이어 가세요.',
    ogTitle:'쉽게 시작하는 영상 편집 스튜디오 · Neko Studio',twitterTitle:'쉽게 시작하는 영상 편집 스튜디오 · Neko Studio',
    imageAlt:'Neko Studio. 찍어 둔 영상, 이제 같이 편집해요. 종이봉투 옆으로 얼굴을 내민 아기 고양이 영상을 연 편집 화면과 AI PD 대화가 보입니다.'},
  en:{path:'/en/',locale:'en_US',altLocale:'ko_KR',
    title:'Neko Studio · AI Video Editor That’s Easy to Start',
    description:'Edit what you’ve filmed with your own AI PD. Ask for changes, edit by hand or connect Claude or Codex, and keep going with a PD who knows you better each time.',
    ogTitle:'The easy-to-start video editing studio · Neko Studio',twitterTitle:'The easy-to-start video editing studio · Neko Studio',
    imageAlt:'Neko Studio share image. The headline, in Korean, says: let’s edit what you’ve filmed. The editor is open on footage of a kitten peeking around a paper bag.'},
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
