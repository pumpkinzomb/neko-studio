import type {Locale} from './i18n';
import type {Hook} from './shortFocus';

type Rule = {title:string; check:string};
export const strategies:Record<Hook,{ko:Rule;en:Rule;refs:string[]}> = {
  beauty:{
    ko:{title:'표정이나 안무가 훅이면 큰 제목은 생략하고 곡명은 작게.',check:'첫 표정이 바로 보이나? 손끝과 마지막 포즈가 잘리지 않나?'},
    en:{title:'Let the performance lead. Skip the headline and keep credits small.',check:'Is the expression clear immediately? Are hands and the final pose intact?'},
    refs:['ois9UrfYOKs','Sn0CAn_lef4']},
  detail:{
    ko:{title:'찾아볼 단서 하나를 제목으로. 상단 여백이 있으면 고정하고, 화면을 채우면 도입에만. 결말은 숨긴다.',check:'첫 단서가 다시 보이나? 시선 유도 자막 직후에 동작이 나오고 마지막 화면이 답을 주나?'},
    en:{title:'Name one clue without spoilers. Pin it in spare space or use an intro on full-frame footage.',check:'Does the clue recur? Does the action follow the cue immediately and pay off in the last image?'},
    refs:['AgjuzF8CKzU','REx2ZfD4qd0']},
  explain:{
    ko:{title:'질문은 한 곳에 유지하고 바뀌는 설명은 분리한다. 듣는 영상이면 문구를 줄인다.',check:'각 컷이 새 근거를 더하나? 제목이 약속한 답을 보고 듣게 되나?'},
    en:{title:'Keep one question separate from changing captions. Use less text for sound-led pieces.',check:'Does each cut add evidence? Can viewers see or hear the answer?'},
    refs:['PAhtBw7YsCQ','qVlSViAJN2c']},
  proof:{
    ko:{title:'한 가지 변화만 약속한다. 비교 구간에서는 같은 위치에 두고 제품을 가리지 않는다.',check:'전후 구도가 같나? 과장 없이 차이를 확인할 수 있나?'},
    en:{title:'Promise one change. Keep the label steady during comparison, clear of the product.',check:'Is framing matched? Is the difference visible without exaggeration?'},
    refs:[]},
};

export function plannedHook(idea:string):Hook|'' {
  const tag=idea.trimEnd().split('\n').at(-1);
  return (Object.keys(strategies) as Hook[]).find(k=>tag==='[short:'+k+']')??'';
}

type Row={id:string;durationMs:number;source?:unknown;cues:{startMs:number;endMs:number;text:string}[]};
export function preflight(rows:Row[],overlaps:number[],locale:Locale) {
  const ko=locale==='ko';
  const issues:string[]=[];
  let offset=0;
  let previousEnd=0;
  for(const [i,row] of rows.entries()){
    const add=(en:string,kr:string)=>issues.push('#'+(i+1)+' · '+(ko?kr:en));
    if(!row.source)add('Missing media','소스 누락');
    for(const cue of [...row.cues].sort((a,b)=>a.startMs-b.startMs)){
      if(cue.startMs+offset<previousEnd)add('Caption overlap after transition','전환 반영 후 자막 겹침');
      if(cue.endMs>row.durationMs)add('Caption exceeds shot','샷보다 긴 자막');
      if(cue.endMs-cue.startMs<500)add('Caption under 0.5 s','0.5초 미만의 짧은 자막');
      previousEnd=Math.max(previousEnd,offset+cue.endMs);
    }
    offset+=row.durationMs-(i<rows.length-1?(overlaps[i]??0):0);
  }
  return {issues,durationMs:offset};
}
