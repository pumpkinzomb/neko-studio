/**
 * What the example project holds: clip order, captions, the conversation and the peak data behind the waveforms.
 * All of it is made up for the picture. Nothing is measured from, or heard in, a real recording.
 */
import type {MusicMap, Point} from '../src/musicMap';
import type {Draft} from '../src/manualModel';
import type {PdMessage} from '../src/PdChat';

/** One still per clip, in footage/. */
export type Shot = 'hide' | 'peek' | 'paw' | 'out';
export type Lang = 'ko' | 'en';
export const PROJECT = 'editor-example';
/** Clip order after the first decision: nobody behind the bag, then a face. */
export const CUTS: {shot: Shot; ms: number}[] = [{shot: 'hide', ms: 3200}, {shot: 'peek', ms: 4600}, {shot: 'paw', ms: 2400}, {shot: 'out', ms: 2800}];
/** The playhead rests in the second clip, where the kitten's face is in view. */
export const PLAYHEAD = 6300;

const TEXT = {
  ko: {title: '봉투 뒤의 고양이', clips: ['봉투 뒤에 숨기', '얼굴 빼꼼', '앞발 쭉', '창가에 앉기'], captions: ['어디 갔지?', '어, 찾았다!', '', '이제 나왔네'],
    ask: '어디서 시작할지 모르겠어. 고양이가 나타나는 순간을 살리고 싶어.', reply: '‘봉투 뒤에 숨기’ 컷을 맨 앞에 놓고, 바로 다음에 ‘얼굴 빼꼼’을 이었어요. 잠깐 찾다 보면 얼굴이 나타나요.'},
  en: {title: 'Behind the bag', clips: ['Hiding', 'Peekaboo', 'Paw out', 'By the window'], captions: ['Where did you go?', 'Oh, there you are!', '', 'Out at last'],
    ask: 'I don’t know where to start. I want to make the most of the moment the kitten shows up.', reply: 'I put “Hiding” first and “Peekaboo” right after it, so we look around for a while before the face appears.'},
};
/** Caption times inside each clip. The example voice speaks only here. */
const LINES: ([number, number] | null)[] = [[700, 2600], [500, 3300], null, [500, 2300]];

export const videoPath = (shot: Shot) => `uploads/${shot}.webm`;
export const title = (lang: Lang) => TEXT[lang].title;
export const draft = (lang: Lang): Draft => ({
  version: 1, heading: '', overlays: [],
  clips: CUTS.map(({shot, ms}, i) => {
    const line = LINES[i];
    return {id: 'cut-' + shot, name: TEXT[lang].clips[i], path: videoPath(shot), startMs: 0, durationMs: ms, fit: false, focusX: 0.5,
      cues: line ? [{startMs: line[0], endMs: line[1], text: TEXT[lang].captions[i], typography: {size: 46}}] : []};
  }),
});
/** One edit: revision 1 is the clips as they were added, revision 2 is this order. */
export const REVISION = 2;
export const messages = (lang: Lang): PdMessage[] => [
  {id: 1, role: 'user', author: '', text: TEXT[lang].ask, createdAt: '2026-01-01T12:00:00.000Z'},
  {id: 2, role: 'assistant', author: 'AI PD', text: TEXT[lang].reply, createdAt: '2026-01-01T12:00:20.000Z', meta: {stage: 'review', revisionBefore: 1, revisionAfter: REVISION}},
];

/**
 * Syllables per phrase as [start ms, length ms, loudness], written by hand for each clip: uneven lengths, a held
 * vowel, a breath before the stressed word, and silence. No loop and no sine envelope, so nothing repeats.
 */
const SPEECH: Partial<Record<Shot, [number, number, number][]>> = {
  hide: [[720, 130, 0.34], [862, 96, 0.5], [985, 178, 0.41], [1420, 84, 0.3], [1512, 146, 0.62], [1672, 110, 0.48], [1806, 92, 0.36], [2075, 128, 0.58], [2214, 266, 0.33]],
  peek: [[520, 470, 0.86], [1290, 104, 0.4], [1410, 158, 0.55], [1748, 92, 0.42], [1850, 236, 0.93], [2110, 88, 0.38], [2316, 122, 0.67], [2452, 170, 0.74], [2640, 410, 0.35]],
  out: [[540, 118, 0.38], [672, 90, 0.31], [778, 210, 0.52], [1165, 134, 0.44], [1312, 82, 0.29], [1530, 160, 0.47], [1704, 104, 0.35], [1822, 350, 0.27]],
};
/** Single sounds in the place itself: paper rustling, a paw on the floor. */
const PLACE: Record<Shot, [number, number, number][]> = {
  hide: [[180, 60, 0.09], [2790, 90, 0.12]],
  peek: [[3620, 70, 0.14], [4130, 160, 0.08]],
  paw: [[260, 240, 0.17], [690, 90, 0.26], [810, 330, 0.12], [1540, 130, 0.2], [1735, 420, 0.1]],
  out: [[120, 190, 0.1], [2440, 260, 0.13]],
};

/** Peak pairs every 10 ms, in the exact form the editor's own analysis produces, with the stressed syllables as accents. */
export function exampleMap(shot: Shot, ms: number): MusicMap {
  let seed = 1 + CUTS.findIndex(c => c.shot === shot) * 977;
  const r = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const bins = Math.ceil(ms / 10), wave = new Float32Array(bins * 2), hits: Point[] = [];
  let room = 0.012;
  for (let i = 0; i < bins; i++) {
    room = Math.max(0.006, Math.min(0.026, room + (r() - 0.5) * 0.006));
    wave[i * 2] = -room * (0.6 + r() * 0.6);
    wave[i * 2 + 1] = room * (0.6 + r() * 0.6);
  }
  const add = (list: [number, number, number][], voice: boolean) => {
    for (const [start, length, loud] of list) {
      const attack = voice ? 14 + r() * 30 : 6, lean = 0.75 + r() * 0.4;
      for (let i = Math.floor(start / 10); i < Math.min(bins, (start + length + 90) / 10); i++) {
        const t = i * 10 - start;
        if (t < 0) continue;
        const rise = Math.min(1, t / attack), hold = Math.max(0, 1 - Math.max(0, t - length * 0.35) / (length * 0.75 + 40)) ** 1.35;
        // Vocal folds beat unevenly, and a voice rarely swings the same amount both ways.
        const level = loud * rise * hold * (0.62 + r() * 0.38);
        wave[i * 2] = Math.min(wave[i * 2], -level * lean * (0.82 + r() * 0.18));
        wave[i * 2 + 1] = Math.max(wave[i * 2 + 1], level * (0.82 + r() * 0.18));
      }
      if (voice && loud > 0.55) hits.push({time: start / 1000, power: loud});
    }
  };
  add(SPEECH[shot] ?? [], true);
  add(PLACE[shot], false);
  const energy = Array.from({length: Math.ceil(bins / 10)}, (_, i) => Math.max(...wave.subarray(i * 20, i * 20 + 20)));
  return {bpm: null, confidence: 0, hits, energy, wave, duration: ms / 1000};
}
