import type {Typography} from './Typography';
import type {CSSProperties} from 'react';
import {cueSize,lookSize} from '../cueDirection.mjs';

export const looks = {
  dialogue: {scale:lookSize.dialogue/1000, color:'#fffdf8'},
  emphasis: {scale:lookSize.emphasis/1000, color:'#ffdb70'},
  aside: {scale:lookSize.aside/1000, color:'#d6e5f5'},
} as const;
export const placements = ['lower','picture','middle'] as const;
export type Direction={look:keyof typeof looks;placement:typeof placements[number]};
/** Why a caption is not sure yet. It is shown as usual; see caption-state.mjs. */
export type CueCheck={reasons:string[];confidence?:number;heard?:string;note?:string};
/** Why a caption still needs a check, in the creator's words. */
const checkReasons:Record<string,[string,string]>={low_confidence:['잘 안 들림','Hard to hear'],overlapping_sound:['다른 소리와 겹침','Sound over the voice'],foreign_speech:['다른 언어','Another language'],guessed_name:['이름·숫자 추정','Guessed name or number'],
 timing_unverified:['시간 추정','Timing is a guess'],not_listened:['아직 안 들어봄','Not listened to yet'],differs_from_audio:['소리와 다름','Differs from the sound'],covers_text:['화면 글씨와 겹침','Covers on-screen text'],too_short:['표시 시간 짧음','Shown too briefly']};
export const checkText=(check:CueCheck,ko:boolean)=>check.reasons.map(r=>checkReasons[r]?.[ko?0:1]??r).join(' · ');
export type Caption={check?:CueCheck;comicRole?:Direction['look'];reaction?:string;typography?:Typography;point?:{x:number;y:number;size?:number};startMs:number;endMs:number;text:string;direction?:Direction;styleLocked?:boolean};
export const defaultDirection:Direction={look:'dialogue',placement:'lower'};

export function direct(c:Caption,d:Direction,by:'user'|'pd'):Caption{
  if(by==='pd'&&c.styleLocked)return c;
  if(!Object.hasOwn(looks,d.look)||!placements.includes(d.placement))throw Error('Invalid caption direction');
  return {...c,direction:{look:d.look,placement:d.placement}};
}
export function captionStyle(c:Caption|undefined,safe:{left:number;right:number;bottom:number}):CSSProperties{
 const {look,placement}=c?.direction??defaultDirection;
 const {scale,color}=looks[look];
 const size=cueSize({...c,point:undefined})/1000,leading=c?.typography?.leading??119;
 const margin=Math.max(safe.left,safe.right)+.012;
 const edge=margin*100+'%';
 const anchor=placement==='lower'?1-safe.bottom:placement==='picture'?.561:.47;
 return {left:edge,right:edge,color,fontSize:'calc(var(--frame-width,180px)*'+scale+')',
   bottom:'calc('+(1-anchor)*100+'% + var(--frame-width,180px) * '+(.04-size*leading/200)+')',
   lineHeight:1.19,textWrap:'balance',maxWidth:+((1-2*margin)*100).toFixed(2)+'%'};
}
