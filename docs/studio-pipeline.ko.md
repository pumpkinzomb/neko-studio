# Neko Studio에서 ViMax를 재사용하는 경계

비교 기준은 이 저장소에 가져온 ViMax `1a03a6e`와 Studio의 프로젝트 등록 버전 `a032c13`이다. 최신 upstream 전체에 대한 주장은 아니다. 프로젝트 등록 시점에 원본 `agents/`, `interfaces/`, `pipelines/`, `tools/`, `utils/`는 유지됐지만, 코드가 있다는 사실과 제작 화면에서 작동한다는 사실은 다르다.

## 두 가지 진입점

- **원본 채팅** — [ViMaxAdapters](../agent_runtime/vimax_adapters.py)의 `vimax_narrative_planning`은 아이디어를 이야기·등장인물·씬 대본으로 바꾼 뒤 씬마다 [Script2VideoPipeline.plan_text_artifacts](../pipelines/script2video_pipeline.py)를 실행한다. 스토리보드 설계, 샷 분해와 카메라 관계 추론에는 모델 호출이 들어간다. 계획 단계와 `vimax_render_video`는 별개다.
- **Studio 작품 기획** — [production.ts](../web/src/production.ts)에서 검토한 작품은 [프로젝트 등록기](../agent_runtime/production_projects.py)가 세션별 `production/production.json`에 저장한다. 샷 ID, 컷 길이, 구간별 카메라와 동작, 음향 및 제약이 편집의 기준이다. 원본 기획 모델에 다시 맡기면 비용이 추가될 뿐 아니라 이미 확정한 컷이 바뀔 수 있다.

## 지금 연결한 범위

[Studio 보드 변환기](../agent_runtime/studio_board.py)는 저장된 작품에서 씬별 `storyboard.json`, `camera_tree.json`, `shots/<n>/shot_description.json`을 만든다. [샷 모델](../interfaces/shot_description.py), [카메라 모델](../interfaces/camera.py), 카메라별 샷 그룹화와 [순환·잘못된 참조 검증](../agents/camera_image_generator.py)을 재사용한다. [Storyboard](../web/src/ArtifactViews.tsx)와 [Shot Graph](../web/src/shotDependencies.ts)는 같은 파일을 읽는다. 추가 모델 호출이 필요 없는 **텍스트 콘티**이고, 카메라 연결은 참고할 구도를 제안하는 규칙이지 인물이나 공간을 시각적으로 검증한 결과가 아니다.

기획을 수정할 때는 원본 샷 편집기에서 저장하고 보드를 다시 동기화한다. 결과물은 `production/vimax/`에 격리한다. 원본의 `idea2video/`나 `script2video/` 작업을 덮어쓰지 않으며, [렌더 준비 검사](../agent_runtime/session_index.py)의 캐릭터·대본·프레임 조건을 임의로 충족시키지도 않는다. 보드가 준비됐다고 영상이 렌더링된 것은 아니다.

## 편집안 비교와 검토 증거

웹 워크플로우 화면, 계정 MCP, AI PD 채팅은 같은 도구 두 개를 쓴다. `edit_compare`는 읽기 전용이고 `edit_review`는 검토 기록만 저장한다. 어느 쪽도 타임라인을 바꾸지 않으며, 적용은 기존 `timeline_edit`의 `workflow`가 맡는다. 어떤 단계도 다른 단계의 조건이 아니다.

- **편집안**은 초안 사본이 아니라 기준 리비전과 편집 단계로 저장한다. 기준이 같은 것끼리만 비교한다. 편집본이 바뀌면 충돌 장면을 표시하고 자동 병합하지 않는다.
- **선택 장면 편집**은 `only_clips`로 지정한다. 다른 장면의 내용이나 순서가 달라지면 서버가 거부한다.
- **렌더 대조**([render_compare.py](../agent_runtime/render_compare.py))는 디코딩한 화면·소리·자막 시각만 본다. 자막 문구와 대사는 읽지 않는다. 분리할 수 없는 자막(컷과 겹친 자막 등)은 불일치가 아니라 미검증이다. 시사에 연결한 파일과 해시·편집본이 모두 같을 때만 통과가 될 수 있다.
- **출력본 연결**은 웹 제작 검토의 “서버 출력본 연결”과 `edit_review`의 `print_attach`가 같은 경로를 쓴다. 영상만으로는 어느 편집본에서 나왔는지 알 수 없어, 서버가 내보낼 때 해시·편집본 다이제스트·출력 설정을 [기록](../web/render-origin.mjs)해 두고 연결할 때 파일을 다시 읽어 대조한다. 현재 저장 리비전을 원본 비율·전체 구간으로 내보낸 파일만 받는다. 기록이 생기기 전 파일, PC나 기기에서 만든 파일은 연결되지 않고 로컬 시사로만 쓴다.
- **기준선**: 연결만으로는 어떤 지적도 닫히지 않는다. 연결 전 출력본의 지적을 연결본에서 통과시키면 최종 승인을 위한 판정으로만 남는다. 연결본에서 다시 `수정`으로 표시하면 그 편집본이 새 기준선이 되고, 이후 실제 편집을 재검해 개선으로 증명할 수 있다. 이미 시사한 파일과 바이트가 같은 출력본을 연결하면 그 파일의 지적은 바로 기준선을 얻는다.
- **독립 시청자**의 관찰은 저장 후 고정되고, 그 다음에만 기획 의도를 공개한다. 외부 MCP 클라이언트가 정말 새 맥락에서 봤는지는 서버가 확인할 수 없어 `reported`로 남긴다.
- **경험 후보**는 제작 검토의 최종 승인에서 직접 고른 개선만 만들어진다. 지적을 재검한 출력본과 최종 출력본의 가장 최근 렌더 대조가 모두 통과여야 하며, DB가 파일 해시와 편집본 다이제스트를 채택 건마다 다시 확인한다. 실패·미검증·기록 없음은 비교용이고 최종 승인 자체는 막지 않는다. 이미 저장된 과거 채택은 다시 판정하지 않는다. 처음 지적된 출력본도 저장된 편집본에 연결되어 있어야 한다. 기기 파일로만 시사한 출력본은 서버 리비전에 묶이지 않아 채택 근거가 되지 않는다. 같은 장면의 지적도 시점마다 따로 닫아야 한다. 재확인할 지적이 여럿이면 `issue`로 지정한다.

## 다음 연결 순서와 검증 기준

| 단계 | 가져올 원본 | Studio에서 보완할 것 |
|---|---|---|
| 인물·소품·공간 | [CharacterInScene](../interfaces/character.py)의 고정 외형과 장면별 상태, [Idea2Video](../pipelines/idea2video_pipeline.py)의 씬 간 인물 재사용 | 공통 설명만으로 매 샷의 등장 여부를 지어내지 않는다. 사용자가 승인한 인물·소품·장소 이미지와 샷별 노출 범위를 먼저 연결한다. |
| 키프레임 | [ReferenceImageSelector](../agents/reference_image_selector.py)는 후보가 8개 이상이면 텍스트로 먼저 줄이고 시각 모델로 선별한다. [BestImageSelector](../agents/best_image_selector.py)는 인물·공간·묘사 일치도를 비교한다. | 모든 샷에 [기본 후보 2개](../utils/image_selection.py)를 무조건 생성하지 않는다. 기준 샷부터 승인하고 후속 샷에 재사용한다. 후보 중 최선이라는 이유만으로 품질 통과로 보지 않는다. |
| 모션 | [Script2Video](../pipelines/script2video_pipeline.py)의 프레임 준비 순서와 [개별 샷 재생성](../agent_runtime/shot_actions.py) | 원본은 변화가 중간 이상이면 끝 프레임도 기다린다. 모델별 지원 여부와 실제 샷 길이를 확인하고 MAGI 및 BytePlus Seedance 요청을 따로 만든다. 기존 [프롬프트](../web/src/shotPlan.ts)는 제출기가 아니다. |
| 편집 | [영상 결합기](../utils/video.py)는 무음 컷과 오디오가 짧은 컷을 정규화한다. | 승인한 테이크만 선택해 길이를 먼저 맞추고 [샷 상대 자막](../web/src/captions/captionModel.ts)을 다시 계산한다. 음악·음향 믹스와 자막 합성은 원본 클립 연결과 별도다. |

### 비용을 아끼려면

원본 렌더러는 기존 `video.mp4` 또는 `final_video.mp4`가 있으면 해당 작업을 건너뛰는 경로가 있다. 파일 존재만으로 재사용을 결정하면 수정 전 결과가 섞인다. 후속 미디어 작업에서는 입력 샷·승인 레퍼런스·모델·옵션의 버전을 함께 비교하고, 실제로 바뀐 입력에 의존하는 작업만 재검토해야 한다. 이전 결과는 새 버전 승인 전까지 보존한다.

[원본 생성기 선택기](../agent_runtime/vimax_adapters.py)는 Google·OpenRouter·Yunwu 경로를 제공한다. [OpenRouter](../tools/video_generator_openrouter_api.py)의 길이 설정은 환경변수 기반이고, [별도 Doubao 구현](../tools/video_generator_doubao_seedance_yunwu_api.py)이 존재해도 사용자의 BytePlus 직접 연동과 동일하지 않다. 원본 단일 샷 호출에는 Studio에서 정한 초수가 전달되지 않는다. 따라서 생성 전에 **샷별 길이·지원 프레임·비용**을 확인하는 단계가 필요하다.

### 회귀 확인용 장면

《옆집의 바다》는 4씬, 14샷이고 씬 길이는 각각 15·31·17·11초다. 총 74초를 유지하고, 씬 안의 번호와 작품 전체에서의 샷 ID를 혼동하지 않아야 한다. 두 번째 씬에서 물고기 떼 → 먼 고래 → 남자의 눈 → 그림자가 같은 화면을 반복하지 않으면서도 한 공간으로 보이는지가 이후 시각 검수 기준이다. 한 컷의 길이를 수정하면 뒤의 자막 시점은 이동해야 하지만, 앞의 승인된 이미지까지 다시 생성할 필요는 없다.

## 다른 제작 도구에서 채택한 원칙

공개 서비스와 공식 문서를 바탕으로 작업 방식을 비교했다. 계정 전용 기능이나 각 모델의 결과 품질을 실측한 것은 아니다.

| 참고 | 작업 방식 | Studio에서의 결정 |
|---|---|---|
| [Higgsfield Cinema Studio](https://higgsfield.ai/blog/cinema-studio-4-0-complete-guide) | 광학 특성·움직임과 이미지 레퍼런스를 별도로 결정한다. | 촬영 설정을 프롬프트와 분리해 고른 뒤 사람이 확인하고 카메라 문장에 반영한다. 실제 광학 제어나 특정 모델의 전용 파라미터라고 표시하지 않는다. |
| [Kling 3.0](https://ir.kuaishou.com/news-releases/news-release-details/kling-ai-launches-30-model-ushering-era-where-everyone-can-be/) | 여러 샷의 길이·구도·시점·행동과 인물·장소 등 반복 요소를 지정한다. | 기존 시간 구간을 유지하고 각 구간별 카메라 설정과 샷별 이미지 참조를 분리한다. Kling 모델로 전환하지 않는다. |
| [Runway References](https://help.runwayml.com/hc/en-us/articles/52963720640275-Using-reference-media-to-guide-your-generations) | 저장된 에셋을 다시 지정해 역할을 알려 준다. | 이미지 파일을 매번 올리지 않고 프로젝트 파일을 여러 샷에서 선택한다. 파일 자체와 프롬프트의 참조 순서는 다른 데이터다. |
| [Google Flow](https://support.google.com/flow/answer/16935718?hl=en) | 편집 중 선택한 프레임을 저장해 다음 컷에 활용한다. | 후속 과제: 승인된 테이크에서 프레임을 선택하고 출처 샷과 시간까지 보존한다. 아직 자동으로 앞 컷의 마지막 프레임을 강제하지 않는다. |

장면마다 같은 움직임을 넣는 대신, 예를 들어 고래가 등장하는 와이드 샷은 카메라를 고정하고 인물의 눈으로 전환할 때만 거리와 시점을 바꾼다. 물고기와 대야는 소품으로, 방과 심해는 별개의 장소로 관리하는 게 낫다. 모든 이미지를 모든 샷에 넣으면 심해에 방 안 물건이 생기는 등 오히려 연속성이 깨질 수 있다.
