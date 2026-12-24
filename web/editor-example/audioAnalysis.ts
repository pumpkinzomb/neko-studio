/** Stands in for src/audioAnalysis.ts: the timeline draws the example peak data instead of analysing a recording. */
import type {MusicMap} from '../src/musicMap';
import {CUTS, exampleMap} from './example';

/** `silence` comes from main.tsx, which makes it as long as the clip's place in the order. */
export async function analyzeInBackground(silence: Float32Array): Promise<MusicMap> {
  return exampleMap(CUTS[silence.length - 1].shot, 6000);
}
