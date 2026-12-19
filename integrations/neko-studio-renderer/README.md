# Neko Studio 렌더러 (내 PC에서 출력)

Neko Studio 계정 서버(https://nekostudio.app)에서 **내 PC에서 출력**을 누르면 이 프로그램이 작업을 받아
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
- `folders add|list|remove`: "내 기기에서 연결"한 원본을 찾을 폴더. 내용 해시로만 찾으며 링크와 숨김 폴더는 건너뛴다.
- `serve`: 작업을 하나씩 받아 렌더한다. `--once`는 한 작업(또는 대기 시간 동안 작업 없음) 뒤 끝난다. Ctrl+C로 멈추면 진행 중 작업은 실패로 보고한다.
- `status`, `logout`(서버 연결 해제 후 자격 증명 삭제).

결과는 `~/Movies/Neko Studio/<프로젝트>/<템플릿>-<날짜-시각>.mp4`로 저장하고 기존 파일을 덮어쓰지 않는다.
브라우저에는 파일 이름, 크기, 해시 같은 메타데이터만 보낸다. 1차에서는 결과를 업로드하지 않는다.

## 파일 위치
| 경로 | 내용 | 바꾸기 |
| --- | --- | --- |
| `~/.config/neko-studio-renderer/credentials.json` | 토큰(0600, 원자적 쓰기, 프로세스 간 잠금) | `NEKO_RENDERER_HOME` |
| `~/.config/neko-studio-renderer/config.json`, `media-index.json` | 폴더 목록, 경로+크기+수정 시각별 해시 캐시 | `NEKO_RENDERER_HOME` |
| `~/.cache/neko-studio-renderer/media/` | 서버 미디어 캐시. 이름이 내용 해시이며 받을 때 검증 | `NEKO_RENDERER_CACHE` |
| `~/Movies/Neko Studio/` | 결과 | `NEKO_RENDERER_OUTPUT` |

로그인·토큰 갱신·잠금 코드는 [MCP 브리지](../neko-studio-mcp-bridge/bridge.mjs)와 같다. 연결은 Studio 설정 › MCP 연결에
"렌더 PC"로 보이고 거기서 해제할 수 있다. 해제하면 다음 요청부터 거절되고, 받던 작업은 임대(2분)가 끝나면 큐로 돌아간다.

## 테스트
    node --test test/renderer.test.mjs
    NEKO_TEST_DATABASE_URL=postgres://… node --test test/e2e.test.mjs

e2e는 실제 계정 서버, PostgreSQL, FFmpeg와 Pillow가 있는 Python(`.venv`, `NEKO_RENDERER_PYTHON`, 또는 `uv`)으로
서버 업로드 하나와 기기 파일 하나를 실제로 렌더한다. 조건이 없으면 이유를 남기고 건너뛴다.
