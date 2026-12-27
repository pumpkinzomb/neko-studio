# 한글 투명 그래픽 레이어

macOS에서만 실행하는 선택형 도구다. [HyperFrames 공개 CLI](https://github.com/heygen-com/hyperframes) 0.10.77로 별도 MOV를 만든다. 편집기, 프로젝트, 기본 렌더 설정에 등록하거나 업로드하지 않는다.

## 준비와 실행

저장소 루트에서 Node 22.19 이상(검증 버전 22.20.0), Python 3.12, FFmpeg와 ffprobe, macOS sandbox-exec, Apple SD Gothic Neo, 기존 chrome-headless-shell 실행 파일을 사용한다. 설치만 공개 npm 접근이 필요하다. 캐시가 있으면 npm ci에 --offline을 붙여도 된다.

```sh
npm --prefix tools/hyperframes ci --ignore-scripts --no-audit --no-fund
export CHROME_HEADLESS_SHELL="/설치된/경로/chrome-headless-shell"
python3.12 tools/hyperframes/layer.py tools/hyperframes/example.json tools/hyperframes/demo
```

새 출력 폴더를 지정한다. 결과는 무음 overlay.mov, index.html, CLI에 포함된 로컬 gsap.min.js다. 외부 스크립트, 계정, 결제, 전역 설치가 필요 없다. CLI는 임시 HOME과 작업 폴더를 쓰고 텔레메트리를 끈다. local.sb는 외부 IP 연결을 막고 캡처에 필요한 루프백 통신을 허용한다. macOS Seatbelt에서 HyperFrames가 파이프와 단일 프로세스를 쓰도록 지정했다. 파일 전체를 격리하는 가상 머신은 아니다. 신뢰하는 로컬 실행 파일만 사용한다. 임의의 HTML이나 스크립트를 입력으로 받지 않는다.

## 수정

example.json을 복사해 편집한 뒤 새 경로로 다시 렌더한다. 화면은 1280×720, 24 fps 고정이다. frames는 전체 길이(24~720), cues의 start는 포함, end는 제외하는 0 기준 프레임 번호다. 같은 종류는 시간순으로 겹치지 않게 배치하고 12프레임 이상 확보한다. title은 왼쪽 중앙, caption은 하단 중앙이다. text는 HTML 이스케이프된 한 줄이며 size는 28~88 px, 글자 수 × size는 1060 이하다. color와 accent는 #RRGGBB 형식이다. 등장은 구간 첫 5프레임 동안 살짝 올라오며 선명해진다. 기본 퇴장 `"exit": "cut"`은 마지막 표시 프레임까지 농도를 유지하고 end에서 바로 사라진다. 원하는 항목에만 `"exit": "fade"`를 추가하면 구간 마지막 4프레임 동안 사라진다.

## 독립 검사

```sh
PYTHONPATH=. python3.12 -m unittest discover -s tools/hyperframes
PYTHONPATH=. python3.12 tools/hyperframes/test_layer.py
PYTHONPATH=. python3.12 tools/hyperframes/test_layer.py --fade
```

두 번째와 세 번째 명령은 각각 기본 cut과 선택 fade를 적용해 임시 폴더에서 4초 예제를 렌더하고 ffprobe로 무음 ProRes 4444, 해상도, 길이와 프레임 수를 검사한다. 96장의 알파를 320×180으로 축소해 타이틀 [6,46), 자막 [48,90)과 나머지 투명 구간을 확인한다. 두 구간의 마지막 4프레임에서 최대 알파가 유지되는지(cut), 순서대로 감소하는지(fade)도 검사한다. 임시 uploads에 MOV를 놓고 기존 agent_runtime.edit_layers.video_stack의 영상 레이어(2번 트랙, 100% 크기·불투명도)를 FFmpeg로 단색 배경에 합성한다. --capture 새파일.png를 추가하면 아래와 같은 캡처를 보관한다. 왼쪽 위부터 행 순서로 0, 24, 72, 95 프레임이다. 한글 글리프는 캡처에서 직접 확인한다.

![첫 프레임, 타이틀, 자막, 마지막 프레임](proof.png)

검증 범위는 FFmpeg 합성이다. 브라우저별 ProRes 4444 디코딩과 알파 표시, 웹 편집기 미리보기는 검증하지 않았다. MOV가 재생되지 않거나 배경이 검게 보일 수 있다. index.html은 HyperFrames 시간 제어를 전제로 하므로 파일을 직접 여는 방식으로 타이밍을 확인할 수 없다. 투명 원본은 MOV로 유지하고 합성 캡처로 확인한다.
