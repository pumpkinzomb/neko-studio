# Neko Studio 내부 기능 지도

기능을 고치거나 소개 문구를 쓰기 전에 보는 지도다. `b0d6a9d`(2026-12-24)의 코드를 읽고 적었다. 운영 서버에서 눌러 본 결과가 아니다.

- 표시가 없는 문장은 코드로 확인한 동작이다. **[미검증]** 은 코드만으로 알 수 없는 것, **[계획]** 은 아직 없는 것이다.
- 링크 글자가 코드 이름이면 그 파일 안에 있는 심볼이다. 자세한 설계는 각 절의 문서가 원본이고, 여기서는 되풀이하지 않는다.
- 바꿀 때는 [변경 체크리스트](#변경-체크리스트)를 따른다.

## 누가 무엇을 하나

| 주체 | 하는 일 | 모델 비용 | 하지 않는 일 | 코드 |
| --- | --- | --- | --- | --- |
| 웹에서 직접 | 컷·자막·레이어 편집, 출력, 게시, 설정 | 없음. AI 생성 버튼을 승인할 때만 발생 | — | [`ManualEditor`](../web/src/ManualEditor.tsx) |
| AI 감독 | 아이디어를 샷 또는 작품 기획으로. 편집기의 **편집안 요청**도 같은 API를 쓴다 | 내 LLM 키. 요청마다 호출 1회 | 저장, 이미지·영상 생성. 결과는 적용 전까지 후보다 | [`createDirectorRoute`](../web/director.mjs), [`EditPD`](../web/src/EditPD.tsx) |
| 내장 AI PD | 프로젝트 채팅에서 서버 타임라인을 읽고 편집·검수 | 내 LLM 키. 요청 하나에 호출 최대 12회 | 렌더, 미디어 생성, 게시 | [`createPdChat`](../web/pd-chat.mjs), [`LIMITS`](../web/pd-loop.mjs) |
| 원격 MCP | 쓰던 에이전트가 계정의 프로젝트를 읽고 편집 | Studio 키를 쓰지 않는다. 에이전트 쪽 요금은 별도 | 렌더 시작, 유료 생성, 게시 | [`createStudioMcp`](../web/studio-mcp.mjs), [`TOOL_DEFINITIONS`](../web/project-tools.mjs) |
| 로컬 브리지 | 원격 MCP를 stdio로 중계. 맥에서 켜면 로컬 원본 도구 4개 추가 | 없음. 음성 인식도 맥에서 실행. 결과를 읽는 에이전트 요금은 별도 | 원본 업로드 | [`createForwarder`](../integrations/neko-studio-mcp-bridge/bridge.mjs) |
| 렌더러 | 웹에서 맡긴 출력 작업을 내 PC에서 렌더 | 없음 | 프로젝트·대화 읽기, 편집, 결과 업로드 | [`renderer.mjs`](../integrations/neko-studio-renderer/renderer.mjs) |

AI PD와 원격 MCP는 같은 도구 계층([`createProjectTools`](../web/project-tools.mjs))을 쓴다. 한쪽 도구를 바꾸면 다른 쪽도 바뀐다.

이름이 비슷하지만 다른 것: [`main_mcp.py`](../main_mcp.py)와 [ViMax 플러그인](../integrations/README.md)은 원본 ViMax 작업용이고 확인을 받으면 유료 렌더를 시작할 수 있다. [`main_timeline_mcp.py`](../main_timeline_mcp.py)는 개인용 서버의 프로젝트 하나만 다룬다.

### 실행 모드

| | 계정 서버 (nekostudio.app, 로컬 4174) | 개인용 Studio (4173) |
| --- | --- | --- |
| 진입점 | [`accounts.mjs`](../web/accounts.mjs)가 계정마다 [`server.mjs`](../web/server.mjs) 프로세스를 띄운다 | `server.mjs` 직접 실행 |
| 편집 이력·대화 | PostgreSQL ([`createPgStores`](../web/db/stores.mjs)) | 로컬 SQLite ([`createLocalStores`](../web/local-stores.mjs)) |
| 채팅 | AI PD | ViMax 에이전트, Code to Video |
| 막힌 것 | 로컬 셸 에이전트, 샷 재생성, **이 Mac에서 렌더** | MCP 연결 설정, PD 기억, 프로젝트 자료 |

아래 설명은 계정 서버 기준이다.

## 기능별 동선

### 1. 첫 사용

로그인 → **새 프로젝트** → 촬영본이 있으면 **영상 편집 › 가져오기**, 아이디어만 있으면 **작품 전체 기획**.

- Google 로그인이 기본이다. Apple 버튼은 운영 설정 네 개가 모두 있을 때만 나온다([`appleLogin`](../web/social-login.mjs)). 운영에서 켜져 있는지는 **[미검증]**.
- 키 없이 되는 것: 직접 편집, 자막, 출력, MCP 연결. 키가 필요한 것: AI PD, AI 감독, 이미지·영상 생성, 의미 검색.
- 키는 **설정 › 모델 제공자**에 저장하고 계정별로 암호화한다([`saveAgentConfig`](../web/config-store.mjs)).
- 테스트: [accounts](../web/accounts.test.mjs), [google-entry](../web/google-entry.test.mjs), [social-login](../web/social-login.test.mjs), [config-store](../web/config-store.test.mjs)

### 2. 기획

**작품 전체 기획** → **AI로 기획**(전송 내용 확인) 또는 **지시문 복사 › 결과 붙여넣기** → 후보 검토 → **새 프로젝트로 적용** → 샷 편집 → 스토리보드 생성.

- 5~300초, 씬 12개, 샷 40개까지([`PRODUCTION_LIMITS`](../web/production-core.mjs)). 이 범위를 넘는 편집은 타임라인 마커로 관리한다.
- 전송: 아이디어, 유형, 길이, 언어만 LLM 제공자로 간다. 주제 검색은 검색어와 기간을 Google 뉴스로 보낸다([`createTrendSearch`](../web/trends.mjs)).
- 스토리보드는 저장된 기획을 바꾼 텍스트 콘티다. 모델 호출도 그림 생성도 없다([`runStoryboard`](../web/production-storyboard.mjs)).
- 편집본이 있으면 Storyboard 탭 맨 위에 편집 순서가 온다([`CutBoard`](../web/src/CutBoard.tsx)). 타임라인은 스크롤해도 위에 남고, 이전·다음은 켜 둔 필터의 컷만 오간다. 기획 수정은 Story에 남는다. 화면은 모든 클립을 받고([`sheetBoard`](../web/scene-design.mjs)), 에이전트는 `design_read`의 `flow`로 같은 집계를 20개 제한 목록과 함께 받는다. 클립 길이는 전환 겹침을 뺀 진행 길이라 합이 전체 길이와 같다. `out_ms`는 편집 위치, `source`는 원본 시간이다. 장면 구분(`role`)과 화면 확인 여부는 시트에 적힌 것만 센다. 자막이나 소리로 추정하지 않고, `asr` 근거는 화면 확인으로 세지 않는다. 썸네일은 프로젝트 파일이나 이 프로젝트에 등록된 기기 원본에서만 만든다([`useBoardThumbs`](../web/src/boardThumbs.ts)). 헤드리스 점검은 `node web/scripts/cut-board-shots.mjs`.
- 샷 영상·시안 생성은 샷 편집 화면에 있다([`createMotion`](../web/motion.mjs)). 전용 키와 건별 승인이 필요하고, 샷 설명과 연결 이미지가 제공자로 간다. 원본 ViMax의 샷 재생성과는 별도 경로라서 계정 서버에서도 막혀 있지 않다. 진입점은 작업 공간의 **샷 기획**(기획 프로젝트는 샷의 **기획 수정**) › **샷 편집** › **샷 영상 생성**이고 열린 프로젝트가 필요하다. 공개 페이지는 외부 제공자 키, 건별 승인, 금액 미표시, 채팅과 별도라는 조건을 붙여 소개한다. 운영 서버에서의 유료 호출은 **[미검증]**이다.
- 문서: [기획과 ViMax 경계](studio-pipeline.ko.md), [세로 연출 포인트](short-edit.ko.md)
- 테스트: [production](../web/production.test.mjs), [director](../web/director.test.mjs), [storyboard](../web/production-storyboard.test.mjs), [motion](../web/motion.test.mjs)

### 3. 편집

직접 고치면 브라우저에 바로 저장된다. **타임라인 동기화 › 서버에 저장**을 눌러야 AI PD, MCP, 다른 기기가 같은 편집을 본다.

- 저장마다 새 버전이 생기고 이전 버전은 지우지 않는다. 저장 시점의 버전이 다르면 충돌로 거절한다([`createPgEditStore`](../web/db/stores.mjs)).
- 서버가 바뀌면 편집기가 약 2초마다 확인한다. 브라우저에 다른 변경이 없을 때만 자동 반영한다([`canPull`](../web/src/timelinePull.ts)).
- 컷 전체를 여러 개 나란히 둘 수 있다([`cut-alternatives`](../web/cut-alternatives.mjs), 최대 12개). `edit_review`의 `cut_save`·`cut_switch`나 `timeline_import`의 `cut_label`로 만들고, 편집기에서는 그래프 · 편집 › 워크플로우에 보인다. 다른 컷으로 바꾸면 지금 컷은 먼저 보관된다.
- 저장과 읽기 결과의 `work_state`는 기획, 자막, 검수가 어디까지 왔는지와 다음에 해 볼 만한 호출 하나를 알려 준다([`workState`](../web/work-state.mjs)). 막거나 순서를 정하지 않는다.
- 편집 규칙은 [`applyTimeline`](../web/timeline.mjs) 한곳에 있고 편집기, AI PD, MCP가 함께 쓴다.
- AI PD에게 가는 것: 메시지, 대화 요약과 최근 대화, 컷 정보, 자막. 프레임은 **화면 보여주기**를 켠 메시지에서 서버에 있는 파일만 보낸다. PC에서 연결만 한 원본은 보지 못한다.
- AI PD와 MCP의 공개 이미지 찾기는 정해진 단어만 Wikimedia Commons로 보낸다([`discover`](../web/visual-research.mjs)).
- 얼굴 자동 추적과 박자 자동 컷은 없다. 가로 초점은 직접 정하거나 AI에 맡긴다.
- 문서: [로컬 엔진과 동기화](local-engine.ko.md), [영상 제작 코어](video-core.ko.md)
- 테스트: [pd-chat](../web/pd-chat.test.mjs), [pd-workflow](../web/pd-workflow.test.mjs), [edit-store](../web/edit-store.test.mjs), [timelinePull](../web/src/timelinePull.test.ts), [manualModel](../web/src/manualModel.test.ts)

### 4. 자막

웹에서는 직접 입력하거나 **＋ SRT / VTT**로 불러온다. 기준은 선택 클립 또는 전체 영상이다([`SubtitleImport`](../web/src/SubtitleImport.tsx), [`parseSubtitles`](../web/timeline.mjs)). 내보내기는 SRT·WebVTT이고, 출력하면 영상에 입혀진다.

**음성 인식과 자막 저장은 별개다.** 에이전트가 인식한 대사를 확인한 뒤 별도 편집 요청으로 자막을 저장한다. 인식 도구는 실행 환경에 따라 다르다.

| 환경 | 음성 인식 |
| --- | --- |
| 웹 편집기 | 없음 |
| 기본 배포(저장소의 Docker 이미지) | 없음. 의존성에 faster-whisper가 없어([pyproject.toml](../pyproject.toml)) 서버 도구 `media_evidence`의 `speech`는 `unavailable`을 돌려준다 |
| 맥의 로컬 브리지(별도 설치) | `local_screening`, `local_source_scan`으로 PC의 원본을 인식 |
| 직접 구성한 서버(선택 설치) | Studio의 Python 환경에 faster-whisper와 모델을 갖추면 `media_evidence`의 `speech`가 프로젝트 파일을 한 번에 60초까지 인식([`listen`](../agent_runtime/media_evidence.py)) |

저장한 컷 전체에 자막을 올릴 때는 한 번에 한다.

- 맥에서는 `local_captions`가 아직 듣지 않은 클립을 짧은 창으로 나눠 듣고 새 버전 하나로 저장한다([`captionCut`](../integrations/neko-studio-mcp-bridge/local-captions.mjs)). `status: working`이면 같은 인자로 다시 부른다. 끝난 창은 컷 전체가 끝날 때까지 이 PC에 남아 이어서 진행된다. 화면 속 글씨를 이번에 못 읽으면 자막은 저장하고 클립에 `heard.screen: unread`를 남긴다. 다음 호출은 그 화면만 다시 읽는다.
- 다른 인식기를 쓰면 단어와 시각을 `timeline_edit`의 `caption_pass`로 보낸다. 저장 규칙은 같다([`applyCaptionPass`](../web/caption-pass.mjs)). 이미 있는 자막의 문장은 바꾸지 않는다.
- 듣는 동안 편집이 계속돼도 된다. `caption_pass`만은 들은 시점의 이전 버전 번호를 받고, 지금 컷에서 그 원본 구간을 보여 주는 클립에 줄을 놓는다([`onFootage`](../web/caption-pass.mjs)). 이미 들은 구간, 지운 자막, `quiet`로 표시하거나 음소거한 곳에는 올리지 않고, 컷에서 빠진 구간은 `not_in_cut`으로 알린다.
- 아이디어 시트의 `captions.policy`가 `where_needed`나 `none`이면 들은 줄을 자막으로 올리지 않고 소스 노트로 남긴다([`keepHeard`](../web/heard-notes.mjs)). `source_read`(`channel=speech`)로 읽고, 고른 줄은 `caption_pass`의 `note_ids`로 한 번에 올린다. 시트가 없거나 `every_line`이면 모든 줄이 올라간다.
- 자신 없는 자막에는 이유가 붙는다([`CHECK_REASONS`](../web/caption-state.mjs)). 표시는 읽기, 가져오기, 내보내기(WebVTT), 렌더 기록까지 따라가고 화면에는 나오지 않는다. 문장을 고치거나 편집기에서 **이대로 쓰기**를 누르면 사라진다. SRT에는 표시를 담을 곳이 없어, 문장과 시각이 그대로인 자막만 표시를 유지하고 사라진 수를 `marks`로 알린다. 이유가 없다고 맞는 자막이라는 뜻은 아니다. 또렷하게 잘못 들은 말은 표시되지 않는다.
- 표시된 자막만 다시 듣기: `local_screening`의 `mode=dialogue`, `flagged=true`. 목록은 `timeline_read`의 `captions=needs_check`.
- 일부러 비운 구간은 클립의 `quiet`에 적는다. 정적 검사는 말소리가 있는데 자막도 표시도 없는 구간만 알린다.

한 구간만 다룰 때의 순서는 이렇다.

1. **인식**: 결과는 도구를 부른 에이전트(서버 도구는 AI PD 포함)에게 문장과 시각으로 간다. 타임라인은 그대로다.
2. **확인**: 에이전트와 제작자가 원본 소리와 대조한다. 인식 결과는 초안이고, 빈 구간이 무음이라는 뜻도 아니다([`review`](../agent_runtime/dialogue_timing.py)).
3. **반영**: 에이전트가 `timeline_edit`의 `caption_direct`를 따로 호출해야 자막이 새 버전으로 저장된다([`caption_direct`](../web/project-tools.mjs)). `dry_run`으로 먼저 검사할 수 있다.

맥의 로컬 브리지에서 인식할 때:

- 조건: macOS, 브리지 로그인, `enable-local-projects`, `uv`, Python 3.12, FFmpeg, 미리 받은 faster-whisper 모델. 인식은 오프라인으로 실행되고 프로젝트 폴더에 연결한 원본은 내용 해시로 찾아 선택 창 없이 읽는다([`linkedFile`](../integrations/neko-studio-mcp-bridge/local-media.mjs)). 찾지 못하면 맥의 선택 창이 열린다.
- 출력 확인(`frames`, `blind_viewer`): 이 Mac에서 요청한 버전으로 렌더한 파일을 기록과 내용 해시로 찾아 선택 창 없이 연다([`findExport`](../integrations/neko-studio-renderer/exports.mjs)). 여러 개면 가장 최근 것을 쓰고 결과에 이름과 완료 시각을 적는다. 기록이 없는 예전 출력, 저장하지 않은 편집의 출력, 바뀐 파일, 서버에서 내려받은 파일은 선택 창에서 고른다.
- 컷에 넣은 구간은 `local_screening`의 `speech`로 원본 72초씩 인식하고 `nextOffsetMs`로 이어 간다([`screening`](../integrations/neko-studio-mcp-bridge/local-review.mjs), [`scan`](../agent_runtime/speech_review.py)). 서버에 저장된 타임라인이 필요하다.
- 컷에 넣기 전의 원본은 프로젝트에 등록한 뒤 `local_source_scan`의 `speech`로 24초씩 듣는다([`scanOriginal`](../integrations/neko-studio-mcp-bridge/local-source.mjs)).
- 이미 있는 자막과 대조할 때는 `local_screening`의 `dialogue`를 쓴다. 대조 결과를 `timeline_read`의 `caption_check`로 보내면 표시된 자막 가운데 같게 들린 것이 `settled`로 돌아온다. 그 줄을 `caption_direct`로 보내면 표시가 지워진다. 이때 그 문장은 Studio로 간다.
- 모델은 `NEKO_SPEECH_MODEL`로 정하며 기본은 `small`이다([`model_name`](../agent_runtime/speech_review.py)).
- 설치 순서: [브리지 README](../integrations/neko-studio-mcp-bridge/README.md)
- 테스트: [local-review](../integrations/neko-studio-mcp-bridge/test/local-review.test.mjs), [local-source](../integrations/neko-studio-mcp-bridge/test/local-source.test.mjs), [dialogue_review](../tests/test_dialogue_review.py), [dialogueImport](../web/src/dialogueImport.test.ts), [captionModel](../web/src/captions/captionModel.test.ts). 인식 정확도는 이 테스트로 알 수 없다 **[미검증]**.

### 5. 검수와 기억

검수는 모두 선택이다. 건너뛰어도 편집하고 출력할 수 있다.

- [전문 자문](../web/pd-specialists.mjs): 편집자·디자이너·작가·음향·아트 디렉터·리서처 중 필요할 때만 채팅에서 한 번에 최대 두 역할을 부른다. 각자 자기 분야의 기억, 이 영상에서의 역할 기록, 스킬만 참고하고 PD가 판단한다. MCP의 timeline_read(review_role)는 읽기 전용 자료만 제공하며 실제 위임은 클라이언트가 한다. 블라인드 시청자는 별도다.
- [새 편집안 비교](../web/benchmark.mjs): cut_save(컷 전체)나 variant_save(일부 변경)로 안을 따로 보존하고, 각각 출력한다. benchmark_record에서 varied=approach로 두 편집 의도를 기록한다. 원본 ID·요청·모델·작업량·스킬·출력 조건이 같아야 전후 비교가 된다. 다른 원본은 prior로 참고만 한다. 비교 전 새 안을 먼저 확정하고, 독립 판정 후 reveal한다. benchmark_read 목록은 공개된 판정만 항목별로 보여준다. 프로젝트당 비교 20건, 편집안 12개 한도이며 자동 삭제나 자동 학습은 없다.

- 렌더 대조는 화면·소리·자막 시각만 비교한다. 서버에서 내보낸 `exports/cut-*.mp4`가 대상이다([`createExportReviewer`](../web/studio-tools.mjs), [`reviewTools`](../web/edit-review.mjs)).
- 근거 등급과 표본의 한계는 [영상 제작 코어](video-core.ko.md#검수-근거-등급)에 있다.

#### 제작 자문 설계 근거 (2026-12-25)

GitHub 저장소 단위의 대략적인 스타 수이며 스킬 단독 평가가 아니다. 공개 문서의 판단 원칙만 재구성했다. 스크립트 설치, 원문 복제, 외부 자료 자동 전송은 하지 않는다.

| 직무 | 원문 · 저장소 스타 · 라이선스 | 채택 / 제외 |
| --- | --- | --- |
| 작가 | [Shuohao 대본](https://github.com/eternityspring/shuohao-skills/blob/6b00bd69f472bc6b89863d390274e2d90424cba0/skills/novel-script/SKILL.md) 8천 · Apache-2.0 | 행동과 대사의 짝, 제목의 약속과 회수. 실황 대사 창작과 일률적인 초반 훅은 제외 |
| 영상 편집자 | [Ghost Editor](https://github.com/kurbaitaev/ghost-editor/blob/daff16f62155f4d21877700dcc69c5b0bfb5a48f/SKILL.md) 1.6천 · MIT | 문장 호흡과 단어 경계부터 확인. 정적 일괄 삭제 금지 |
| 아트 디렉터 | [Shuohao 콘티](https://github.com/eternityspring/shuohao-skills/blob/main/skills/novel-storyboard/SKILL.md) 8천 · Apache-2.0 | 인물 위치·시선·초점 변화 추적. 고정 샷 길이는 제외 |
| 그래픽 디자이너 | [Impeccable](https://github.com/pbakaus/impeccable/blob/main/.claude/skills/impeccable/SKILL.md) 13만 · Apache-2.0, [Motion Graphics](https://github.com/haidrrrry/claude-remotion-skill/blob/main/remotion-motion-graphics/SKILL.md) 2천 · MIT | 실사용 크기의 렌더 프레임 대조. 모든 요소의 순차 등장은 제외 |
| 사운드 디렉터 | [Shotcraft 음향](https://github.com/Vincentwei1021/video-shotcraft/blob/ab34074c46f78e9bce3ea8455203d5c684f136eb/references/sound-design.md) 2.9만 · Apache-2.0 | 사건과 음향의 상대 시점, 재편집 후 동기 재검수. 음원 자동 수집 제외 |
| 리서처 | [Last30days](https://github.com/mvanhorn/last30days-skill/blob/main/skills/last30days/SKILL.md) 8.7만 · MIT | 주장과 근거 연결, 출처 대조. 외부 검색을 실행한 것으로 간주하지 않음 |
| 독립 검수자 | [Superpowers](https://github.com/obra/superpowers/blob/main/skills/verification-before-completion/SKILL.md) 34만 · MIT, [Anthropic 비교](https://github.com/anthropics/skills/blob/main/skills/skill-creator/agents/comparator.md) 21만 · 해당 스킬 Apache-2.0 | 첫 시청은 viewer 단독. 비교는 두 안을 익명으로 각각 평가하고 양쪽 시점과 관찰을 기록. 동률과 판단 보류를 구분 |

[OpenStoryline](https://github.com/FireRedTeam/FireRed-OpenStoryline) 3.9천의 기본 효과 추천은 실황의 정적과 충돌해 제외했다. [Remotion](https://github.com/remotion-dev/skills) 1만의 캡션 형식은 기존 타임라인과 중복돼 도입하지 않았다. 결과를 기억에 자동 반영하지 않는다.

| 기억 | 만들어지는 때 | 쓰이는 범위 | 지우는 법 |
| --- | --- | --- | --- |
| 대화 요약 | 채팅할 때 자동 | 같은 프로젝트 | 화면에 없음 |
| 편집 기억 | 작업에서 저절로. 대화에서 한 말, 고친 뒤 다시 확인한 지적, 되돌린 편집. 제작자가 직접 고치거나 고른 것은 이미 있는 기억에 더해지고 있었던 일로 적힌다 | 계정 전체. 에이전트가 전한 말은 이 프로젝트만 | PD 기억에서 점마다 고쳐 쓰기·지우기, 사용 중지. 프로젝트를 삭제해도 남는다. 평소에는 말하거나 편집을 고치면 그 반응이 더해진다 |
| 있었던 일, 영상의 성격 | 작업 한 토막이 끝난 뒤. 제작자의 모델이나 그 수정을 한 에이전트가 정리 | 계정 전체. 받쳐 주는 것이 없으면 그 영상만 | PD 기억에서 한 건씩 지우기, 성격은 고쳐 쓰기·지우기. 프로젝트를 삭제해도 남는다 |
| 기억, 역할 페이지 | 있었던 일이 6개 쌓인 뒤. 제작자의 모델이나, 자료를 달라고 한 에이전트가 진단이 같은 일을 문장 하나로 묶음 | 계정 전체. 다른 종류의 영상에서는 "이런 영상에서는 아직 없음"으로 | PD 기억에서 문장마다 고쳐 쓰기·지우기. 프로젝트를 삭제해도 남는다 |
| 이어보기 기록 | 도구를 쓸 때마다. 역할, 이유, 다음에 하려던 일, 결과 | 같은 프로젝트의 모든 에이전트와 AI PD | 프로젝트 삭제 |
| 제작 스타일 및 스킬 | 설정에서 직접 저장하거나, 요청받은 에이전트가 저장 | 프로젝트 또는 계정 전체 | 초기화, 변경 전으로 |
| 프로젝트 자료 | PDF·텍스트·자막 업로드(20 MB, 50개) | 같은 프로젝트 | 자료별 삭제 |

- 다른 프로젝트에도 쓰는 가장 짧은 길은 **설정 › 제작 스타일 및 스킬**의 ‘내 계정 전체’다. 요청과 관련된 스킬이 골라질 때 참고한다([`composeSkills`](../web/production-director.mjs)).
- 기억은 승인을 기다리지 않는다. 무게는 제작자의 반응, 시간, 되풀이로 정해진다. 다음 작업에는 지난 반응과 지난 작업의 끝이 가장 먼저 보인다. 순환과 예는 [스스로 나아지는 구조](studio-learning-engine.ko.md), 저장과 경계는 [편집 기억](studio-memory.ko.md)에 있다.
- 임베딩 모델을 설정하면 자료와 검색어가 그 제공자로 가고 요금이 생긴다. 설정하지 않으면 키워드로 찾는다. MCP 검색은 항상 키워드 방식이다([`createKeywordKnowledge`](../web/knowledge.mjs)).
- 테스트: [edit-review](../web/edit-review.test.mjs), [pd-memory](../web/db/pd-memory.test.mjs), [knowledge](../web/knowledge.test.mjs), [render_compare](../tests/test_render_compare.py), [export_review](../tests/test_export_review.py)

### 6. 원본

| | 이 PC에서 연결 | 서버에 업로드 |
| --- | --- | --- |
| 원본 파일 | PC에 남는다 | 서버에 저장된다. 파일당 100 MB까지. 한도를 바꾸는 `VIMAX_WEB_UPLOAD_MAX_BYTES`는 개인용 Studio에만 통한다 |
| 서버에 가는 것 | 타임라인을 저장하면 파일명, 내용 식별자, 컷, 자막 | 파일 전체 |
| AI PD가 화면 보기 | 안 됨 | 화면 보여주기를 켜면 가능 |
| 서버 출력 | 안 됨 | 가능 |

- **가져오기** 버튼의 기본 동작은 연결이다. 업로드는 옆 메뉴에서 고른다([`EditorMedia`](../web/src/EditorMedia.tsx), [`localId`](../web/src/localMedia.ts)).
- 채팅 첨부, 프로젝트 자료, 썸네일 이미지는 업로드된다.
- 로컬 브리지가 돌려주는 프레임, 소리, 인식 문장은 Studio가 아니라 연결된 에이전트에게 간다. 그 에이전트의 모델 제공자에게도 전달될 수 있다.
- 업로드한 파일은 10분짜리 서명 주소로 열린다([`createMediaSigner`](../web/media-origin.mjs)). 주소를 가진 사람은 만료 전까지 열 수 있다.
- 테스트: [localMedia](../web/src/localMedia.test.ts), [media-origin](../web/media-origin.test.mjs), [rendererLinks](../web/src/rendererLinks.test.ts), [bridge](../integrations/neko-studio-mcp-bridge/test/bridge.test.mjs)

### 7. 출력

**내보내기**에서 형식과 렌더 위치를 고른다([`exportDestinations`](../web/src/editorLayout.ts)).

| 위치 | 조건 | 결과가 남는 곳 |
| --- | --- | --- |
| 서버에서 내보내기 | 모든 원본 업로드, 500클립 이하([`SERVER_SHOTS`](../web/cut-route.mjs)) | 서버의 프로젝트 폴더 |
| 내 PC에서 렌더 / 대기열 | 렌더러 연결. 원본은 등록한 폴더에서 찾는다 | PC의 `~/Movies/Neko Studio/`. 서버에는 파일 이름·해시·경로 같은 정보만 |
| 이 Mac에서 렌더 | 개인용 Studio를 같은 맥의 localhost로 열었을 때([`localAllowed`](../web/cut-route.mjs)) | 프로젝트 `exports` 폴더 |

- 렌더러는 소스 체크아웃, Node 24, Python, FFmpeg가 필요하다. 설치 프로그램, 결과 업로드, MCP로 렌더 시작은 **[계획]**.
- 문서: [내 PC 렌더 설계](local-render-design.ko.md), [렌더러 README](../integrations/neko-studio-renderer/README.md)
- 테스트: [cut-route](../web/cut-route.test.mjs), [render-jobs](../web/render-jobs.test.mjs), [renderer](../integrations/neko-studio-renderer/test/renderer.test.mjs), [e2e](../integrations/neko-studio-renderer/test/e2e.test.mjs), [local_render](../tests/test_local_render.py), [cut_render](../tests/test_cut_render.py)

### 8. 게시

**설정 › 채널 연결**(로그인과 별도 승인) → **작품 전체 기획**으로 만든 프로젝트의 **업로드**에서 MP4 선택 → 대상·제목 확인 → 전송. 자동 게시와 예약은 없다.

| 채널 | 결과 | 코드 |
| --- | --- | --- |
| YouTube | 기본 비공개. 일부 공개·전체 공개는 추가 확인 후 가능 | [`youtube.mjs`](../web/publishing/youtube.mjs) |
| TikTok | 보관함 초안. 게시는 TikTok 앱에서 | [`tiktok.mjs`](../web/publishing/tiktok.mjs) |
| Instagram | 확인하면 릴스로 바로 게시 | [`instagram.mjs`](../web/publishing/instagram.mjs) |

- 게시 문안의 참고 영상 찾기는 검색어만 YouTube로 보낸다. 문안 제안을 요청하면 프로젝트 글과 참고 문안이 내 LLM 제공자로 간다.
- 전송을 확정하면 플랫폼으로 영상, 제목과 채널별 입력 항목이 간다. 채널 토큰은 계정별로 암호화한다([`channelGateway`](../web/publishing/gateway.mjs)).
- AI PD와 MCP는 채널 사용 가능 여부와 YouTube 한도만 읽는다(`publish_status`).
- 운영에서 어떤 채널이 켜져 있고 앱 심사를 마쳤는지는 **[미검증]**. 설정은 [게시 README](../web/publishing/README.md)에 있다.
- 썸네일은 레이어로 편집해 JPG로 저장한다. AI 이미지는 OpenRouter 키와 건별 승인이 필요하다([`generateCover`](../web/thumbnail.mjs)).
- 테스트: [publishing](../web/publishing/publishing.test.mjs), [gateway](../web/publishing/gateway.test.mjs), [uploadQuota](../web/publishing/uploadQuota.test.mjs), [publishCore](../web/src/publishing/publishCore.test.ts). 모두 가짜 제공자를 쓴다.

### 9. 계정과 삭제

- 세션은 마지막 사용 후 14일, 로그인 후 최대 30일이다([`createSessionStore`](../web/session-store.mjs)). **모든 기기에서 로그아웃**해도 MCP와 렌더 PC 연결은 남는다. **설정 › MCP 연결**에서 따로 해제한다.
- 계정을 지우는 화면이나 API는 없다. [데이터 삭제 안내](../web/public/site/data-deletion.html)대로 이메일로 요청받아 운영자가 처리한다.

**프로젝트 삭제**는 [`server.mjs`의 `DELETE /api/sessions`](../web/server.mjs#L298)가 처리한다. 폴더와 목록은 [`deleteSession`](../web/server-lib.mjs)이 지우고, 이어서 PD 기억과 스킬 저장소의 `clear`를 부른다. 다른 저장소는 부르지 않는다.

아래 표는 PostgreSQL을 쓰는 계정 서버 기준이다. PostgreSQL 없이는 계정 서버가 시작되지 않는다([`openDatabase`](../web/db/database.mjs)).

| 지워짐 | 서버에 남음 |
| --- | --- |
| 프로젝트 폴더(업로드, 출력본, 기획, 썸네일) | 타임라인 버전 이력. DB가 개별 삭제를 막는다([`edit_revisions_no_delete`](../web/db/migrations/001_core.sql)) |
| 이 프로젝트의 작업 기록(`pd_traces`)과 작업 요약 | 편집 기억 전부, 편집 기록, 있었던 일, 영상의 성격. 대화와 요약, 사용량 기록 |
| 프로젝트 스킬 설정 | 프로젝트 자료와 검색 조각. 먼저 자료별로 지워야 한다 |
| | 연결한 원본의 식별자, 렌더 작업 기록 |

개인용 Studio는 DB 대신 로컬 SQLite를 쓰고 PD 기억·스킬·프로젝트 자료 저장소가 없다. 프로젝트 폴더는 지우지만 SQLite의 타임라인 이력, 대화, 사용량 기록은 지우지 않는다([`createLocalStores`](../web/local-stores.mjs)).

PC의 원본과 렌더 결과, 게시한 영상, 서버 백업은 프로젝트 삭제와 무관하다. 테스트: [session-store](../web/session-store.test.mjs), [server-lib](../web/server-lib.test.mjs), [stores](../web/db/stores.test.mjs). 삭제 후 DB에 남는 자료를 확인하는 테스트는 찾지 못했다.

## 권한

| 연결 | 권한 | 수명과 해제 |
| --- | --- | --- |
| 브라우저 | 계정 전체 | 위 세션 규칙 |
| 원격 MCP·브리지 | 계정의 모든 프로젝트를 읽고 편집한다. scope 문자열은 `read edit`이고 하나만 요청해도 같은 연결이 된다 | 접근 토큰 1시간(수동 토큰 7일), 갱신 토큰 30일([`TOKEN_TTL_MS`](../web/mcp-auth-store.mjs)). 해제하면 다음 요청부터 거절 |
| 로컬 원본 도구 | 렌더러가 아닌 브리지 연결, 맥에서 `enable-local-projects`. 프로젝트에 연결한 원본과 기록된 출력이 아니면 파일 선택 창 | `disable-local-projects` |
| 렌더러 | `render` 하나. `read`·`edit`와 섞을 수 없다 | MCP 연결 화면에서 해제 |
| 채널 | 플랫폼별 게시 권한 | 채널 연결에서 해제. Meta 권한은 Meta에서도 철회 |

### 영상 소스 검색 · 화질 비교

내장 스킬 `footage`는 공개 영상의 후보를 찾는다. 예를 들어 “유튜브에서 킹스맨 양복점 장면 고화질 소스를 찾아줘”라고 요청한다. AI PD는 먼저 등록된 미디어를 살핀다. 외부 검색을 요청받으면 아래 두 단계를 사용한다.

1. `footage_search`에 프로젝트 ID와 공개 검색어 `queries`를 최대 세 개 보낸다. 작품의 원제와 현지 개봉명, 인물 이름과 동작을 조합한다. 영상 ID가 같으면 한 번만 보여준다. `matches`와 `failed`는 중복을 제거한 입력의 0부터 시작하는 순번이다.
2. 같은 도구에 프로젝트 ID와 `video_ids`를 최대 세 개 보내서 해상도, 코덱, 프레임률과 대체 포맷을 확인한다. 장면이 같은지, 화면이 실제로 깨끗한지는 등록한 원본의 같은 시점에서 직접 대조한다.

서버에 설치된 yt-dlp로 공개 메타데이터만 조회한다. 검색어와 영상 ID가 외부로 전송되므로 비공개 기록이나 대화 전문을 검색어로 쓰지 않는다. 블라인드 모드에서는 사용할 수 없다. 후보 영상의 자동 저장이나 편집 교체는 수행하지 않는다.

[YouTube Search Skill](https://github.com/0cch1/youtube-search-skill)의 빠른 목록 검색과 상세 조회 구분, [Tube Bridge](https://github.com/TheWhiteWater/tube-bridge)의 메타데이터와 프레임 근거 구분을 참고해 Studio 도구로 구현했다.

### 작업 착수 전 피드백 정리

AI PD는 작업을 시작할 때 최근 사용자 발언과 기존 제안, 적용 결과, 보류 이유를 대조한다. 단순 열람이나 후보 검토만으로 전환을 확정하지 않는다.

- 같은 작품을 계속 편집하면 최근 요청을 변경에 연결한다. MCP가 미처리 발언의 `feedback_id`를 반환하면 원문을 읽고 `work.feedback_id`, `why`, `next`를 함께 전달한다. 관련 없는 대화에만 `work.unrelated`를 쓴다.
- 방향을 바꾸면 원래 프로젝트의 `work_trace(decisions=true)`에서 같은 결정이 있는지 확인한다. 없으면 `conversation_append(kind=decision)`으로 사용자 원문 또는 발언 ID, 판단 근거, 다음 방향과 관련 제안 ID를 한 번 기록한다. 보류한 영상은 유지한다.
- 이어서 `project_create`에 `transition: {source, decision}`으로 원래 프로젝트 ID와 결정 메시지 번호를 전달한다. 새 프로젝트에는 참조만 저장한다. 이전 작품과 무관한 새 일은 `independent: true`를 사용한다. `workflow_from`은 작업 순서를 가져오는 별도 선택이다.

MCP 도구는 Studio에서 다시 묻지 않고 실행된다. 실행 전 확인은 에이전트 앱의 승인 설정이 맡는다. 테스트: [studio-mcp](../web/studio-mcp.test.mjs), [oauth](../web/oauth.test.mjs)

## 비용

- 결제와 Studio 크레딧은 없다. AI 요금은 키 주인에게 제공자가 청구한다([`fundingPlan`](../web/config-store.mjs), [funding 테스트](../web/funding.test.mjs)).
- 요금이 생기는 동작: AI PD 채팅, AI 감독과 편집안 요청, 게시 문안 제안, 임베딩·리랭커 검색, 이미지·썸네일·샷 영상 생성.
- 사용량 화면은 제공자가 알려 준 금액이나 가격을 아는 모델만 금액을 보여 준다. 나머지는 "모름"이지 무료가 아니다([`measure`](../web/pd-usage.mjs)).

## 공개 문구 동기화

기능 범위가 바뀌면 아래를 함께 본다. 문구의 사실 기준은 [RESEARCH의 사실 표](seo/RESEARCH.ko.md#제품-사실-기준-페이지-문구는-이-범위-안에서만)다.

| 대상 | 특히 확인할 내용 |
| --- | --- |
| [`LLMS_INTRO`](../web/site-pages.mjs) | 할 수 있는 일과 없는 일 전체 |
| [첫 화면](../web/google-entry.mjs) | 시작 순서, API 키, MCP 안내 |
| [소개](../web/public/site/index.html), [AI 편집](../web/public/site/ai-video-editor.html), [쇼츠](../web/public/site/shorts-editor.html), [MCP](../web/public/site/mcp-video-editing.html) | 본문, FAQ, JSON-LD |
| [가이드](../web/public/site/guides.html): [자막](../web/public/site/guides/ai-subtitle-editing.html), [Claude](../web/public/site/guides/claude-video-editing.html), [Codex·Cursor](../web/public/site/guides/codex-cursor-video-editing.html), [세로 변환](../web/public/site/guides/horizontal-to-vertical-video.html) | 단계별 버튼 이름 |
| [영어 페이지](../web/public/site/en/guides.html) | 한국어와 같은 사실 |
| [개인정보](../web/public/site/privacy.html), [약관](../web/public/site/terms.html), [데이터 삭제](../web/public/site/data-deletion.html) | 전송·저장·삭제 범위. 운영자 검토 필요 |
| [앱 문구](../web/src/i18n.ts), [MCP 안내문](../web/studio-mcp.mjs) | 권한과 비용 설명 |
| [readme](../readme.md), [web README](../web/README.md), 브리지·렌더러 README | 설치와 제한 |

### 유지보수 확인 항목

문구와 코드가 자주 갈라지는 곳이다. 관련 기능을 바꾸거나 문구를 손볼 때 왼쪽을 기준으로 오른쪽을 맞춘다.

| 코드에서 확인할 것 | 맞출 문서 |
| --- | --- |
| AI PD·MCP의 편집 범위: [`OPERATIONS`](../web/project-tools.mjs), [`NOT_IN_CHAT`](../web/pd-chat.mjs) | [SEO 체크리스트](seo/CHECKLIST.ko.md#지켜야-할-문구-원칙), RESEARCH의 사실 표, `LLMS_INTRO`, MCP 페이지 |
| 계정 서버의 유료 생성 경로: [`createMotion`](../web/motion.mjs), [`generateCover`](../web/thumbnail.mjs). 코드에 있다는 것과 운영에서 확인했다는 것을 나눠 적는다 | [web README](../web/README.md), RESEARCH의 사실 표, 개인정보 |
| YouTube 공개 범위: [`visibilityName`](../web/src/publishing/ReleaseFields.tsx) | `LLMS_INTRO`, 쇼츠 페이지, 게시 README |
| 프로젝트 삭제가 지우는 저장소: [`server.mjs`](../web/server.mjs#L298) | 9절 표, 데이터 삭제 안내, 개인정보 |
| 편집기 버튼 이름: [`EditorMedia`](../web/src/EditorMedia.tsx), [`ExportDialog`](../web/src/ExportDialog.tsx), [`TimelineSync`](../web/src/TimelineSync.tsx) | [로컬 엔진](local-engine.ko.md), [렌더러 README](../integrations/neko-studio-renderer/README.md), 가이드 |
| 음성 인식이 되는 환경: [pyproject.toml](../pyproject.toml), [`listen`](../agent_runtime/media_evidence.py) | 4절, 자막 가이드, `LLMS_INTRO` |

## 변경 체크리스트

- [ ] 어느 주체의 기능인지 정했다. 도구 계층을 바꿨다면 AI PD와 MCP 양쪽을 확인했다.
- [ ] 계정 서버와 개인용 Studio에서 각각 어떻게 되는지 확인했다.
- [ ] 새로 밖으로 나가는 데이터, 받는 곳, 사용자가 동의하는 시점을 적었다.
- [ ] 요금이 생기면 건별 승인이나 BYOK 확인이 있다.
- [ ] 새로 저장하는 자료가 프로젝트 삭제 때 지워지는지 확인하고 9절 표를 고쳤다.
- [ ] 해당 절의 테스트를 실행했다. DB 테스트는 `NEKO_TEST_DATABASE_URL`이 없으면 건너뛴다.
- [ ] 위 공개 문구를 한국어와 영어 모두 맞추고, 바뀐 페이지의 `lastmod`를 올렸다.
- [ ] 아직 안 된 것은 **[계획]**, 확인하지 못한 것은 **[미검증]** 으로 남겼다.
- [ ] 이 문서의 링크와 심볼 이름이 그대로인지 확인했다.
