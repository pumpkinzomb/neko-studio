// UI chrome for the subtitle editor only. Cue text, shot labels and titles are
// user content and never go through these dictionaries.
import type {Locale} from '../i18n';
import type {IssueCode} from './captionModel';

const en = {
  heading: 'Subtitles',
  summaryEmpty: 'No cues yet',
  summary: 'Cues: {count} · {duration}',
  needsFix: '{count} need fixing',
  warnings: '{count} to review',
  exportSrt: 'SRT',
  exportVtt: 'WebVTT',
  exportLabel: 'Download {format} subtitles',
  exportBlocked: 'Fix {count} flagged cues before exporting. Nothing is left out silently.',
  exportEmpty: 'Add a cue to export subtitles.',
  exported: 'Saved {count} cues to {file}.',
  chooseVideo: 'Preview with a local video',
  chooseVideoHint: 'The file stays on this device and is never uploaded.',
  replaceVideo: 'Replace video',
  removeVideo: 'Close video',
  videoLabel: 'Subtitle preview for {name}',
  videoLengthMismatch: 'Video is {video}, shots total {shots}.',
  videoError: 'This browser cannot play that file.',
  noShots: 'Apply a shot plan to add subtitles.',
  shotRange: '{start}–{end}',
  shotEmpty: 'No cues',
  addCue: 'Add cue',
  addCueTo: 'Add cue to {shot}',
  orphanHeading: 'Cues on removed shots',
  orphanHint: 'Their shot is gone from the plan. Move each to a shot or remove it.',
  moveTo: 'Move to shot',
  moveToPlaceholder: 'Choose shot…',
  cueLabel: 'Cue {number}',
  jump: 'Jump to {time}',
  start: 'Start',
  end: 'End',
  seconds: '{seconds}s',
  cueLength: 'On screen for {seconds}s',
  startLabel: 'Start of cue {number}, seconds into the shot',
  endLabel: 'End of cue {number}, seconds into the shot',
  timeInvalid: 'Use seconds like 2.5 or 1:02.5',
  setStart: 'Set start to playhead',
  setEnd: 'Set end to playhead',
  textLabel: 'Text of cue {number}',
  textPlaceholder: 'Subtitle text. Press Enter for a second line.',
  remove: 'Remove cue {number}',
  removed: 'Cue removed.',
  undo: 'Undo',
  dismiss: 'Dismiss',
  storageUnavailable: 'This browser is not saving subtitles. Export before leaving.',
  savedLocally: 'Saved in this browser only.',
  issue_missingShot: 'Its shot was removed from the plan.',
  issue_emptyText: 'Text is empty.',
  issue_badRange: 'End must be after start.',
  issue_startsAfterShot: 'Starts after the shot ends ({length}s).',
  issue_textTooLong: 'Longer than {max} characters.',
  issue_arrow: 'Text cannot contain “-->”.',
  issue_endsAfterShot: 'Runs past the shot end ({length}s) into the next shot.',
  issue_overlap: 'Overlaps another cue.',
  issue_tooManyLines: '{lines} lines are hard to read. Two is the usual limit.',
};

export type CaptionKey = keyof typeof en;

const ko: Record<CaptionKey, string> = {
  heading: '자막',
  summaryEmpty: '아직 자막이 없습니다',
  summary: '자막 {count}개 · {duration}',
  needsFix: '{count}개 수정 필요',
  warnings: '{count}개 확인 필요',
  exportSrt: 'SRT',
  exportVtt: 'WebVTT',
  exportLabel: '{format} 자막 내려받기',
  exportBlocked: '표시된 자막 {count}개를 고쳐야 내보낼 수 있습니다. 몰래 빠지는 자막은 없습니다.',
  exportEmpty: '자막을 추가하면 내보낼 수 있습니다.',
  exported: '자막 {count}개를 {file}(으)로 저장했습니다.',
  chooseVideo: '내 기기 영상으로 미리 보기',
  chooseVideoHint: '파일은 이 기기에만 있고 업로드되지 않습니다.',
  replaceVideo: '영상 바꾸기',
  removeVideo: '영상 닫기',
  videoLabel: '{name} 자막 미리 보기',
  videoLengthMismatch: '영상은 {video}, 샷 합계는 {shots}입니다.',
  videoError: '이 브라우저에서 재생할 수 없는 파일입니다.',
  noShots: '샷 계획을 적용하면 자막을 추가할 수 있습니다.',
  shotRange: '{start}–{end}',
  shotEmpty: '자막 없음',
  addCue: '자막 추가',
  addCueTo: '{shot}에 자막 추가',
  orphanHeading: '삭제된 샷의 자막',
  orphanHint: '계획에서 샷이 사라졌습니다. 다른 샷으로 옮기거나 삭제하세요.',
  moveTo: '옮길 샷',
  moveToPlaceholder: '샷 선택…',
  cueLabel: '자막 {number}',
  jump: '{time}(으)로 이동',
  start: '시작',
  end: '끝',
  seconds: '{seconds}초',
  cueLength: '{seconds}초 동안 표시',
  startLabel: '자막 {number} 시작, 샷 기준 초',
  endLabel: '자막 {number} 끝, 샷 기준 초',
  timeInvalid: '2.5 또는 1:02.5처럼 입력하세요',
  setStart: '재생 위치를 시작으로',
  setEnd: '재생 위치를 끝으로',
  textLabel: '자막 {number} 내용',
  textPlaceholder: '자막 내용. Enter로 두 번째 줄을 넣습니다.',
  remove: '자막 {number} 삭제',
  removed: '자막을 삭제했습니다.',
  undo: '되돌리기',
  dismiss: '닫기',
  storageUnavailable: '이 브라우저는 자막을 저장하지 않습니다. 나가기 전에 내보내세요.',
  savedLocally: '이 브라우저에만 저장됩니다.',
  issue_missingShot: '계획에서 이 샷이 삭제되었습니다.',
  issue_emptyText: '내용이 비어 있습니다.',
  issue_badRange: '끝이 시작보다 뒤여야 합니다.',
  issue_startsAfterShot: '샷이 끝난 뒤({length}초)에 시작합니다.',
  issue_textTooLong: '{max}자를 넘습니다.',
  issue_arrow: '내용에 “-->”를 쓸 수 없습니다.',
  issue_endsAfterShot: '샷 끝({length}초)을 넘어 다음 샷까지 이어집니다.',
  issue_overlap: '다른 자막과 겹칩니다.',
  issue_tooManyLines: '{lines}줄은 읽기 어렵습니다. 보통 두 줄까지 씁니다.',
};

export const CAPTION_DICTIONARIES: Record<Locale, Record<CaptionKey, string>> = {en, ko};

export type CaptionTranslate = (key: CaptionKey, params?: Record<string, string | number>) => string;

export function captionTranslator(locale: Locale): CaptionTranslate {
  const dictionary = CAPTION_DICTIONARIES[locale] ?? en;
  return (key, params) => {
    const template = dictionary[key] ?? en[key] ?? key;
    if (!params) return template;
    return template.replace(/\{(\w+)\}/g, (match, name: string) => (Object.hasOwn(params, name) ? String(params[name]) : match));
  };
}

export function issueKey(code: IssueCode): CaptionKey {
  return `issue_${code}`;
}
