import {ChevronDown} from 'lucide-react'
import {useEffect,useState} from 'react'
import './skillSettings.css'

type Rule={enabled?:boolean;guidance?:string;role?:string;name?:string;triggers?:string}
type Skill=Required<Pick<Rule,'name'|'role'|'enabled'|'triggers'>>&{id:string;version:number;steps?:string;check?:string;personal?:string}
type Layer={rules:Record<string,Rule>;revision:number}
type Entry={revision:number;key:string;before:Rule|null;at:string}
type Data={skills:Skill[];layers:Record<string,Layer>}
export function SkillSettings({id,title,ko}:{id:string;title:string;ko:boolean}){
 const t=(k:string,e:string)=>ko?k:e
 const [scope,setScope]=useState('personal')
 const [open,setOpen]=useState(false)
 const [dirty,setDirty]=useState(false)
 const discard=()=>!dirty||confirm(t('저장하지 않은 지침을 버릴까요?','Discard unsaved guidance?'))
 return <details className="skill-settings" onToggle={e=>{if(e.target===e.currentTarget&&e.currentTarget.open)setOpen(true)}}>
  <summary><ChevronDown size={14} aria-hidden="true"/>{t('제작 스타일 및 스킬','Production style & skills')}</summary>
  {open&&<div className="config-section"><header>
    <p>{t('AI PD와 연결한 에이전트가 참고할 편집 기준이에요. 프로젝트 설정이 개인 설정보다 우선해요.','Tell AI PD and connected agents how to edit. Project settings take priority.')}</p>
    </header><div className="skill-controls"><label>{t('적용 범위','Scope')}<span className="settings-select"><select aria-label={t('적용 범위','Scope')} value={scope} onChange={e=>{if(discard()){setDirty(false);setScope(e.target.value)}}}>
      <option value="personal">{t('내 계정 전체','My account')}</option>
      {id&&<option value="project">{t('프로젝트 · ','Project · ')}{title}</option>}
    </select><ChevronDown size={14}/></span></label>
    <SkillEditor discard={discard} setDirty={setDirty} dirty={dirty} key={scope+':'+id} scope={scope} id={id} ko={ko}/>
  </div></div>}
 </details>
}
function SkillEditor({id,ko,scope,discard,dirty,setDirty}:{discard:()=>boolean;dirty:boolean;setDirty:(value:boolean)=>void;id:string;ko:boolean;scope:string}){
 const t=(k:string,e:string)=>ko?k:e
 const url='/api/pd-skills?scope='+scope+(scope==='project'?'&session='+encodeURIComponent(id):'')
 const [data,set]=useState<Data>(),[key,choose]=useState('dialogue'),[history,log]=useState<Entry[]>([])
 const [msg,note]=useState(''),[busy,wait]=useState(false),[refresh,reload]=useState(0)
 const [draft,edit]=useState<Rule>({})
 const layer=data?.layers[scope],skill=data?.skills.find(s=>s.id===key),custom=key.startsWith('custom-')
 const select=(k:string,d=data)=>{
   setDirty(false);choose(k);const s=d?.skills.find(v=>v.id===k)
   edit({...(k.startsWith('custom-')?{role:s?.role??'pd'}:{}),...d?.layers[scope]?.rules[k]})
 }
 useEffect(()=>{
  const controller=new AbortController()
  wait(true)
  Promise.all([url,url+'&history=1'].map(async path=>{
    const r=await fetch(path,{signal:controller.signal,cache:'no-store'});if(!r.ok)throw Error();return r.json()
  })).then(([d,h])=>{
    if(controller.signal.aborted)return
    if(h.revision!==d.layers[scope].revision)throw Error()
    set(d);log(h.history);select(d.skills.some((s:Skill)=>s.id===key)&&(!custom||d.layers[scope].rules[key])?key:'dialogue',d)
  }).catch(()=>{if(!controller.signal.aborted)note(t('다시 불러와 주세요.','Reload to try again.'))})
    .finally(()=>{if(!controller.signal.aborted)wait(false)})
  return ()=>controller.abort()
 },[url,refresh])
 async function save(action:string,target?:number,k=key){
  if(!layer||busy)return
  if(action!=='patch' && !confirm(action==='reset'?(custom?t('이 스킬을 삭제할까요?','Delete this skill?'):t('기본값으로 되돌릴까요?','Reset to default?')):t('이전 지침으로 복원할까요?','Restore previous guidance?')))return
  wait(true);note('')
  try{
   const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
    action,key:k,revision:layer.revision,target,patch:action==='patch'?draft:undefined})})
   if(!r.ok){note(r.status===409?t('다른 곳에서 변경됐어요. 새로 불러온 뒤 수정하세요.','Changed elsewhere. Reload before editing.'):t('입력 내용을 확인해 주세요.','Check the fields.'));return}
   setDirty(false);note(t('저장됨','Saved'));reload(v=>v+1)
  }catch{note(t('저장 여부를 확인하려면 다시 불러오세요.','Reload to verify the save.'))}finally{wait(false)}
 }
 return <>
  <fieldset disabled={busy||!layer} onChange={e=>{if((e.target as HTMLElement).id!=='style-skill')setDirty(true)}}>
   <label>{t('스킬','Skill')}<span className="settings-select"><select id="style-skill" aria-label={t('스킬','Skill')} value={skill?key:'new'} onChange={e=>discard()&&select(e.target.value==='new'?'custom-'+crypto.randomUUID():e.target.value)}>
    {data?.skills.filter(s=>scope!=='project'||!s.id.startsWith('custom-')||layer?.rules[s.id]).map(s=><option key={s.id} value={s.id}>{s.enabled?'':'○ '}{ko||s.id.startsWith('custom-')?s.name:s.id==='dialogue'?'Dialogue & captions':s.id.replaceAll('_',' ')} · {s.role}</option>)}
    <option value="new">{t('＋ 새 스킬','+ New skill')}</option>
   </select><ChevronDown size={14}/></span></label>
   {custom&&<>
    <input aria-label={t('스킬 이름','Name')} placeholder={t('스킬 이름','Name')} maxLength={60} value={draft.name??''} onChange={e=>edit({...draft,name:e.target.value})}/>
    <label>{t('역할','Role')}<span className="settings-select"><select aria-label={t('역할','Role')} value={draft.role} onChange={e=>edit({...draft,role:e.target.value})}>{['pd','editor','designer','writer','sound','art_director','researcher','director'].map(v=><option key={v}>{v}</option>)}</select><ChevronDown size={14}/></span></label>
    <input aria-label={t('키워드','Keywords')} placeholder={t('호출 키워드 · 쉼표로 구분','Keywords, separated by commas')} maxLength={160} value={draft.triggers??''} onChange={e=>edit({...draft,triggers:e.target.value})}/>
   </>}
   {skill?.steps&&<details><summary><ChevronDown size={13}/>{t('기본 제작 기준','Base guidance')} · v{skill.version}</summary><p>{skill.steps}</p><p>{skill.check}</p></details>}
   {scope==='project'&&skill?.personal&&<p>{t('개인 기준: ','Personal: ')}{skill.personal}</p>}
   <label className="skill-toggle"><input type="checkbox" checked={draft.enabled??skill?.enabled??true} onChange={e=>edit({...draft,enabled:e.target.checked})}/>{t('사용','Enabled')}</label>
   {scope==='project'&&<small>{t('프로젝트 지침은 이 프로젝트에 연결한 에이전트도 읽을 수 있어요.','Agents with access to this project can read its guidance.')}</small>}
   <label>{t('내 지침','Your guidance')}<textarea aria-label={t('제작 지침','Guidance')} rows={4} maxLength={800} placeholder={t('예: 인터뷰에서는 대답이 끝난 뒤 표정을 한 호흡 남겨줘.','Example: Hold on the listener after an interview answer.')} value={draft.guidance??''} onChange={e=>edit({...draft,guidance:e.target.value})}/></label>
   <div className="skill-actions">
    <button type="button" className="studio-secondary" disabled={!layer?.rules[key]} onClick={()=>{if(discard())void save('reset')}}>{custom?t('스킬 삭제','Delete skill'):t('기본값으로','Reset to default')}</button>
    <button type="button" className="studio-primary" disabled={!dirty} onClick={()=>void save('patch')}>{t('저장','Save')}</button>
   </div>
   {!!history.length&&<details><summary><ChevronDown size={13}/>{t('변경 이력','History')} · {history.length}</summary>{history.map(h=><div key={h.revision}>
    <span>v{h.revision} · {data?.skills.find(s=>s.id===h.key)?.name??h.before?.name??h.key} · {new Date(h.at).toLocaleDateString()}</span>
    <button type="button" className="studio-secondary" onClick={()=>{if(discard())void save('restore',h.revision,h.key)}}>{t('변경 전으로','Restore previous')}</button></div>)}</details>}
  </fieldset>
  {msg&&<div className="skill-actions"><small role="status">{msg}</small>{msg!==t('저장됨','Saved')&&<button className="studio-secondary" type="button" disabled={busy} onClick={()=>{if(discard()){note('');reload(v=>v+1)}}}>{t('다시 불러오기','Reload')}</button>}</div>}
 </>
}
