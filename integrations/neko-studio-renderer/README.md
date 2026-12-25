# Neko Studio 렌더러 (내 PC에서 렌더)

Neko Studio 계정 서버(https://nekostudio.app)에서 **내 PC에서 렌더**을 누르면 이 프로그램이 작업을 받아
이 PC에서 렌더한다. 서버는 편집 지시서와 작업 큐만 관리하고, PC는 서버로 나가는 요청만 보낸다(열린 포트 없음).
설계와 API: [docs/local-render-design.ko.md](../../docs/local-render-design.ko.md).

## 준비
- Node 24, Studio 체크아웃(이 저장소)과 그 `.venv`(Pillow 포함), FFmpeg/ffprobe, 자막 폰트.
- 다른 Python을 쓰려면 `--python` 또는 `NEKO_RENDERER_PYTHON`, 다른 체크아웃은 `--studio-root`.

## 사용
    node integrations/neko-studio-renderer/renderer.mjs login --url https://nekostudio.app
    node integrations/neko-studio-renderer/renderer.mjs folders add ~/Movies/원본
    node integrations/neko-studio-renderer/renderer.mjs serve

- `login`: 브라우저 승인 화면이 열리는 주소를 출력한다. Studio에 로그인한 브라우저에서 **렌더 PC 연결 승인**을 누른다.
  권한은 `render` 하나뿐이라 프로젝트·대화·타임라인을 읽거나 고칠 수 없다. `--name`으로 기기 이름을 바꾼다.
- `folders add|list|remove`: "이 PC에서 연결"한 원본을 찾을 폴더. 내용 해시로만 찾으며 링크와 숨김 폴더는 건너뛴다.
- `serve`: 작업을 하나씩 받아 렌더한다. `--once`는 한 작업(또는 대기 시간 동안 작업 없음) 뒤 끝난다. Ctrl+C로 멈추면 진행 중 작업은 실패로 보고한다.
- `status`, `logout`(서버 연결 해제 후 자격 증명 삭제).

결과는 `~/Movies/Neko Studio/<프로젝트>/<템플릿>-<날짜-시각>.mp4`로 저장하고 기존 파일을 덮어쓰지 않는다.
결과를 업로드하지 않는다. 서버에는 파일 이름, 크기, 해시, PC 안 경로(홈은 `~`)와 재생 링크만 보낸다.

출력이 끝나면 어느 타임라인 버전으로 만들었는지 이 PC에만 적어 둔다(`exports.mjs`). 버전은 서버가 저장된 타임라인과 작업을
대조해 같을 때만 알려 주며, 저장하지 않은 편집이면 비워 둔다. 같은 Mac의 MCP 브리지(`local_screening`)가 이 기록과 파일 내용
해시로 출력을 찾아 선택 창 없이 연다. 이 기능 전에 만든 출력에는 기록이 없어 계속 선택 창에서 고른다.

## Studio에서 결과 재생
`serve`는 127.0.0.1의 임의 포트에서 자기가 만든 결과만 파일별 임의 토큰으로 6시간 동안 내준다(`results.mjs`). Studio 편집기의
PC 작업 줄에서 **재생**을 누르면 그 링크를 검수 플레이어로 연다. 요청은 Studio 출처(`Origin`)가 있어야 하고 `Host`는
`127.0.0.1:<port>`여야 한다. 끄려면 `serve --no-play`.
- Chrome: 공개 사이트(https://nekostudio.app)에서 127.0.0.1을 열려면 로컬 네트워크 접근 권한이 필요하다. 처음 재생할 때 Chrome이
  묻는 창에서 허용한다. 거부했거나 링크가 만료됐거나 렌더러가 꺼져 있으면 **파일 열기**로 결과 파일을 고른다(업로드 없음).
  경로는 "Finder에서 보기"에 나온다. 확인한 동작은 [설계 문서](../../docs/local-render-design.ko.md#결과-재생-pc의-127001-링크-안-되면-파일-열기)에 있다.
- Safari는 확인하지 않았다. 막히면 파일 열기를 쓴다.

## macOS 자동 시작 (LaunchAgent)
    node integrations/neko-studio-renderer/renderer.mjs install-agent
    node integrations/neko-studio-renderer/renderer.mjs uninstall-agent

- `install-agent`는 `~/Library/LaunchAgents/app.nekostudio.renderer.plist`를 쓰고 `launchctl bootstrap gui/<uid>`로 올린다.
  sudo가 필요 없다. 로그인하면 `serve`가 시작되고, 멈추면 다시 시작한다(KeepAlive, 30초 간격).
- 먼저 `login`을 해 둔다. `--studio-root`, `--python`과 설치하는 셸의 `NEKO_RENDERER_*` 환경 변수, `LANG`을 plist에 적는다.
  launchd는 PATH를 거의 비워서 시작하므로 PATH는 `/opt/homebrew/bin:/usr/local/bin:…`로 정한다(FFmpeg).
- Node는 절대 경로로 적는다. Homebrew의 `/opt/homebrew/bin/node`처럼 같은 파일을 가리키는 고정 링크가 있으면 그것을 쓴다.
  Node를 옮기거나 버전 관리자(nvm 등)로 바꿨으면 `install-agent`를 다시 실행한다.
- 로그: `~/Library/Logs/neko-studio-renderer/renderer.log`. 상태: `launchctl print gui/$(id -u)/app.nekostudio.renderer`.
- 로그인이 풀리면 렌더러는 10분 기다렸다가 끝나므로 launchd가 30초마다 다시 띄우지 않는다. 그동안 `login`을 하면 다음 시작부터 쓴다.
- 자동 시작 중에 터미널에서 `serve`를 또 실행하면 "이미 실행 중"으로 멈춘다(설정 폴더당 하나).

## 파일 위치
| 경로 | 내용 | 바꾸기 |
| --- | --- | --- |
| `~/.config/neko-studio-renderer/credentials.json` | 토큰(0600, 원자적 쓰기, 프로세스 간 잠금) | `NEKO_RENDERER_HOME` |
| `~/.config/neko-studio-renderer/config.json`, `media-index.json` | 폴더 목록, 경로+크기+수정 시각별 해시 캐시 | `NEKO_RENDERER_HOME` |
| `~/.cache/neko-studio-renderer/media/` | 서버 미디어 캐시. 이름이 내용 해시이며 받을 때 검증. 렌더할 때마다 20 GiB까지로 줄인다(가장 오래전에 쓴 파일부터, 지금 쓰는 파일은 제외) | `NEKO_RENDERER_CACHE` |
| `~/Movies/Neko Studio/` | 결과 | `NEKO_RENDERER_OUTPUT` |
| `~/.config/neko-studio-renderer/results.json` | 재생 링크 토큰과 포트(0600) | `NEKO_RENDERER_HOME` |
| `~/.config/neko-studio-renderer/exports/<프로젝트>/` | 출력마다 하나씩: 어느 타임라인 버전으로 만들었는지, 파일 위치, 내용 해시, 완료 시각(0600) | `NEKO_RENDERER_HOME` |
| `~/Library/LaunchAgents/app.nekostudio.renderer.plist`, `~/Library/Logs/neko-studio-renderer/` | 자동 시작, 로그 | `install-agent` 다시 실행 |

로그인·토큰 갱신·잠금 코드는 [MCP 브리지](../neko-studio-mcp-bridge/bridge.mjs)와 같다. 연결은 Studio 설정 › MCP 연결에
"렌더 PC"로 보이고 거기서 해제할 수 있다. 해제하면 다음 요청부터 거절되고, 받던 작업은 임대(2분)가 끝나면 큐로 돌아간다.

## 테스트
    node --test test/renderer.test.mjs
    NEKO_TEST_DATABASE_URL=postgres://… node --test test/e2e.test.mjs

e2e는 실제 계정 서버, PostgreSQL, FFmpeg와 Pillow가 있는 Python(`.venv`, `NEKO_RENDERER_PYTHON`, 또는 `uv`)으로
서버 업로드 하나와 기기 파일 하나를 실제로 렌더한다. 두 번째 작업은 음악(기기의 `job.music`, 서버의 타임라인 오디오 트랙)과
0.34배속 슬로모션을 렌더하고, 계속 실행 중인 `serve`의 재생 링크를 Range로 받아 본다. 조건이 없으면 이유를 남기고 건너뛴다.
