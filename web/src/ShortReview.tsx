import {reviewRule} from './creativeDirection';
import {useState} from 'react';
import {useI18n} from './LocaleContext';
import {hooks,type Hook} from './shortFocus';
import {plannedHook,preflight,strategies} from './shortStrategy';

type Props={storageKey:string;idea:string;rows:Parameters<typeof preflight>[0];overlaps:number[]};
export function ShortReview({storageKey,idea,rows,overlaps}:Props){
  const {locale}=useI18n();
  const ko=locale==='ko';
  const [hook,choose]=useState<Hook|''>(()=>{
    try{
      const saved=localStorage.getItem(storageKey);
      if(saved==='')return '';
      if(saved&&Object.hasOwn(strategies,saved))return saved as Hook;
    }catch{ /* use plan */ }
    return plannedHook(idea);
  });
  const [failed,setFailed]=useState(false);
  const {issues,durationMs}=preflight(rows,overlaps,locale);
  const rule=hook?strategies[hook][locale]:null;
  const voice=reviewRule(idea,locale);
  const ending=ko?'마지막 0.5초를 프레임별로 확인하세요. 다음 컷 겹침이나 자막 잘림 없이 의도한 표정·동작으로 끝나나요?':'Inspect the final half second frame by frame. Does the intended expression or action land without leaked transitions or clipped text?';
  const brief=[
    ko?'실제 완성본을 독립 검수해. 보지 못한 항목은 미확인으로 남겨.':'Review the actual full export independently. Mark unseen items unverified.',
    ...(hook&&rule?[hooks[hook][locale][0]+' · '+durationMs/1000+'s',hooks[hook][locale][1],rule.title,rule.check]:[]),voice,ending,
    ko?'시작·중간·결말을 확인하고 제목 재등장, 화면 잘림, 소리 변화, 자막 가독성을 점검해. 문제마다 시간·근거·수정안을 제시해.':'Check opening, middle, payoff, title re-entry, cropping, audio changes and readability. Give timestamps, evidence and fixes.',
    ...issues,
  ].filter(Boolean).join('\n');
  return <details className="short-review">
    <summary>{ko?'숏폼 전략 · 사전 점검':'Shorts · preflight'} · {hook?hooks[hook][locale][0]:(ko?'의도 선택':'Choose intent')} {issues.length>0&&' ⚠ '+issues.length}</summary>
    <label>{ko?'검수 기준 (이 브라우저)':'Review lens (this browser)'}
      <select value={hook} onChange={e=>{
        const next=e.target.value as Hook|'';
        choose(next);
        try{localStorage.setItem(storageKey,next);setFailed(false)}catch{setFailed(true)}
      }}>
        <option value="">{ko?'선택 안 함':'None'}</option>
        {(Object.keys(hooks) as Hook[]).map(k=><option key={k} value={k}>{hooks[k][locale][0]}</option>)}
      </select>
    </label>
    {failed&&<p role="alert">{ko?'선택을 저장하지 못했어요.':'Could not save selection.'}</p>}
    {hook&&rule&&<>
      <p>{rule.title}</p><p>{rule.check}</p>
      {strategies[hook].refs.map((id,i)=><a key={id} href={'https://www.youtube.com/shorts/'+id} target="_blank" rel="noopener noreferrer">{ko?'참고 쇼츠':'Example'} {i+1} ↗ </a>)}
    </>}
    {voice&&<p>{voice}</p>}<p>{ending}</p>
      <label>{ko?'독립 검수용 지시문 · 선택해 복사':'Review brief · select to copy'}<textarea readOnly rows={4} value={brief} onFocus={e=>e.currentTarget.select()}/></label>
    <p>{ko?'전체 편집안의 소스 연결과 자막 시간만 자동 점검해요. 제목을 합성하거나 영상을 판독하지 않아요.':'Checks only media bindings and caption timing for the full cut. No title overlay or video analysis.'}</p>
    {issues.length? <ul>{issues.map((msg,i)=><li key={i}>{msg}</li>)}</ul>:<p>{ko?'연결·시간 경고 없음':'No binding or timing warnings'}</p>}
  </details>;
}
