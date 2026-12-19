# 내 PC 렌더 1차 설계 (서버는 두뇌, PC는 렌더)

계정 서버(https://nekostudio.app)는 편집 지시서와 작업 큐만 관리한다. 실제 출력은 사용자가 로그인한 PC의
렌더러(`integrations/neko-studio-renderer`)가 가져가서 `agent_runtime.local_render`로 만든다. PC는 서버로만
나가는 요청을 보낸다. PC에 열린 포트는 없다(로그인 때 잠깐 여는 127.0.0.1 콜백 제외).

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
| recipe | `{version:1, job}`. 로컬 지시서와 같은 형식. 서버가 미디어 경로를 모두 `local/<hash><ext>`로 바꿔 저장 |
| media | `[{id, source:'server', path, bytes} \| {id, source:'device'}]` |
| status | queued → claimed → rendering → done / failed / canceled |
| stage, done, total | 진행률(렌더러 heartbeat) |
| claimed_by | 작업을 가진 render grant id |
| attempts | 가져간 횟수. 3번 넘게 기기를 잃으면 failed(device_lost) |
| lease_expires_at | 임대 만료(ms). heartbeat가 연장, 만료되면 다시 queued |
| result | `{width,height,fps,durationMs,bytes,sha256,filename}` (메타데이터만) |
| error, missing | 실패 코드·문구, 찾지 못한 미디어 id 목록 |
| created_at, updated_at, claimed_at, finished_at | ms |

`render_devices`: grant_id(→ mcp_grants), account_id, last_seen_at, info(JSON: 버전, 플랫폼, busy).
최근 75초 안에 claim/heartbeat를 보낸 기기를 "온라인"으로 본다.

제한: 계정당 열린 작업(queued/claimed/rendering) 10개, 지시서 512 KB, 작업당 미디어 100개, 생성 30회/10분,
기기 요청 240회/분, 끝난 작업은 계정당 최근 100개·30일까지만 보관.

## 작업 생성 시 서버 검증
- 브라우저는 `makeJob()` 결과(서버 출력 `/api/cut`에 보내던 것과 같은 job)를 보낸다.
- `validateCut(job, 'mixed')`: 서버 출력 규칙 그대로, 미디어 경로만 서버 경로(`uploads/…`, `production/vimax/…`)와
  기기 경로(`local/<sha256><ext>`)를 함께 허용한다. 음악(`music`)은 지원하지 않는다.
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
- `POST /api/render-device/jobs/:id/complete` `{width,height,fps,durationMs,bytes,sha256,filename}`
- `POST /api/render-device/jobs/:id/fail` `{code, message, missing?}`
- `GET /api/render-device/status` → 기기 이름, 계정 표시 이름, 대기 작업 수.
다른 기기가 가진 작업, 다른 계정 작업은 모두 404다.

브라우저(로그인 세션, 같은 출처):
- `GET /api/render-jobs?project=<id>` → `{online, devices:[{id,name,lastSeenAt,online,busy}], jobs:[…]}`
- `POST /api/render-jobs` `{label, job}` → 201 `{job}`
- `POST /api/render-jobs/:id/cancel` → `{job}`

## 렌더러
`node integrations/neko-studio-renderer/renderer.mjs login --url https://nekostudio.app` · `serve` · `status` ·
`logout` · `folders add|list|remove <dir>`.
- 자격 증명과 잠금은 MCP 브리지 코드를 그대로 쓴다(0600 원자적 쓰기, 프로세스 간 잠금, refresh 재사용 방지).
- 미디어: 서버 파일은 서명 URL로 내려받아 `~/.cache/neko-studio-renderer/media/<hash><ext>`에 두고 해시를 확인한다.
  기기 파일은 사용자가 등록한 폴더에서 같은 해시로 찾는다. 색인은 경로+크기+수정 시각으로 캐시한다.
  못 찾은 파일이 있으면 그 id 목록과 함께 실패를 보고한다.
- `<studio-root>/.venv/bin/python -m agent_runtime.local_render --stdio`를 실행한다. 결과는
  `~/Movies/Neko Studio/<프로젝트>/<이름>.mp4`에 저장하고 덮어쓰지 않는다. 지시서의 경로는 믿지 않는다.
  한 번에 한 작업만 처리한다. 1차는 결과를 업로드하지 않는다.

## 2차로 미룬 것
결과 업로드, MCP 렌더 도구, 설치 패키지, 캐시 용량 정리, 자동 출력 화면(CutOutput)의 PC 출력, 진행 중 단계별 미리보기.
