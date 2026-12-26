# Neko Studio SEO 시장 조사

대상: https://studio.nekochat.xyz (NekoChat Co., Ltd., 조사 당시 초대제. 2026-12-24부터 https://nekostudio.app 공개 가입이며 아래 초대 관련 메모는 조사 당시 기록)
조사일: 2026-12-19
읽는 법: **제품 사실 기준** 표만 현재 코드에 맞춰 고칩니다(최근 대조 2026-12-24). 그 아래 시장 조사, 페이지 초안, 로드맵은 2026-12-19의 기록이라 예전 도메인, 초대제, 그때의 기능 범위가 그대로 남아 있습니다. 새 문구의 근거로 쓰지 마세요.
방법: 웹 검색, 네이버·구글 자동완성 직접 조회, 네이버 통합검색 HTML의 섹션·도메인 집계. 키워드 도구(네이버 검색광고 키워드도구, Ahrefs, Semrush)는 쓰지 못했습니다. 그래서 이 문서의 **검색량은 모두 추정**이고, 근거를 같이 적었습니다. 출시 전에 네이버 검색광고 키워드도구(searchad.naver.com)와 Google Keyword Planner로 다시 확인하세요.

## 제품 사실 기준 (페이지 문구는 이 범위 안에서만)

코드로 확인한 사실입니다. 이 문서의 나머지 부분과 다르면 이 표가 우선입니다. 운영 환경에서 눌러 본 결과는 아닙니다.

| 기능 | 주장해도 되는 것 | 주장하면 안 되는 것 |
| --- | --- | --- |
| AI PD 채팅 | 대화로 컷(추가·분할·길이·이동·삭제)·제목·자막(문구·시간·강조, SRT·VTT 교체 포함)·크롭 포커스·확대·색감·클립 소리·속도·마스크·키프레임 수정과 버전 복원, 편집안 비교. 서버에 저장한 타임라인을 읽고, 화면은 서버에 있는 파일만 ‘화면 보여주기’를 켰을 때 본다. 별도 AI 감독이 한 줄 아이디어로 시놉시스·인물·씬/샷 계획 작성 | AI PD가 렌더·생성·게시까지 한다 |
| 피드백과 기억 | 저장이나 승인 없이 작업에서 쌓인다. Studio 채팅에서 한 말, 직접 고치거나 되돌린 것, 고른 편집본과 지난 작업에 남은 일이 다음 영상에서 AI PD와 연결한 에이전트 앞에 놓인다(`web/experience.mjs`). ‘나를 아는’, ‘나를 더 잘 아는’ 같은 관계의 말은 쓴다. 기억은 PD 기억에서 하나씩 고쳐 쓰거나 지우고 멈출 수 있다. 꼭 지킬 것은 제작 스타일 및 스킬. 예시 대화는 예시라고 표시 | 항상, 절대, 같은 실수를 안 한다, 영상마다 나아진다, 뜨는 영상을 배운다, AI 모델을 학습시킨다, 비율 수치, 영구 기억, 말을 걸지 않았는데 AI PD가 먼저 연락한다 |
| 원본과 출력 | ‘이 PC에서 연결’은 업로드 없음. 서버 출력은 모든 원본을 업로드했을 때만. 내 PC 렌더는 렌더러 별도 설치(소스 코드, Node 24, Python, FFmpeg) | 누구나 바로 내 PC에서 렌더, 연결한 원본의 화면을 AI PD가 본다, 업로드 한도 수치(운영 미확인) |
| 자막 | 직접 입력, SRT/VTT 가져오기(선택 클립 교체·전체 영상 추가), MCP로 자막 내보내기, 대사·강조·보조 스타일, MP4에 번인 | 웹의 음성 인식 자동 자막 생성. 로컬 인식 도구가 자막까지 자동 저장한다는 설명(받아쓰기 → 확인 → 별도 반영이 맞다) |
| 세로 9:16 | 수동 가로 포커스 크롭, 단색 여백 맞춤(fit) | 얼굴 자동 추적, 블러 배경 채우기 |
| 음악 | BPM·악센트 감지로 컷 맞추기를 돕는다 | 비트에 자동으로 컷이 붙는다 |
| MCP | 원격 Streamable HTTP + 계정별 OAuth 2.1. 프로젝트 목록·조회, 타임라인(레이어·키프레임·마스크·전환)과 버전 기록 읽기, 미디어 목록과 10분짜리 보기 링크, 제작 기획안·렌더 작업 상태 읽기, 편집 전체 가져오기, 컷·트랙·레이어·마커와 제목·자막(SRT·VTT 교체)·포커스·확대·색감·클립 소리·속도·마스크·키프레임 수정, 자막 내보내기, 버전 복원, 대화 추가. 렌더링 시작·게시는 MCP로 불가. "Claude·Codex 같은 원격 HTTP+OAuth 지원 MCP 클라이언트" | Claude·Codex 공식 지원/제휴 |
| 모델 | BYOK, OpenAI 호환 엔드포인트(OpenRouter, OpenAI, Gemini, MiniMax). 샷 편집의 샷 영상 생성은 전용 키(기본 BytePlus Seedance 2.5, Sand AI MAGI-2)와 건별 승인으로 사용(운영 유료 호출 미검증). 개인용 Studio의 영상 생성 Veo 3.1, Seedance 2.0 Fast, Hailuo, Wan과 이미지 gpt-image, Gemini, FLUX.2 프리셋 | Anthropic 프리셋, TTS, 음악 생성, 서비스 자체가 무료, 채팅이나 MCP로 원클릭 영상 생성 |
| 렌더 | 호스트의 FFmpeg, 720p~2160p(기본 1080p). "로컬 편집과 출력은 API 키 없이" | 가격 |
| 게시 | 작품 전체 기획 프로젝트의 업로드 화면에서 YouTube(기본 비공개, 추가 확인 후 일부 공개·전체 공개), TikTok 인박스 초안, Instagram Reels | 자동 공개 게시 |

## 요약

- **넓은 키워드는 새 도메인이 이길 자리가 없습니다.** "AI 영상 편집", "영상 편집 프로그램 추천", "쇼츠 편집 프로그램"은 네이버에서 블로그·AI 브리핑·클립·광고가 화면을 채우고, 구글에서는 CapCut·Filmora·Movavi·Vrew 같은 대형 도메인의 한국어 리스티클이 차지합니다. 이 키워드는 브랜드 랜딩의 "주제 표시"용으로만 씁니다.
- **가장 현실적인 기회는 한국어 "MCP/클로드/Codex 영상 편집"입니다.** 구글 한국어 자동완성에 `mcp 영상편집`, `클로드 영상편집`, `클로드 영상 편집 스킬`, `codex 영상 편집`이 이미 뜨고, 네이버에는 `클로드 mcp 연결`이 뜹니다. 수요가 생겼는데 한국어 SERP는 cutback.video/ko, nemovideo 한국어판, tilnote, gpters, 네이버 블로그 몇 개뿐입니다.
- **영어 MCP SERP는 이미 차 있습니다.** OpusClip, Tella, invideo, CapCut이 "MCP video editing" 랜딩·가이드를 운영합니다([opus.pro/mcp](https://www.opus.pro/mcp), [tella](https://www.tella.com/blog/best-mcp-servers-for-video-editing), [invideo](https://invideo.io/mcp/), [CapCut](https://www.capcut.com/features/codex-mcp-video-editing)). 영어는 디렉터리 등재와 GitHub·커뮤니티 노출이 랭킹보다 먼저입니다.
- **"AI PD"는 검색어가 아닙니다.** 자동완성에서 `ai pd`는 `ai pdf`, `AIPD 자격증`과 섞입니다. 브랜드 용어로만 쓰고, 타깃 쿼리는 "AI 영상 편집", "대화로 영상 편집"으로 잡습니다.
- **네이버는 블로그 중심, 외부 웹문서는 소수입니다.** 2025년 네이버 검색 점유율은 약 62.9%로 보도됐고([CEO스코어데일리](https://www.ceoscoredaily.com/page/view/2026012012203407918)), 직접 조회한 네이버 SERP 4개 모두 상단이 광고·AI 브리핑·네이버 클립이었습니다. 자사 사이트만으로는 부족하고, 네이버 블로그 운영이 필요합니다.
- **자막 페이지는 "자동 자막"이 아니라 "자막 편집·SRT/VTT"로 잡아야 합니다.** STT가 없으므로 `자막 자동 생성` 수요는 지금 받을 수 없습니다. `자막 편집 프로그램`, `srt 자막 만드는 법`, `srt 자막 수정 방법`은 사실대로 쓸 수 있습니다.
- **쇼츠 페이지는 "가로 영상 세로로 변환"을 노립니다.** 구글 자동완성에 `가로 영상 세로로 변환`, `가로 영상 세로로 자르기`가 많습니다. 다만 블러 배경과 얼굴 추적이 없으니 "포커스를 직접 지정해 자르기 / 단색 여백"으로 정직하게 씁니다.
- 첫 3개 페이지는 코디네이터 안과 같게 **/ai-video-editor, /mcp-video-editing, /shorts-editor** (+ /en/ 짝)를 권합니다. 조사 결과 순위 기대치는 MCP > 쇼츠 > AI 영상 편집 순입니다.

## 검색 수요와 SERP 경쟁

난이도: 상 = 새 도메인 1년 내 1페이지 거의 불가, 중 = 롱테일 변형으로 가능, 하 = 좋은 문서 하나로 3~6개월 내 가능 (모두 추정).
수요 추정 기준: 네이버 검색광고 기준 `다빈치리졸브` 월 10,390회라는 제3자 수치([keyzard](https://keyzard.cc/realtimekeyword/ekqlsclflwhfqm))를 기준점으로, 자동완성 깊이(변형 수)와 광고 집행 여부를 비교했습니다.

### 1. 범용 편집 (한국어)

| 쿼리 | 의도 | 주로 노출 | 페이지 유형 | 수요(추정) | 난이도 |
| --- | --- | --- | --- | --- | --- |
| 영상 편집 / 영상편집 | 혼합(배우기·알바·직업) | 네이버 블로그, 학원·구인 | 블로그, 교육 | 매우 큼. 자동완성이 `알바`, `직업`, `책`으로 갈라짐 | 상 |
| 영상 편집 프로그램 (추천/무료/순위) | 비교·다운로드 | Movavi·Filmora 한국어 리스티클, CapCut 리소스, 브런치, 네이버 블로그([movavi](https://www.movavi.com/kr/learning-portal/free-video-editing-software-no-watermark.html), [filmora](https://filmora.wondershare.kr/youtube-video-editing/best-video-editing-software-for-youtube.html)) | "TOP N" 리스티클 | 큼(다빈치리졸브 1만 이상으로 추정). 자동완성 10개 꽉 참 | 상 |
| 무료 영상 편집 (어플/프로그램 pc) | 다운로드 | CapCut, 다빈치 리졸브 소개글, 브런치([brunch](https://brunch.co.kr/@ssoxxl/475)) | 리스티클 | 큼 | 상. 서비스가 무료가 아니므로 타깃 제외 |
| 유튜브 편집 (프로그램/ai/배우기) | 도구·학습 | CapCut, Movavi, 네이버 블로그·학원 | 리스티클, 강의 | 중~큼. `유튜브 편집 ai` 자동완성 존재 | 상 |
| 컷편집 (프로그램/하는 법) | 학습·도구 | Filmora 무음 구간 가이드, tilnote auto-editor 글([filmora](https://filmora.wondershare.kr/audio-editing/auto-silence-detection.html), [tilnote](https://tilnote.io/pages/6677dcac109d6fe71cf46f30)) | how-to | 중. 상당수가 `급여`·`알바` 등 직업 의도 | 중 |

### 2. AI 편집 (한국어)

| 쿼리 | 의도 | 주로 노출 | 페이지 유형 | 수요(추정) | 난이도 |
| --- | --- | --- | --- | --- | --- |
| AI 영상 편집 (프로그램/사이트/툴/추천) | 비교 | Movavi, Filmora, PixVerse, Manus, Flick, Nemovideo 한국어 "2026 최고의 AI 영상 편집" 글([movavi](https://www.movavi.com/kr/learning-portal/ai-video-editing-software.html), [pixverse](https://pixverse.ai/ko/blog/best-ai-video-editors)). 네이버는 광고+AI 브리핑+블로그 | 리스티클 | 중~큼. 구글 자동완성 10개, 네이버는 띄어쓴 형태 자동완성 없음 → 네이버 수요는 `ai 영상툴` 쪽으로 분산 | 상 |
| ai 영상툴 (무료/추천/가격 비교) | 비교 | 네이버 블로그, 교육 | 블로그 | 중. 생성 도구 의도가 큼 | 상 |
| 대화로 영상 편집 / 채팅 영상 편집 | 도구 | Kapwing AI 어시스턴트 한국어판, Perfect Corp([kapwing](https://www.kapwing.com/ko/ai/video-assistant)) | 툴 랜딩 | 작음(자동완성 없음) | 하~중 |
| AI PD | 혼동 | `ai pdf`, `AIPD 자격증` | - | 의미 있는 수요 없음 | 해당 없음 |

### 3. 쇼츠·릴스·세로 (한국어)

| 쿼리 | 의도 | 주로 노출 | 페이지 유형 | 수요(추정) | 난이도 |
| --- | --- | --- | --- | --- | --- |
| 쇼츠 편집 프로그램 (추천) / 쇼츠 편집 어플 | 비교 | Filmora, HitPaw Edimakor, Clipchamp, Movavi 한국어 글, kmong, alphacut.video, 네이버 블로그([filmora](https://filmora.wondershare.kr/youtube/youtube-shorts-editing-program.html), [edimakor](https://edimakor.hitpaw.kr/ai-video-tools/best-youtube-shorts-editing-apps.html)) | 리스티클 | 중~큼. `단가`, `외주`, `구인` 변형 다수 = 편집자 시장도 큼 | 상 |
| 쇼츠 만들기 (ai/비율/무료) | 학습 | CapCut, Clipchamp 가이드([clipchamp](https://clipchamp.com/ko/blog/how-to-make-youtube-shorts/)) | how-to | 중~큼 | 중~상 |
| 릴스 편집 (어플/방법/프로그램/ai) | 학습·도구 | CapCut·Dreamina 가이드, Filmora([capcut](https://www.capcut.com/ko-kr/resource/instagram-reels-beginner-guide)) | how-to | 중. 네이버 자동완성 10개 | 중 |
| 가로 영상 세로로 변환 / 자르기 / 만들기 | 작업 | miniwebtool 한국어 변환기, CapCut, Vizard, vidio([miniwebtool](https://miniwebtool.com/ko/%EA%B0%80%EB%A1%9C-%EC%98%81%EC%83%81-%EC%84%B8%EB%A1%9C-%EB%B3%80%ED%99%98%EA%B8%B0/), [capcut](https://www.capcut.com/ko-kr/resource/how-to-make-a-horizontal-video-vertical)) | 툴 페이지, how-to | 중. 구글 자동완성 10개 | 중 |

### 4. 자막 (한국어)

| 쿼리 | 의도 | 주로 노출 | 페이지 유형 | 수요(추정) | 난이도 | 지금 쓸 수 있나 |
| --- | --- | --- | --- | --- | --- | --- |
| 자막 자동 생성 / 자동 자막 (프로그램/ai/무료) | 도구 | Vrew, CapCut, VEED, 브런치 비교글([brunch](https://brunch.co.kr/@sukistory/145), [Vrew 앱](https://apps.apple.com/kr/app/vrew-%EB%B8%8C%EB%A3%A8/id1477811799)) | 툴 랜딩, 비교 | 큼 | 상 | **불가** (STT 없음) |
| 자막 편집 (프로그램/사이트/툴) | 도구 | Kapwing SRT 에디터, VEED | 툴 랜딩 | 중 | 중 | 가능 |
| srt 자막 (만드는 법/수정 방법/파일) | 학습 | VEED·Kapwing·Laxis 변환 툴([veed](https://www.veed.io/ko-KR/tools/subtitle-converter/srt-to-vtt), [kapwing](https://www.kapwing.com/ko/subtitles/editor/srt), [laxis](https://www.laxis.com/ko/tools/srt-to-vtt/)) | 툴, how-to | 중. 네이버 자동완성 9개 | 중~하 | 가능 |
| 영상 자막 넣기 / 릴스 자막 넣기 | 학습 | CapCut, 프리미어·다빈치 가이드 | how-to | 중~큼 | 중 | 가능(직접 입력·번인) |

### 5. 영어

| 쿼리 | 의도 | 주로 노출 | 페이지 유형 | 수요(추정) | 난이도 |
| --- | --- | --- | --- | --- | --- |
| AI video editor (free/online/with prompt) | 비교·도구 | TechRadar, invideo, Pictory, Vizard, Descript, Riverside 리스티클([techradar](https://www.techradar.com/pro/best-ai-video-editors-of-year)) | 리스티클, 툴 랜딩 | 매우 큼. Exploding Topics 110K(글로벌, 신뢰도 낮음)([explodingtopics](https://explodingtopics.com/topic/ai-video-editor?period=120)) | 상 |
| auto captions (generator/free) | 도구 | CapCut, Kapwing, Adobe Express, Descript | 툴 랜딩 | 매우 큼 | 상. STT 없어서 제외 |
| shorts editor / YouTube shorts editor | 도구 | Kapwing, invideo, OpusClip, VEED, Clipchamp([kapwing](https://kapwing.com/video-editor/youtube-shorts)) | 툴 랜딩 | 큼 | 상 |
| vertical video editor | 도구 | Kapwing, CapCut, Descript 블로그([kapwing](https://www.kapwing.com/video-editor/vertical-video)) | 툴 랜딩 | 중 | 상 |
| beat sync video editor | 도구 | CapCut, Canva, Filmora, OpusClip 리스티클([opus](https://www.opus.pro/blog/best-ai-beat-sync)) | 툴, 리스티클 | 중 | 상. 자동 비트 컷 없음 → 타깃 제외 |
| MCP video editing / mcp video editing claude | 도구·설정 | OpusClip(블로그 3편 + /mcp), Tella, invideo, mcp-video(PyPI), mcpservers.org, CapCut([opus 가이드](https://www.opus.pro/blog/claude-video-editing-mcp), [mcp-video](https://pypi.org/project/mcp-video/)) | 툴 랜딩, how-to, "best MCP servers" 리스티클 | 작음~중(자동완성 9개, 성장 중) | 중~상 |
| claude video editing (skill/github/plugin) | 설정 | video-use 스킬, OpusClip, Atlas Cloud | how-to, GitHub | 작음~중 | 중 |
| video editing ai agent / chat video editor | 도구 | Async, OpusClip 리스티클, VEED·Kapwing 에이전트, ChatCut(Product Hunt)([async](https://async.com/blog/chat-based-video-editing), [opus](https://www.opus.pro/blog/best-ai-video-editing-agents)) | 툴 랜딩, 리스티클 | 작음~중 | 중~상 |
| codex video editing | 설정 | fluxnote 가이드, CapCut Codex MCP 페이지([fluxnote](https://fluxnote.io/guides/codex-video-editing)) | how-to | 작음(영어 자동완성 없음) | 하~중 |
| openrouter video generation | 개발자 | OpenRouter 문서 | 문서 | 작음~중 | 중. BYOK 페이지의 보조 쿼리 |

## 네이버 vs 구글

**점유율.** 인터넷트렌드 기준 2025년 네이버 평균 62.86%로 보도됐고([CEO스코어데일리](https://www.ceoscoredaily.com/page/view/2026012012203407918)), 2026년 상반기 64.28%라는 보도도 있습니다([디지털데일리](https://www.ddaily.co.kr/page/view/2026071214223169501)). 앱 MAU 기준으로는 구글 앱이 네이버를 앞섰다는 집계도 있어 지표마다 다릅니다. 결론: 한국어 크리에이터는 두 엔진 모두 씁니다. 개발자·AI 도구 사용자(MCP, Claude Code)는 구글 비중이 더 높다고 봅니다(추정).

**직접 확인한 네이버 SERP (2026-12-19, PC HTML 기준).**

| 쿼리 | 섹션 순서(h2) | 결과 링크 도메인 상위 |
| --- | --- | --- |
| AI 영상 편집 | 광고 → AI 브리핑 → 네이버 클립 → 브랜드 콘텐츠 → 이미지 | blog.naver.com 압도, cafe, clip |
| 쇼츠 편집 프로그램 | 광고 → AI 브리핑 → 네이버 클립 → 이미지 | blog.naver.com, movavi, kmong, alphacut.video |
| 클로드 영상 편집 | 광고 존재 | blog.naver.com, alphacut.video, motionelements |
| MCP 영상 편집 | AI 브리핑 → 네이버 클립 → 광고 | blog.naver.com, youtube, toonkit.io, bgblur, ttj.kr, tryselects |

"클로드 영상 편집", "MCP 영상 편집"에도 이미 광고주가 붙어 있습니다. 상업 가치가 있다는 신호입니다.

**AI 브리핑.** 2025년 12월 전체 쿼리의 약 20%에 적용, 2026년 말 약 40% 목표로 전해집니다([inblog 용어집](https://inblog.ai/ko/glossary/naver-ai-briefing), 2차 자료). 한 SEO 매체의 2026년 5월 분석(인용 272건)에서는 네이버 블로그 158건, 외부 웹사이트 45건이었고, 인용의 절반가량이 기존 상위 10위 밖 문서였다고 합니다(2차 자료, 원문 확인 필요). 외부 사이트도 인용될 수 있지만 블로그 대비 소수입니다.

**스마트블록·블로그.** 2025년 12월 이후 일부 블로그 스마트블록이 줄고 AI 브리핑이 늘었다는 업계 관찰이 있습니다([i-boss](https://www.i-boss.co.kr/ab-6141-69025), 비공식). C-Rank(주제 전문성, 운영 신뢰도)는 여전히 블로그 노출의 근간으로 설명됩니다([tilnote](https://tilnote.io/en/pages/683c14c93b88c1fc497c397e)).

**서치어드바이저 요구 사항.**
- 사이트 등록 → HTML 메타 태그로 소유 확인 → sitemap.xml 제출 → 요청 > 웹 페이지 수집. 등록해도 노출은 보장되지 않고 로직이 선정한 사이트만 노출됩니다([카페24 도움말](https://support.cafe24.com/hc/ko/articles/17295965039385), [inblog](https://inblog.ai/ko/docs/seo-tutorial-domain-setup/registering-with-naver-search-advisor)).
- robots.txt에서 네이버봇(Yeti)을 막지 않습니다([네이버 가이드 robots](https://searchadvisor.naver.com/guide/seo-basic-robots)).
- 서브도메인(studio.nekochat.xyz)은 별도 사이트로 등록합니다. 소유 확인 대상도 서브도메인입니다.
- 초대제라 앱 화면 대부분이 로그인 뒤에 있습니다. 랜딩 페이지는 **로그인 없이 서버에서 렌더된 HTML**(제목, 본문, 메타, OG)로 내야 네이버봇이 읽습니다. 클라이언트 렌더만 하는 SPA면 네이버 수집이 약할 수 있습니다(추정, 네이버는 JS 렌더링을 공개적으로 보장하지 않음).

**새 도메인이 현실적으로 얻을 수 있는 것.**
- 브랜드 검색("네코 스튜디오", "Neko Studio", "네코챗 스튜디오"): 등록 후 수 주 내 노출 기대. 한 사례는 8일째 상호명 노출을 보고했습니다([i-boss](https://www.i-boss.co.kr/ab-1486505-52154), 개별 사례). 현재 "studio.nekochat.xyz" 웹 검색 결과는 없습니다.
- 네이버 웹문서 영역: 롱테일(MCP, 클로드, SRT 수정법)은 가능, 범용 키워드는 블로그·광고 밑으로 밀려 클릭이 적습니다.
- 구글: 한국어 롱테일 how-to와 MCP 랜딩으로 3~6개월 내 1페이지 가능(추정). 영어 범용 키워드는 비현실적.

## 차별화 롱테일 기회

| 각도 | 한국어 SERP 상태 | 영어 SERP 상태 | 판단 |
| --- | --- | --- | --- |
| MCP 영상 편집 / 클로드 영상 편집 / codex 영상 편집 | 구글 자동완성 존재(`mcp 영상편집`, `클로드 영상편집`, `클로드 영상 편집 스킬`, `codex 영상 편집`). 상위는 cutback.video/ko([링크](https://cutback.video/ko/selects/mcp)), nemovideo 한국어판([Codex 워크플로](https://www.nemovideo.com/ko-KR/blog/codex-automated-video-editing-workflow), [Palmier Pro MCP](https://www.nemovideo.com/ko-KR/blog/palmier-pro-mcp-video-editing)), tilnote([링크](https://tilnote.io/pages/6af98989e798a84fdf823439)), gpters([링크](https://www.gpters.org/mcp-43q62kh1/post/keulrodeuro-eolgul-eobsneun-syospom-yeongsang-jadonghwahagi-mcpro-jjaneun)), 다나와 게시글, 네이버 블로그. 한국 회사가 만든 한국어 제품 랜딩은 거의 없음 | 포화 직전. OpusClip·Tella·invideo·CapCut·mcp-video | **P1. 한국어 최우선** |
| 클로드 MCP 연결 (방법) | 네이버 자동완성 존재. 일반 MCP 설정 글 다수 | 해당 없음 | P2. how-to 가이드로 MCP 랜딩에 유입 |
| OAuth 2.1 원격 MCP (설치 없이 URL 연결) | 거의 비어 있음 | OpusClip·Tella도 원격 URL 방식 | 랜딩의 차별 문구로 사용. 독립 키워드로는 수요 작음 |
| 대화로 영상 편집 / AI가 대화로 편집 | 자동완성 없음. Kapwing 한국어 페이지 정도 | Async, VEED, Kapwing, ChatCut | AI 영상 편집 랜딩의 부제·H2로. 독립 페이지 불필요 |
| AI PD | 검색어로 성립 안 함(`ai pdf` 혼동) | - | 브랜드 용어로만 사용 |
| BYOK 영상 편집 / OpenRouter 영상 생성 | 한국어 거의 없음 | "byok video generator" 자동완성 1개, mymarky·picassoia 글([picassoia](https://blog.picassoia.com/bring-your-own-api-key-video-editor-free-options-pricing-and-limits)) | P3. 수요 작지만 경쟁도 작음. Veo 3.1·Seedance 같은 모델명 쿼리와 묶으면 가치 있음 |
| 로컬 FFmpeg 렌더 | 한국어 `ffmpeg 영상 편집` 류 개발자 수요 | mcp-video, auto-editor 등 오픈소스 | 랜딩 신뢰 요소로. "무료" 표현은 금지, "출력에 API 키 불필요"로 |
| 가로 영상 세로로 변환 (포커스 지정) | 툴 페이지 소수(miniwebtool, vidio) | 큼 | P1 쇼츠 랜딩의 보조 쿼리 |
| SRT/VTT 자막 편집 | Kapwing·VEED·Laxis 툴 | 큼 | P2. 사실대로 쓸 수 있는 자막 쿼리 |
| 유튜브·틱톡·릴스로 바로 게시 (비공개·초안) | `유튜브 업로드 자동화`, `유튜브 쇼츠 자동 업로드` 구글 자동완성 존재 | 큼 | P3. "자동 공개" 오해를 피해서 "비공개/초안으로 보내기"로 |
| BPM 감지로 컷 맞추기 | `영상 bpm 측정` 소수 | beat sync 포화 | P3 가이드만. "자동 비트 컷" 표현 금지 |

## 우선순위 키워드 클러스터

**P1 — 지금 만들고 순위를 기대할 수 있는 것**
1. **MCP·클로드·Codex 영상 편집 (KO)**: `mcp 영상편집`, `클로드 영상 편집`, `클로드 영상 편집 mcp`, `codex 영상 편집`, `ai 에이전트 영상 편집`. 이유: 자동완성으로 수요 확인, 한국어 제품 페이지 공백, 실제 차별 기능.
2. **쇼츠·릴스 세로 편집 (KO)**: `가로 영상 세로로 변환`, `가로 영상 세로로 자르기`, `쇼츠 편집 프로그램`, `릴스 편집 프로그램`. 이유: 수요 큼, 롱테일(변환·자르기)은 툴 페이지 몇 개뿐. 범용 `쇼츠 편집 프로그램`은 장기 목표.
3. **AI 영상 편집 (KO, 브랜드 랜딩)**: `ai 영상 편집 사이트`, `ai 영상 편집기`, `대화로 영상 편집`. 이유: 순위는 어렵지만 사이트 대표 주제를 선언하는 페이지가 필요. 브랜드 검색과 내부 링크의 허브.

**P2 — 3개월 안에 채울 것**
4. **MCP video editing (EN)**: `mcp video editing claude`, `claude video editing mcp`, `codex video editing`. 경쟁 있음. 디렉터리 등재와 함께.
5. **자막 편집·SRT/VTT (KO)**: `자막 편집 프로그램`, `srt 자막 만드는 법`, `srt 자막 수정 방법`, `영상 자막 넣기`.
6. **클로드 MCP 연결 how-to (KO)**: `클로드 mcp 연결`, `클로드 mcp 사용법`.
7. **Vertical/shorts editor (EN)**: `vertical video editor online`, `convert horizontal video to vertical`.

**P3 — 수요 검증 후**
8. BYOK·모델별 영상 생성(`veo 3.1 영상 만들기`, `seedance 2.0`, `openrouter video generation`)
9. 게시 자동화(`유튜브 쇼츠 업로드 자동화`, `틱톡 초안 업로드`)
10. BPM·음악 맞춤 컷 가이드
11. `자막 자동 생성` — STT를 출시한 뒤에만

## 페이지 계획

메타 설명은 155자 이내 한국어, 제목은 60자 이내. "무료", 가격, 얼굴 추적, 블러 배경, 자동 자막, 자동 비트 컷, Claude·Codex 공식 지원은 어떤 페이지에도 쓰지 않습니다. 모든 페이지 CTA는 "초대 신청"(클로즈드 베타)입니다.

| # | URL | 타깃 쿼리 | 의도 | 제목 초안 | 메타 설명 초안 |
| --- | --- | --- | --- | --- | --- |
| 1 | https://studio.nekochat.xyz/ai-video-editor | AI 영상 편집, ai 영상 편집 사이트, 대화로 영상 편집 | 도구 탐색 | AI 영상 편집 - 대화로 다듬는 AI PD · Neko Studio | AI PD에게 말로 제목·자막·크롭을 고치고, 한 줄 아이디어로 씬·샷 계획을 받으세요. 컷 타임라인, SRT/VTT 자막, 세로 출력까지 한 곳에서. 지금은 초대제 베타입니다. |
| 2 | https://studio.nekochat.xyz/mcp-video-editing | MCP 영상 편집, 클로드 영상 편집, codex 영상 편집 | 도구·설정 | MCP 영상 편집 - Claude·Codex로 타임라인 다루기 | Claude·Codex 같은 MCP 클라이언트를 OAuth로 연결해 프로젝트와 타임라인을 읽고 제목·자막·포커스를 고치세요. 설치 없이 원격 URL로 연결합니다. |
| 3 | https://studio.nekochat.xyz/shorts-editor | 가로 영상 세로로 변환, 쇼츠 편집 프로그램, 릴스 편집 | 작업·도구 | 쇼츠·릴스 세로 편집 - 가로 영상을 9:16으로 · Neko Studio | 가로 영상을 9:16 세로로 바꾸고 포커스를 직접 지정해 자르세요. 자막을 넣어 MP4로 출력하고 YouTube 비공개, TikTok 초안, Instagram 릴스로 보냅니다. |
| 4 | https://studio.nekochat.xyz/en/ai-video-editor | chat video editor, AI video editing agent | 도구 탐색 | AI Video Editor You Direct by Chat - Neko Studio | (EN) Tell the AI PD to fix titles, captions and crop focus. Get scene and shot plans from one line, then cut on a timeline. Invite-only beta. |
| 5 | https://studio.nekochat.xyz/en/mcp-video-editing | mcp video editing claude, codex video editing | 설정 | MCP Video Editing for Claude, Codex and Other Agents | (EN) Connect any MCP client with remote HTTP and OAuth 2.1. Agents can list projects, read the timeline and edit titles, captions and focus. |
| 6 | https://studio.nekochat.xyz/en/shorts-editor | vertical video editor, convert horizontal video to vertical | 작업 | Vertical Video Editor for Shorts and Reels - Neko Studio | (EN) Turn horizontal footage into 9:16, set the crop focus yourself, add captions and send to YouTube (private), TikTok drafts or Instagram Reels. |
| 7 | https://studio.nekochat.xyz/subtitle-editor | 자막 편집 프로그램, srt 자막 수정 방법, 영상 자막 넣기 | 도구·학습 | 자막 편집기 - SRT·VTT 자막 넣고 영상에 입히기 | 한국어·영어 자막을 직접 입력하거나 SRT/VTT로 가져와 고치고, 스타일 4종 중 하나로 영상에 입혀 MP4로 출력하세요. 자막 파일 내보내기도 됩니다. |
| 8 | https://studio.nekochat.xyz/guides/claude-mcp-video-editing | 클로드 mcp 연결, 클로드 영상 편집 방법 | 학습 | 클로드 MCP 연결로 영상 편집하는 법 (단계별 가이드) | Claude 같은 MCP 클라이언트에 Neko Studio를 원격 MCP로 추가하고 OAuth로 로그인한 뒤, 대화로 자막과 포커스를 고치는 과정을 화면과 함께 설명합니다. |
| 9 (보류: 온라인 서비스에서 영상 생성이 연결된 뒤에만) | https://studio.nekochat.xyz/byok-video-generation | veo 3.1 영상 만들기, openrouter 영상 생성, byok 영상 | 도구 | 내 API 키로 AI 영상 생성 - Veo·Seedance·Hailuo·Wan | OpenRouter 등 내 API 키를 연결해 Veo 3.1, Seedance 2.0 Fast, Hailuo, Wan으로 영상을 만들고 바로 타임라인에서 편집하세요. 모델 비용은 제공사에 직접 냅니다. |
| 10 | https://studio.nekochat.xyz/publish-shorts | 유튜브 쇼츠 업로드 자동화, 틱톡 초안 업로드 | 도구 | 쇼츠를 YouTube·TikTok·릴스로 바로 보내기 · Neko Studio | 편집한 세로 영상을 YouTube 비공개, TikTok 인박스 초안, Instagram 릴스로 바로 보내세요. 공개 전 마지막 확인은 각 앱에서 직접 합니다. |

글자 수는 작성 시 다시 재세요(제목은 브랜드 접미사 포함 60자 이내, 넘으면 접미사를 뺍니다).

### 먼저 만들 3개

1. **/mcp-video-editing (+ /en/)** — 순위 기대치가 가장 높습니다. 한국어 수요가 자동완성으로 확인되는데 한국어 제품 페이지가 비어 있고, 경쟁사(OpusClip 등)는 한국어 페이지가 없습니다. 지원 도구 목록, 연결 URL, OAuth 흐름 스크린샷, 실제 대화 예시를 넣고, "Claude·Codex 같은 MCP 클라이언트"로 표기합니다.
2. **/shorts-editor (+ /en/)** — 수요가 가장 큽니다. 범용 쿼리보다 "가로 영상 세로로 변환/자르기" 롱테일에서 먼저 순위를 노립니다. 포커스 지정 크롭과 단색 여백을 비교 이미지로 보여 주고, 게시 대상 3곳을 설명합니다.
3. **/ai-video-editor (+ /en/)** — 순위보다 브랜드 허브 역할입니다. AI PD와 AI 감독의 역할 구분, 컷 타임라인, 자막, 세로 출력, MCP·BYOK로 가는 내부 링크를 둡니다. 네이버 서치어드바이저·구글 검색 결과에서 사이트 대표 페이지로 잡히게 합니다.

코디네이터가 정한 3개와 같습니다. 조사로 바꿀 점은 순서(가장 먼저 순위가 나올 곳은 MCP)와, 쇼츠 페이지의 1차 타깃을 `가로 영상 세로로 변환`으로 잡는 것입니다.

### 페이지 공통 요건

- 서버 렌더 HTML, 고유 `<title>`, 메타 설명, `<h1>` 1개, canonical, `hreflang="ko"`/`"en"` 짝(/ai-video-editor ↔ /en/ai-video-editor).
- `SoftwareApplication` 구조화 데이터(가격 필드 없이), FAQ 블록(질문은 실제 자동완성 문장으로: "클로드로 영상 편집할 수 있나요?", "자막 자동 생성이 되나요?" → 사실대로 "현재는 직접 입력·SRT/VTT 가져오기").
- 실제 제품 스크린샷과 짧은 화면 녹화. 리스티클 경쟁 페이지는 대부분 스크린샷이 부족합니다.
- sitemap.xml, robots.txt, OG 이미지. 로그인 뒤 앱 경로는 noindex.

## 콘텐츠 로드맵 (3개월)

**1개월 차 — 기반**
- 주 1: 서치어드바이저·Search Console 등록, sitemap, 브랜드 페이지 정리.
- 주 1~2: /mcp-video-editing, /en/mcp-video-editing 공개.
- 주 2~3: /shorts-editor, /en/shorts-editor 공개.
- 주 3~4: /ai-video-editor, /en/ai-video-editor 공개.
- 가이드: "클로드 MCP 연결로 영상 편집하는 법"(/guides/claude-mcp-video-editing).
- 네이버 블로그 개설, 같은 주제를 블로그 문체로 재작성해 2편(복붙 금지).

**2개월 차 — 롱테일 확장**
- /subtitle-editor 공개.
- 가이드: "가로 영상 세로로 변환하는 법 (포커스 지정, 단색 여백)", "SRT 자막 만드는 법과 수정 방법", "SRT vs VTT 차이", "Codex 같은 MCP 클라이언트로 영상 편집 흐름 만들기".
- 영어 가이드 1편: "How to connect a remote MCP video editor with OAuth".
- 네이버 블로그 주 1~2편.

**3개월 차 — 차별 기능과 측정**
- /publish-shorts 공개. /byok-video-generation은 온라인 서비스에 영상 생성이 연결된 뒤에만 공개.
- 가이드: "한 줄 아이디어로 씬·샷 계획 만들기(AI 감독)", "음악 BPM에 맞춰 컷 맞추는 법", "OpenRouter 키로 Veo 3.1 영상 만들기"(영상 생성 연결 후).
- 비교 글 1편: "MCP로 영상 편집하는 도구 비교(한국어)" — 경쟁사를 공정하게 다루고 자사 한계도 적습니다.
- Search Console·서치어드바이저 쿼리 데이터로 다음 분기 키워드 재선정. `자막 자동 생성`은 STT 출시 여부에 따라 결정.

## 오너가 해야 할 오프페이지 작업

1. **Google Search Console**: studio.nekochat.xyz를 URL 접두어 속성(또는 nekochat.xyz 도메인 속성)으로 등록, sitemap 제출, 3개 랜딩 URL 색인 요청.
2. **네이버 서치어드바이저**: 서브도메인 등록, HTML 태그 소유 확인, sitemap·RSS 제출, 웹 페이지 수집 요청, `site:studio.nekochat.xyz`로 반영 확인.
3. **Bing Webmaster Tools**: Search Console에서 가져오기. ChatGPT 검색 등 Bing 기반 노출용.
4. **네이버 블로그**: 회사 공식 블로그를 만들고 한 주제(AI 영상 편집·MCP)로 꾸준히 발행. 각 글에서 랜딩으로 링크. 네이버 AI 브리핑은 블로그 인용이 압도적이라 이 채널이 사실상 필수입니다.
5. **YouTube 채널 연결**: "클로드로 영상 편집" 화면 녹화 데모, 쇼츠 세로 변환 데모를 올리고 랜딩에 임베드. 네이버 SERP에서 youtube.com과 네이버 클립이 "MCP 영상 편집"에 노출됩니다. 네이버 클립(숏폼)도 같은 영상을 올립니다.
6. **MCP 디렉터리 등재**: [mcpservers.org/submit](https://mcpservers.org/submit)(wong2/awesome-mcp-servers는 PR 대신 이 폼 사용), [punkpeye/awesome-mcp-servers](https://github.com/punkpeye/awesome-mcp-servers) PR, [best-of-mcp-servers](https://github.com/tolkonepiu/best-of-mcp-servers) 이슈/PR, Glama, LobeHub MCP, Smithery 등. 경쟁 MCP 서버들이 mcpservers.org 한국어 페이지로도 노출되고 있습니다([예시](https://mcpservers.org/ko/servers/burningion/video-editing-mcp)).
7. **Product Hunt 출시**: 초대제 해제 또는 대기자 공개 시점에 맞춰. 같은 범주에서 ChatCut, OpenChatCut이 출시했습니다([ChatCut](https://www.producthunt.com/posts/chatcut-2), [OpenChatCut](https://www.producthunt.com/posts/openchatcut)).
8. **한국 커뮤니티**: GPTers(AI 도구 커뮤니티, 이미 "클로드 영상 편집" 글이 노출됨), 디스콰이엇, 요즘IT 기고, 다나와 AI 게시판. 광고 글이 아니라 사용 사례로.
9. **영어 커뮤니티**: Indie Hackers, Hacker News "Show HN", r/ClaudeAI·r/LocalLLaMA 성격의 커뮤니티에 MCP 연결 데모. 홍보 규칙을 지킵니다.
10. **링크 정리**: nekochat.xyz 메인과 네코챗 서비스에서 studio로 링크. 회사 정보 페이지(NekoChat Co., Ltd.)와 연락처를 노출해 신뢰 신호를 둡니다.
11. **측정**: 네이버 검색광고 키워드도구로 이 문서의 추정 수요를 실측하고, P1 키워드의 순위를 매달 기록합니다. "클로드 영상 편집", "MCP 영상 편집"은 네이버 파워링크 광고가 이미 붙어 있어 소액 광고로 전환율을 먼저 시험할 수 있습니다.

## 출처 목록

조사 방법(직접 조회)
- 네이버 자동완성 `ac.search.naver.com`, 구글 자동완성 `suggestqueries.google.com` (2026-12-19 조회)
- 네이버 통합검색 HTML 섹션·도메인 집계: "AI 영상 편집", "쇼츠 편집 프로그램", "클로드 영상 편집", "MCP 영상 편집" (2026-12-19)

검색 점유율·네이버
- https://www.ceoscoredaily.com/page/view/2026012012203407918
- https://www.ddaily.co.kr/page/view/2026071214223169501
- https://m.etnews.com/20260309000315
- https://inblog.ai/ko/glossary/naver-ai-briefing
- https://inblog.ai/ko/glossary/naver-smart-block
- https://www.i-boss.co.kr/ab-6141-69025
- https://www.i-boss.co.kr/ab-1486505-52154
- https://tilnote.io/en/pages/683c14c93b88c1fc497c397e
- https://support.cafe24.com/hc/ko/articles/17295965039385
- https://inblog.ai/ko/docs/seo-tutorial-domain-setup/registering-with-naver-search-advisor
- https://searchadvisor.naver.com/guide/seo-basic-robots
- https://www.newsis.com/view/NISX20260507_0003620731

한국어 경쟁 페이지
- https://www.movavi.com/kr/learning-portal/ai-video-editing-software.html
- https://www.movavi.com/kr/learning-portal/free-video-editing-software-no-watermark.html
- https://pixverse.ai/ko/blog/best-ai-video-editors
- https://filmora.wondershare.kr/youtube/youtube-shorts-editing-program.html
- https://filmora.wondershare.kr/youtube-video-editing/best-video-editing-software-for-youtube.html
- https://filmora.wondershare.kr/audio-editing/auto-silence-detection.html
- https://edimakor.hitpaw.kr/ai-video-tools/best-youtube-shorts-editing-apps.html
- https://clipchamp.com/ko/blog/how-to-make-youtube-shorts/
- https://www.capcut.com/ko-kr/resource/instagram-reels-beginner-guide
- https://www.capcut.com/ko-kr/resource/how-to-make-a-horizontal-video-vertical
- https://miniwebtool.com/ko/%EA%B0%80%EB%A1%9C-%EC%98%81%EC%83%81-%EC%84%B8%EB%A1%9C-%EB%B3%80%ED%99%98%EA%B8%B0/
- https://brunch.co.kr/@sukistory/145
- https://brunch.co.kr/@ssoxxl/475
- https://apps.apple.com/kr/app/vrew-%EB%B8%8C%EB%A3%A8/id1477811799
- https://www.kapwing.com/ko/ai/video-assistant
- https://www.kapwing.com/ko/subtitles/editor/srt
- https://www.veed.io/ko-KR/tools/subtitle-converter/srt-to-vtt
- https://www.laxis.com/ko/tools/srt-to-vtt/
- https://tilnote.io/pages/6677dcac109d6fe71cf46f30
- https://keyzard.cc/realtimekeyword/ekqlsclflwhfqm

MCP·클로드·Codex
- https://cutback.video/ko/selects/mcp
- https://www.nemovideo.com/ko-KR/blog/codex-automated-video-editing-workflow
- https://www.nemovideo.com/ko-KR/blog/palmier-pro-mcp-video-editing
- https://tilnote.io/pages/6af98989e798a84fdf823439
- https://www.gpters.org/mcp-43q62kh1/post/keulrodeuro-eolgul-eobsneun-syospom-yeongsang-jadonghwahagi-mcpro-jjaneun
- https://claudekit.io/ko/tools/video-use/
- https://www.opus.pro/mcp
- https://www.opus.pro/blog/claude-video-editing-mcp
- https://www.opus.pro/blog/best-mcp-servers-for-video
- https://www.opus.pro/blog/best-ai-video-editing-agents
- https://www.tella.com/blog/best-mcp-servers-for-video-editing
- https://www.tella.com/edit-with-ai/edit-video-with-mcp
- https://invideo.io/mcp/
- https://www.capcut.com/features/codex-mcp-video-editing
- https://pypi.org/project/mcp-video/
- https://fluxnote.io/guides/codex-video-editing
- https://glama.ai/mcp/servers/euvhg5kn3p
- https://mcpservers.org/ko/servers/burningion/video-editing-mcp
- https://mcpservers.org/submit
- https://github.com/punkpeye/awesome-mcp-servers
- https://github.com/wong2/awesome-mcp-servers
- https://github.com/tolkonepiu/best-of-mcp-servers
- https://www.producthunt.com/posts/chatcut-2
- https://www.producthunt.com/posts/openchatcut
- https://www.indiehackers.com/post/i-built-an-open-source-video-editor-where-the-ai-actually-drives-the-timeline-d8d99de1c6

영어 SERP
- https://www.techradar.com/pro/best-ai-video-editors-of-year
- https://explodingtopics.com/topic/ai-video-editor?period=120
- https://kapwing.com/video-editor/youtube-shorts
- https://www.kapwing.com/video-editor/vertical-video
- https://www.capcut.com/tools/auto-caption-generator
- https://www.opus.pro/blog/best-ai-beat-sync
- https://async.com/blog/chat-based-video-editing
- https://openrouter.ai/docs/guides/overview/byok
- https://blog.picassoia.com/bring-your-own-api-key-video-editor-free-options-pricing-and-limits

## 구현 현황 (2026-12-19)

- 만든 페이지: `/ai-video-editor`, `/shorts-editor`, `/mcp-video-editing`와 각 `/en/` 페이지. 파일은 `web/public/site/`, 목록과 sitemap·robots는 `web/site-pages.mjs`.
- 가이드: `/guides`(허브), `/guides/claude-video-editing`(P2 `클로드 mcp 연결`, 페이지 계획 8번), `/guides/codex-cursor-video-editing`(P1 `codex 영상 편집`), `/guides/ai-subtitle-editing`(P2 자막 편집·`srt 자막 수정 방법`), `/guides/horizontal-to-vertical-video`(P1 `가로 영상 세로로 변환`)와 각 `/en/` 짝. 대상 도메인은 이제 `https://nekostudio.app`입니다.
- `/llms.txt`, `/llms-full.txt`, IndexNow 키 파일(`NEKO_INDEXNOW_KEY`)과 `web/scripts/indexnow.mjs`.
- 오너 작업은 [CHECKLIST.ko.md](CHECKLIST.ko.md)를 보세요.
