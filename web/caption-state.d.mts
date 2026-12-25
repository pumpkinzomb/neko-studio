import type {Clip} from './src/manualModel';
export type FlaggedCue={clip_id:string;cue_index:number;text:string;reasons:string[];confidence?:number;heard?:string;note?:string;atMs:number;endMs:number;sourceMs:number;sourceEndMs:number};
export type CaptionFacts={cues:number;needs_check:number;noted?:number;reasons?:Record<string,number>;not_compared_with_audio:number;clips_with_sound:number;clips_listened:number;clips_without_captions:number;speech_without_caption:number;clips_screen_text_unread?:number};
export const CHECK_REASONS:string[];
export function readableMs(text:string):number;
export function flaggedCues(clips:Clip[]):FlaggedCue[];
export function openChecks(clips:Clip[]):FlaggedCue[];
export function captionFacts(clips:Clip[]):CaptionFacts;
