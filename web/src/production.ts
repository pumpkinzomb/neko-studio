// Whole-work model for the planner: a checked production answer becomes
// ordered scenes whose shots are ordinary shot plans, so each shot opens in
// the existing shot editor. Local storage only; no network.
import {
  parseProductionAnswer,
  PRODUCTION_MAX_SCENES,
  PRODUCTION_MAX_SECONDS,
  PRODUCTION_MAX_SHOT_SECONDS,
  PRODUCTION_MAX_SHOTS,
  PRODUCTION_MIN_SECONDS,
  type ProductionAnswerIssue,
  type ProductionAnswerPlan,
  type ProductionRequest,
} from '../production-core.mjs';
import type {Locale} from './i18n';
import {
  newBeatId,
  parsePlan,
  PRESET_IDS,
  samePlan,
  serializePlan,
  SCRATCH_PROJECT,
  SHOT_PLAN_VERSION,
  validatePlan,
  type DraftStorage,
  type OpenedDraft,
  type PresetId,
  type ShotPlan,
} from './shotPlan';

export type {ProductionRequest} from '../production-core.mjs';
export {buildProductionBrief, checkProductionRequest} from '../production-core.mjs';

export const PRODUCTION_VERSION = 1;

export type ProductionShot = {id: string; plan: ShotPlan};
export type ProductionScene = {id: string; title: string; setting: string; summary: string; shots: ProductionShot[]};
export type Production = {
  version: typeof PRODUCTION_VERSION;
  preset: PresetId;
  targetSeconds: number;
  language: Locale;
  idea: string;
  title: string;
  synopsis: string;
  style: string;
  continuity: string;
  avoid: string;
  scenes: ProductionScene[];
};

export type ProductionIssue = ProductionAnswerIssue | 'editor';
export type ProductionResult = {ok: true; production: Production} | {ok: false; code: ProductionIssue; path: string};

export const DEFAULT_PRODUCTION_SECONDS = 60;

export function productionRequest(idea: string, preset: PresetId, seconds: number, language: Locale): ProductionRequest {
  return {idea: idea.trim(), preset, duration: seconds, language};
}

export function isValidProductionSeconds(value: number) {
  return Number.isInteger(value) && value >= PRODUCTION_MIN_SECONDS && value <= PRODUCTION_MAX_SECONDS;
}

let idCounter = 0;
export function newProductionId(prefix: string) {
  idCounter += 1;
  return `${prefix}${Date.now().toString(36)}${idCounter.toString(36)}`;
}

/** A checked answer as editable scenes. Each shot is a one-moment shot plan. */
export function toProduction(answer: ProductionAnswerPlan, request: ProductionRequest, makeId: (prefix: string) => string = newProductionId): Production {
  return {
    version: PRODUCTION_VERSION,
    preset: answer.preset,
    targetSeconds: answer.duration,
    language: request.language,
    idea: request.idea,
    title: answer.title,
    synopsis: answer.synopsis,
    style: answer.style,
    continuity: answer.continuity,
    avoid: answer.avoid,
    scenes: answer.scenes.map((scene) => ({
      id: makeId('s'),
      title: scene.title,
      setting: scene.setting,
      summary: scene.summary,
      shots: scene.shots.map((shot) => ({
        id: makeId('t'),
        plan: {
          version: SHOT_PLAN_VERSION,
          preset: answer.preset,
          duration: shot.seconds,
          scene: scene.summary,
          style: answer.style,
          subject: answer.continuity,
          background: scene.setting,
          beats: [{id: makeId('b'), start: 0, end: shot.seconds, camera: shot.camera, action: shot.action}],
          sound: shot.sound,
          avoid: answer.avoid,
        },
      })),
    })),
  };
}

/** Checks raw answer text (pasted, the model's reply or the sample) and every resulting shot. */
export function checkProductionAnswer(raw: unknown, request: ProductionRequest, makeId?: (prefix: string) => string): ProductionResult {
  const answer = parseProductionAnswer(raw, request);
  if (!answer.ok) return answer;
  const production = toProduction(answer.production, request, makeId);
  for (const [index, entry] of shotTimeline(production).entries()) {
    const issue = validatePlan(entry.shot.plan).find((item) => item.severity === 'error');
    if (issue) return {ok: false, code: 'editor', path: `#${index + 1} ${issue.code}`};
  }
  return {ok: true, production};
}

/** Re-checks what the server already checked, like checkServerPlan. */
export function checkServerProduction(value: unknown, request: ProductionRequest, makeId?: (prefix: string) => string): ProductionResult {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {ok: false, code: 'json', path: ''};
  const {preset, duration, ...rest} = value as Record<string, unknown>;
  if (preset !== request.preset || duration !== request.duration) return {ok: false, code: 'fieldType', path: 'preset'};
  return checkProductionAnswer(JSON.stringify(rest), request, makeId);
}

// ---------------------------------------------------------------------------
// Timeline

export type TimelineShot = {scene: ProductionScene; sceneIndex: number; shot: ProductionShot; shotIndex: number; number: number; start: number; end: number};

/** Every shot in order with its running position. Shot length comes from its plan. */
export function shotTimeline(production: Production): TimelineShot[] {
  const out: TimelineShot[] = [];
  let at = 0;
  production.scenes.forEach((scene, sceneIndex) => {
    scene.shots.forEach((shot, shotIndex) => {
      const length = Number.isFinite(shot.plan.duration) ? shot.plan.duration : 0;
      out.push({scene, sceneIndex, shot, shotIndex, number: out.length + 1, start: at, end: at + length});
      at += length;
    });
  });
  return out;
}

export function totalSeconds(production: Production) {
  const timeline = shotTimeline(production);
  return timeline.length ? timeline[timeline.length - 1].end : 0;
}

export function findShot(production: Production | null | undefined, shotId: string) {
  return production ? shotTimeline(production).find((entry) => entry.shot.id === shotId) : undefined;
}

export function replaceShot(production: Production, shotId: string, plan: ShotPlan): Production {
  return {
    ...production,
    scenes: production.scenes.map((scene) => ({
      ...scene,
      shots: scene.shots.map((shot) => shot.id === shotId ? {...shot, plan} : shot),
    })),
  };
}

export function formatTimecode(seconds: number) {
  const whole = Math.max(0, Math.round(seconds * 10) / 10);
  const minutes = Math.floor(whole / 60);
  const rest = whole - minutes * 60;
  const text = Number.isInteger(rest) ? String(rest) : rest.toFixed(1);
  return `${minutes}:${text.padStart(Number.isInteger(rest) ? 2 : 4, '0')}`;
}

// ---------------------------------------------------------------------------
// Storage. One production per project; shot edits interrupted by a switch,
// a closed panel or a reload are parked per shot until saved or discarded.

export function productionKey(projectId: string) {
  return `neko-studio.production.v${PRODUCTION_VERSION}.${encodeURIComponent(projectId || SCRATCH_PROJECT)}`;
}

export function shotEditsKey(projectId: string) {
  return `neko-studio.production.v${PRODUCTION_VERSION}.unsaved-shots.${encodeURIComponent(projectId || SCRATCH_PROJECT)}`;
}

export function serializeProduction(production: Production) {
  return JSON.stringify(production);
}

/** Accepts only a well-formed stored production; anything else is treated as none. */
export function parseProduction(raw: string | null | undefined): Production | null {
  if (!raw) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(value) || value.version !== PRODUCTION_VERSION) return null;
  if (!(PRESET_IDS as readonly unknown[]).includes(value.preset)) return null;
  if (value.language !== 'en' && value.language !== 'ko') return null;
  if (typeof value.targetSeconds !== 'number' || !isValidProductionSeconds(value.targetSeconds)) return null;
  const text = ['idea', 'title', 'synopsis', 'style', 'continuity', 'avoid'] as const;
  if (!text.every((field) => typeof value[field] === 'string')) return null;
  if (!Array.isArray(value.scenes) || !value.scenes.length || value.scenes.length > PRODUCTION_MAX_SCENES) return null;
  const scenes: ProductionScene[] = [];
  let count = 0;
  for (const scene of value.scenes) {
    if (!isRecord(scene) || typeof scene.id !== 'string' || !scene.id) return null;
    if (typeof scene.title !== 'string' || typeof scene.setting !== 'string' || typeof scene.summary !== 'string') return null;
    if (!Array.isArray(scene.shots) || !scene.shots.length) return null;
    const shots: ProductionShot[] = [];
    for (const shot of scene.shots) {
      count += 1;
      if (count > PRODUCTION_MAX_SHOTS || !isRecord(shot) || typeof shot.id !== 'string' || !shot.id) return null;
      const plan = parsePlan(JSON.stringify(shot.plan));
      if (!plan) return null;
      shots.push({id: shot.id, plan});
    }
    scenes.push({id: scene.id, title: scene.title, setting: scene.setting, summary: scene.summary, shots});
  }
  return {
    version: PRODUCTION_VERSION,
    preset: value.preset as PresetId,
    targetSeconds: value.targetSeconds as number,
    language: value.language as Locale,
    idea: value.idea as string,
    title: value.title as string,
    synopsis: value.synopsis as string,
    style: value.style as string,
    continuity: value.continuity as string,
    avoid: value.avoid as string,
    scenes,
  };
}

export function readProduction(storage: DraftStorage | undefined, projectId: string): Production | null {
  try {
    return parseProduction(storage?.getItem(productionKey(projectId)));
  } catch {
    return null;
  }
}

/** Returns false when the browser refuses to store it. */
export function writeProduction(storage: DraftStorage | undefined, projectId: string, production: Production): boolean {
  if (!storage) return false;
  try {
    storage.setItem(productionKey(projectId), serializeProduction(production));
    return true;
  } catch {
    return false;
  }
}

export function readShotEdits(storage: DraftStorage | undefined, projectId: string): Record<string, ShotPlan> {
  let raw: string | null | undefined;
  try {
    raw = storage?.getItem(shotEditsKey(projectId));
  } catch {
    return {};
  }
  if (!raw) return {};
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!isRecord(value)) return {};
  const edits: Record<string, ShotPlan> = {};
  for (const [id, plan] of Object.entries(value).slice(0, PRODUCTION_MAX_SHOTS)) {
    const parsed = parsePlan(JSON.stringify(plan));
    if (parsed) edits[id] = parsed;
  }
  return edits;
}

/** Parks (plan) or clears (null) the interrupted edit of one shot. */
export function writeShotEdit(storage: DraftStorage | undefined, projectId: string, shotId: string, plan: ShotPlan | null) {
  const edits = readShotEdits(storage, projectId);
  if (plan) edits[shotId] = JSON.parse(serializePlan(plan)) as ShotPlan;
  else delete edits[shotId];
  try {
    if (Object.keys(edits).length) storage?.setItem(shotEditsKey(projectId), JSON.stringify(edits));
    else storage?.removeItem(shotEditsKey(projectId));
  } catch {
    // Storage unavailable: the edit lives only in the open editor.
  }
}

export function clearShotEdits(storage: DraftStorage | undefined, projectId: string) {
  try {
    storage?.removeItem(shotEditsKey(projectId));
  } catch {
    // Nothing to clear when storage is unavailable.
  }
}

/** What the editor shows for a production shot: its parked edit, else the saved shot. */
export function openShot(storage: DraftStorage | undefined, projectId: string, production: Production, shotId: string): OpenedDraft | null {
  const entry = findShot(production, shotId);
  if (!entry) return null;
  const baseline = entry.shot.plan;
  const parked = readShotEdits(storage, projectId)[shotId];
  if (parked && !samePlan(parked, baseline)) return {plan: parked, baseline, hasSaved: true, restored: true};
  if (parked) writeShotEdit(storage, projectId, shotId, null);
  return {plan: baseline, baseline, hasSaved: true, restored: false};
}

// ---------------------------------------------------------------------------
// Local sample: 《옆집의 바다》 / "The Sea Next Door", 74 seconds. It goes through
// the same answer check as a model or pasted answer.

export const SAMPLE_SECONDS = 74;
export const SAMPLE_PRESET: PresetId = 'film';

const SAMPLE_IDEA: Record<Locale, string> = {
  en: 'In a 1990s Korean apartment, a small silver fish lies on the floor and seawater leaks through the wallpaper. Behind the wall is the deep sea, and something in it knocks back. The man returns the fish, and his whole apartment turns out to sit in a larger basin.',
  ko: '1990년대 한국 아파트, 바닥에 작은 은빛 물고기가 놓여 있고 벽지 사이로 바닷물이 샌다. 벽 너머에는 깊은 바다가 있고, 그 속의 무언가가 노크에 답한다. 남자는 물고기를 돌려보내고, 그의 아파트 전체가 더 큰 대야 안에 있었음이 드러난다.',
};

type SampleShot = [seconds: number, camera: string, action: string, sound: string];
type SampleScene = {title: string; setting: string; summary: string; shots: SampleShot[]};
type SampleText = {title: string; synopsis: string; style: string; continuity: string; avoid: string; scenes: SampleScene[]};

const SAMPLE: Record<Locale, SampleText> = {
  en: {
    title: 'The Sea Next Door',
    synopsis: 'Late at night in a 1990s Korean apartment, a small silver fish lies on the linoleum, its tail flicking. The man scoops it into a red plastic basin, then notices seawater seeping through the wallpaper. He peeks into the leak, startles, and tears the wet wallpaper open: behind the wall is the deep sea, a turning shoal, a whale gliding far off. In his eye the reflected blue goes dark as an enormous, indistinct shadow passes, dwarfing the whale. He knocks twice on the wall. Two deep knocks reply from the same wall, and the water in the basin ripples. He pours the fish back through the opening. The room tilts, the empty basin slides across the floor, and far above, the whole apartment sits inside a giant red basin with one lit window. Two faint taps.',
    style: 'Live-action Korean domestic horror, restrained static camera, warm practical light from the left, deep shadows, subtle film grain',
    continuity: 'A Korean man in his 30s with short black hair, white undershirt, gray sweatpants, barefoot; a silver fish about 6 cm long; a red plastic basin; a 1990s Korean apartment with ivory wallpaper, brown baseboard and honey-colored linoleum, lit warm from the left',
    avoid: 'Dialogue, on-screen text or subtitles, a visible creature or creature eye, extra people, gore, animation or cartoon look',
    scenes: [
      {
        title: 'The fish on the floor',
        setting: 'The living room of a 1990s Korean apartment at night: ivory wallpaper, brown baseboard, honey-colored linoleum, warm light from the left',
        summary: 'A man finds a small fish on his floor, puts it in a basin and sees seawater seeping through the wallpaper.',
        shots: [
          [5, 'Low static close-up at floor level', 'A 6 cm silver fish lies on the honey linoleum; its tail flicks twice', 'Two tiny wet slaps, a refrigerator hum'],
          [4, 'Medium shot, camera holds', 'The man kneels and scoops the fish into a red plastic basin of water', 'A small splash, the creak of the plastic basin'],
          [6, 'Slow push-in on the wall above the baseboard', 'The ivory wallpaper darkens and seawater seeps along a seam onto the baseboard', 'A thin trickle, a faint deep groan inside the wall'],
        ],
      },
      {
        title: 'Behind the wallpaper',
        setting: 'The same wall; through the torn opening, a deep open sea in blue-black light',
        summary: 'He tears the wallpaper open and finds the deep sea, a whale, and a shadow far larger than the whale.',
        shots: [
          [5, 'Close over-the-shoulder shot at the seam', 'He leans in and peeks into the leak, startles back, then tears the wet wallpaper wider', 'A sharp breath, a long wet rip, a hiss of water'],
          [8, 'Point of view through the opening', 'Beyond the wall a deep sea opens; a shoal of silver fish turns together in one flash', 'Muffled underwater hush, the soft swirl of the shoal'],
          [9, 'Locked-off wide shot through the opening', 'Far away, a whale glides slowly across the dark blue', 'A distant, low whale call'],
          [4, 'Extreme close-up insert on the man\'s eye', 'The blue sea reflected in his eye slowly goes dark', 'Silence, a single heartbeat'],
          [5, 'Wide shot through the opening', 'An enormous, indistinct shadow passes behind the whale and dwarfs it; the room dims', 'A deep rumble that rattles the window frame'],
        ],
      },
      {
        title: 'Two knocks',
        setting: 'The living room wall beside the opening, the red basin on the linoleum',
        summary: 'He knocks on the wall, the wall knocks back, and he returns the fish.',
        shots: [
          [4, 'Medium side shot at the wall', 'He hesitates, then knocks twice on the wall beside the opening', 'Two hollow knocks'],
          [4, 'Static close-up on the wall', 'Two deep knocks reply from inside the same wall', 'Two deep, slow knocks, then stillness'],
          [5, 'High-angle close-up into the basin', 'The water in the red basin ripples with each knock while the fish circles', 'Trembling water, the last knock fading'],
          [4, 'Medium shot, camera holds', 'He lifts the basin and pours the fish back through the opening into the dark water', 'A pour, a small splash, then silence'],
        ],
      },
      {
        title: 'The larger basin',
        setting: 'The apartment, then the whole building seen from far above',
        summary: 'The room tilts, and his apartment turns out to sit inside something far bigger.',
        shots: [
          [5, 'Dutch angle, the camera tilting with the room', 'The room tilts; the empty red basin slides across the linoleum', 'Creaking floor, plastic scraping on linoleum'],
          [6, 'Extreme pull-back up and out', 'The view rises past the roof: the whole apartment building sits inside a giant red basin of dark water, one window lit', 'Two faint taps, then silence'],
        ],
      },
    ],
  },
  ko: {
    title: '옆집의 바다',
    synopsis: '1990년대 한국 아파트의 늦은 밤, 작은 은빛 물고기가 장판 위에서 꼬리를 퍼덕인다. 남자는 물고기를 빨간 플라스틱 대야에 떠 담다가 벽지 사이로 바닷물이 스며드는 것을 발견한다. 새는 틈을 들여다보던 그는 흠칫 놀라고, 젖은 벽지를 찢어 연다. 벽 너머에는 깊은 바다, 방향을 트는 물고기 떼, 멀리 미끄러져 가는 고래가 있다. 그의 눈동자에 비친 푸른빛이 어두워지고, 고래를 압도하는 거대하고 흐릿한 그림자가 지나간다. 그가 벽을 두 번 두드리자 같은 벽에서 깊은 노크 두 번이 대답하고, 대야의 물이 일렁인다. 그는 물고기를 그 틈으로 다시 부어 돌려보낸다. 방이 기울고 빈 대야가 바닥을 미끄러지며, 아주 높은 곳에서 보면 창 하나에 불이 켜진 아파트 전체가 거대한 빨간 대야 안에 놓여 있다. 희미한 두 번의 톡톡.',
    style: '실사 한국 가정 공포물, 절제된 고정 카메라, 왼쪽에서 들어오는 따뜻한 실내 조명, 깊은 그림자, 은은한 필름 그레인',
    continuity: '짧은 검은 머리의 30대 한국 남자, 흰 러닝셔츠, 회색 트레이닝 바지, 맨발 / 길이 약 6cm의 은빛 물고기 / 빨간 플라스틱 대야 / 아이보리 벽지, 갈색 걸레받이, 꿀색 장판에 왼쪽에서 따뜻한 빛이 드는 1990년대 한국 아파트',
    avoid: '대사, 화면 속 글자나 자막, 보이는 괴물이나 괴물의 눈, 추가 인물, 잔혹한 묘사, 애니메이션이나 만화 같은 느낌',
    scenes: [
      {
        title: '바닥의 물고기',
        setting: '밤의 1990년대 한국 아파트 거실: 아이보리 벽지, 갈색 걸레받이, 꿀색 장판, 왼쪽에서 드는 따뜻한 빛',
        summary: '남자가 바닥의 작은 물고기를 대야에 담고, 벽지 사이로 바닷물이 스며드는 것을 본다.',
        shots: [
          [5, '바닥 높이의 로우 고정 클로즈업', '6cm 은빛 물고기가 꿀색 장판 위에 놓여 있고 꼬리를 두 번 퍼덕인다', '작고 젖은 탁탁 소리 두 번, 냉장고 웅웅거림'],
          [4, '미디엄 숏, 카메라 고정', '남자가 무릎을 꿇고 물고기를 물이 담긴 빨간 플라스틱 대야에 떠 담는다', '작은 첨벙 소리, 플라스틱 대야 삐걱임'],
          [6, '걸레받이 위 벽으로 천천히 푸시 인', '아이보리 벽지가 짙어지고 이음새를 따라 바닷물이 걸레받이로 스며 나온다', '가는 물줄기 소리, 벽 안에서 들리는 희미하고 낮은 울림'],
        ],
      },
      {
        title: '벽지 너머',
        setting: '같은 벽, 찢어진 틈 너머로 검푸른 빛의 깊은 바다',
        summary: '벽지를 찢자 깊은 바다와 고래, 그리고 고래보다 훨씬 큰 그림자가 나타난다.',
        shots: [
          [5, '이음새 앞의 클로즈 오버 더 숄더', '몸을 기울여 새는 틈을 들여다보다 흠칫 물러난 뒤, 젖은 벽지를 더 크게 찢는다', '짧게 들이쉬는 숨, 길게 찢어지는 젖은 종이 소리, 물이 쉭 새는 소리'],
          [8, '틈을 통한 시점 숏', '벽 너머로 깊은 바다가 열리고 은빛 물고기 떼가 한 번에 번쩍이며 방향을 튼다', '먹먹한 물속 정적, 물고기 떼가 소용돌이치는 부드러운 소리'],
          [9, '틈을 통한 고정 와이드 숏', '아주 멀리서 고래 한 마리가 검푸른 물속을 천천히 미끄러져 간다', '멀고 낮은 고래 울음'],
          [4, '남자의 눈 익스트림 클로즈업 인서트', '그의 눈동자에 비친 푸른 바다가 천천히 어두워진다', '정적, 심장 박동 한 번'],
          [5, '틈을 통한 와이드 숏', '거대하고 형체를 알 수 없는 그림자가 고래 뒤로 지나가며 고래를 압도하고, 방이 어두워진다', '창틀을 흔드는 깊은 진동음'],
        ],
      },
      {
        title: '노크 두 번',
        setting: '틈 옆의 거실 벽, 장판 위의 빨간 대야',
        summary: '남자가 벽을 두드리자 벽이 대답하고, 그는 물고기를 돌려보낸다.',
        shots: [
          [4, '벽 옆에서 잡은 미디엄 사이드 숏', '망설이던 남자가 틈 옆의 벽을 두 번 두드린다', '속이 빈 노크 두 번'],
          [4, '벽을 향한 고정 클로즈업', '같은 벽 안쪽에서 깊은 노크 두 번이 대답한다', '깊고 느린 노크 두 번, 이어지는 정적'],
          [5, '대야 안을 내려다보는 하이 앵글 클로즈업', '노크가 울릴 때마다 빨간 대야의 물이 일렁이고 물고기가 맴돈다', '떨리는 물, 잦아드는 마지막 노크'],
          [4, '미디엄 숏, 카메라 고정', '남자가 대야를 들어 물고기를 틈 너머 검은 물속으로 다시 부어 보낸다', '물 붓는 소리, 작은 첨벙, 이어지는 정적'],
        ],
      },
      {
        title: '더 큰 대야',
        setting: '아파트 거실, 이어서 아주 높은 곳에서 내려다본 건물 전체',
        summary: '방이 기울고, 그의 아파트가 훨씬 큰 무언가 안에 있었음이 드러난다.',
        shots: [
          [5, '방과 함께 기우는 더치 앵글', '방이 기울고 빈 빨간 대야가 장판 위를 미끄러진다', '삐걱이는 바닥, 장판을 긁는 플라스틱 소리'],
          [6, '위로 멀어지는 익스트림 풀백', '시점이 지붕 위로 솟아오르면 창 하나에 불이 켜진 아파트 건물 전체가 검은 물이 담긴 거대한 빨간 대야 안에 놓여 있다', '희미한 톡톡 두 번, 이어지는 정적'],
        ],
      },
    ],
  },
};

export function sampleRequest(locale: Locale): ProductionRequest {
  return {idea: SAMPLE_IDEA[locale], preset: SAMPLE_PRESET, duration: SAMPLE_SECONDS, language: locale};
}

/** The sample in the model's answer shape, as text. */
export function sampleAnswer(locale: Locale): string {
  const text = SAMPLE[locale];
  return JSON.stringify({
    title: text.title,
    synopsis: text.synopsis,
    style: text.style,
    continuity: text.continuity,
    avoid: text.avoid,
    scenes: text.scenes.map((scene) => ({
      title: scene.title,
      setting: scene.setting,
      summary: scene.summary,
      shots: scene.shots.map(([seconds, camera, action, sound]) => ({seconds, camera, action, sound})),
    })),
  });
}

export {PRODUCTION_MAX_SECONDS, PRODUCTION_MIN_SECONDS, PRODUCTION_MAX_SHOT_SECONDS};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Reads the `production` field of a project payload from the server. `null` is a
 * project without a plan; `undefined` means the payload is not a valid production.
 */
export function productionFromServer(value: unknown): Production | null | undefined {
  if (value === null) return null;
  if (!isRecord(value)) return undefined;
  return parseProduction(JSON.stringify(value)) ?? undefined;
}

/** The project identity the server keys a production by. */
export function productionIdentity(production: Production) {
  return production.scenes[0].id;
}
