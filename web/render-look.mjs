// Shape rules for a job rendered on the user's PC (agent_runtime.local_render),
// shared by the account server (render-jobs.mjs) and the browser that builds the
// job (src/PcRender.tsx). validateCut checks timing and paths; this checks the
// objects the renderer reads by key, so a queued job never fails on the PC with
// a KeyError/TypeError. Each rule names the Python code it protects.
// Returns null when the job is fine, or a short problem string (English, for logs and tests).

import {pictureLookIssue,shapeIssue} from './timeline.mjs';

/** Caption styles the renderer draws: social/plain use social_frame.py, the rest render_caption_image. */
export const RENDER_STYLES = ['social', 'plain', 'classic', 'lyric', 'focus'];
const POSITIONS = ['top', 'center', 'bottom'];

const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isNum = (v, min, max) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const isInt = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
const optional = (v, check) => v === undefined || v === null || check(v);

/** {x,y} in 0..1, optional integer size 30..100 (social_frame.xy / font_scale). */
const point = (p) => isObject(p) && isNum(p.x, 0, 1) && isNum(p.y, 0, 1) && (p.size === undefined || isInt(p.size, 30, 100));
/** Margins as fractions of the frame (social_frame.social_layer: 0..0.30, render_caption_image: 0..0.39). */
const margins = (safe, max) => isObject(safe) && ['top', 'bottom', 'left', 'right'].every((k) => isNum(safe[k], 0, max));

/** look.music is not used; job.music is the replacement soundtrack checked by validateCut. */
export function renderLookProblem(job) {
  if (!isObject(job)) return 'job';
  const {look, shots} = job;
  // local_render.run_payload reads job['look'] and look['output'][…] directly.
  if (!isObject(look)) return 'look';
  const out = look.output;
  if (!isObject(out) || out.resolution === undefined || out.fps === undefined || out.quality === undefined) return 'look.output';
  const style = look.style ?? 'classic';
  if (!RENDER_STYLES.includes(style)) return 'look.style';
  const social = style === 'social' || style === 'plain';
  // social_layer reads look["safe"] for every caption, heading and story frame.
  if (social ? !margins(look.safe, 0.3) : !optional(look.safe, (s) => margins(s, 0.39))) return 'look.safe';
  if (look.heading !== undefined && (typeof look.heading !== 'string' || look.heading.length > 70 || look.heading.split('\n').length > 2)) return 'look.heading';
  if (!optional(look.headingPoint, point)) return 'look.headingPoint';
  if (!optional(look.headingStyle, isObject)) return 'look.headingStyle';
  if (look.sourceAspect !== undefined && !isNum(look.sourceAspect, 0.25, 4)) return 'look.sourceAspect';
  const count = Array.isArray(shots) ? shots.length : 0;
  if (!optional(look.framing, (f) => Array.isArray(f) && f.length === count && f.every((p) => p === null || (isObject(p) && isNum(p.x, 0, 1) && isNum(p.y, 0, 1))))) return 'look.framing';
  // social_layer calls story.get(…); cut_render._story_entries reads story['credits'] and story['at'] on social cuts.
  const story = look.story;
  if (story !== undefined && story !== null && story !== false) {
    if (!isObject(story)) return 'look.story';
    if (Object.keys(story).length && style === 'social') {
      if (!Array.isArray(story.credits) || story.credits.length !== count || !story.credits.every((c) => typeof c === 'string' && c.length <= 52 && !c.includes('\n'))) return 'look.story.credits';
      if (!isInt(story.at, 0, 3_600_000) || (story.ending !== undefined && (typeof story.ending !== 'string' || story.ending.length > 70))) return 'look.story.at';
    }
  }
  // edit_layers.compose/video_stack call .get on every layer and index image/badge positions.
  const layers = look.layers;
  if (layers !== undefined) {
    if (!Array.isArray(layers) || layers.length > 52) return 'look.layers';
    for (const layer of layers) {
      if (!isObject(layer) || typeof layer.kind !== 'string') return 'look.layers';
      if (['image', 'badge'].includes(layer.kind) && !POSITIONS.includes(layer.position)) return 'look.layers.position';
      if (layer.typography !== undefined && !isObject(layer.typography)) return 'look.layers.typography';
      // _picture_look reads both by key and draws them on video and picture layers only.
      if (pictureLookIssue(layer) || (layer.crop || layer.frame) && !['video', 'picture'].includes(layer.kind)) return 'look.layers.crop';
      if (layer.kind === 'shape' && (!layer.shape || shapeIssue(layer.shape))) return 'look.layers.shape';
    }
  }
  // _write_caption_track calls typography.get(...) and _parse_cues reads direction as an object.
  for (const shot of Array.isArray(shots) ? shots : []) {
    for (const cue of Array.isArray(shot?.cues) ? shot.cues : []) {
      if (!optional(cue.typography, isObject) || !optional(cue.point, point) || (cue.direction !== undefined && !isObject(cue.direction))) return 'cue';
    }
  }
  return null;
}
