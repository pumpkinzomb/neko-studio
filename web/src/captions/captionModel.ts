// Subtitle cues for a whole production. Cues are stored relative to a shot so
// they follow that shot when upstream shot lengths or order change. Times are
// integer milliseconds everywhere to keep exports exact.

export type CaptionShot = {id: string; label: string; seconds: number; overlapMs?: number};
export type Cue = {id: string; shotId: string; startMs: number; endMs: number; text: string};

export const CAPTION_STORAGE_VERSION = 1;
export const MAX_CUES = 1000;
export const MAX_TEXT_LENGTH = 500;
export const DEFAULT_CUE_MS = 2000;
export const MAX_READABLE_LINES = 2;

export type ShotSpan = {id: string; label: string; index: number; offsetMs: number; durationMs: number};

/** Lays shots end to end. Invalid or negative lengths count as zero. */
export function layoutShots(shots: readonly CaptionShot[]): Map<string, ShotSpan> {
  const spans = new Map<string, ShotSpan>();
  let offsetMs = 0;
  shots.forEach((shot, index) => {
    const durationMs = shotMs(shot.seconds);
    // A duplicated id keeps its first position; later copies only add time.
    if (!spans.has(shot.id)) spans.set(shot.id, {id: shot.id, label: shot.label, index, offsetMs, durationMs});
    offsetMs += durationMs - Math.min(durationMs / 2, Math.max(0,shot.overlapMs || 0));
  });
  return spans;
}

export function shotMs(seconds: number) {
  return Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : 0;
}

export function totalMs(shots: readonly CaptionShot[]) {
  return shots.reduce((sum, shot) => sum + shotMs(shot.seconds) - Math.min(shotMs(shot.seconds) / 2, Math.max(0,shot.overlapMs || 0)), 0);
}

// ---------------------------------------------------------------------------
// Time text

function pad(value: number, width = 2) {
  return String(value).padStart(width, '0');
}

/** `HH:MM:SS,mmm` for SRT, `HH:MM:SS.mmm` for WebVTT. */
export function formatTimestamp(ms: number, separator: ',' | '.') {
  const safe = Math.max(0, Math.round(ms));
  const hours = Math.floor(safe / 3_600_000);
  const minutes = Math.floor(safe / 60_000) % 60;
  const seconds = Math.floor(safe / 1000) % 60;
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}${separator}${pad(safe % 1000, 3)}`;
}

/** Short editable form: `4.25`, `1:02.5`, `1:00:00`. */
export function formatTime(ms: number) {
  const safe = Math.max(0, Math.round(ms));
  const fraction = safe % 1000 ? `.${pad(safe % 1000, 3).replace(/0+$/, '')}` : '';
  const totalSeconds = Math.floor(safe / 1000);
  if (totalSeconds < 60) return `${totalSeconds}${fraction}`;
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  return hours ? `${hours}:${pad(minutes)}:${pad(seconds)}${fraction}` : `${minutes}:${pad(seconds)}${fraction}`;
}

/** Display clock for labels: `0:04.2`. */
export function formatClock(ms: number) {
  const safe = Math.max(0, Math.round(ms / 100) * 100);
  const totalSeconds = Math.floor(safe / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  return `${minutes}:${pad(totalSeconds % 60)}.${Math.floor((safe % 1000) / 100)}`;
}

const TIME_PATTERN = /^(?:(?:(\d+):)?(\d+):)?(\d+)(?:[.,](\d{1,3}))?$/;

/**
 * Accepts seconds (`4`, `4.5`, `4,5`), `m:ss(.mmm)` and `h:mm:ss(.mmm)`.
 * Returns null for anything else, including negative values.
 */
export function parseTime(input: string): number | null {
  const match = TIME_PATTERN.exec(input.trim());
  if (!match) return null;
  const [, h, m, s, frac] = match;
  const hours = h ? Number(h) : 0;
  const minutes = m ? Number(m) : 0;
  const seconds = Number(s);
  // With a minutes part, seconds must be a clock field.
  if (m !== undefined && seconds >= 60) return null;
  if (h !== undefined && minutes >= 60) return null;
  const ms = frac ? Number(frac.padEnd(3, '0')) : 0;
  const value = ((hours * 60 + minutes) * 60 + seconds) * 1000 + ms;
  return Number.isSafeInteger(value) ? value : null;
}

// ---------------------------------------------------------------------------
// Validation

export type IssueCode =
  | 'missingShot'
  | 'emptyText'
  | 'badRange'
  | 'startsAfterShot'
  | 'textTooLong'
  | 'arrow'
  | 'endsAfterShot'
  | 'overlap'
  | 'tooManyLines';

export type IssueSeverity = 'error' | 'warning';
export type CueIssue = {code: IssueCode; severity: IssueSeverity; params?: Record<string, string | number>};

const ERROR_CODES = new Set<IssueCode>(['missingShot', 'emptyText', 'badRange', 'startsAfterShot', 'textTooLong', 'arrow']);

function issue(code: IssueCode, params?: CueIssue['params']): CueIssue {
  return {code, severity: ERROR_CODES.has(code) ? 'error' : 'warning', params};
}

/** Lines as they will be written: CRLF folded, trailing spaces and blank lines dropped. */
export function cueLines(text: string) {
  return text.replace(/\r\n?/g, '\n').split('\n').map((line) => line.replace(/\s+$/, '')).filter((line) => line.trim() !== '');
}

export type PlacedCue = Cue & {absStartMs: number; absEndMs: number; shot: ShotSpan | null};

export function placeCue(cue: Cue, spans: Map<string, ShotSpan>): PlacedCue {
  const shot = spans.get(cue.shotId) ?? null;
  const offset = shot?.offsetMs ?? 0;
  return {...cue, shot, absStartMs: offset + cue.startMs, absEndMs: offset + cue.endMs};
}

/**
 * Every problem is reported against its cue; nothing is dropped or clamped.
 * Errors block export, warnings are exported as written.
 */
export function validateCues(cues: readonly Cue[], shots: readonly CaptionShot[]): Map<string, CueIssue[]> {
  const spans = layoutShots(shots);
  const issues = new Map<string, CueIssue[]>();
  const add = (id: string, value: CueIssue) => {
    const list = issues.get(id);
    if (list) list.push(value);
    else issues.set(id, [value]);
  };
  const placed: PlacedCue[] = [];
  for (const cue of cues) {
    const span = spans.get(cue.shotId);
    if (!span) add(cue.id, issue('missingShot'));
    const lines = cueLines(cue.text);
    if (!lines.length) add(cue.id, issue('emptyText'));
    if (cue.text.length > MAX_TEXT_LENGTH) add(cue.id, issue('textTooLong', {max: MAX_TEXT_LENGTH}));
    if (cue.text.includes('-->')) add(cue.id, issue('arrow'));
    if (lines.length > MAX_READABLE_LINES) add(cue.id, issue('tooManyLines', {lines: lines.length}));
    const rangeOk = cue.endMs > cue.startMs;
    if (!rangeOk) add(cue.id, issue('badRange'));
    if (span) {
      if (cue.startMs >= span.durationMs) add(cue.id, issue('startsAfterShot', {length: formatTime(span.durationMs)}));
      else if (cue.endMs > span.durationMs) add(cue.id, issue('endsAfterShot', {length: formatTime(span.durationMs)}));
      if (rangeOk) placed.push(placeCue(cue, spans));
    }
  }
  placed.sort((a, b) => a.absStartMs - b.absStartMs || a.absEndMs - b.absEndMs);
  const overlapping = new Set<string>();
  for (let i = 0; i < placed.length; i++) {
    for (let j = i + 1; j < placed.length && placed[j].absStartMs < placed[i].absEndMs; j++) {
      overlapping.add(placed[i].id);
      overlapping.add(placed[j].id);
    }
  }
  for (const id of overlapping) add(id, issue('overlap'));
  return issues;
}

export function countIssues(issues: Map<string, CueIssue[]>) {
  let errors = 0;
  let warnings = 0;
  for (const list of issues.values()) {
    if (list.some((value) => value.severity === 'error')) errors++;
    else if (list.length) warnings++;
  }
  return {errors, warnings};
}

/** Production-time order, then shot order for cues on missing shots, which sort last. */
export function orderCues(cues: readonly Cue[], shots: readonly CaptionShot[]): PlacedCue[] {
  const spans = layoutShots(shots);
  return cues
    .map((cue) => placeCue(cue, spans))
    .sort((a, b) => {
      if (!a.shot !== !b.shot) return a.shot ? -1 : 1;
      return a.absStartMs - b.absStartMs || a.absEndMs - b.absEndMs || a.id.localeCompare(b.id);
    });
}

/** Cues showing at a production time, for the preview overlay. */
export function activeCues(cues: readonly Cue[], shots: readonly CaptionShot[], atMs: number): PlacedCue[] {
  return orderCues(cues, shots).filter((cue) => cue.shot && cue.endMs > cue.startMs && atMs >= cue.absStartMs && atMs < cue.absEndMs);
}

// ---------------------------------------------------------------------------
// Export

export type SubtitleFormat = 'srt' | 'vtt';

export type ExportResult = {ok: true; text: string; count: number} | {ok: false; blocked: number};

function escapeVtt(line: string) {
  return line.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Refuses while any cue has an error, so a file never silently loses a cue. */
export function buildSubtitles(format: SubtitleFormat, cues: readonly Cue[], shots: readonly CaptionShot[]): ExportResult {
  const {errors} = countIssues(validateCues(cues, shots));
  if (errors) return {ok: false, blocked: errors};
  const ordered = orderCues(cues, shots);
  const separator = format === 'srt' ? ',' : '.';
  const blocks = ordered.map((cue, index) => {
    const lines = cueLines(cue.text).map((line) => (format === 'vtt' ? escapeVtt(line) : line));
    const timing = `${formatTimestamp(cue.absStartMs, separator)} --> ${formatTimestamp(cue.absEndMs, separator)}`;
    return [String(index + 1), timing, ...lines].join('\n');
  });
  const body = blocks.join('\n\n');
  const text = format === 'vtt' ? `WEBVTT\n\n${body}${body ? '\n' : ''}` : body ? `${body}\n` : '';
  return {ok: true, text, count: ordered.length};
}

/** UTF-8 bytes. SRT gets a byte order mark because many players guess the encoding otherwise. */
export function subtitleBlobParts(format: SubtitleFormat, text: string): string[] {
  return format === 'srt' ? ['﻿', text] : [text];
}

export function subtitleMime(format: SubtitleFormat) {
  return format === 'srt' ? 'application/x-subrip;charset=utf-8' : 'text/vtt;charset=utf-8';
}

export function subtitleFileName(title: string, format: SubtitleFormat) {
  const base = title
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 80)
    .trim();
  return `${base || 'subtitles'}.${format}`;
}

// ---------------------------------------------------------------------------
// Editing helpers

export function newCueId() {
  try {
    return crypto.randomUUID();
  } catch {
    return `cue-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

/**
 * A new cue for a shot: at the playhead when it is inside the shot, otherwise
 * right after the shot's last cue.
 */
export function draftCue(shot: ShotSpan, cues: readonly Cue[], id: string, playheadMs?: number): Cue {
  const inShot = cues.filter((cue) => cue.shotId === shot.id);
  let startMs: number;
  if (playheadMs !== undefined && playheadMs >= shot.offsetMs && playheadMs < shot.offsetMs + shot.durationMs) {
    startMs = playheadMs - shot.offsetMs;
  } else {
    startMs = inShot.reduce((latest, cue) => Math.max(latest, cue.endMs), 0);
  }
  if (startMs >= shot.durationMs) startMs = Math.max(0, shot.durationMs - Math.min(DEFAULT_CUE_MS, shot.durationMs || DEFAULT_CUE_MS));
  const endMs = shot.durationMs > startMs ? Math.min(startMs + DEFAULT_CUE_MS, shot.durationMs) : startMs + DEFAULT_CUE_MS;
  return {id, shotId: shot.id, startMs, endMs, text: ''};
}

// ---------------------------------------------------------------------------
// Persistence

export type CaptionStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function captionStorageKey(projectId: string, productionId: string) {
  return `neko-studio.captions.v${CAPTION_STORAGE_VERSION}.${encodeURIComponent(projectId || '_scratch')}.${encodeURIComponent(productionId || '_default')}`;
}

function isCue(value: unknown): value is Cue {
  if (!value || typeof value !== 'object') return false;
  const cue = value as Record<string, unknown>;
  return (
    typeof cue.id === 'string' && cue.id !== '' &&
    typeof cue.shotId === 'string' &&
    typeof cue.text === 'string' &&
    Number.isSafeInteger(cue.startMs) && (cue.startMs as number) >= 0 &&
    Number.isSafeInteger(cue.endMs) && (cue.endMs as number) >= 0
  );
}

/** Reads stored cues. Cues for shots that no longer exist are kept for review. */
export function parseStoredCues(raw: string | null | undefined): Cue[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!data || typeof data !== 'object') return [];
  const {version, cues} = data as {version?: unknown; cues?: unknown};
  if (version !== CAPTION_STORAGE_VERSION || !Array.isArray(cues)) return [];
  const seen = new Set<string>();
  const result: Cue[] = [];
  for (const value of cues) {
    if (!isCue(value) || seen.has(value.id)) continue;
    seen.add(value.id);
    result.push({id: value.id, shotId: value.shotId, startMs: value.startMs, endMs: value.endMs, text: value.text});
    if (result.length >= MAX_CUES) break;
  }
  return result;
}

export function readCues(storage: CaptionStorage | undefined, projectId: string, productionId: string): Cue[] {
  try {
    return parseStoredCues(storage?.getItem(captionStorageKey(projectId, productionId)));
  } catch {
    return [];
  }
}

export function writeCues(storage: CaptionStorage | undefined, projectId: string, productionId: string, cues: readonly Cue[]): boolean {
  if (!storage) return false;
  try {
    const key = captionStorageKey(projectId, productionId);
    if (!cues.length) storage.removeItem(key);
    else storage.setItem(key, JSON.stringify({version: CAPTION_STORAGE_VERSION, cues}));
    return true;
  } catch {
    return false;
  }
}
