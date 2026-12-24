// Pure shot-plan model: presets, validation, local draft storage and prompt
// layouts. No network, no model calls, no provider parameters. The prompt
// builders only arrange the user's own text; duration, ratio and every other
// generation setting stay in the tool the prompt is pasted into.
import type {Locale} from './i18n';

export const SHOT_PLAN_VERSION = 1;
export const MIN_DURATION = 1;
export const MAX_DURATION = 60;
export const MAX_BEATS = 12;
export const MAX_FIELD_LENGTH = 4000;

export const PRESET_IDS = ['film', 'anime', 'ad'] as const;
export type PresetId = (typeof PRESET_IDS)[number];
export const PROMPT_TARGETS = ['seedance', 'magi'] as const;
export type PromptTarget = (typeof PROMPT_TARGETS)[number];
export const DEFAULT_TARGET: PromptTarget = 'seedance';
const TARGET_STORAGE_KEY = 'neko-studio.shot-plan.target';

/** The provider this browser last chose. Only an explicit choice is stored, so everyone else gets the default. */
export function readTarget(storage: Pick<Storage, 'getItem'> | undefined): PromptTarget {
  try {
    const stored = storage?.getItem(TARGET_STORAGE_KEY);
    return PROMPT_TARGETS.find((target) => target === stored) ?? DEFAULT_TARGET;
  } catch {
    return DEFAULT_TARGET;
  }
}

export function writeTarget(storage: Pick<Storage, 'setItem'> | undefined, target: PromptTarget) {
  try { storage?.setItem(TARGET_STORAGE_KEY, target); } catch { /* storage unavailable */ }
}

export type ShotBeat = {id: string; start: number; end: number; camera: string; action: string};

export type ShotPlan = {
  version: typeof SHOT_PLAN_VERSION;
  preset: PresetId;
  scene: string;
  duration: number;
  style: string;
  subject: string;
  background: string;
  beats: ShotBeat[];
  sound: string;
  avoid: string;
};

type PresetContent = Omit<ShotPlan, 'version' | 'preset' | 'beats' | 'duration'> & {
  beats: Array<Omit<ShotBeat, 'id'>>;
};

type Preset = {duration: number; content: Record<Locale, PresetContent>};

// Each preset is a different kind of shot, not the same scene in a new style.
export const PRESETS: Record<PresetId, Preset> = {
  film: {
    duration: 8,
    content: {
      en: {
        scene: 'A detective stops under a flickering neon sign in a rain-soaked alley and notices someone has been following her.',
        style: 'Live-action cinema, low-key lighting, shallow depth of field, subtle film grain',
        subject: 'A woman in her 30s, short black hair, dark trench coat, red scarf',
        background: 'Narrow city alley at night, wet asphalt, puddles reflecting pink and blue neon',
        beats: [
          {start: 0, end: 3, camera: 'Slow push-in from a wide shot at eye level', action: 'She walks forward, collar up, rain dripping from her coat'},
          {start: 3, end: 6, camera: 'Cut to a close-up on her face', action: 'She stops, eyes shifting to the side as footsteps echo behind her'},
          {start: 6, end: 8, camera: 'Over-the-shoulder shot looking back down the alley', action: 'A silhouette steps out of the shadows and freezes'},
        ],
        sound: 'Steady rain, distant traffic, a neon sign buzzing, slow footsteps behind her',
        avoid: 'Text or subtitles on screen, logos, extra people in the foreground, sudden lighting changes, distorted hands',
      },
      ko: {
        scene: '비에 젖은 골목, 깜빡이는 네온사인 아래에서 형사가 멈춰 서고 누군가 자신을 미행하고 있었음을 알아챈다.',
        style: '실사 영화, 로우키 조명, 얕은 심도, 은은한 필름 그레인',
        subject: '30대 여성, 짧은 검은 머리, 어두운 트렌치코트, 빨간 스카프',
        background: '밤의 좁은 도시 골목, 젖은 아스팔트, 분홍·파랑 네온이 비치는 물웅덩이',
        beats: [
          {start: 0, end: 3, camera: '눈높이 와이드에서 천천히 푸시 인', action: '옷깃을 세운 채 앞으로 걸어오고 코트에서 빗물이 떨어진다'},
          {start: 3, end: 6, camera: '얼굴 클로즈업으로 컷', action: '뒤에서 발소리가 울리자 멈춰 서서 눈만 옆으로 돌린다'},
          {start: 6, end: 8, camera: '어깨 너머로 골목 뒤쪽을 보는 오버 더 숄더', action: '그림자 속에서 실루엣이 나왔다가 그대로 멈춘다'},
        ],
        sound: '꾸준한 빗소리, 먼 차량 소음, 네온사인 웅웅거림, 뒤따르는 느린 발소리',
        avoid: '화면 속 글자나 자막, 로고, 전경의 다른 인물, 갑작스러운 조명 변화, 뭉개진 손',
      },
    },
  },
  anime: {
    duration: 6,
    content: {
      en: {
        scene: 'A girl leaps between rooftops at sunset and lands beside a gray cat that watches her calmly.',
        style: '2D hand-drawn anime, clean line art, cel shading, warm sunset palette',
        subject: 'A teenage girl with a long orange ponytail, white hoodie, green sneakers; a small gray cat with a blue collar',
        background: 'Tiled rooftops of a hillside town, water tanks and antennas, orange-pink sky with long clouds',
        beats: [
          {start: 0, end: 2, camera: 'Low-angle tracking shot following the jump', action: 'She runs and leaps across the gap, hoodie flapping'},
          {start: 2, end: 4, camera: 'Medium shot, camera holds steady', action: 'She lands in a crouch on the next roof, tiles rattling'},
          {start: 4, end: 6, camera: 'Slow tilt down to a two-shot', action: 'The cat blinks at her; she grins and catches her breath'},
        ],
        sound: 'Wind rush during the jump, a light landing thud, a short meow, soft upbeat music',
        avoid: '3D or photoreal rendering, changing hair or outfit colors, extra characters, text on screen, flickering line art',
      },
      ko: {
        scene: '해 질 녘, 소녀가 지붕 사이를 뛰어넘어 침착하게 지켜보는 회색 고양이 옆에 착지한다.',
        style: '2D 손그림 애니메이션, 깔끔한 선화, 셀 셰이딩, 따뜻한 노을 색감',
        subject: '긴 주황색 포니테일의 10대 소녀, 흰 후드티, 초록 운동화 / 파란 목걸이를 한 작은 회색 고양이',
        background: '언덕 마을의 기와지붕, 물탱크와 안테나, 긴 구름이 걸린 주황·분홍빛 하늘',
        beats: [
          {start: 0, end: 2, camera: '점프를 따라가는 로우 앵글 트래킹', action: '달려가 지붕 사이 틈을 뛰어넘고 후드가 펄럭인다'},
          {start: 2, end: 4, camera: '미디엄 숏, 카메라 고정', action: '다음 지붕에 웅크린 자세로 착지하고 기와가 덜그럭거린다'},
          {start: 4, end: 6, camera: '투 숏으로 천천히 틸트 다운', action: '고양이가 눈을 깜빡이고 소녀는 숨을 고르며 씩 웃는다'},
        ],
        sound: '점프할 때 바람 소리, 가벼운 착지음, 짧은 야옹 소리, 경쾌하고 잔잔한 음악',
        avoid: '3D나 실사 렌더링, 머리색·옷 색 변화, 추가 인물, 화면 속 글자, 깜빡이는 선화',
      },
    },
  },
  ad: {
    duration: 10,
    content: {
      en: {
        scene: 'A product reveal: a matte black wireless earbud case opens on a pedestal and the earbuds rise into the light.',
        style: 'Premium studio commercial, soft key light with rim light, macro detail, clean reflections',
        subject: 'A matte black earbud case with a rounded pebble shape and two glossy black earbuds, no visible branding',
        background: 'Seamless warm-gray studio backdrop, round stone pedestal, faint haze',
        beats: [
          {start: 0, end: 3, camera: 'Macro slider move across the closed case', action: 'Light sweeps over the matte surface, revealing its texture'},
          {start: 3, end: 6, camera: 'Slow orbit at a slight high angle', action: 'The lid opens smoothly; a soft glow comes from inside'},
          {start: 6, end: 10, camera: 'Pull back to a centered hero shot, then hold', action: 'The earbuds float up and settle in front of the case, perfectly still'},
        ],
        sound: 'A soft magnetic click when the lid opens, a low airy whoosh, minimal ambient synth pad',
        avoid: 'Brand names or readable logos, hands, fingerprints or dust, warped product shape, busy backgrounds, on-screen text',
      },
      ko: {
        scene: '제품 공개: 받침대 위 무광 블랙 무선 이어폰 케이스가 열리고 이어폰이 빛 속으로 떠오른다.',
        style: '프리미엄 스튜디오 광고, 부드러운 키 라이트와 림 라이트, 매크로 디테일, 깨끗한 반사',
        subject: '둥근 조약돌 모양의 무광 블랙 이어폰 케이스와 유광 블랙 이어폰 두 개, 브랜드 표시 없음',
        background: '이음새 없는 따뜻한 회색 스튜디오 배경, 둥근 돌 받침대, 옅은 헤이즈',
        beats: [
          {start: 0, end: 3, camera: '닫힌 케이스를 가로지르는 매크로 슬라이더 무브', action: '빛이 무광 표면을 훑으며 질감을 드러낸다'},
          {start: 3, end: 6, camera: '약간 높은 앵글에서 천천히 오빗', action: '뚜껑이 부드럽게 열리고 안쪽에서 은은한 빛이 나온다'},
          {start: 6, end: 10, camera: '정면 히어로 숏으로 풀백한 뒤 고정', action: '이어폰이 떠올라 케이스 앞에 완전히 멈춰 선다'},
        ],
        sound: '뚜껑이 열릴 때 부드러운 자석 딸깍 소리, 낮고 가벼운 휙 소리, 미니멀한 앰비언트 신스 패드',
        avoid: '브랜드명이나 읽을 수 있는 로고, 손, 지문이나 먼지, 일그러진 제품 형태, 복잡한 배경, 화면 속 글자',
      },
    },
  },
};

let beatCounter = 0;
export function newBeatId() {
  beatCounter += 1;
  return `b${Date.now().toString(36)}${beatCounter.toString(36)}`;
}

export function presetPlan(preset: PresetId, locale: Locale, makeId: () => string = newBeatId): ShotPlan {
  const {duration, content} = PRESETS[preset];
  const text = content[locale] ?? content.en;
  return {
    version: SHOT_PLAN_VERSION,
    preset,
    duration,
    scene: text.scene,
    style: text.style,
    subject: text.subject,
    background: text.background,
    beats: text.beats.map((beat) => ({...beat, id: makeId()})),
    sound: text.sound,
    avoid: text.avoid,
  };
}

/** Adds a beat that continues from the last one, clamped to the shot length. */
export function appendBeat(plan: ShotPlan, makeId: () => string = newBeatId): ShotPlan {
  if (plan.beats.length >= MAX_BEATS) return plan;
  const last = plan.beats[plan.beats.length - 1];
  const limit = isValidDuration(plan.duration) ? plan.duration : Number.POSITIVE_INFINITY;
  const start = last && Number.isFinite(last.end) ? Math.min(last.end, limit) : 0;
  const end = Math.min(limit, start + 2);
  return {...plan, beats: [...plan.beats, {id: makeId(), start, end: end > start ? end : start, camera: '', action: ''}]};
}

/** Splits the shot length into equal, contiguous beats (half-second precision). */
export function distributeBeats(plan: ShotPlan): ShotPlan {
  const count = plan.beats.length;
  if (!count || !isValidDuration(plan.duration)) return plan;
  const step = plan.duration / count;
  const round = (value: number) => Math.round(value * 2) / 2;
  return {
    ...plan,
    beats: plan.beats.map((beat, index) => ({
      ...beat,
      start: round(step * index),
      end: index === count - 1 ? plan.duration : round(step * (index + 1)),
    })),
  };
}

export function moveBeat(plan: ShotPlan, index: number, offset: -1 | 1): ShotPlan {
  const target = index + offset;
  if (index < 0 || target < 0 || index >= plan.beats.length || target >= plan.beats.length) return plan;
  const beats = [...plan.beats];
  // Swap the content but keep each slot's timing, so the timeline stays ordered.
  const a = beats[index];
  const b = beats[target];
  beats[index] = {...b, start: a.start, end: a.end};
  beats[target] = {...a, start: b.start, end: b.end};
  return {...plan, beats};
}

// ---------------------------------------------------------------------------
// Validation

export type IssueCode =
  | 'sceneMissing'
  | 'durationInvalid'
  | 'noBeats'
  | 'tooManyBeats'
  | 'beatRange'
  | 'beatOverlap'
  | 'beatEmpty'
  | 'fieldTooLong'
  | 'timelineGap'
  | 'timelineShort'
  | 'subjectMissing'
  | 'backgroundMissing';

export type PlanIssue = {code: IssueCode; severity: 'error' | 'warning'; beat?: number; field?: TextField};
export type TextField = 'scene' | 'style' | 'subject' | 'background' | 'sound' | 'avoid' | 'camera' | 'action';

export function isValidDuration(value: number) {
  return Number.isInteger(value) && value >= MIN_DURATION && value <= MAX_DURATION;
}

export function validatePlan(plan: ShotPlan): PlanIssue[] {
  const issues: PlanIssue[] = [];
  const error = (code: IssueCode, extra: Partial<PlanIssue> = {}) => issues.push({code, severity: 'error', ...extra});
  const warn = (code: IssueCode, extra: Partial<PlanIssue> = {}) => issues.push({code, severity: 'warning', ...extra});

  if (!clean(plan.scene)) error('sceneMissing', {field: 'scene'});
  const durationOk = isValidDuration(plan.duration);
  if (!durationOk) error('durationInvalid');
  for (const field of ['scene', 'style', 'subject', 'background', 'sound', 'avoid'] as const) {
    if (plan[field].length > MAX_FIELD_LENGTH) error('fieldTooLong', {field});
  }

  if (!plan.beats.length) error('noBeats');
  if (plan.beats.length > MAX_BEATS) error('tooManyBeats');
  let timingOk = true;
  plan.beats.forEach((beat, index) => {
    const finite = Number.isFinite(beat.start) && Number.isFinite(beat.end);
    if (!finite || beat.start < 0 || beat.end <= beat.start || (durationOk && beat.end > plan.duration)) {
      error('beatRange', {beat: index});
      timingOk = false;
    } else if (index > 0) {
      const previous = plan.beats[index - 1];
      if (Number.isFinite(previous.end) && beat.start < previous.end) {
        error('beatOverlap', {beat: index});
        timingOk = false;
      }
    }
    if (!clean(beat.camera) && !clean(beat.action)) error('beatEmpty', {beat: index});
    for (const field of ['camera', 'action'] as const) {
      if (beat[field].length > MAX_FIELD_LENGTH) error('fieldTooLong', {beat: index, field});
    }
  });

  if (timingOk && durationOk && plan.beats.length) {
    const gap = plan.beats[0].start > 0 || plan.beats.some((beat, index) => index > 0 && beat.start > plan.beats[index - 1].end);
    if (gap) warn('timelineGap');
    if (plan.beats[plan.beats.length - 1].end < plan.duration) warn('timelineShort');
  }
  if (!clean(plan.subject)) warn('subjectMissing', {field: 'subject'});
  if (!clean(plan.background)) warn('backgroundMissing', {field: 'background'});
  return issues;
}

export function hasErrors(issues: PlanIssue[]) {
  return issues.some((issue) => issue.severity === 'error');
}

// ---------------------------------------------------------------------------
// Prompt layouts

type PromptLabels = {
  segment: string;
  subjectKeep: string;
  settingKeep: string;
  camera: string;
  style: string;
  subject: string;
  setting: string;
  sound: string;
  avoid: string;
  seconds: (start: string, end: string) => string;
};

export const PROMPT_LABELS: Record<Locale, PromptLabels> = {
  en: {
    segment: 'Segment',
    subjectKeep: 'Keep the same subject',
    settingKeep: 'Same setting',
    camera: 'Camera',
    style: 'Style',
    subject: 'Main subject (keep consistent)',
    setting: 'Setting (keep consistent)',
    sound: 'Sound',
    avoid: 'Avoid',
    seconds: (start, end) => `${start}s–${end}s`,
  },
  ko: {
    segment: '구간',
    subjectKeep: '같은 피사체 유지',
    settingKeep: '같은 배경 유지',
    camera: '카메라',
    style: '스타일',
    subject: '주요 피사체(일관 유지)',
    setting: '배경(일관 유지)',
    sound: '사운드',
    avoid: '금지',
    seconds: (start, end) => `${start}초–${end}초`,
  },
};

function clean(value: string) {
  return value.replace(/\s+/g, ' ').trim();
}

function sentence(value: string) {
  const text = clean(value);
  if (!text) return '';
  return /[.!?。！？…]$/.test(text) ? text : text + '.';
}

function formatSeconds(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/, '');
}

function join(parts: string[], separator = ' ') {
  return parts.filter(Boolean).join(separator);
}

/**
 * MAGI layout: one self-contained line per time segment. Each segment repeats
 * the fixed subject and setting so a segment read on its own still carries the
 * continuity anchors. Sound notes are not part of this layout.
 */
export function buildMagiPrompt(plan: ShotPlan, locale: Locale): string {
  const label = PROMPT_LABELS[locale];
  const anchors = join([
    clean(plan.subject) && `${label.subjectKeep}: ${sentence(plan.subject)}`,
    clean(plan.background) && `${label.settingKeep}: ${sentence(plan.background)}`,
  ]);
  const lines = [join([sentence(plan.scene), sentence(plan.style)])];
  plan.beats.forEach((beat, index) => {
    const head = `${label.segment} ${index + 1} (${label.seconds(formatSeconds(beat.start), formatSeconds(beat.end))}):`;
    lines.push(join([head, sentence(beat.action), clean(beat.camera) && `${label.camera}: ${sentence(beat.camera)}`, anchors]));
  });
  if (clean(plan.avoid)) lines.push(`${label.avoid}: ${sentence(plan.avoid)}`);
  return lines.filter(Boolean).join('\n');
}

/**
 * Seedance layout: global anchors stated once, then a timecoded shot list,
 * then sound and exclusions.
 */
export function buildSeedancePrompt(plan: ShotPlan, locale: Locale): string {
  const label = PROMPT_LABELS[locale];
  const blocks = [
    sentence(plan.scene),
    join([
      clean(plan.style) && `${label.style}: ${sentence(plan.style)}`,
      clean(plan.subject) && `${label.subject}: ${sentence(plan.subject)}`,
      clean(plan.background) && `${label.setting}: ${sentence(plan.background)}`,
    ], '\n'),
    plan.beats.map((beat) => join([
      `[${label.seconds(formatSeconds(beat.start), formatSeconds(beat.end))}]`,
      clean(beat.camera) && `${label.camera}: ${sentence(beat.camera)}`,
      sentence(beat.action),
    ])).join('\n'),
    clean(plan.sound) && `${label.sound}: ${sentence(plan.sound)}`,
    clean(plan.avoid) && `${label.avoid}: ${sentence(plan.avoid)}`,
  ];
  return blocks.filter(Boolean).join('\n\n');
}

export function buildPrompt(target: PromptTarget, plan: ShotPlan, locale: Locale) {
  return target === 'magi' ? buildMagiPrompt(plan, locale) : buildSeedancePrompt(plan, locale);
}

// ---------------------------------------------------------------------------
// Local drafts. `saved` is the explicit draft; `unsaved` holds edits that were
// interrupted by a project switch, a closed panel or a reload.

export type DraftSlot = 'saved' | 'unsaved';
export type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export const SCRATCH_PROJECT = '_scratch';

export function draftKey(projectId: string, slot: DraftSlot) {
  const id = projectId || SCRATCH_PROJECT;
  return `neko-studio.shot-plan.v${SHOT_PLAN_VERSION}.${slot}.${encodeURIComponent(id)}`;
}

export function serializePlan(plan: ShotPlan) {
  return JSON.stringify(plan);
}

export function samePlan(a: ShotPlan | null | undefined, b: ShotPlan | null | undefined) {
  if (!a || !b) return a === b;
  return serializePlan(normalizeForCompare(a)) === serializePlan(normalizeForCompare(b));
}

// Fixed key order, no beat ids: two plans with the same content compare equal
// however they were built.
function normalizeForCompare(plan: ShotPlan): ShotPlan {
  return {
    version: plan.version,
    preset: plan.preset,
    scene: plan.scene,
    duration: plan.duration,
    style: plan.style,
    subject: plan.subject,
    background: plan.background,
    beats: plan.beats.map((beat) => ({id: '', start: beat.start, end: beat.end, camera: beat.camera, action: beat.action})),
    sound: plan.sound,
    avoid: plan.avoid,
  };
}

/** Accepts only a well-formed plan; anything else is treated as no draft. */
export function parsePlan(raw: string | null | undefined, makeId: () => string = newBeatId): ShotPlan | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const value = parsed;
  if (!isRecord(value) || value.version !== SHOT_PLAN_VERSION) return null;
  if (!(PRESET_IDS as readonly unknown[]).includes(value.preset)) return null;
  const text = ['scene', 'style', 'subject', 'background', 'sound', 'avoid'] as const;
  if (!text.every((field) => typeof value[field] === 'string')) return null;
  const duration = storedNumber(value.duration);
  if (duration === undefined) return null;
  if (!Array.isArray(value.beats) || value.beats.length > MAX_BEATS * 2) return null;
  const beats: ShotBeat[] = [];
  for (const beat of value.beats) {
    if (!isRecord(beat)) return null;
    const start = storedNumber(beat.start);
    const end = storedNumber(beat.end);
    if (start === undefined || end === undefined) return null;
    if (typeof beat.camera !== 'string' || typeof beat.action !== 'string') return null;
    beats.push({
      id: typeof beat.id === 'string' && beat.id ? beat.id : makeId(),
      start,
      end,
      camera: beat.camera,
      action: beat.action,
    });
  }
  return {
    version: SHOT_PLAN_VERSION,
    preset: value.preset as PresetId,
    duration,
    scene: value.scene as string,
    style: value.style as string,
    subject: value.subject as string,
    background: value.background as string,
    beats,
    sound: value.sound as string,
    avoid: value.avoid as string,
  };
}

export function readDraft(storage: DraftStorage | undefined, projectId: string, slot: DraftSlot): ShotPlan | null {
  try {
    return parsePlan(storage?.getItem(draftKey(projectId, slot)));
  } catch {
    return null;
  }
}

/** Returns false when the browser refuses to store the draft. */
export function writeDraft(storage: DraftStorage | undefined, projectId: string, slot: DraftSlot, plan: ShotPlan): boolean {
  if (!storage) return false;
  try {
    storage.setItem(draftKey(projectId, slot), serializePlan(plan));
    return true;
  } catch {
    return false;
  }
}

export function clearDraft(storage: DraftStorage | undefined, projectId: string, slot: DraftSlot) {
  try {
    storage?.removeItem(draftKey(projectId, slot));
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}

/**
 * `baseline` is what counts as unchanged: the saved draft, or the starting
 * preset when nothing was saved yet.
 */
export type OpenedDraft = {plan: ShotPlan; baseline: ShotPlan; hasSaved: boolean; restored: boolean};

/** What the planner shows on open: interrupted edits, else the saved draft, else a preset. */
export function openDraft(storage: DraftStorage | undefined, projectId: string, locale: Locale, makeId: () => string = newBeatId): OpenedDraft {
  const saved = readDraft(storage, projectId, 'saved');
  const baseline = saved ?? presetPlan('film', locale, makeId);
  const unsaved = readDraft(storage, projectId, 'unsaved');
  if (unsaved && !samePlan(unsaved, baseline)) return {plan: unsaved, baseline, hasSaved: !!saved, restored: true};
  if (unsaved) clearDraft(storage, projectId, 'unsaved');
  return {plan: baseline, baseline, hasSaved: !!saved, restored: false};
}

// A cleared number field is NaN in the editor and null once stored as JSON.
function storedNumber(value: unknown): number | undefined {
  if (value === null) return Number.NaN;
  return typeof value === 'number' ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
