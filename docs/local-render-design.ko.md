# 내 PC 렌더 설계 (서버는 두뇌, PC는 렌더)

계정 서버(https://nekostudio.app)는 편집 지시서와 작업 큐만 관리한다. 실제 출력은 사용자가 로그인한 PC의
렌더러(`integrations/neko-studio-renderer`)가 가져가서 `agent_runtime.local_render`로 만든다. PC는 서버로만
나가는 요청을 보낸다. 외부에서 들어오는 포트는 없다. 127.0.0.1에만 두 가지를 연다: 로그인 때 잠깐 여는 콜백, 그리고
`serve`가 끝난 결과를 Studio에서 재생하도록 여는 재생 링크 서버(아래 "결과 재생").

## 연결과 권한
- 렌더러는 MCP 브리지와 같은 OAuth 2.1(PKCE S256, DCR, 루프백 콜백, 회전 refresh token)으로 연결한다.
  요청 scope는 `render` 하나다. 동의 화면은 렌더 전용 문구를 보여 준다.
- `render` grant는 `read`/`edit`와 섞을 수 없다. 렌더 grant로 `/mcp`를 부르면 `insufficient_scope`(403),
  `read`/`edit` grant로 렌더 API를 부르면 403이다. 수동 토큰은 렌더 scope를 받을 수 없다.
- 토큰은 기존 `mcp_tokens`에 SHA-256 해시만 저장한다. 기기는 설정 › MCP 연결에 "렌더 PC"로 보이고 거기서 해제한다.
  해제하면 다음 요청부터 401이고, 잡고 있던 작업은 임대가 끝나면 큐로 돌아간다.

## 데이터 모델 (migration 004_render_jobs.sql)
`render_jobs`
| 열 | 뜻 |
| --- | --- |
| id | 16자리 hex |
| account_id, project_id | 소유 계정, 프로젝트(세션) |
| label | 출력 템플릿 이름(shorts, reels, none …) |
| recipe | `{version:1, job}`. 로컬 지시서와 같은 형식. 서버가 미디어 경로를 모두 `local/<hash><ext>`로 바꿔 저장. 저장된 타임라인과 같은 편집임이 확인되면 `timelineRevision`이 붙고, 렌더러가 PC의 `exports/` 기록에 옮긴다 |
| media | `[{id, source:'server', path, bytes} \| {id, source:'device'}]` |
| status | queued → claimed → rendering → done / failed / canceled |
| stage, done, total | 진행률(렌더러 heartbeat) |
| claimed_by | 작업을 가진 render grant id |
| attempts | 가져간 횟수. 3번 넘게 기기를 잃으면 failed(device_lost) |
| lease_expires_at | 임대 만료(ms). heartbeat가 연장, 만료되면 다시 queued |
| result | `{width,height,fps,durationMs,bytes,sha256,filename, localUrl?,localUntil?,location?}`. 파일은 올리지 않는다. `localUrl`은 PC의 127.0.0.1 재생 링크(`localUntil`까지, 최대 24시간), `location`은 PC 안 경로(홈은 `~`) |
| error, missing | 실패 코드·문구, 찾지 못한 미디어 id 목록 |
| created_at, updated_at, claimed_at, finished_at | ms |

`render_devices`: grant_id(→ mcp_grants), account_id, last_seen_at, info(JSON: 버전, 플랫폼, busy).
최근 75초 안에 claim/heartbeat를 보낸 기기를 "온라인"으로 본다.

제한: 계정당 열린 작업(queued/claimed/rendering) 10개, 지시서 5 MB, 작업당 미디어 100개, 생성 30회/10분,
기기 요청 240회/분, 끝난 작업은 계정당 최근 100개·30일까지만 보관.

클립 수: PC 출력과 로컬 출력은 타임라인 상한(`timeline.mjs` `MAX_CLIPS`, 5000)을 따른다. 비용이 서버에 드는 `/api/cut`만
500개로 낮게 둔다(`cut-route.mjs` `SERVER_SHOTS`). 지시서 5 MB는 스타일 자막·팬·확대·색감이 있는 클립(약 770자) 5000개에
여유 30%를 둔 값이다. 렌더러는 클립마다 FFmpeg를 따로 돌리고 마지막에 concat 목록 하나로 합치므로 클립 수가 늘어도 동시에
여는 파일과 필터 그래프 크기는 늘지 않는다. 같은 원본은 한 번만 probe한다. 실측(M-시리즈 Mac, 미리보기 크기): 1000클립 약 91초.
실제 상한은 저장 크기다. 타임라인 한 버전은 1 MB까지라 스타일 자막이 붙은 클립은 약 1300개, 자막 없는 클립은 약 4000개에서 먼저 막힌다.

## 작업 생성 시 서버 검증
- 브라우저는 `makeJob()` 결과(서버 출력 `/api/cut`에 보내던 것과 같은 job)를 보낸다.
- `validateCut(job, 'mixed')`: 서버 출력 규칙 그대로, 미디어 경로만 서버 경로(`uploads/…`, `production/vimax/…`)와
  기기 경로(`local/<sha256><ext>`)를 함께 허용한다.
- 음악은 두 가지다. 편집기는 배경음악을 타임라인 오디오 트랙(`look.layers`의 `kind:'audio', timeline:true`, 볼륨 `gain`,
  시작 위치 `sourceMs`, 속도 `rate`)으로 저장하므로 타임라인에 남고 다시 고칠 수 있다. 서버 출력과 같은 `job.music`
  `{path, startMs}`(클립 소리를 그 트랙의 소리로 바꿈, MOV/MP4 계열만)도 받는다. 서버 출력은 `uploads/*.mp4|mov`만,
  PC 출력은 기기 내용 id(`local/<sha256>.mp4|mov|m4v|m4a`)도 받는다. 대사 구간 더킹과 음악 시작·끝 표시는 서버 출력에도 없다
  (음악 데스크의 미리듣기·JSON 설계 전용).
  소리는 이 순서로 합친다. 클립별 `muted`/`gain`이 각 클립 소리를 정하고, `job.music`이 있으면 그 결과 전체를 음악으로 바꾼다.
  타임라인 오디오 트랙은 그 위에 섞이고, `look.fadeOutMs`의 끝 페이드(`fadeOutAudio`면 소리 포함)는 모두 섞은 뒤 마지막에 건다.
- `render-look.mjs`의 `renderLookProblem(job)`: 렌더러가 키로 바로 읽는 객체 모양을 확인한다. 실패하면
  400 `{error:'invalid_job', field}`이고 브라우저도 등록 전에 같은 함수로 확인한다. 지금 막는 것: `look`/`look.output`
  (해상도·fps·품질 셋 다) 없음, 지원하지 않는 `style`(`social|plain|classic|lyric|focus`만), `social`·`plain`인데
  `look.safe`(0~0.30 네 값) 없음, 객체가 아닌 `story`·`layers`·레이어·`typography`, 위치 없는 이미지·배지 레이어,
  모양이 틀린 `headingPoint`·`framing`·자막 `point`/`direction`. 모두 예전에 PC에서 `KeyError`/`AttributeError`로
  끝나던 경우이고, 렌더러도 이제 같은 경우를 `ValueError`로 보고한다.
- job 안의 모든 `path` 값을 모은다. 서버 경로는 계정 작업 폴더 안 실제 파일인지 확인(realpath)하고, 로컬 엔진과 같은
  방식(4 MiB 블록 SHA-256을 다시 SHA-256)으로 내용 id를 계산해 지시서의 경로를 그 id로 바꾼다. 그래서 PC가 받는
  지시서에는 서버 경로가 없다.

## API
기기(Authorization: Bearer <render access token>, 쿠키 불필요, `Origin`이 있으면 같은 출처만):
- `POST /api/render-device/claim` `{wait≤25, version, platform}` → 200 `{job}` 또는 204(대기 시간 안에 작업 없음).
  long-poll. `job = {id, projectId, projectName, label, recipe, media:[{id, bytes?, url?}], leaseMs}`.
  서버 미디어의 `url`은 미디어 출처의 10분짜리 서명 URL이고, 그 작업의 파일만 서명한다.
- `POST /api/render-device/jobs/:id/media` → 같은 작업 미디어의 새 서명 URL(만료 시).
- `POST /api/render-device/jobs/:id/heartbeat` `{stage, done, total}` → `{status, leaseMs}`.
  `status:'canceled'`이면 렌더러가 즉시 멈추고 임시 파일을 지운다.
- `POST /api/render-device/jobs/:id/complete` `{width,height,fps,durationMs,bytes,sha256,filename, localUrl?,localUntil?,location?}`.
  재생 링크는 `http://127.0.0.1:<port>/r/<토큰 43자>.mp4` 모양만 저장하고, 틀리거나 만료됐으면 버린다.
- `POST /api/render-device/jobs/:id/fail` `{code, message, missing?}`
- `GET /api/render-device/status` → 기기 이름, 계정 표시 이름, 대기 작업 수.
다른 기기가 가진 작업, 다른 계정 작업은 모두 404다.

브라우저(로그인 세션, 같은 출처):
- `GET /api/render-jobs?project=<id>` → `{online, devices:[{id,name,lastSeenAt,online,busy}], jobs:[…]}`
- `POST /api/render-jobs` `{label, job, origin?:{edit}}`(`edit`: 편집본 해시, 저장된 타임라인과 대조) → 201 `{job}`
- `POST /api/render-jobs/:id/cancel` → `{job}`

## 렌더러
`node integrations/neko-studio-renderer/renderer.mjs login --url https://nekostudio.app` · `serve` · `status` ·
`logout` · `folders add|list|remove <dir>` · `install-agent` / `uninstall-agent`(macOS 자동 시작, README 참고).
- 자격 증명과 잠금은 MCP 브리지 코드를 그대로 쓴다(0600 원자적 쓰기, 프로세스 간 잠금, refresh 재사용 방지).
- 미디어: 서버 파일은 서명 URL로 내려받아 `~/.cache/neko-studio-renderer/media/<hash><ext>`에 두고 해시를 확인한다.
  기기 파일은 사용자가 등록한 폴더에서 같은 해시로 찾는다. 색인은 경로+크기+수정 시각으로 캐시한다.
  못 찾은 파일이 있으면 그 id 목록과 함께 실패를 보고한다.
- `<studio-root>/.venv/bin/python -m agent_runtime.local_render --stdio`를 실행한다. 결과는
  `~/Movies/Neko Studio/<프로젝트>/<이름>.mp4`에 저장하고 덮어쓰지 않는다. 지시서의 경로는 믿지 않는다.
  한 번에 한 작업만 처리한다. 결과는 업로드하지 않는다.

## 결과 재생 (PC의 127.0.0.1 링크, 안 되면 파일 열기)
- `serve`는 127.0.0.1의 임의 포트에 작은 HTTP 서버(`results.mjs`)를 연다. 자기가 만든 파일만, 파일마다 256비트 임의 토큰으로
  6시간 동안 내준다. Range를 지원하고, 링크와 포트는 `results.json`(0600)에 남겨 재시작해도 같은 포트가 비어 있으면 유지한다.
- 모든 요청은 Studio의 `Origin`이 있어야 한다. 그래서 Studio는 `<video crossorigin="anonymous">`로 연다. CORS 헤더는
  Studio 출처에만, preflight에는 `Access-Control-Allow-Private-Network: true`. `Host`가 `127.0.0.1:<port>`가 아니면 421
  (DNS rebinding 방지). 링크로 바뀐 파일, 만료·모르는 토큰은 404.
- 편집기 PC 작업 줄의 **재생**은 기존 검수 플레이어(미리보기 플레이어)에서 링크를 연다. 플레이어가 못 열면 **파일 열기**
  (사용자가 고른 파일을 blob URL로 재생, 업로드 없음)와 "Finder에서 보기" 경로를 보여 준다. 파일 열기는 항상 보인다.
- 브라우저 확인(2026-12-20, Google Chrome 159, headless, playwright-core): 공개 HTTPS 출처에서 127.0.0.1 요청은 Local
  Network Access 권한이 필요하다. 권한이 없으면(기본값, 거부) `LocalNetworkAccessPermissionDenied`로 막히고 파일 열기가 재생된다.
  `loopback-network` 권한을 주면 재생과 Range fetch(206)가 된다(`local-network`만으로는 안 된다). 혼합 콘텐츠는 경고만 나고
  막히지 않는다(IP 주소라 HTTPS로 올리지 않음). 다른 사이트는 권한이 있어도 `Origin` 검사로 막힌다. 실제 Studio 편집기에서
  재생, 파일 열기, 렌더러가 꺼졌을 때 파일 열기 안내로 바뀌는 것을 확인했다. 실제 사용자는 처음 재생할 때 Chrome의 로컬 네트워크
  권한 창에서 허용해야 한다(headless라 창 자체는 보지 못함).
- Safari는 확인하지 않았다(가정): WebKit은 127.0.0.1을 안전한 출처로 보아 혼합 콘텐츠로 막지 않을 것으로 보지만, 막히면
  파일 열기로 재생한다.

## 아직 안 한 것
결과 업로드, MCP 렌더 도구, 설치 패키지, 캐시 용량 정리, 자동 출력 화면(CutOutput)의 PC 출력 버튼(서버와 렌더러는 `job.music`을
이미 받는다), 진행 중 단계별 미리보기, 대사 더킹.
