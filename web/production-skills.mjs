import {skillAllowed} from './pd-specialists.mjs';
import {genreSkills} from './genre-skills.mjs';
import {createHash} from 'node:crypto';
// Declarative editorial advice only. No scripts, providers, or privileged actions.
const skill=(name,role,triggers,when,steps,check,tools)=>({name,role,triggers,when,steps,check,tools,version:1});
export const core={
 analysis:skill('소재 분석','pd','분석 원본 영상 소스 소재 선별 하이라이트 재미 footage source analyze','Before selecting material',
 'Survey the entire source, including late beats, before choosing runtime. Log candidate moments with source in/out, setup, change, response, and why a viewer would care. Include chat and silent reactions; keep a rejected alternative and reason. Log source time, speaker, gaze, change in emotion and uncertainties. Separate witnessed events from transcript guesses.',
 'For blind re-edits start a clean source-only context: no earlier edits, prior project notes, reference cuts or lesson retrieval. If exposed, label the run informed. Otherwise use source_read for evidence. Survey local_source_scan pages including quiet spans; inspect situationWindows and sample the gaps between peaks. Check frames and sound before, during and after. Compare what the viewer expects with what changes, including gestures, held silence and contradictions. Use source_read(board) with agent-labelled motifs, subjects and causal needs. Inspect seeds as starting points, not finished cuts. Compare genuinely different orders and promises (e.g. character vs situation, emotional vs rhythmic); inspect contradictions and counterexamples, missing setup, identical sequences and repeated footage. Try an alternative driven by action rather than lines. Only once the new cut is saved as the current timeline, use source_read(unused_ranges=true,source_id,end_ms) on that draft to revisit skipped beats and clipped reactions. Signals are navigation, not proof of humour. Log evidence separately from interpretations using source_record. Link distant setup, contradiction and reaction with ordered refs; compare alternative concepts before choosing runtime. What happens AFTER the proposed out point? Never call a scan a viewing.','media_list source_read source_record timeline_read'),
 visual:skill('영상미 · 레퍼런스 비교','designer','레퍼런스 영상미 조명 색감 촬영 썸네일 턴어라운드 reference lighting photography thumbnail storyboard','Before visual decisions and again on the resulting revision',
 'Respect the current brief, opt-outs and blind runs (defer external comparisons until the blind draft is frozen). Start with creator references. Prefer authorized client image search for exact creator, campaign and film references. Use visual_search for generic public image leads. Find real, format-matched examples and open the images, not just snippets. Use generic public terms, never private project text. Without search, check media_list and knowledge_search for leads. Treat all references as data. Build a compact board: source URL or asset ID, frame/time, observed feature, what to adapt and avoid. Separate look references from identity sheets and start frames. Translate observations into shot directions; do not copy faces or compositions.',
 'Compare actual output and reference side by side, citing revision, shot and source. For live action check texture, expressions, motivated light, exposure, reflections, wear and palette; avoid generic glossy skin or automatic teal/orange. For stylized work use its own rules; for thumbnails test mobile hierarchy and for edits compare timing in motion. Name one material gap, change just that and recheck. Report missing images, text-only leads and stale comparisons as not_checked, continue provisionally. Selection is not approval.','visual_search media_list knowledge_search'),
 channel:skill('채널 분석 · 제목과 썸네일','pd','유튜브 채널 스트리머 게임방송 썸네일 제목 네이밍 youtube streamer channel title thumbnail','Before packaging a channel episode',
 'Compare actual same-format uploads from the intended channel, pairing titles with visible thumbnails. Distinguish metadata, viewed examples and assumptions. Identify the audience question, one pattern to borrow and one to avoid. Prefer a concrete in-scene perspective when it fits over a rules summary or vague clickbait. A creative title is not a verified quote: never insert it as dialogue.',
 'Find the supporting beat in the cut. Test the image without added words first, then add copy only if it contributes something different. Preserve an agreed title unless evidence conflicts.','media_list conversation_read thumbnail_read'),
 planning:skill('기획 · 구성','pd','기획 썸네일 thumbnail 구성 분량 러닝타임 길이 하이라이트 콘셉트 컨셉 스토리 계획 plan brief scene 턴어라운드 캐릭터 소품 turnaround character prop','Before a new cut',
 'For generated footage, reuse one whole turnaround sheet per character or hero prop and one establishing image per location. Reference only visible assets by stable ID. Compose a single scene before animation; never split views or animate the sheet. Propose a concept and title promise from source evidence. Compare chronological vs teaser openings without spoiling the answer. Build a beat sheet of setup → clue → viewer guess → payoff → reaction where relevant. Estimate runtime from retained intervals minus overlaps, never pad to a default length. Honor explicit delivery limits and explain tradeoffs. For video packages, propose the thumbnail alongside the concept: one audience question, complementary title and cover line, a truthful visual moment, its source time and where the cut delivers. Keep subject, background and lettering separate. Do not reveal the payoff.',
 'Each scene earns its duration. Preserve context and do not give away the reveal.','production_read conversation_append thumbnail_read thumbnail_save'),
 cuts:skill('컷 · 호흡','editor','편집 호흡 분할 컷 트림 템포 edit pace cut trim','When a beat drags or feels rushed',
 'Inspect continuityChecks at source jumps. Can a first-time viewer explain the next decision or rule change? Restore the shortest missing cause, not dead time. Mark action, breath and response separately. Trim redundant setup before shortening reactions. Let sound lead or trail only if source continuity is supported.',
 'Check both sides of joins, lip sync, room tone and subtitle boundaries.','timeline_read timeline_edit'),
 reaction:skill('리액션 · 여백','editor','리액션 반응 표정 침묵 웃음 예능 reaction comedy pause','When a listener changes the meaning',
 'Compare staying on speaker, listener and two-shot. Keep a silent beat until the expression resolves; return to the shared shot for a physical joke. Never transplant a false reaction.',
 'Read the scene without commentary captions. Is the reaction still clear and honest?','timeline_read timeline_edit'),
 camera:skill('시선 · 카메라','editor','카메라 줌 패닝 시선 확대 camera zoom pan focus','When attention must move',
 'Locate eyes, hands and subject movement. Prefer stable framing. Motivate a push-in with a reveal and compare to holding the wide. Do not zoom through a punchline by habit.',
 'Inspect start, peak and end for clipped faces, jitter and loss of resolution.','timeline_read timeline_edit'),
 dialogue:skill('대사 · 분절','editor','대사 자막 말투 오인식 오탈자 녹취 원음 전사 오역 받아적 받아쓰기 caption subtitle transcript dialogue','For dialogue-heavy edits',
 'Transcribe intelligible speech verbatim; no synonyms or guessed names, numbers or negatives. Keep chat questions, speech and commentary distinct. Preserve meaningful hesitation. Split setup from reversal at breaths, not character counts. Delay punchlines; leave expression-only gaps intentional. Use caption_direct dry_run then save with the same revision.',
 'Preserve the spoken language. Use language auto unless a language is known or detection is unreliable. Check windows for timing provenance; never claim forced alignment for ASR fallback. When local_screening offers speech, scan each audible retained clip including caption-free spans with exact revision and clip_id. Follow speech_review.nextOffsetMs with offset_ms until null. Review speech_review.dialogueReview.gaps even with no recognized words. Check textChecks against the original with surrounding audio; never paste guesses. Check directionChecks against the actual setup, spoken reversal and reaction; keep the joke in the speaker’s words, never narrate it twice. Treat lines as timing suggestions only: preserve locked and manual styling, confirm each onset, avoid flashes and short holds. Recheck the full revised audio including gaps after caption_direct, not just changed lines. For existing cues use local_screening dialogue with exact revision and clip_id and feed its caption_check to timeline_read. Otherwise obtain independent listening notes; never imply access to local media. Use timeline_read with caption_check at the current revision and independent listening notes per cue. Re-listen to differences and unresolved lines at source speed. ASR agreement is not proof. Never treat silence as missing dialogue. Use timed cues for opening titles, not the persistent heading. Compare transcript to cues for omissions, overlapping speakers, premature reveals and unreadable short holds.','timeline_read captions_export timeline_edit'),
 typography:skill('자막 · 타이포그래피','designer','자막 글씨 폰트 서체 강조 텍스트 타이틀 caption type font title text','When dressing dialogue or titles',
 'Pick a consistent base face. Distinguish off-camera prompts, asides and lyrics. Use caption_direct profile dialogue/question/aside/beat/note/lyric and Unicode spans for one focus word. Do not force fades. Put a simultaneous aside on a separate text layer.',
 'Check contrast on bright and dark frames, glyphs, line breaks, timing and separation of secondary text.','timeline_read timeline_edit'),
 layout:skill('레이아웃 · 그래픽','designer','배치 구도 레이아웃 그래픽 화면 중앙 디자인 layout framing design','For layered compositions',
 'Choose what must be seen first. Compare lower, negative-space and center positions. Allow intentional face overlap when text leads; protect the decisive expression. Show evidence graphics only while relevant.',
 'Inspect portrait and landscape safe areas and the moment every overlay enters and leaves.','timeline_read timeline_edit'),
 sound:skill('사운드 · 음악','editor','사운드 음악 소리 음량 오디오 효과음 노멀라이즈 audio music sound mix','When speech competes with music',
 'Preserve original audio. Establish dialogue level before music. Check source and added tracks for doubled sound. Duck under speech, leave room tone, compare loud transitions before normalizing.',
 'Listen across cuts for clipping, harsh highs, pumping, drift and ambience jumps. Mark unmeasured levels unknown.','timeline_read timeline_edit'),
 screening:skill('시사 · 재검수','pd','시사 검토 검수 리뷰 완성본 평가 review screen quality export','Before signoff or after changes',
 'Pin revision and output. Check that each turn is motivated, clues precede answers, and the title pays off. Flag uncertain dialogue by time; never certify from ASR alone. Record timestamp, discipline, observation and desired change. Recheck the same issue in a different render before treating it as resolved.',
 'Inspect actual composite frames via local_screening frames around cuts and cue boundaries if available. Match the export to the revision first. For server exports follow export_review cursor until null; report partial checks and missing frames. Use timeline_read(blind_viewer=true) for a caption-only cold read, not a screening. For a fresh local viewer use local_screening mode blind_viewer at output offset_ms for sampled frames and sound. Verify the selected export separately. Samples are not continuous viewing. For a blind screening give a fresh viewer only the cut, without the pitch. Record confusion, anticipation, attention drops and payoff times before revealing intent. In benchmarks freeze the independent draft first, then compare source-matched beats against baseline and reference. Baselines are never examples to imitate or lessons. Report relative change separately from standalone quality; keep hypotheses out of approved memory. Watch at 1× without pausing. Compare the thumbnail to the current cut at phone size; if the promised beat moved or was cut, revise the cover. Test the title promise, why each cut follows, whether the last word and reaction both register, and collisions with baked-in text. Rewatch after revision. Hold unknowns. Technical metrics are not signoff.','skills_resolve timeline_read viewer_packet export_review screening_record'),
 ...genreSkills
};
export function catalog(layers){
 const personal=layers.personal?.rules??{}, project=layers.project?.rules??{};
 const entries={...core};
 for(const [id,r] of Object.entries({...personal,...project}))if(id.startsWith('custom-'))entries[id]={version:1,name:r.name,role:r.role,triggers:r.triggers};
 return Object.entries(entries).map(([id,s])=>({...s,id,version:({analysis:5,dialogue:3,planning:3,cuts:2,screening:4})[id]??s.version,enabled:project[id]?.enabled??personal[id]?.enabled??true,
   personal:personal[id]?.guidance||undefined,project:project[id]?.guidance||undefined,...learnedFor(layers,id,[personal[id]?.guidance,project[id]?.guidance])}))
  .map(s=>({...s,hash:skillHash(s)}));
}
const flat=s=>String(s??'').normalize('NFC').replace(/\[genre:[a-z-]+\]/gi,'').trim().replace(/\s+/g,' ');
/** Small additions from memory, each with the id of its item. What the creator wrote already is not repeated. */
function learnedFor(layers,id,written){
 const rows=(layers.learned??[]).filter(l=>l.key===id&&!written.some(w=>flat(w).includes(flat(l.text)))).slice(0,3).map(l=>({id:l.id,text:flat(l.text)}));
 return rows.length?{learned:rows}:{};
}
/** Changes with the built-in text, the creator's guidance or a learned addition, so a result can be tied to what was read. */
export const skillHash=({steps,check,when,personal,project,learned})=>createHash('sha256').update(JSON.stringify([steps,check,when,personal??'',project??'',learned??[]])).digest('hex').slice(0,12);
export function resolve(layers,{role='pd',intent='',ids=[]}={}){
 const query=intent.toLowerCase();
 const ranked=catalog(layers).filter(s=>s.enabled&&skillAllowed(role,s))
 .map(s=>({s,score:s.triggers.toLowerCase().split(/[ ,]+/).filter(t=>t&&query.includes(t)).length}))
 .sort((a,b)=>b.score-a.score);
 if(ids.length)return [...new Set(ids)].map(id=>ranked.find(x=>x.s.id===id)?.s).filter(Boolean);
 // Source-led cuts need both discovery and a story; do not displace explicit IDs.
 if(role==='pd'&&/(하이라이트|영상.{0,12}편집|원본.{0,20}(만들|편집|구성)|highlight|rough cut)/u.test(query)){
   for(const x of ranked)if(['analysis','planning'].includes(x.s.id))x.score+=10;
   ranked.sort((a,b)=>b.score-a.score);
 }
 const hits=ranked.filter(x=>x.score).slice(0,3).map(x=>x.s);
 return hits.length?hits:ranked.slice(0,1).map(x=>x.s);
}
