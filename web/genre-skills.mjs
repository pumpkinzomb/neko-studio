// Judgements that hold for one kind of video and mislead in another. Each is an optional skill
// (genre-<id>): an agent picks none, one or several by purpose, and a creator can switch one off
// or add guidance. The words only suggest a starting choice; production_modes or ids replace it.
const genre=(name,match,skills,plan,check)=>({name,match,skills:skills.split(' '),plan,check});
export const genres={
 montage:genre('뮤직비디오 · 음악 몽타주',/뮤직\s*비디오|매시업|음악.{0,16}(맞|매치|몽타주|편집)|영화.{0,12}(음악|노래|가사)|music video|mashup|music montage|\bmv\b/iu,
  'sound cuts camera typography','Map song sections and lyric turns to changes of image or emotion; vary cut density.',
  'Check actual transients, lyric meaning and sustained shots. Do not cut on every beat.'),
 film:genre('영화 · 단편',/생성형.{0,12}(영상|영화|단편)|ai\s*(영화|단편|film)|generative film|text.to.video|(?:단편|장편|독립)\s*영화|short film|narrative film/iu,
  'camera layout cuts sound','Build a shot bible: cast, wardrobe, props, lens, screen direction and light. Let behaviour carry what a character hides. Plan missing shots separately from available footage.',
  'Compare adjacent frames for identity, gaze, movement and lighting drift. Never claim ungenerated assets exist.'),
 commercial:genre('광고 · 브랜드',/광고|브랜드\s*필름|제품\s*홍보|commercial|product promo|\bad\b/iu,
  'layout typography camera sound','Set audience, brand promise and proof. Plan the product reveal and intended action.',
  'Check product legibility, supported claims and whether the closing action fits the brief.'),
 streamer:genre('스트리머 · 게임 방송',/스트리머|생방송|게임\s*방송|게임\s*실황|방송\s*(?:편집|하이라이트)|풀방송|게임\s*스트리밍|streamer|livestream|트위치|치지직/iu,
  'reaction dialogue cuts typography','Lead with the performer, not a game recap. Search outside the current edit for a funny line, a contradiction, a delayed callback or a change in behaviour. Keep the shortest context that makes it land.',
  'What is funny without explanatory captions? Name the setup, turn and reaction with timecodes. Explain a rule change only if needed to get the joke. Distinguish chat from speech.'),
 entertainment:genre('예능 · 토크',/예능|토크쇼|버라이어티|variety show|talk show/iu,
  'dialogue reaction typography cuts','Map relationships and setups to callbacks. Let the listener or a pause carry the joke.',
  'Check speaker attribution, comic timing and whether captions spoil the reply.'),
 documentary:genre('다큐멘터리 · 해설',/다큐|해설\s*영상|documentary|explainer/iu,
  'analysis layout dialogue sound','Tie each claim to evidence and one visual focus. Separate archive, inference and reconstruction.',
  'Check sourcing, chronology, map labels and whether narration outruns the image.'),
 short:genre('쇼츠 · 릴스',/쇼츠|릴스|틱톡|\bshorts\b|\breels?\b|tiktok/iu,
  'layout typography cuts','Make the first image readable on mobile. Choose a payoff that works without prior context.',
  'Check the actual delivery crop and UI safe areas. Do not force a loop or a fixed runtime.'),
 education:genre('교육 · 튜토리얼',/교육\s*(?:용|영상|콘텐츠|자료)|강의|튜토리얼|학습\s*영상|tutorial|how-to|e-?learning|educational/iu,
  'layout typography sound cuts','Name what the viewer can do afterwards. One idea per beat: show it, let them predict or try it, then confirm. Reveal on-screen parts as they are needed.',
  'Could someone repeat the step from the picture alone? Check order, legibility while the hand or cursor moves, and pauses long enough to follow. No invented facts.'),
 vlog:genre('브이로그',/브이로그|일상\s*(?:영상|기록)|여행\s*영상|\bvlog\b/iu,
  'cuts sound reaction camera','Find the small want or change that ties the day together. Keep place, ambience and unposed moments; let time jumps be felt rather than explained.',
  'Does each scene add a person, a place or a change? Check that a mood is not pasted on by music, and that people in the background may be shown.'),
 animation:genre('애니메이션',/애니메이션|애니(?!멀|메이션)|\banime\b|\banimat(?:ion|ed)\b/iu,
  'camera layout sound cuts','Design silhouettes, key poses, anticipation and holds first. Fix the model sheet, line, palette and how the world moves. Style rules beat photographic realism.',
  'Check the acting at pose level, arcs, spacing, contact and drift from the model sheet. A still that looks finished is not a moving shot.'),
 tension:genre('공포 · 긴장',/공포|호러|긴장감|스릴러|서스펜스|\bhorror\b|\bsuspense\b|\bthriller\b|\bcreepy\b|\bscary\b/iu,
  'sound cuts reaction camera','Say what the viewer is afraid of before it can happen, and keep that setup even when it is slow. Let quiet grow: hold the look, the breath and the empty corridor longer than feels safe, and keep long stretches without speech (mark them with timeline_edit silence). Cut late into a scare, not on it; leave the first second of the reaction whole. A joke or a laugh works as relief after a peak, not during the build.',
  'Where does the dread start, peak and let go? Play the thirty seconds before each scare at 1×: a shortened pause, a caption that names the danger or music that arrives early gives it away. Vary the peaks; the same scare twice is a pattern. Check that quiet game sound was not cut or levelled away.'),
 wordless:genre('무대사 · 비언어',/무대사|대사\s*(?:가\s*)?없|말\s*없이|무언극|비언어|dialogue-free|no dialogue|wordless|without (?:words|dialogue)|silent film/iu,
  'camera sound layout cuts','Give every turn a visible or audible cause: a look, an object, a distance, a change of light, a sound that stops. Let the viewer infer; plant objects before they matter.',
  'Watch once without sound and once without picture. Name the beat where the story is lost. Do not repair it with captions before trying action, framing or sound.')
};
export const genreIds=Object.keys(genres);
/** The one genre a video is filed under when reactions are compared. Tension is how a video feels, so it is a tone there. */
export const mainGenre=list=>(list??[]).find(g=>g!=='tension')??'';
const TONES={
 tension:genres.tension.match,
 comedy:/코미디|코믹|개그|웃긴|웃기|웃음|유머|\bcomed(?:y|ic)\b|\bfunny\b|\bhumou?r(?:ous)?\b|\bhilarious\b/iu,
 emotion:/감동|감성|뭉클|눈물|슬픈|슬프|애틋|잔잔|\bemotional\b|\bheartfelt\b|\btouching\b|\bmoving story\b|\bsad\b/iu,
 action:/(?<!리)액션|격투|추격|박진감|\baction[- ]packed\b|\baction (?:scene|sequence|film|movie|video|montage)s?\b|\bfight scenes?\b/iu,
 information:/정보\s*(?:전달|영상|위주)|설명\s*(?:영상|위주)|해설|리뷰\s*영상|튜토리얼|강의|\binformative\b|\btutorial\b|\bexplainer\b|\bhow-to\b/iu
};
/**
 * How the video is meant to feel, from the genres of the job and the words of the request, or '' when they name
 * none or several. It only orders what happened before; nothing is left out because of it.
 */
export function toneOf(list,text=''){
 if(list?.includes('tension'))return 'tension';
 const found=Object.keys(TONES).filter(k=>TONES[k].test(String(text??'')));
 return found.length===1?found[0]:'';
}
export const genreKey=id=>'genre-'+id;
/** genre-* ids chosen by an agent, as modes. */
export const genresIn=(ids=[])=>ids.filter(k=>k.startsWith('genre-')).map(k=>k.slice(6)).filter(k=>Object.hasOwn(genres,k));
export const genreSkills=Object.fromEntries(genreIds.map(id=>[genreKey(id),{name:genres[id].name,role:'pd',triggers:'',version:1,
 when:'Optional. Only when this kind of video is meant; combine freely',steps:genres[id].plan,check:genres[id].check,tools:'media_evidence design_save skills_resolve'}]));
