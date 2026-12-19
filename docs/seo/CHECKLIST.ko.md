# SEO 오너 체크리스트

코드는 준비되어 있습니다. 아래는 계정 권한이 필요해서 오너가 직접 해야 하는 일입니다. 근거와 키워드 계획은 [RESEARCH.ko.md](RESEARCH.ko.md)에 있습니다.

## 배포 직후 확인

- [ ] `https://studio.nekochat.xyz/robots.txt`에 `Sitemap:` 줄이 보이는지 확인
- [ ] `https://studio.nekochat.xyz/sitemap.xml`이 12개 URL을 반환하는지 확인
- [ ] `curl -sI https://studio.nekochat.xyz/shorts-editor`에 `X-Robots-Tag`가 **없는지**, `curl -sI https://id-<아무값>.studio.nekochat.xyz/`에는 `X-Robots-Tag: noindex, nofollow`가 **있는지** 확인
- [ ] 계정 호스트의 `/robots.txt`가 `Disallow: /`인지 확인
- [ ] VM의 Caddy 설정을 `ops/Caddyfile.google`로 갱신했는지 확인. 루트 도메인은 허용 경로만 넘기므로, 이전 설정이면 `/robots.txt`, `/sitemap.xml`과 랜딩 페이지가 Caddy의 빈 404가 됩니다. 새 랜딩 페이지를 추가하면 `@seo` 목록과 `web/site-pages.mjs`를 함께 고칩니다.
- [ ] [리치 결과 테스트](https://search.google.com/test/rich-results)와 [Schema Markup Validator](https://validator.schema.org/)에 `/`와 랜딩 3개를 넣어 오류가 없는지 확인
- [ ] 카카오톡·X·Slack에 링크를 붙여 OG 이미지(`/site/og.png`)가 뜨는지 확인. 카카오 캐시는 [카카오 공유 디버거](https://developers.kakao.com/tool/debugger/sharing)에서 초기화

## Google Search Console

1. [Search Console](https://search.google.com/search-console)에서 **도메인 속성**으로 `nekochat.xyz`를 추가합니다.
2. 안내된 `google-site-verification=…` TXT 레코드를 DNS에 추가하고 확인합니다. 도메인 속성은 모든 하위 도메인을 포함하므로, `id-*` 계정 호스트가 색인에 잡혔을 때 삭제 도구를 쓸 수 있습니다.
3. DNS를 쓰기 어렵다면 **URL 접두어 속성** `https://studio.nekochat.xyz/`의 HTML 태그 방식을 씁니다. 태그의 `content` 값만 `NEKO_GOOGLE_SITE_VERIFICATION` 환경변수(또는 `NEKO_LOGIN_FILE`)에 넣고 재배포하면 `/`에 메타 태그가 붙습니다.
4. Sitemaps 메뉴에 `https://studio.nekochat.xyz/sitemap.xml`을 제출합니다.
5. URL 검사로 `/`, `/mcp-video-editing`, `/shorts-editor`, `/ai-video-editor`의 색인을 요청합니다.
6. 2~4주 뒤 페이지 색인 생성 보고서에서 `id-*` 호스트나 `/?error=login`이 색인되지 않았는지 확인합니다.

## 네이버 서치어드바이저

1. [서치어드바이저](https://searchadvisor.naver.com/)에 로그인해 웹마스터 도구에 `https://studio.nekochat.xyz`를 등록합니다.
2. 소유 확인은 **HTML 태그** 방식을 고릅니다. `naver-site-verification`의 `content` 값을 `NEKO_NAVER_SITE_VERIFICATION`에 넣고 재배포한 뒤 확인을 누릅니다. 값은 영문·숫자·`_`·`-` 10~100자만 받습니다.
3. 요청 › 사이트맵 제출에 `https://studio.nekochat.xyz/sitemap.xml`을 넣습니다.
4. 검증 › robots.txt에서 수집 허용 상태를 확인합니다.
5. 요청 › 웹 페이지 수집으로 랜딩 페이지 6개를 요청합니다.
6. 네이버 블로그를 개설해 서치어드바이저에 연결하고, 랜딩 페이지마다 같은 주제의 사용기를 올립니다(RESEARCH의 콘텐츠 로드맵 참고).

## Bing

- [Bing Webmaster Tools](https://www.bing.com/webmasters)에서 Search Console 가져오기로 등록하고 sitemap을 제출합니다. ChatGPT 검색과 Copilot이 Bing 색인을 씁니다.

## 오프페이지

- [ ] MCP 디렉터리 등록: RESEARCH의 목록(mcpservers.org, awesome-mcp 계열 GitHub 목록 등). 설명에는 "원격 HTTP + OAuth, 제목·자막·화면 초점 편집"처럼 실제 도구 범위만 씁니다.
- [ ] YouTube 채널에 30~60초 데모(대화로 자막 고치기, 가로 영상을 쇼츠로)를 올리고 설명란에 해당 랜딩 URL을 넣습니다.
- [ ] nekochat.xyz 메인 사이트와 네코챗 서비스에서 `https://studio.nekochat.xyz/`로 링크합니다.
- [ ] Product Hunt, 디스콰이엇, GPTers 등에 출시 글. 초대제임을 함께 밝힙니다.

## 지켜야 할 문구 원칙

- 지금 없는 기능은 쓰지 않습니다: 음성 인식 자동 자막, 얼굴 자동 추적, 흐린 배경 채우기, 박자 자동 컷, 온라인 서비스의 AI 영상 생성, Claude·Codex 공식 지원.
- 기능이 출시되면 해당 랜딩 페이지의 FAQ와 JSON-LD를 함께 고치고 `web/site-pages.mjs`의 `lastmod`를 올립니다.

## 단일 도메인 이전 때

- 캐노니컬과 sitemap은 이미 `https://studio.nekochat.xyz`를 씁니다(`SITE_ORIGIN`).
- 계정 경로를 루트 도메인으로 옮기면 그 경로들을 `robotsTxt()`의 `Disallow`와 `noindex()` 규칙에 넣어야 합니다. 지금은 계정 호스트 전체를 막는 방식입니다.
- 이전 뒤에도 `id-*` 호스트가 남아 있다면 noindex를 유지하고, 가능하면 루트 도메인으로 301 리디렉션합니다.
