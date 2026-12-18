// Camera direction picker vocabulary and the rules for writing a picked
// direction into a beat's free-text camera field. Pure: no React, no DOM.
import type {Locale} from '../i18n';

export const DIRECTION_AXES = ['size', 'angle', 'lens', 'move'] as const;
export type DirectionAxis = (typeof DIRECTION_AXES)[number];

type Phrase = {label: string; phrase: string};
export type DirectionOption = {id: string} & Record<Locale, Phrase>;

/** `label` is the short chip text; `phrase` is what goes into the camera field. */
export const DIRECTION_OPTIONS: Record<DirectionAxis, readonly DirectionOption[]> = {
  size: [
    {id: 'xws', en: {label: 'Vista', phrase: 'extreme wide shot'}, ko: {label: '초원경', phrase: '익스트림 와이드 샷'}},
    {id: 'ws', en: {label: 'Wide', phrase: 'wide shot'}, ko: {label: '원경', phrase: '와이드 샷'}},
    {id: 'fs', en: {label: 'Full', phrase: 'full body shot'}, ko: {label: '전신', phrase: '풀 샷'}},
    {id: 'ms', en: {label: 'Medium', phrase: 'medium shot'}, ko: {label: '미디엄', phrase: '미디엄 샷'}},
    {id: 'mcu', en: {label: 'Med close', phrase: 'medium close-up'}, ko: {label: '바스트', phrase: '미디엄 클로즈업'}},
    {id: 'cu', en: {label: 'Close', phrase: 'close-up'}, ko: {label: '클로즈업', phrase: '클로즈업'}},
    {id: 'xcu', en: {label: 'Detail', phrase: 'extreme close-up detail'}, ko: {label: '디테일', phrase: '익스트림 클로즈업 디테일'}},
  ],
  angle: [
    {id: 'eye', en: {label: 'Eye level', phrase: 'eye-level angle'}, ko: {label: '눈높이', phrase: '눈높이 앵글'}},
    {id: 'low', en: {label: 'Low', phrase: 'low angle looking up'}, ko: {label: '로우', phrase: '아래에서 올려다보는 로우 앵글'}},
    {id: 'high', en: {label: 'High', phrase: 'high angle looking down'}, ko: {label: '하이', phrase: '위에서 내려다보는 하이 앵글'}},
    {id: 'top', en: {label: 'Overhead', phrase: 'top-down overhead view'}, ko: {label: '부감', phrase: '정수리 위 수직 부감'}},
    {id: 'tilt', en: {label: 'Canted', phrase: 'canted dutch angle'}, ko: {label: '사선', phrase: '기울어진 더치 앵글'}},
    {id: 'ots', en: {label: 'Over shoulder', phrase: 'over-the-shoulder framing'}, ko: {label: '어깨 너머', phrase: '어깨 너머 구도'}},
    {id: 'pov', en: {label: 'POV', phrase: 'first-person point of view'}, ko: {label: '시점', phrase: '1인칭 시점'}},
  ],
  lens: [
    {id: '14', en: {label: '14mm', phrase: '14mm ultra-wide lens'}, ko: {label: '14mm', phrase: '14mm 초광각 렌즈'}},
    {id: '24', en: {label: '24mm', phrase: '24mm wide lens'}, ko: {label: '24mm', phrase: '24mm 광각 렌즈'}},
    {id: '35', en: {label: '35mm', phrase: '35mm natural lens'}, ko: {label: '35mm', phrase: '35mm 자연스러운 렌즈'}},
    {id: '50', en: {label: '50mm', phrase: '50mm standard lens'}, ko: {label: '50mm', phrase: '50mm 표준 렌즈'}},
    {id: '85', en: {label: '85mm', phrase: '85mm portrait lens, shallow depth of field'}, ko: {label: '85mm', phrase: '85mm 인물 렌즈, 얕은 심도'}},
    {id: '135', en: {label: '135mm', phrase: '135mm telephoto lens, compressed background'}, ko: {label: '135mm', phrase: '135mm 망원 렌즈, 압축된 배경'}},
    {id: 'macro', en: {label: 'Macro', phrase: 'macro lens'}, ko: {label: '매크로', phrase: '매크로 렌즈'}},
  ],
  move: [
    {id: 'static', en: {label: 'Locked', phrase: 'locked-off static camera'}, ko: {label: '고정', phrase: '움직임 없는 고정 카메라'}},
    {id: 'push', en: {label: 'Push in', phrase: 'slow push-in'}, ko: {label: '푸시 인', phrase: '천천히 다가가는 푸시 인'}},
    {id: 'pull', en: {label: 'Pull out', phrase: 'slow pull-back'}, ko: {label: '풀 아웃', phrase: '천천히 물러나는 풀 아웃'}},
    {id: 'pan', en: {label: 'Pan', phrase: 'smooth horizontal pan'}, ko: {label: '팬', phrase: '부드러운 수평 팬'}},
    {id: 'track', en: {label: 'Track', phrase: 'lateral tracking move'}, ko: {label: '트래킹', phrase: '옆으로 따라가는 트래킹'}},
    {id: 'orbit', en: {label: 'Orbit', phrase: 'slow orbit around the subject'}, ko: {label: '오빗', phrase: '피사체를 도는 느린 오빗'}},
    {id: 'crane', en: {label: 'Rise', phrase: 'rising crane move'}, ko: {label: '크레인', phrase: '위로 솟는 크레인 무브'}},
    {id: 'hand', en: {label: 'Handheld', phrase: 'subtle handheld drift'}, ko: {label: '핸드헬드', phrase: '은은한 핸드헬드 흔들림'}},
  ],
};

/** One option id per axis; a missing axis means Auto (left to the model). */
export type DirectionSelection = Partial<Record<DirectionAxis, string>>;

const SEPARATOR = ', ';

export function findOption(axis: DirectionAxis, id: string | undefined) {
  return id ? DIRECTION_OPTIONS[axis].find((option) => option.id === id) : undefined;
}

/** The camera line for a selection; empty when every axis is Auto. */
export function composeDirection(selection: DirectionSelection, locale: Locale): string {
  const parts = DIRECTION_AXES
    .map((axis) => findOption(axis, selection[axis])?.[locale].phrase)
    .filter((phrase): phrase is string => !!phrase);
  if (!parts.length) return '';
  const text = parts.join(SEPARATOR);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function normalize(text: string) {
  return text.toLowerCase().replace(/[\s.,;·]+/g, ' ').trim();
}

/**
 * Reads a line the picker wrote back into a selection, in either language.
 * Returns null for anything a person wrote, so the picker never claims it.
 */
export function parseDirection(line: string): DirectionSelection | null {
  let rest = normalize(line);
  if (!rest) return null;
  const selection: DirectionSelection = {};
  for (const axis of DIRECTION_AXES) {
    // Longest first so "medium close-up" wins over "medium shot" prefixes.
    const candidates = DIRECTION_OPTIONS[axis]
      .flatMap((option) => (['en', 'ko'] as const).map((locale) => ({id: option.id, phrase: normalize(option[locale].phrase)})))
      .sort((a, b) => b.phrase.length - a.phrase.length);
    const match = candidates.find((candidate) => rest === candidate.phrase || rest.startsWith(candidate.phrase + ' '));
    if (!match) continue;
    selection[axis] = match.id;
    rest = rest.slice(match.phrase.length).trim();
  }
  return rest || !Object.keys(selection).length ? null : selection;
}

function lastLineIndex(lines: string[]) {
  for (let index = lines.length - 1; index >= 0; index -= 1) if (lines[index].trim()) return index;
  return -1;
}

/** The selection the picker last wrote into this camera text, if its line is still the last one. */
export function selectionFromCamera(camera: string): DirectionSelection {
  const lines = camera.split('\n');
  const index = lastLineIndex(lines);
  return (index >= 0 && parseDirection(lines[index])) || {};
}

export type ApplyMode = 'set' | 'append' | 'replace' | 'unchanged' | 'empty' | 'tooLong';

/**
 * What applying `line` to `camera` does. Human-written direction is kept: the
 * line is appended, and only a line the picker itself wrote last is replaced.
 */
export function applyDirection(camera: string, line: string, maxLength = Infinity): {mode: ApplyMode; camera: string} {
  const text = line.replace(/\s+/g, ' ').trim();
  if (!text) return {mode: 'empty', camera};
  const result = (mode: ApplyMode, next: string) => next.length > maxLength ? {mode: 'tooLong' as const, camera} : {mode, camera: next};
  if (!camera.trim()) return result('set', text);
  const lines = camera.split('\n');
  const index = lastLineIndex(lines);
  if (normalize(lines[index]) === normalize(text)) return {mode: 'unchanged', camera};
  if (parseDirection(lines[index])) {
    lines[index] = text;
    return result('replace', lines.join('\n'));
  }
  if (lines.some((existing) => normalize(existing) === normalize(text))) return {mode: 'unchanged', camera};
  return result('append', camera.replace(/\s+$/, '') + '\n' + text);
}
