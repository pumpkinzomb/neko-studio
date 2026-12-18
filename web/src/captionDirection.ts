import type {Typography} from './Typography';
import type {CSSProperties} from 'react';

export const looks = {
  dialogue: {scale:.062, color:'#fffdf8'},
  emphasis: {scale:.069, color:'#ffdb70'},
  aside: {scale:.051, color:'#d6e5f5'},
} as const;
export const placements = ['lower','picture','middle'] as const;
export type Direction={look:keyof typeof looks;placement:typeof placements[number]};
export type Caption={comicRole?:Direction['look'];reaction?:string;typography?:Typography;point?:{x:number;y:number;size?:number};startMs:number;endMs:number;text:string;direction?:Direction;styleLocked?:boolean};
export const defaultDirection:Direction={look:'dialogue',placement:'lower'};

export function direct(c:Caption,d:Direction,by:'user'|'pd'):Caption{
  if(by==='pd'&&c.styleLocked)return c;
  if(!Object.hasOwn(looks,d.look)||!placements.includes(d.placement))throw Error('Invalid caption direction');
  return {...c,direction:{look:d.look,placement:d.placement}};
}
export function captionStyle(c:Caption|undefined,safe:{left:number;right:number;bottom:number}):CSSProperties{
 const {look,placement}=c?.direction??defaultDirection;
 const {scale,color}=looks[look];
 const edge=(Math.max(safe.left,safe.right)+.012)*100+'%';
 const anchor=placement==='lower'?1-safe.bottom:placement==='picture'?.561:.47;
 return {left:edge,right:edge,color,fontSize:'calc(var(--frame-width,180px)*'+scale+')',
   bottom:'calc('+(1-anchor)*100+'% + var(--frame-width,180px) * '+(.04-scale*.59)+')',
   lineHeight:1.19,textWrap:'balance'};
}
