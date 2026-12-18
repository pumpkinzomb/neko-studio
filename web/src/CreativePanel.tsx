import {useI18n} from './LocaleContext';
import {copy,voices,recommend,type Direction,type Mode} from './creativeDirection';
import type {Hook} from './shortFocus';

export function CreativePanel({idea,hook,value,change,disabled}:{idea:string;hook:Hook|'';value:Direction;change:(x:Direction)=>void;disabled:boolean}){
 const {locale}=useI18n(),ko=locale==='ko';
 const rec=recommend(idea,hook,locale);
 const {mode,voice,notes}=value;
 const selected=voice||(mode==='manual'?'manual':rec.voice);
 const words=copy[locale];
 return <fieldset className="creative-panel" disabled={disabled}>
   <legend>{ko?'감독과 연출 방향 정하기':'Creative direction'}</legend>
   <div>{(['partner','auto','manual'] as Mode[]).map((m,i)=><button type="button" key={m} className="planner-button"
     aria-pressed={mode===m} onClick={()=>change({...value,mode:m})}>{(ko?['협업 감독','자동 감독','직접 감독']:['Collaborate','Auto','Direct'])[i]}</button>)}</div>
   {mode==='auto'?<p>{ko?'기획 요청 시 감독 모델이 원음과 내레이션의 비중을 판단해 샷별 음향에 적어요. 자동 결제나 음성 생성은 없어요.':'At planning time the model selects a voice strategy in shot sound notes. No automatic calls or speech generation.'}</p>:<>
    {mode==='partner'&&<p>{idea.trim()?<><b>{ko?'초안 추천':'Local suggestion'} · {words[rec.voice][0]}</b> — {rec.why}</>:(ko?'아이디어를 입력하면 원음과 내레이션의 균형을 제안해요.':'Enter an idea for a local audio suggestion.')}</p>}
    <label>{ko?'내레이션 방식':'Narration'}<select value={voice} onChange={e=>change({...value,voice:e.target.value as Direction['voice']})}>
      <option value="">{mode==='manual'?(ko?'입력한 지시만':'My instructions only'):(ko?'추천 따라가기':'Follow suggestion')}</option>
      {voices.map(v=><option key={v} value={v}>{words[v][0]}</option>)}
    </select></label>
    {(idea.trim()||voice||mode==='manual')&&<p>{words[selected][1]} {mode==='partner'&&words[selected][2]}</p>}
   </>}
   <label>{ko?'레퍼런스에서 관찰한 점 (선택)':'Reference observation (optional)'}
     <input maxLength={180} value={notes} onChange={e=>change({...value,notes:e.target.value})} placeholder={ko?'예: 후렴 시작 전에 해설이 끝남':'e.g. Voice stops before the chorus'}/>
   </label>
   <small>{ko?'로컬 제안은 아이디어·포인트 기반이에요. 선택한 방식과 참고 메모는 기획 요청 및 복사본에 포함돼요.':'Local suggestions use the idea and focus. The selected direction and notes go into the planning request and copied brief.'}</small>
 </fieldset>;
}
