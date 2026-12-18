export type DirectorPreset = 'film' | 'anime' | 'ad';
export type DirectorLanguage = 'en' | 'ko';
export type DirectorRequest = {idea: string; preset: DirectorPreset; duration: number; language: DirectorLanguage};
export type DirectorRequestIssue = 'request' | 'idea' | 'preset' | 'duration' | 'language';
export type DirectorBeat = {start: number; end: number; camera: string; action: string};
export type DirectorPlan = {
  preset: DirectorPreset;
  duration: number;
  scene: string;
  style: string;
  subject: string;
  background: string;
  beats: DirectorBeat[];
  sound: string;
  avoid: string;
};
export type DirectorAnswerIssue =
  | 'json'
  | 'tooLarge'
  | 'unknownField'
  | 'missingField'
  | 'fieldType'
  | 'fieldEmpty'
  | 'fieldTooLong'
  | 'beatCount'
  | 'beatTime'
  | 'timeline';
export type DirectorAnswer = {ok: true; plan: DirectorPlan} | {ok: false; code: DirectorAnswerIssue; path: string};

export const DIRECTOR_PRESETS: readonly DirectorPreset[];
export const DIRECTOR_LANGUAGES: readonly DirectorLanguage[];
export const DIRECTOR_MIN_DURATION: number;
export const DIRECTOR_MAX_DURATION: number;
export const DIRECTOR_MAX_BEATS: number;
export const DIRECTOR_MAX_IDEA: number;
export const DIRECTOR_MAX_ANSWER: number;
export const DIRECTOR_LIMITS: Readonly<Record<'scene' | 'style' | 'subject' | 'background' | 'sound' | 'avoid' | 'camera' | 'action', number>>;

export function checkDirectorRequest(value: unknown): DirectorRequestIssue | null;
export function normalizeDirectorRequest(value: DirectorRequest): DirectorRequest;
export function maxBeatsFor(duration: number): number;
export function buildDirectorMessages(request: DirectorRequest): {system: string; user: string};
export function buildDirectorBrief(request: DirectorRequest): string;
export function parseDirectorAnswer(raw: unknown, request: DirectorRequest): DirectorAnswer;
