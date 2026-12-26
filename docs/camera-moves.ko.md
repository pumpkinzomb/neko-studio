# 편집할 때 카메라를 움직이는 기준

연출자는 관객이 지금 보는 것과 마지막에 봐야 할 것을 한 가지씩 말한다. 편집자는 먼저 원래 구도를 본다. 표정이나 게임 카메라가 이미 시선을 이끌면 그대로 둔다. 움직임을 쓰면 도착한 뒤에 읽을 시간을 남긴다.

| 상황 | 첫 시도 | 빼야 할 때 |
| --- | --- | --- |
| 뒤늦게 단서를 발견한다 | `push`로 넓은 화면에서 단서까지 부드럽게 좁힌다 | 발견 전에 정답이 드러난다 |
| 표정만 보이다 주변 맥락이 드러난다 | `pull`로 작은 영역에서 전체로 돌아온다 | 앞뒤 컷에서 같은 배경을 이미 보여 줬다 |
| 표정이 갑자기 바뀐다 | `snap`으로 짧게 당긴 뒤 멈춘다 | 원래 움직임이나 효과음으로 타격감이 충분하다 |
| 왼쪽 말풍선과 오른쪽 행동이 모순된다 | `pan`으로 먼저 읽을 곳에서 다음 곳으로 이동한다 | 양쪽을 동시에 봐야 웃기다 |
| 인물이 위를 올려다본다 | `tilt`로 시선을 따라간다 | 원본 카메라도 같은 순간에 움직인다 |

신칸센에서 선반 위 사람을 보는 구간은 마지막 행의 생략 사례다. 지나가는 머리가 보이는 구간은 시선을 옮기는 동안 단서가 사라지므로 잘라서 늦춘 다시보기가 더 적합하다.

## 도구와 검수

`skills_resolve`에서 카메라나 편집 호흡을 요청하면 해당 역할에 `motion_guide`가 함께 온다. `timeline_edit`의 `operation: "device"`에 아래 예시를 `device`로 넣는다. 시간과 영역은 실제 화면에서 다시 잰다.

```json
{"kind":"punch_in","at_ms":1000,"duration_ms":1600,"motion":"push","move_ms":1000,"region":{"x":25,"y":10,"w":70,"h":70}}
```

- `region`은 확대할 사각형이다. 풀아웃에서는 출발점이고 다른 동작에서는 도착점이다. 팬과 틸트의 `from_percent`는 잘라 내고 남은 이동 가능 거리의 백분율이다. 왼쪽·위쪽이 0이고 오른쪽·아래쪽이 100이다.
- `duration_ms`는 구간 전체, `move_ms`는 움직이는 시간이다. 기본값은 구간의 75%로 정했다. 스냅은 150ms를 먼저 시도한다. 현재 컷을 넘지 않는다. `motion`을 생략하면 즉시 확대한다.
- 원본 픽셀을 잘라 움직이는 방식이라 실제 카메라 이동에서 생기는 원근 변화는 없다. 원본 밖의 피사체를 드러낼 수 없다. 화면 전체 맞춤에서는 이동을 적용하지 않는다.
- 시작, 중간, 도착, 다음 컷을 확인한다. 얼굴과 자막, 채팅이 겹치는지 보고 원본과 1배속으로 비교한다. 장면 전환에서 소리가 먼저 들어오는 J컷과 마지막 말이 다음 화면까지 이어지는 L컷은 원음 여유분이 있는지 듣고 결정한다. 두 편집은 별도로 구성한다.

## 참고한 공개 자료

- [Seedance Camera](https://github.com/back-oss/seedance-2.0-skill/blob/main/skills/seedance-camera/SKILL.md)의 동작 목적과 구도 구분, [Cinematic Shot](https://github.com/1weiho/skills/blob/main/skills/cinematic-shot/SKILL.md)의 샷 크기 대비를 참고했다. 두 저장소는 MIT로 표시돼 있다. 코드와 프롬프트는 가져오지 않았다.
- [Final Cut Pro의 팬과 줌](https://support.apple.com/en-mide/guide/final-cut-pro/verb8e5de9c/mac), [Premiere의 키프레임 보간](https://helpx.adobe.com/premiere/desktop/add-video-effects/control-effects-and-transitions-using-keyframes/change-keyframe-interpolation-method.html), [Adobe의 J컷과 L컷](https://www.adobe.com/creativecloud/video/post-production/cuts-in-film/l-and-j-cut.html)을 참고했다. 시간 기본값과 곡선은 Studio에서 정했다.
