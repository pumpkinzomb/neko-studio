// Browser side of the AI director: turns a checked answer into an editor plan
// and runs it through the editor's own validation. Server answers and pasted
// answers take the same path.
import {
  buildDirectorBrief,
  checkDirectorRequest,
  parseDirectorAnswer,
  type DirectorAnswerIssue,
  type DirectorPlan,
  type DirectorRequest,
} from '../director-core.mjs';
import type {Locale} from './i18n';
import {
  isValidDuration,
  newBeatId,
  PRESETS,
  SHOT_PLAN_VERSION,
  validatePlan,
  type PresetId,
  type ShotPlan,
} from './shotPlan';

export type {DirectorRequest} from '../director-core.mjs';
export {buildDirectorBrief, checkDirectorRequest};

export type CandidateIssue = DirectorAnswerIssue | 'editor';
export type CandidateResult = {ok: true; plan: ShotPlan} | {ok: false; code: CandidateIssue; path: string};

/** The request for the current editor settings. Invalid lengths fall back to the preset's. */
export function directorRequest(idea: string, preset: PresetId, duration: number, language: Locale): DirectorRequest {
  return {
    idea: idea.trim(),
    preset,
    duration: isValidDuration(duration) ? duration : PRESETS[preset].duration,
    language,
  };
}

export function toShotPlan(plan: DirectorPlan, makeId: () => string = newBeatId): ShotPlan {
  return {
    version: SHOT_PLAN_VERSION,
    preset: plan.preset,
    duration: plan.duration,
    scene: plan.scene,
    style: plan.style,
    subject: plan.subject,
    background: plan.background,
    beats: plan.beats.map((beat) => ({id: makeId(), start: beat.start, end: beat.end, camera: beat.camera, action: beat.action})),
    sound: plan.sound,
    avoid: plan.avoid,
  };
}

/** Checks raw answer text (pasted, or the model's reply) for `request`. */
export function checkAnswer(raw: unknown, request: DirectorRequest, makeId: () => string = newBeatId): CandidateResult {
  const answer = parseDirectorAnswer(raw, request);
  if (!answer.ok) return answer;
  const plan = toShotPlan(answer.plan, makeId);
  const issue = validatePlan(plan).find((item) => item.severity === 'error');
  if (issue) return {ok: false, code: 'editor', path: issue.code};
  return {ok: true, plan};
}

/**
 * Re-checks a plan the server already checked, so a tampered or stale server
 * cannot hand the editor something the paste route would reject.
 */
export function checkServerPlan(value: unknown, request: DirectorRequest, makeId: () => string = newBeatId): CandidateResult {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {ok: false, code: 'json', path: ''};
  const {preset, duration, ...rest} = value as Record<string, unknown>;
  if (preset !== request.preset || duration !== request.duration) return {ok: false, code: 'fieldType', path: 'preset'};
  return checkAnswer(JSON.stringify(rest), request, makeId);
}
