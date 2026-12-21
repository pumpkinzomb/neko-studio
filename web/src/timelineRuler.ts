import {rulerTicks} from './cut/cutModel';
export type Scale={mode:'seconds'|'tc'|'frames'|'beats';bpm:number;meter:number;zero:number};
export const initial:Scale={mode:'seconds',bpm:120,meter:4,zero:0};
export function readScale(key:string):Scale{
 try{
  const s=JSON.parse(localStorage.getItem(key)||'null');
  if(s&&['seconds','frames','tc','beats'].includes(s.mode)&&Number.isFinite(s.bpm)&&s.bpm>=20&&s.bpm<=400&&[2,3,4,6,8].includes(s.meter)&&Number.isSafeInteger(s.zero)&&s.zero>=0)return s;
 }catch{}
 return initial;
}
const pad=(n:number)=>String(n).padStart(2,'0');
export function ruler(total:number,px:number,fps:number,s:Scale){
 if(s.mode==='seconds')return rulerTicks(total,px,58).ticks.map(ms=>({ms,text:ms/1000+'s'}));
 const music=s.mode==='beats',unit=music?60000/s.bpm:1000/fps,zero=music?s.zero:0;
 const gap=s.mode==='tc'?98:62;
 const ideal=Math.max(1,Math.ceil(gap/(unit*px)),Math.ceil(total/unit/2000));
 const step=music?(ideal===1?1:s.meter*2**Math.max(0,Math.ceil(Math.log2(ideal/s.meter)))):
 [1,2,5,10,15,fps,fps*2,fps*5,fps*10,fps*30,fps*60].find(x=>x>=ideal)??Math.ceil(ideal/fps)*fps;
 const result=[];
 for(let i=Math.ceil(-zero/unit/step)*step;i<=(total-zero)/unit+1e-8;i+=step){
   const ms=zero+i*unit,sec=Math.floor(i/fps);
   const text=music?(Math.floor(i/s.meter)+1)+'.'+((i%s.meter+s.meter)%s.meter+1):
    s.mode==='frames'?i+'f':[Math.floor(sec/3600),Math.floor(sec/60)%60,sec%60,i%fps].map(pad).join(':');
   result.push({ms,text});
 }
 return result;
}
