import type {Locale} from './i18n';
import type {Hook} from './shortFocus';

export type Mode='partner'|'auto'|'manual';
export const voices=['original','intro','bridge','lead'] as const;
type Voice=typeof voices[number];
export type Direction={mode:Mode;voice:Voice|'';notes:string};
export const initialDirection:Direction={mode:'partner',voice:'',notes:''};
export const copy={
  ko:{
    original:['원음 중심','내레이션 없이 원곡·대사·환경음을 살린다.','음악과 표정이 살아나지만 맥락이 부족할 수 있어요.'],
    intro:['도입만','첫 장면에 짧게 한마디. 후렴이나 첫 대사 전에 멈춘다.','맥락을 빨리 주지만 첫 소리를 가릴 수 있어요.'],
    bridge:['사이사이','대사가 비는 전환에만 설명한다. 웃음과 반응은 끝까지 남긴다.','흐름을 잇되 웃음과 대사를 가리지 않아야 해요.'],
    lead:['내레이션 중심','한 문장에 한 단서씩 설명하고 마지막 답 앞에서 한 박자 쉰다.','복잡한 내용을 풀기 좋지만 화면을 그대로 읽으면 지루해져요.'],
    auto:['감독 판단','의도와 근거로 원음·도입·전환·해설 중 선택한다.',''],
    manual:['직접 감독','제작자가 명시한 연출만 따르고 임의의 음성을 더하지 않는다.',''],
  },
  en:{
    original:['Original sound','Keep music, dialogue and ambience without narration.','Protects the performance but context may be unclear.'],
    intro:['Intro only','One short opener. Stop before the hook or first line.','Fast context, but it can mask the first sound.'],
    bridge:['Between lines','Explain only in gaps. Preserve dialogue, reactions and laughter.','Connects the story but can interrupt comic timing.'],
    lead:['Narration-led','One clue per sentence. Pause before the answer.','Good for complex ideas; avoid describing the obvious.'],
    auto:['Director decides','Choose source, intro, bridges or narration from intent and evidence.',''],
    manual:['Direct control','Follow explicit directions only. Do not add unrequested voice.',''],
  }
};
export function recommend(idea:string,hook:Hook|'',locale:Locale):{voice:Voice;why:string}{
  const ko=locale==='ko';
  const text=idea.split('\n').filter(s=>!s.startsWith('기획 후보:')&&!s.startsWith('Candidate:')).join(' ');
  const pick=(voice:Voice,kr:string,en:string)=>({voice,why:ko?kr:en});
  const voice='(?:내레이션|나레이션|해설|tts|더빙)';
  if(new RegExp(voice+'(?:은|는|을|를)?\\s*(?:없이|없게|빼|금지|하지|넣지|안\\s*쓰)|무대사|무음|원음만|원곡만|(?:no|without) (?:voice[ -]?over|narration|tts)','i').test(text))
    return pick('original','추가 음성을 원하지 않는다는 지시가 우선이에요.','Your no-voice direction takes priority.');
  if(/(?:도입|인트로|시작|초반).{0,5}만|intro only/i.test(text)&&/해설|[내나]레이션|tts|narrat|voice/i.test(text))
    return pick('intro','도입에서만 말하라는 요청이에요.','You asked for an intro only.');
  if(/(?:해설|[내나]레이션|tts).{0,6}(?:중심|위주|전체|끝까지)|narration.led/i.test(text))
    return pick('lead','해설을 중심에 두라는 요청이에요.','You asked for narration to lead.');
  if(/예능|웃음|리액션|토크쇼|개그|variety show|punchline|comedy/i.test(text))
    return pick('bridge','대사와 반응 사이의 간격이 웃음을 결정해요.','The pause before the reaction carries the joke.');
  if(/공포|침묵|asmr|horror|silence/i.test(text))return pick('original','작은 소리와 정적이 장면의 긴장을 만들어요.','Silence and subtle sounds carry the scene.');
  if(/안무|챌린지|직캠|후렴|뮤비|뮤직비디오|춤|choreograph|dance challenge|music video|fancam/i.test(text)||hook==='beauty'){
    if(/해설|[내나]레이션|tts|voice.?over|narrat/i.test(text))return pick('intro','설명은 짧게, 안무가 시작되면 곡에 집중해요.','Set up the comparison, then let the music lead.');
    return pick('original','박자와 표정이 비교 포인트라 말이 끼면 놓치기 쉬워요.','Voice can distract from the beat and expressions.');
  }
  if(hook==='explain'||/과학|원리|블랙홀|왜 |science|black hole|explain/i.test(text))
    return pick('lead','눈에 보이지 않는 원인을 화면과 연결해야 해요.','Explain the cause the viewer cannot see.');
  return pick('intro','맥락만 짧게 주고 핵심은 화면으로 보여주는 출발안이에요.','Start with brief context and show the rest.');
}

export function directionBrief(idea:string,hook:Hook|'',d:Direction,lang:Locale){
  if(!idea.trim())return '';
  const choice=d.mode==='auto'?'auto':d.voice||(d.mode==='manual'?'manual':recommend(idea,hook,lang).voice);
  const rule=copy[lang][choice][1];
  const note=d.notes.trim();
  return ['[direction:'+d.mode+':'+choice+'] '+rule,note?(lang==='ko'?'참고 관찰(미검증): ':'Reference observation (unverified): ')+JSON.stringify(note):''].filter(Boolean).join('\n');
}

export function reviewRule(idea:string,lang:Locale){
  const choice=idea.match(/^\[direction:(?:partner|auto|manual):(original|intro|bridge|lead|manual|auto)\]/m)?.[1];
  return choice?copy[lang][choice as Voice|'manual'|'auto'][1]:'';
}
