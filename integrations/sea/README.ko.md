# 《옆집의 바다》 v0.1 · ViMax 1.4.0

저장소 루트에서 Python 3.12 표준 라이브러리만 사용한다. 원본은 저장소 밖에 둔다.
`FILM`에는 직접 신뢰하는 reveal-v2 **절대 경로**를 넣는다.

```sh
PY=/opt/homebrew/bin/python3.12
FILM="/path/to/your/reveal-v2"
# 로컬 편집안 확인. 서버 실행 없음
"$PY" -BS -m integrations.sea --originals "$FILM/originals"

# 직접 검증할 때만 실행. 기본 reveal 한 건 $0.25
"$PY" -BS -m integrations.sea --originals "$FILM/originals" --trusted-root "$FILM"
# tear, reveal, whale 세 건 합계 $0.75
"$PY" -BS -m integrations.sea --originals "$FILM/originals" --trusted-root "$FILM" --select all
```

| 편집 구간(초) | 원본 PNG | 처리 |
|---|---|---|
| 0–3 | tear | 젖은 꽃무늬 벽지를 왼쪽 아래로 찢기 · 5초 후보 |
| 3–6 | face | 입을 살짝 벌린 남자 · 로컬 |
| 6–10 | reveal | 어깨 너머 고정 구도 · 5초 후보 |
| 10–15 | whale | 측면 고래가 왼쪽으로 유영 · 5초 후보 |
| 15–16 | face | 눈 인서트 · 로컬 |
| 16–20 | shadow | 바닷속 고래 위로 암전 · 로컬 |

## ViMax에서 편집하기

로컬 명령에 `--export ./scene_0`을 붙이면 새 폴더에 `storyboard.json`과
`shots/0/shot_description.json`부터 `shots/5/shot_description.json`까지 만든다.
이미지는 복사하지 않는다. 다음 실행에는 `--export` 대신 `--scene-dir ./scene_0`을 붙인다.
기본 실행은 임시 폴더에서 같은 과정을 거친다.

ViMax의 `interfaces/shot_description.py`에 맞춘 ShotBriefDescription과 ShotDescription을
`agent_runtime.shot_actions.read_doc`으로 읽고 `frame`으로 원본을 찾는다.
이 작품은 컷 번호별 시간과 원본이 고정된다. 견적은 상세 쇼트의 `motion_desc`만
그대로 사용한다. `audio_desc`는 편집용이다. 영상 생성과 편집 실행은 포함하지 않는다.

## 견적 범위

`--trusted-root`는 해당 폴더의 서버와 서버가 불러오는 `magi_one.py`를 신뢰할 때만 지정한다.
`/usr/bin/python3 -IB "$FILM/magi_mcp/server.py"`를 빈 환경으로 실행한다.
stdio에서 `initialize` → `notifications/initialized` → `magi_scenes` → `magi_preview` 순으로 호출한다.
장면 파일에서 실행 경로나 도구 이름을 받지 않는다. `--select tear|reveal|whale`로 한 건만 고를 수 있다.

요청 필드는 scene, prompt, duration=5, seed=17305, enhancePrompt=false다.
서버가 `magi_mcp/jobs/`에 견적 기록을 남긴다. 키와 .env 설정, 외부 전송, 유료 제출은 필요 없다.
결과의 `quotes`에서 장면별 지문과 금액을, `total_usd`에서 합계를 확인한다.
동일한 원본과 서버라면 기본 reveal 지문 앞 8자리는 `004b7682`로 예상한다.

가짜 PNG와 가짜 stdio 서버만 쓰는 테스트는 아래 명령으로 실행한다.

```sh
/opt/homebrew/bin/python3.12 -BS -m unittest -v tests.test_sea
```
