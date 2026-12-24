# SEO 오너 체크리스트

대상: `https://nekostudio.app` (단일 오리진). 코드는 준비되어 있고, 아래는 계정 권한이 필요해서 오너가 직접 해야 하는 일입니다. 근거와 키워드 계획은 [RESEARCH.ko.md](RESEARCH.ko.md)에 있습니다.

공개 URL 목록은 `web/site-pages.mjs`의 `sitePages` 하나가 정합니다. 라우팅, `sitemap.xml`, `llms.txt`가 모두 이 목록을 씁니다. 페이지를 추가하면 여기에 넣고, 새 폴더라면 `.dockerignore`의 `!web/public/site/…/*.html` 줄도 추가합니다(`site-pages.test.mjs`가 확인합니다).

## 검색 의도와 도착 페이지

새 검색어가 보이면 먼저 아래 페이지의 제목·본문·링크를 고칩니다. 기존 페이지가 답하지 못하는 별도의 작업이 있을 때만 페이지를 만듭니다. 검색어만 바꾼 페이지를 늘리면 Google의 [대량 콘텐츠 악용 정책](https://developers.google.com/search/docs/essentials/spam-policies#scaled-content)에 걸릴 수 있습니다.

| 찾는 것 | 도착 페이지(영어는 `/en/…`) | 이어지는 안내 | 첫 행동 |
| --- | --- | --- | --- |
| AI 영상 편집, 대화로 편집 | `/ai-video-editor` | `#first-edit`, `/guides/ai-subtitle-editing` | 로그인 › 새 프로젝트 › 영상 편집 › 가져오기 |
| 샷 영상 생성, Seedance 2.5·MAGI-2 | `/ai-video-editor#generate` | 자막 가이드, 세로 변환 가이드 | 로그인 › 샷 기획 › 요청 검토 |
| Mac 영상 대사 받아쓰기, SRT 수정 | `/guides/ai-subtitle-editing#speech`, `#polish` | GitHub의 MCP 브리지 안내, `/guides/claude-video-editing` | 브리지 설정, 또는 로그인 후 SRT 불러오기 |
| 가로 영상 세로 변환, 쇼츠 편집 | `/guides/horizontal-to-vertical-video`, `/shorts-editor` | 서로 링크 | 로그인 › 가져오기 › 화면 비율 |
| MCP·Claude·Codex 영상 편집 | `/mcp-video-editing` | `/guides/claude-video-editing`, `/guides/codex-cursor-video-editing` | 로그인 › 설정 › MCP 연결 |

`#generate`와 `#speech`는 URL이 따로 색인되지 않습니다. 그래서 두 주제를 그 페이지의 제목과 설명에도 적었습니다. 홈, 가이드 목록, 소개에서 두 위치로 바로 링크합니다.

## 페이지를 고칠 때

1. 제목은 `<title>`, `og:title`, `twitter:title`, JSON-LD `name` 네 곳, 설명도 같은 네 곳을 함께 고칩니다.
2. 영어 페이지의 로고, 로그인, CTA, breadcrumb 첫 항목은 `/en/`을 가리킵니다. 링크는 리디렉션되지 않는 최종 주소로 씁니다.
3. `lastmod`는 본문, 링크, 구조화 데이터가 크게 바뀐 날짜입니다([Google 기준](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap)). 파일이 있는 페이지는 배포할 때 git 날짜를 쓰므로, 내용과 무관한 일괄 수정은 피합니다. 홈은 로그인 코드와 파일이 같아서 `web/site-pages.mjs`의 날짜만 씁니다. 홈 내용이 바뀌면 `google-entry.test.mjs`가 실패해 알려 줍니다.
4. 공개 페이지에 `noindex`를 붙이지 않습니다. `?utm_source=`처럼 추적 값이 붙은 주소는 canonical로 합칩니다([Google은 canonical 대신 noindex를 쓰지 말라고 합니다](https://developers.google.com/search/docs/crawling-indexing/consolidate-duplicate-urls)). 홈의 `error`, `return_to`, `signup`만 로그인 상태라서 `noindex`입니다.

확인(`web/`에서, 실제 서버 검사는 PostgreSQL이 필요합니다):

```sh
npx vitest run site-pages.test.mjs google-entry.test.mjs scripts/
NEKO_TEST_DATABASE_URL=postgres://… npx vitest run accounts.test.mjs -t 'release output'
```

두 번째 명령은 운영과 같은 설정으로 서버를 띄워 모든 공개 URL의 상태, canonical, hreflang, sitemap, JSON-LD, 내부 링크와 앵커, 홈에서의 거리, 리디렉션, 비공개 경로를 확인합니다. CI도 같은 테스트를 돌립니다. DB 주소가 없으면 건너뛰므로 `skipped`는 통과가 아닙니다.

## 배포 직후 확인

- [ ] `https://nekostudio.app/robots.txt`에 `Sitemap:` 줄과 `Disallow: /mcp$`, `Disallow: /mcp/`, `Allow: /mcp-video-editing`이 보이는지 확인. 예전의 `Disallow: /mcp`는 `/mcp-video-editing`까지 막았습니다.
- [ ] `https://nekostudio.app/sitemap.xml`이 23개 URL을 반환하는지 확인(홈 `/`·`/en/`, 랜딩 6, 가이드 10, 소개·약관류 5)
- [ ] `curl -sI https://nekostudio.app/en`이 `301`로 `/en/`을 가리키고, `/en/`이 영어 홈(`<html lang="en"`)을 반환하는지 확인
- [ ] `curl -sI https://nekostudio.app/guides/claude-video-editing`에 `X-Robots-Tag`가 **없고**, `curl -sI https://nekostudio.app/api/account`에는 `X-Robots-Tag: noindex, nofollow`가 **있는지** 확인
- [ ] `curl -sI 'https://nekostudio.app/shorts-editor?utm_source=check'`에 `X-Robots-Tag`가 **없고**, `curl -sI 'https://nekostudio.app/?error=login'`에는 **있는지** 확인
- [ ] `curl -sI https://nekostudio.app/no-such-page`가 `404`인지 확인
- [ ] sitemap의 `<lastmod>`가 이번에 고친 페이지에서만 바뀌었는지 확인
- [ ] `https://nekostudio.app/llms.txt`와 `/llms-full.txt`가 `text/plain`으로 열리는지 확인
- [ ] `curl -sI https://studio.nekochat.xyz/shorts-editor`가 `301`로 `https://nekostudio.app/shorts-editor`를 가리키고 `X-Robots-Tag`가 없는지 확인
- [ ] [리치 결과 테스트](https://search.google.com/test/rich-results)와 [Schema Markup Validator](https://validator.schema.org/)에 `/`, 랜딩 3개, 가이드 1개를 넣어 확인. Google 검색에서 기대할 표시는 breadcrumb뿐입니다. HowTo에 이어 [FAQ 리치 결과도 2026년 5월 7일에 끝났습니다](https://developers.google.com/search/updates). 화면의 내용과 같은 마크업이라 그대로 두지만, 이것 때문에 FAQ를 늘리지 않습니다. 홈의 SoftwareApplication은 가격·평점이 없어 [리치 결과 필수 항목](https://developers.google.com/search/docs/appearance/structured-data/software-app)을 채우지 않습니다. 지어내서 채우지 마세요.
- [ ] 카카오톡·X·Slack에 링크를 붙여 OG 이미지(`/site/og.png`)가 뜨는지 확인. 카카오 캐시는 [카카오 공유 디버거](https://developers.kakao.com/tool/debugger/sharing)에서 초기화

## Google Search Console

- [x] **도메인 속성** `nekostudio.app`을 DNS TXT 레코드(`google-site-verification=…`)로 소유 확인했습니다. 도메인 속성은 `media.nekostudio.app`을 포함한 모든 하위 도메인과 http/https를 함께 봅니다.
- [ ] Sitemaps 메뉴에 `https://nekostudio.app/sitemap.xml`을 제출합니다.
- [ ] URL 검사로 `/mcp-video-editing`을 다시 검사해 "robots.txt에 의해 차단됨"이 풀렸는지 확인하고 색인을 요청합니다. 이어서 `/`, `/shorts-editor`, `/ai-video-editor`, `/guides/ai-subtitle-editing`, `/guides/claude-video-editing`과 영어 짝도 요청합니다.
- [ ] 예전 도메인 `studio.nekochat.xyz` 속성이 있다면 주소 변경 도구로 `nekostudio.app` 이전을 알립니다.
- [ ] 2~4주 뒤 페이지 색인 생성 보고서에서 `/?error=login`, `/api/*`, `media.nekostudio.app`이 색인되지 않았는지 확인합니다. `robots.txt`로 막은 주소는 Google이 `noindex`를 읽지 못해, 외부 링크가 있으면 주소만 나올 수 있습니다([Google 설명](https://developers.google.com/search/docs/crawling-indexing/block-indexing)). 그런 주소가 보이면 그 경로의 `Disallow`를 풀어 `noindex`를 읽게 할지 검토합니다.
- [ ] 4주 뒤 실적 보고서에서 `샷 영상`, `받아쓰기`, `transcribe`, `srt`가 들어간 검색어의 도착 페이지를 봅니다. 위 표와 다르면 그 페이지의 제목과 링크부터 고칩니다.

HTML 태그 방식이 필요해지면 `NEKO_GOOGLE_SITE_VERIFICATION` 환경변수에 `content` 값만 넣고 재배포하면 `/`에 메타 태그가 붙습니다.

## Bing Webmaster Tools

- [ ] [Bing Webmaster Tools](https://www.bing.com/webmasters)에서 **Search Console에서 가져오기**로 `nekostudio.app`을 등록합니다. 소유 확인과 sitemap이 함께 넘어옵니다. ChatGPT 검색과 Copilot이 Bing 색인을 씁니다.
- [ ] 가져온 뒤 Sitemaps에 `https://nekostudio.app/sitemap.xml`이 있는지 확인합니다.

## 네이버 서치어드바이저

1. [서치어드바이저](https://searchadvisor.naver.com/) 웹마스터 도구에 `https://nekostudio.app`을 등록합니다.
2. 소유 확인은 **HTML 태그** 방식을 고릅니다. `naver-site-verification`의 `content` 값을 `NEKO_NAVER_SITE_VERIFICATION`에 넣고 재배포한 뒤 확인을 누릅니다. 값은 영문·숫자·`_`·`-` 10~100자만 받습니다.
3. 요청 › 사이트맵 제출에 `https://nekostudio.app/sitemap.xml`을 넣습니다.
4. 검증 › robots.txt에서 수집 허용 상태를 확인합니다. 네이버는 `$`를 지원하지 않을 수 있어서 `Allow: /mcp-video-editing`을 따로 두었습니다.
5. 요청 › 웹 페이지 수집으로 랜딩 6개와 한국어 가이드 5개를 요청합니다.
6. 네이버 블로그를 개설해 서치어드바이저에 연결하고, 가이드마다 같은 주제의 사용기를 블로그 문체로 다시 써서 올립니다(복붙 금지, RESEARCH의 콘텐츠 로드맵 참고).

## IndexNow (Bing·네이버·Yandex 등에 변경 알림)

1. 8~128자 영문·숫자·`-` 키를 만듭니다. 예: `openssl rand -hex 16`
2. 서버 환경변수 `NEKO_INDEXNOW_KEY`에 넣고 재배포합니다. 설정되어 있을 때만 `https://nekostudio.app/<키>.txt`가 키를 돌려줍니다.
3. `curl https://nekostudio.app/<키>.txt`로 키가 보이는지 확인합니다.
4. 체크아웃에서 먼저 미리 보기로 보낼 URL을 확인합니다. `NEKO_INDEXNOW_KEY=<키> NEKO_DOMAIN=nekostudio.app node web/scripts/indexnow.mjs`
5. 이상이 없으면 `--submit`을 붙여 보냅니다. 스크립트는 키 파일이 살아 있는지 확인한 뒤 `https://api.indexnow.org/indexnow`로 보내고, 200·202면 성공입니다. 일부만 보내려면 `--path /guides,/guides/claude-video-editing`처럼 넘깁니다.
6. CI에 `STUDIO_INDEXNOW_PUBLIC_KEY`가 있으면 배포 확인 뒤 바뀐 페이지만 자동으로 보냅니다. 없을 때만 5번을 고친 `--path`로 실행합니다. Google은 IndexNow를 쓰지 않으니 Search Console sitemap으로 충분합니다.

## 언어별 URL

- 홈, 랜딩, 가이드는 언어마다 URL이 따로 있습니다(`/`↔`/en/`, `/x`↔`/en/x`). 서버가 한 언어만 렌더하고, 각 페이지는 자기 canonical과 `hreflang` ko·en·x-default(한국어)를 가집니다. 언어 선택기는 짝 페이지로 이동합니다.
- `/site/` 아래 소개·개인정보처리방침·이용약관·문의·데이터 삭제는 URL 하나에 한국어와 영어 본문이 함께 들어 있고, 화면에서만 언어를 바꿉니다. 한국어가 기본(`<html lang="ko">`)이고 `hreflang`은 두지 않습니다. 같은 법적 문서를 두 URL로 나누면 관리할 사본만 늘고, 검색 유입을 노리는 페이지도 아니기 때문입니다. 영어 법적 문서를 따로 운영하게 되면 그때 `/en/` 짝을 만듭니다.

## AI 검색·크롤러

- `robots.txt`는 모든 크롤러(`User-agent: *`)에 공개 페이지를 허용하고 `/api/`, `/auth/`, `/oauth/`, `/mcp`, `/internal/`, `/.well-known/`은 막습니다. 앱 화면은 모두 `X-Robots-Tag: noindex, nofollow`를 받습니다.
- `llms.txt`는 제품 사실(할 수 있는 일과 없는 일)과 공개 페이지 목록을 담고, 제목·설명은 각 페이지에서 읽어 옵니다. 제품 범위가 바뀌면 `web/site-pages.mjs`의 `LLMS_INTRO`를 함께 고칩니다.

## 오프페이지

- [ ] MCP 디렉터리 등록: RESEARCH의 목록(mcpservers.org, awesome-mcp 계열 GitHub 목록 등). 설명에는 "원격 HTTP + OAuth, 컷·자막·레이어 등 타임라인 편집"처럼 실제 도구 범위만 쓰고, 연결 방법은 `/guides/claude-video-editing`으로 링크합니다.
- [ ] YouTube 채널에 30~60초 데모(대화로 자막 고치기, 가로 영상을 쇼츠로)를 올리고 설명란에 해당 가이드 URL을 넣습니다.
- [ ] nekochat.xyz 메인 사이트와 네코챗 서비스에서 `https://nekostudio.app/`로 링크합니다.
- [ ] Product Hunt, 디스콰이엇, GPTers 등에 출시 글. 시작 링크는 `https://nekostudio.app/`로 안내합니다.

## 지켜야 할 문구 원칙

- 없는 기능은 쓰지 않습니다: 웹의 음성 인식 자동 자막, 얼굴 자동 추적, 흐린 배경 채우기, 박자 자동 컷, Claude·Codex·Cursor 공식 지원, 가격·무료.
- 문구는 사용자가 원하는 결과, 실제로 해볼 요청과 결과, 필요한 조건 순서로 씁니다. “AI PD가 영상을 만들어 주나요? 아니요”처럼 제약부터 답하지 않습니다. 비용, 권한, 원본 이동 조건은 빼지 않습니다.
- 샷 영상 생성은 샷 편집의 별도 기능으로 소개합니다. 외부 제공자 키, 건별 승인, 제공자 청구를 같은 자리에 적고, 채팅이나 MCP가 생성·출력·게시까지 한다고 쓰지 않습니다. 운영 환경에서의 유료 호출은 아직 확인하지 않았습니다.
- 음성 받아쓰기는 Mac 로컬 MCP 브리지와 Whisper를 따로 설정했을 때의 흐름(받아쓰기, 확인, 자막 반영)으로 먼저 소개하고, 웹 편집기와 구분합니다.
- AI PD와 MCP는 컷, 제목, 자막, 초점·확대, 색감, 클립 소리, 속도, 마스크, 키프레임을 고치고 이전 버전을 복원합니다. 렌더 시작, 유료 생성, 게시는 하지 않습니다. 도구 범위는 [기능 지도](../feature-map.ko.md)에서 확인합니다.
- 기능이 출시되면 해당 페이지의 본문, FAQ, JSON-LD, `llms.txt` 소개문을 함께 고치고, 홈이 바뀌면 `web/site-pages.mjs`의 `lastmod`를 올립니다.
- 모든 랜딩과 가이드의 CTA는 "시작하기 / Get started"이며 `/`와 `/en/`로 연결됩니다. 초대제·베타 표현은 쓰지 않습니다.
- 소개는 기능 목록보다 만들고 싶은 이야기와 시청자 경험에서 시작합니다. 앞으로의 목표는 지금 되는 기능과 나눠 씁니다.
- Apple 로그인은 운영 설정이 끝나 화면에 표시되기 전까지 제공 중이라고 쓰지 않습니다.
