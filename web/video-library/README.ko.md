# 네코스튜디오 공개 영상 스킬 자료실

GitHub에서 영상 관리와 편집에 맞는 원본을 2026-12-26에 수집했다. 2026-12-27에는 기획과 샷 제작 참고용으로 Winners Cut을 추가했다. 스타 수는 각 수집 시점의 저장소 전체 수치다. [원본 버전과 파일별 SHA-256](sources.json)을 함께 보관한다.

| 저장소와 수집 커밋 | 스타 | 스킬 | 라이선스 | 쓰임 |
| --- | ---: | ---: | --- | --- |
| [heygen-com/hyperframes](https://github.com/heygen-com/hyperframes/tree/66d3055dbf854e28baa6567b6c9781dfc1a25957) | 114,135 | 12 | [Apache-2.0](heygen-com/hyperframes/LICENSE) | 원본 목록과 재사용, 효과음·자막·모션, 전환, 레퍼런스 분석 |
| [Vincentwei1021/video-shotcraft](https://github.com/Vincentwei1021/video-shotcraft/tree/ab34074c46f78e9bce3ea8455203d5c684f136eb) | 29,117 | 1 | [Apache-2.0](Vincentwei1021/video-shotcraft/LICENSE) | 샷 레시피 124개, 시퀀스, 사운드, 최종 검수 |
| [FireRedTeam/FireRed-OpenStoryline](https://github.com/FireRedTeam/FireRed-OpenStoryline/tree/c9e945215586f45c12a61c1951ee9a8e9c43a027) | 3,861 | 5 | [Apache-2.0](FireRedTeam/FireRed-OpenStoryline/LICENSE) | 러프컷과 작업 순서, 자막, 스타일, 전환 |
| [nateherkai/herk-edit-kit](https://github.com/nateherkai/herk-edit-kit/tree/10511e5af86fc47756ea89803b397422e2d89284) | 3,815 | 9 | [MIT](nateherkai/herk-edit-kit/LICENSE) | 실수와 공백 정리, 숏폼, 스토리텔링, 모션 |
| [Agentchengfeng/chengfeng-videocut-skills](https://github.com/Agentchengfeng/chengfeng-videocut-skills/tree/a33b43e08c34fa8beeb5e78498e852f4e80975a5) | 3,342 | 6 | [Apache-2.0](Agentchengfeng/chengfeng-videocut-skills/LICENSE) | 의미 단위 컷, 자막 교정, 시각 연출, 내보내기 |
| [kurbaitaev/ghost-editor](https://github.com/kurbaitaev/ghost-editor/tree/daff16f62155f4d21877700dcc69c5b0bfb5a48f) | 1,621 | 1 | [MIT](kurbaitaev/ghost-editor/LICENSE) | 대화 중심 편집과 그래픽 |
| [1weiho/skills](https://github.com/1weiho/skills/tree/32d5067331dbbf43787406ac9b796388e1c78f71) | 254 | 1 | [MIT](1weiho/skills/LICENSE) | 제품 화면 촬영 구도 |
| [back-oss/seedance-2.0-skill](https://github.com/back-oss/seedance-2.0-skill/tree/77d537f201c9176a2a733484d6292894b252146e) | 24 | 1 | [MIT](back-oss/seedance-2.0-skill/LICENSE) | 카메라 동작과 감정 |
| [Liamrjohnston/winners-cut](https://github.com/Liamrjohnston/winners-cut/tree/2a601a05b97c06f8ab76778ce59a6624857c1339) | 1 | 1 | [MIT](Liamrjohnston/winners-cut/LICENSE) | 기획 가설, 장면 연결, 참조 역할, 샷 타이밍, 결함 재검증 |

## 사용하는 법

- 영상 관리에서는 [원본과 기존 에셋 재사용](heygen-com/hyperframes/skills/media-use/references/resolve.md), [작업 이력과 선호](heygen-com/hyperframes/skills/media-use/references/memory.md), [원본 가공](heygen-com/hyperframes/skills/media-use/references/operations.md)을 먼저 살핀다. 다른 프로젝트나 계정의 원본 접근 권한은 바뀌지 않는다.
- 연출자는 [카메라](Vincentwei1021/video-shotcraft/references/shots/camera), [전환](Vincentwei1021/video-shotcraft/references/shots/transition), [호흡](Vincentwei1021/video-shotcraft/references/shots/rhythm)을 비교한다. [출처 고지](Vincentwei1021/video-shotcraft/references/shots/ATTRIBUTION.md)를 함께 읽는다.
- 채팅과 MCP의 `skills_resolve`에서 프로젝트와 요청 의도를 전달하면서 `library`를 지정한다. `{"kind":"skill","query":"영상 관리"}`는 스킬 목록, `{"kind":"shot","query":"카메라"}`는 카메라 카드 목록이다. `{"id":"heygen-com/hyperframes/skills/media-use/SKILL.md"}`는 원문을 읽는다. 다음 페이지는 같은 인수에 `offset`으로 응답의 `next_offset`을 넣는다. 목록은 한 번에 15개, 본문은 4천 문자다. 검색은 경로와 한글 별칭 기준이다.
- 역할별 자동 참조는 요청 의도와 활성 스킬에 맞춘 Studio의 비교 기준을 최대 두 개 전달한다. 원문은 자료실에서 따로 읽는다. 블라인드 검수에는 자료실 원문과 자동 참조를 모두 숨긴다.
- 각 저장소에서 선별한 문서 원문과 고지를 그대로 보존했다. 실행 코드, 모델, 영상, 폰트, 음원, 브랜드 자산은 포함하지 않는다. 문서가 언급하는 외부 프로그램이나 계정, 명령, 업로드는 자동으로 실행하지 않는다. 레시피가 있다고 해당 효과의 렌더 기능까지 제공하는 것은 아니다.

## Winners Cut 적용 예시

Liam Johnston의 라이선스 고지가 적용되는 [SKILL.md](Liamrjohnston/winners-cut/SKILL.md)와
템플릿 5개를 라이선스와 함께 원본 그대로 보관한다. 수상작 프롬프트(`winners/prompts/`),
인용이 섞인 해설(`winners/annotated-prompts.md`), 스틸 이미지와 나머지 파일은 수록 범위에서 제외했다.
원문에 등장하는 계정 연결, 실행 명령, 결제·자동승인 절차는 Studio에서 실행하지 않는다.

| 상황 | 채팅 요청 예시 | MCP `skills_resolve` 인수 예시 (`project_id` 추가) |
| --- | --- | --- |
| 기획 | “기획 가설을 반박할 단서와 대안 오프닝을 비교해 줘.” | `{"role":"writer","intent":"기획 가설과 대안 오프닝","starting_point":"idea"}` |
| 편집 | “기존 컷의 장면 연속성을 봐 줘. 앞의 마지막과 뒤의 첫 상태에서 손과 소품이 이어져?” | `{"role":"editor","intent":"기존 편집의 장면 연속성","starting_point":"partial_edit"}` |
| 미술·촬영 | “레퍼런스 역할을 구도, 스타일, 캐릭터 정체성으로 정리해 줘.” | `{"role":"art_director","intent":"레퍼런스 역할과 정체성 참조"}` |
| 새 샷 설계 | “새 샷의 시간별 동작, 카메라와 대사를 나눠 줘.” | `{"role":"director","intent":"샷 타이밍과 시간별 동작·카메라·대사","starting_point":"script"}` |
| 검수 | “이 단일 결함만 수정할 때 보존할 것과 재검증 기준을 알려 줘.” | `{"intent":"단일 결함 수정과 재검증","starting_point":"partial_edit"}` |

기존 컷의 시간별 동작·카메라·대사는 현재 출력 시간과 원본을 대조한다. 새 샷의 시간표는
생성 전에 검토할 설계안이며, 실제 생성과 비용 승인은 Studio의 제작자 승인 절차를 따른다.
채팅 API와 MCP에 `starting_point`를 명시하면 기존 컷 유무나 요청 문구에서 추정한 시작점보다 우선한다.
비교 기준은 제작자가 실제 결과를 보고 채택할 때까지 참고로만 쓴다.
검수에서는 한 결함과 보존 항목을 정한 뒤 전체 결과를 재검증하고, 실패와 채택 근거를 이번 작업에
기록한다. 공개 레시피는 제작 경험이나 사용자 선호의 근거로 쓰지 않는다.

원문 목록은 `library: {"query":"winners-cut"}`으로 찾는다.
[기획](Liamrjohnston/winners-cut/templates/story-brief.md),
[장면 지도](Liamrjohnston/winners-cut/templates/scene-map.md),
[참조 시트](Liamrjohnston/winners-cut/templates/reference-sheets.md),
[이미지 설계](Liamrjohnston/winners-cut/templates/image-prompt.md),
[영상 설계](Liamrjohnston/winners-cut/templates/video-prompt.md)를 읽을 수 있다.

## 스킬 원본

### heygen-com/hyperframes

- [captions-overlay](heygen-com/hyperframes/.agents/skills/captions-overlay/SKILL.md)
- [cut-the-curve](heygen-com/hyperframes/.agents/skills/cut-the-curve/SKILL.md)
- [motion-doctrine](heygen-com/hyperframes/.agents/skills/motion-doctrine/SKILL.md)
- [seam-craft](heygen-com/hyperframes/.agents/skills/seam-craft/SKILL.md)
- [cuboid-carousel](heygen-com/hyperframes/registry/blocks/cuboid-carousel/SKILL.md)
- [frost-sequence-camera-orbit](heygen-com/hyperframes/registry/blocks/frost-sequence-camera-orbit/SKILL.md)
- [orbit-card](heygen-com/hyperframes/registry/blocks/orbit-card/SKILL.md)
- [hyperframes](heygen-com/hyperframes/skills/hyperframes/SKILL.md)
- [media-use](heygen-com/hyperframes/skills/media-use/SKILL.md)
- [reverse-any-video](heygen-com/hyperframes/skills/reverse-any-video/SKILL.md)
- [slideshow](heygen-com/hyperframes/skills/slideshow/SKILL.md)
- [style-sampling](heygen-com/hyperframes/skills/style-sampling/SKILL.md)

### Vincentwei1021/video-shotcraft

- [video-shotcraft](Vincentwei1021/video-shotcraft/SKILL.md)

### FireRedTeam/FireRed-OpenStoryline

- [ai_transition_editing_skill](FireRedTeam/FireRed-OpenStoryline/.storyline/skills/ai_transition_editing_skill/SKILL.md)
- [create_profile_style_skill](FireRedTeam/FireRed-OpenStoryline/.storyline/skills/create_profile_style_skill/SKILL.md)
- [default_editing_workflow_skill](FireRedTeam/FireRed-OpenStoryline/.storyline/skills/default_editing_workflow_skill/SKILL.md)
- [speech_rough_cut_skill](FireRedTeam/FireRed-OpenStoryline/.storyline/skills/speech_rough_cut_skill/SKILL.md)
- [subtitle_imitation_skill](FireRedTeam/FireRed-OpenStoryline/.storyline/skills/subtitle_imitation_skill/SKILL.md)

### nateherkai/herk-edit-kit

- [cut-mistakes](nateherkai/herk-edit-kit/.agents/skills/cut-mistakes/SKILL.md)
- [cut-silences](nateherkai/herk-edit-kit/.agents/skills/cut-silences/SKILL.md)
- [edit-video](nateherkai/herk-edit-kit/.agents/skills/edit-video/SKILL.md)
- [hyperframes-video-beats](nateherkai/herk-edit-kit/.agents/skills/hyperframes-video-beats/SKILL.md)
- [motion-showreel](nateherkai/herk-edit-kit/.agents/skills/motion-showreel/SKILL.md)
- [short-form-edit](nateherkai/herk-edit-kit/.agents/skills/short-form-edit/SKILL.md)
- [short-form-video](nateherkai/herk-edit-kit/.agents/skills/short-form-video/SKILL.md)
- [style-library](nateherkai/herk-edit-kit/.agents/skills/style-library/SKILL.md)
- [video-storytelling](nateherkai/herk-edit-kit/.agents/skills/video-storytelling/SKILL.md)

### Agentchengfeng/chengfeng-videocut-skills

- [chengfeng-cut](Agentchengfeng/chengfeng-videocut-skills/plugins/chengfeng-videocut/skills/chengfeng-cut/SKILL.md)
- [chengfeng-export](Agentchengfeng/chengfeng-videocut-skills/plugins/chengfeng-videocut/skills/chengfeng-export/SKILL.md)
- [chengfeng-subtitle](Agentchengfeng/chengfeng-videocut-skills/plugins/chengfeng-videocut/skills/chengfeng-subtitle/SKILL.md)
- [chengfeng-videocut-workbench](Agentchengfeng/chengfeng-videocut-skills/plugins/chengfeng-videocut/skills/chengfeng-videocut-workbench/SKILL.md)
- [chengfeng-visual](Agentchengfeng/chengfeng-videocut-skills/plugins/chengfeng-videocut/skills/chengfeng-visual/SKILL.md)
- [ian-xiaohei-svg-motion](Agentchengfeng/chengfeng-videocut-skills/plugins/chengfeng-videocut/skills/chengfeng-visual/animation-styles/ian-xiaohei-svg-motion/SKILL.md)

### kurbaitaev/ghost-editor

- [ghost-editor](kurbaitaev/ghost-editor/SKILL.md)

### 1weiho/skills

- [cinematic-shot](1weiho/skills/skills/cinematic-shot/SKILL.md)

### back-oss/seedance-2.0-skill

- [seedance-camera](back-oss/seedance-2.0-skill/skills/seedance-camera/SKILL.md)
