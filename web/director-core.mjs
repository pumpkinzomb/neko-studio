// AI director: the request shape, the instructions sent to the model and the
// strict check of its answer. Shared by the server route and the browser, so
// a pasted answer from an external agent goes through the same check as a
// server call. Pure: no network, no storage.

export const DIRECTOR_PRESETS = ['film', 'anime', 'ad'];
export const DIRECTOR_LANGUAGES = ['en', 'ko'];
export const DIRECTOR_MIN_DURATION = 1;
export const DIRECTOR_MAX_DURATION = 60;
export const DIRECTOR_MAX_BEATS = 12;
export const DIRECTOR_MAX_IDEA = 500;
export const DIRECTOR_MAX_ANSWER = 32_000;
export const DIRECTOR_LIMITS = {
  scene: 400,
  style: 300,
  subject: 400,
  background: 300,
  sound: 300,
  avoid: 300,
  camera: 200,
  action: 300,
};

const TOP_FIELDS = ['scene', 'style', 'subject', 'background', 'beats', 'sound', 'avoid'];
const REQUIRED_TEXT = ['scene', 'style', 'subject', 'background'];
const OPTIONAL_TEXT = ['sound', 'avoid'];
const BEAT_FIELDS = ['start', 'end', 'camera', 'action'];

const LANGUAGE_NAMES = {en: 'English', ko: 'Korean (한국어)'};

// One short block per genre. Each says what the genre needs that the others don't.
const GENRE_DIRECTIONS = {
  film: [
    'Genre: live-action film.',
    'Use real camera language (lens feel, eye level, push-in, cut, over-the-shoulder) and motivated lighting.',
    'Keep physics and performance believable; prefer small, readable actions.',
    'One location, one continuous moment.',
  ],
  anime: [
    'Genre: 2D hand-drawn anime.',
    'Lock character design: hair, eye and outfit colors must be stated in subject and never change.',
    'Use clear poses, expressive timing and simple anime camera moves (pan, tilt, tracking, hold).',
    'Never photoreal or 3D.',
  ],
  ad: [
    'Genre: product commercial.',
    'The product is the subject: describe its exact shape, material and color, with no readable brand text unless the idea names it.',
    'Build to a clear reveal and end on a still hero shot for at least the last second.',
    'Clean studio or lifestyle lighting; no clutter.',
  ],
};

/** Returns an issue code for a bad request, or null. */
export function checkDirectorRequest(value) {
  if (!isRecord(value)) return 'request';
  if (typeof value.idea !== 'string') return 'idea';
  const idea = value.idea.trim();
  if (!idea || idea.length > DIRECTOR_MAX_IDEA) return 'idea';
  if (!DIRECTOR_PRESETS.includes(value.preset)) return 'preset';
  if (!Number.isInteger(value.duration) || value.duration < DIRECTOR_MIN_DURATION || value.duration > DIRECTOR_MAX_DURATION) return 'duration';
  if (!DIRECTOR_LANGUAGES.includes(value.language)) return 'language';
  return null;
}

/** Copies only the known request fields. Call after checkDirectorRequest. */
export function normalizeDirectorRequest(value) {
  return {idea: value.idea.trim(), preset: value.preset, duration: value.duration, language: value.language};
}

export function maxBeatsFor(duration) {
  // At least half a second per beat, and no more than the editor allows.
  return Math.max(1, Math.min(DIRECTOR_MAX_BEATS, Math.floor(duration * 2)));
}

function suggestedBeats(duration) {
  if (duration <= 2) return '1-2';
  if (duration <= 6) return '2-3';
  if (duration <= 12) return '3-4';
  return '4-6';
}

/** System and user messages. Short on purpose: the schema does most of the work. */
export function buildDirectorMessages(request) {
  const {idea, preset, duration, language} = request;
  const system = [
    'You are a film director planning ONE continuous shot for an AI video generator.',
    ...GENRE_DIRECTIONS[preset],
    'Reply with one JSON object only. No markdown, no comments, no extra keys.',
  ].join('\n');
  const limit = (field) => `string, max ${DIRECTOR_LIMITS[field]} chars`;
  const user = [
    `Idea: ${JSON.stringify(idea)}`,
    `Length: ${duration} seconds. Write every text value in ${LANGUAGE_NAMES[language]}.`,
    '',
    'JSON shape:',
    '{',
    `  "scene": ${limit('scene')}, one sentence,`,
    `  "style": ${limit('style')}, the look,`,
    `  "subject": ${limit('subject')}, fixed appearance that must not change,`,
    `  "background": ${limit('background')}, fixed setting,`,
    `  "beats": [{"start": number, "end": number, "camera": ${limit('camera')}, "action": ${limit('action')}}],`,
    `  "sound": ${limit('sound')}, may be "",`,
    `  "avoid": ${limit('avoid')}, comma-separated things never to show, may be ""`,
    '}',
    '',
    'Timeline rules:',
    `- ${suggestedBeats(duration)} beats (max ${maxBeatsFor(duration)}), in order.`,
    `- First start is 0, each start equals the previous end, last end is exactly ${duration}.`,
    '- Times in seconds, whole or .5 steps; every beat has camera and action.',
    '- No on-screen text or subtitles unless the idea asks for them.',
  ].join('\n');
  return {system, user};
}

/** One text block for copying into an external agent. */
export function buildDirectorBrief(request) {
  const {system, user} = buildDirectorMessages(request);
  return `${system}\n\n${user}`;
}

/**
 * Strictly checks a model answer for this request.
 * Returns {ok: true, plan} with plan fields ready for the editor (no beat ids),
 * or {ok: false, code, path}.
 */
export function parseDirectorAnswer(raw, request) {
  if (typeof raw !== 'string') return fail('json');
  if (raw.length > DIRECTOR_MAX_ANSWER) return fail('tooLarge');
  let value;
  try {
    value = JSON.parse(stripFence(raw));
  } catch {
    return fail('json');
  }
  if (!isRecord(value)) return fail('json');
  for (const key of Object.keys(value)) if (!TOP_FIELDS.includes(key)) return fail('unknownField', key);
  for (const key of TOP_FIELDS) if (!(key in value)) return fail('missingField', key);

  const plan = {};
  for (const field of [...REQUIRED_TEXT, ...OPTIONAL_TEXT]) {
    const text = value[field];
    if (typeof text !== 'string') return fail('fieldType', field);
    const cleaned = cleanText(text);
    if (!cleaned && REQUIRED_TEXT.includes(field)) return fail('fieldEmpty', field);
    if (cleaned.length > DIRECTOR_LIMITS[field]) return fail('fieldTooLong', field);
    plan[field] = cleaned;
  }

  const beats = value.beats;
  if (!Array.isArray(beats) || !beats.length || beats.length > maxBeatsFor(request.duration)) return fail('beatCount', 'beats');
  const parsed = [];
  for (let index = 0; index < beats.length; index++) {
    const beat = beats[index];
    const at = (field) => `beats[${index}]${field ? '.' + field : ''}`;
    if (!isRecord(beat)) return fail('fieldType', at());
    for (const key of Object.keys(beat)) if (!BEAT_FIELDS.includes(key)) return fail('unknownField', at(key));
    for (const key of BEAT_FIELDS) if (!(key in beat)) return fail('missingField', at(key));
    for (const field of ['start', 'end']) {
      const time = beat[field];
      if (typeof time !== 'number' || !Number.isFinite(time) || !Number.isInteger(time * 2)) return fail('beatTime', at(field));
    }
    for (const field of ['camera', 'action']) {
      if (typeof beat[field] !== 'string') return fail('fieldType', at(field));
      const cleaned = cleanText(beat[field]);
      if (!cleaned) return fail('fieldEmpty', at(field));
      if (cleaned.length > DIRECTOR_LIMITS[field]) return fail('fieldTooLong', at(field));
    }
    const expectedStart = index === 0 ? 0 : parsed[index - 1].end;
    if (beat.start !== expectedStart) return fail('timeline', at('start'));
    if (beat.end <= beat.start || beat.end > request.duration) return fail('timeline', at('end'));
    parsed.push({start: beat.start, end: beat.end, camera: cleanText(beat.camera), action: cleanText(beat.action)});
  }
  if (parsed[parsed.length - 1].end !== request.duration) return fail('timeline', `beats[${parsed.length - 1}].end`);

  return {
    ok: true,
    plan: {
      preset: request.preset,
      duration: request.duration,
      scene: plan.scene,
      style: plan.style,
      subject: plan.subject,
      background: plan.background,
      beats: parsed,
      sound: plan.sound,
      avoid: plan.avoid,
    },
  };
}

function fail(code, path = '') {
  return {ok: false, code, path};
}

// Models often wrap JSON in a single fenced block despite instructions.
function stripFence(raw) {
  const text = raw.trim();
  const match = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n?```$/i.exec(text);
  return match ? match[1] : text;
}

// Single line, no control characters.
function cleanText(value) {
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
