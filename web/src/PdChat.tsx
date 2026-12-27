import {PlanningSources,type PlanningSourcesData} from './PlanningSources';
import {stable} from './editCompare';
import {checkTimeline} from '../timeline.mjs';
import {createContext, useEffect, useRef, useState} from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {ArrowUp, FilePenLine, MessageSquareText, Pause, RotateCcw, X} from 'lucide-react';
import {WorkTrace, type Trace} from './PdWorkTrace';
import {useI18n} from './LocaleContext';
import type {MessageKey} from './i18n';
import type {ModelKind} from './types';
import {SheetNote} from './IdeaSheet';
import {RequestModelNotes, RequestModelPicker} from './ComposerModels';
import {useRequestModels} from './connections';
import {KnowledgeAdd, KnowledgeFiles, useProjectKnowledge} from './ProjectKnowledge';

export type PdMessage = {id: number; role: 'user' | 'assistant' | 'note' | 'system'; author: string; text: string; createdAt: string;
  meta?: {research?:PlanningSourcesData;/** On a proposal: the revision of the sheet it points at. On the creator's own line: what they did to a row. */sheet?:number|{revision:number;beat:string;what:string};stage?:'clarify'|'proposal'|'review'|'answer';baseRevision?:number;revisionBefore?: number; revisionAfter?: number; kind?: string; source?: string; restoredFrom?: number; reviewRevision?:number;trace?:Trace;reviews?:{role:string;revision?:number;reply?:string;unavailable?:boolean;basis?:string;degraded?:string;coverage?:{from_ms:number;to_ms:number;total_ms:number;frames:number;sound:string;uncovered_ms?:number[][];unshown_ms?:number[][];not_compared_ms?:number[][];focus?:Focus}}[]; references?:{id:string;source:string;scene:string;seconds:number}[]}};

/** The AI PD conversation runs on the LLM alone. */
const LLM: ModelKind[] = ['llm'];

const errorKey = (status: number, code: string | undefined): MessageKey =>
  code === 'notConfigured' ? 'pdChat.error.notConfigured' : code === 'funding' ? 'pdChat.error.funding' : status === 409 ? 'pdChat.error.busy'
    : code === 'auth' ? 'pdChat.error.auth' : code === 'timeout' ? 'pdChat.error.timeout' : 'pdChat.error.failed';

/** Account-mode AI PD conversation for one project. History lives on the server. */
export function usePdChat(projectId: string) {
  const {t,locale} = useI18n();
  const mismatch=locale==='ko'?'AI PD는 서버 편집본을 사용해요. 편집기에서 변경 비교 또는 서버 저장 후 다시 보내세요.':'AI PD uses the server edit. Compare edits or save to server in the editor, then send again.';
  async function baseRevision(){
    const key='neko.manual.v1.'+projectId;
    const r=await fetch('/api/studio-timeline?session='+encodeURIComponent(projectId),{cache:'no-store'});
    if(!r.ok)throw Error('offline');
    const {revision,data}=await r.json();
    const local=localStorage.getItem(key);
    if(!Number.isSafeInteger(revision)||revision<0)return null;
    if(local){
      const draft=checkTimeline(JSON.parse(local));
      if(revision?stable(draft)!==stable(checkTimeline(data)):draft.clips.length||draft.heading||draft.overlays?.length||draft.markers?.length)return null;
    }
    return revision as number;
  }
  const [messages, setMessages] = useState<PdMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [reviewing,showRoles]=useState<string[]>([])
  useEffect(()=>{
    showRoles([])
    function update(e:Event){
      const d=(e as CustomEvent).detail
      if(d.id===projectId&&Array.isArray(d.roles))showRoles(d.roles)
    }
    window.addEventListener('studio-pd-review',update)
    return ()=>window.removeEventListener('studio-pd-review',update)
  },[projectId])
  // The saved cut now, so a review of an earlier one can say so.
  const [revision, setRevision] = useState<number>();
  const request = useRef<AbortController | null>(null);
  // The clip and the place in the film the editor shows right now. Sent with a message, so "this" can be placed later.
  const front = useRef<{clip_id: string; at_ms: number} | null>(null);
  useEffect(()=>{
    function changed(e:Event){
      const d=(e as CustomEvent).detail;
      if(d?.id===projectId&&Number.isSafeInteger(d.revision))setRevision(d.revision);
    }
    // A mark on the sheet leaves a line of the creator's own. It is no request, so nothing is sent.
    function marked(e:Event){
      const {id,message}=(e as CustomEvent).detail;
      if(id===projectId&&message)setMessages(cur=>cur.some(m=>m.id===message.id)?cur:[...cur,message]);
    }
    window.addEventListener('studio-timeline-change',changed);window.addEventListener('studio-sheet-change',marked);
    return ()=>{window.removeEventListener('studio-timeline-change',changed);window.removeEventListener('studio-sheet-change',marked);request.current?.abort()};
  },[projectId]);
  const [pendingText, setPendingText] = useState('');
  const [error, setError] = useState('');
  // Project pictures go to the creator's model provider only while this is on. Never remembered.
  const [frames, setFrames] = useState(false);
  // Kept here, so opening Settings to add a connection does not lose the message being written.
  const [draft, setDraft] = useState('');
  useEffect(() => { setDraft(''); }, [projectId]);
  const models = useRequestModels(projectId);
  const history = (id: string, signal?: AbortSignal) => fetch('/api/pd-chat?session=' + encodeURIComponent(id), {signal, cache: 'no-store'})
    .then(r => r.ok ? r.json() : Promise.reject(Error()));

  useEffect(() => {
    setMessages([]); setRevision(undefined); setError(''); setPendingText(''); setFrames(false);
    if (!projectId) return;
    const abort = new AbortController();
    history(projectId, abort.signal).then(data => { setMessages(data.messages ?? []); setRevision(data.revision); })
      .catch(() => { if (!abort.signal.aborted) setError(t('pdChat.loadFailed')); });
    return () => abort.abort();
  }, [projectId]);

  /** Resolves false when the text should stay in the composer. */
  async function send(text: string) {
    if (!text || busy || !projectId || models.blocked(LLM)) return false;
    const modelSelections = models.selections(LLM);
    setBusy(true); setError(''); setPendingText(text);
    const abort = request.current = new AbortController(), seen = front.current;
    try {
      const revision=await baseRevision();
      if(revision===null){setError(mismatch);return false}
      const r = await fetch('/api/pd-chat', {method: 'POST', signal: abort.signal, headers: {'Content-Type': 'application/json', 'x-neko-billing': 'byok', 'x-neko-project': projectId},
        body: JSON.stringify({session: projectId, text, revision, ...(frames ? {frames: true} : {}), ...(seen ? {seen} : {}), ...(modelSelections ? {modelSelections} : {})})});
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        if(data.code==='timeline_changed'){setError(mismatch);return false}
        if(data.code==='model_selection'){void models.reload();setError(locale==='ko'?'선택한 모델을 쓸 수 없어 보내지 않았어요. 모델을 다시 골라 주세요.':'The chosen model cannot be used, so nothing was sent. Choose again.');return false}
        setError(t(errorKey(r.status, data.code)));
        // The user message is stored even when the model failed.
        const fresh = await history(projectId).catch(() => null);
        if (fresh?.messages) setMessages(fresh.messages);
        return true;
      }
      if (modelSelections) models.clear();
      setMessages(cur => [...cur, ...data.messages]);
      // The turn may have changed the sheet without a word about it.
      window.dispatchEvent(new CustomEvent('studio-sheet-change',{detail:{id:projectId}}));
      setRevision(data.revision);
      return true;
    } catch {
      if (abort.signal.aborted) {
        // Saved edits stay. The server needs a moment to write down where it stopped.
        await new Promise(done => setTimeout(done, 700));
        const fresh = request.current === abort ? await history(projectId).catch(() => null) : null;
        if (fresh?.messages) { setMessages(fresh.messages); setRevision(fresh.revision); }
        return true;
      }
      setError(t('pdChat.offline'));
      return false;
    } finally { showRoles([]); setBusy(false); setPendingText(''); }
  }
  async function restore(message: PdMessage) {
    if (busy || !confirm(t('pdChat.restore.confirm', {revision: message.meta?.revisionBefore ?? ''}))) return;
    setBusy(true); setError('');
    try {
      const revision=await baseRevision();
      if(revision===null){setError(mismatch);return}
      const r = await fetch('/api/pd-chat/restore', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({session: projectId, messageId: message.id, revision})});
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw Error();
      setMessages(cur => [...cur, data.message]);
      setRevision(data.revision);
    } catch { setError(t('pdChat.restore.failed')); }
    finally { setBusy(false); }
  }
  return {draft, setDraft, models, projectId, front, messages, revision, busy, stop: () => request.current?.abort(), pendingText, reviewing, frames, setFrames, error, clearError: () => setError(''), send, restore,
    hasConversation: messages.length > 0 || !!pendingText};
}
export type PdChat = ReturnType<typeof usePdChat> & {/** Opens the AI connections in Settings. */ openConnections?: () => void};
/** The project's AI PD chat (account mode), so the full-screen editor can show it in its side panel. */
export const PdChatContext = createContext<PdChat | null>(null);

/** What an independent viewer really had. Written by the server's record, never by the model. */
export function viewedBasis({basis,degraded,coverage:c}:{basis?:string;degraded?:string;coverage?:{from_ms:number;to_ms:number;total_ms:number;frames:number;sound:string;uncovered_ms?:number[][];unshown_ms?:number[][];not_compared_ms?:number[][];focus?:Focus}},ko:boolean){
  const s=(ms:number)=>(ms/1000).toFixed(1)
  if(basis==='sampled_media'&&c){
    const sound=c.sound==='level_only'?(ko?'소리는 크기만 측정':'sound measured, not heard'):(ko?'소리 없음':'no sound')
    const list=(rows:number[][])=>rows.slice(0,3).map(([a,b])=>`${s(a)}–${s(b)}`).join(', ')+(rows.length>3?' …':'')
    const sum=(rows:number[][])=>rows.reduce((n,[a,b])=>n+b-a,0)
    const open=[...(c.uncovered_ms?.length?[(ko?'프레임에서 멀거나 범위 밖인 구간 ':'far from any frame or out of range ')+list(c.uncovered_ms)+(ko?'초':' s')]:[]),
      ...(c.unshown_ms?.length?[(ko?'못 본 변화 ':'changes not shown ')+list(c.unshown_ms)+(ko?'초':' s')]:[]),
      ...(c.not_compared_ms?.length?[ko?`${s(sum(c.not_compared_ms))}초는 짧은 변화를 확인하지 않음`:`short changes unchecked in ${s(sum(c.not_compared_ms))} s`]:[])].map(x=>' · '+x).join('')
    return ko?`실제 렌더 ${s(c.from_ms)}–${s(c.to_ms)}초 / 전체 ${s(c.total_ms)}초에서 프레임 ${c.frames}장만 봄 · ${sound}${open}`:
      `Saw only ${c.frames} frames of the render, ${s(c.from_ms)}–${s(c.to_ms)} s of ${s(c.total_ms)} s · ${sound}${open}`
  }
  const why=({no_render_of_this_cut:ko?'현재 편집본의 전체 렌더가 없음':'no full render of this cut',model_takes_no_images:ko?'연결된 모델이 이미지를 받지 않음':'this model takes no images',
    frames_not_shared:ko?'화면 보여주기가 꺼져 있음':'showing pictures is off',no_media_access:ko?'영상 확인 기능을 쓸 수 없음':'media access unavailable',render_unreadable:ko?'렌더를 읽지 못함':'render unreadable'} as Record<string,string>)[degraded??'']
  const had=basis==='timeline_static'?(ko?'편집 데이터만 읽음':'edit data only'):(ko?'자막과 컷 시각만 봄':'captions and cut times only')
  return (ko?'화면·소리 검수 아님 · ':'Not a review of picture or sound · ')+had+(why?` (${why})`:'')
}

type Focus={windows:{start_ms:number;end_ms:number;why:string[];frames_ms?:number[]}[];skipped?:{start_ms:number;end_ms:number;stopped:string}[];leads_left?:number}
/** Where the server decoded the render again by itself, why, and what it had to leave out. */
export function recheckedLines(focus:Focus|undefined,ko:boolean):{title:string;lines:string[]}|null{
  if(!focus||!focus.windows.length&&!focus.skipped?.length)return null
  const s=(ms:number)=>(ms/1000).toFixed(1),span=(w:{start_ms:number;end_ms:number})=>`${s(w.start_ms)}–${s(w.end_ms)}${ko?'초':' s'}`
  const names:Record<string,[string,string]>={size_jump:['압축 데이터 급변','jump in the compressed data'],picture_change:['화면 변화','picture change'],motion:['움직임','motion'],
    local_change:['작은 영역 변화','change in a small area'],sound_rise:['소리 커짐','sound rise'],silence:['무음 시작','silence begins'],long_gap:['긴 공백','long gap']}
  const name=(k:string)=>names[k]?.[ko?0:1]??k
  const total=s(focus.windows.reduce((n,w)=>n+w.end_ms-w.start_ms,0))
  return {title:ko?`자동으로 다시 측정한 곳 ${focus.windows.length}곳, ${total}초`:`Measured again automatically: ${focus.windows.length} places, ${total} s`,
    lines:[...focus.windows.map(w=>`${span(w)} · ${w.why.map(name).join(', ')} · `+(w.frames_ms?.length?
        (ko?`본 프레임 ${w.frames_ms.map(s).join(', ')}초`:`frames seen at ${w.frames_ms.map(s).join(', ')} s`):(ko?'측정만 하고 프레임은 보지 않음':'measured only, no frame seen'))),
      ...(focus.skipped??[]).map(w=>`${span(w)} · `+(w.stopped==='time'?(ko?'시간이 모자라 확인하지 못함':'not checked, out of time'):(ko?'읽지 못해 확인하지 못함':'not checked, could not be decoded'))),
      ...(focus.leads_left?[ko?`확인하지 않은 단서 ${focus.leads_left}개`:`${focus.leads_left} hints not followed`]:[])]}
}

/** Messages in the conversation area, with the same rows as the local chat. */
export function PdChatStream({chat}: {chat: PdChat}) {
  const {t,locale} = useI18n();
  const ko=locale==='ko'
  const labels:Record<string,[string,string]>={editor:['영상 편집자','Video editor'],designer:['그래픽 디자이너','Graphic designer'],writer:['작가','Writer'],sound:['사운드 디렉터','Sound director'],art_director:['아트 디렉터','Art director'],researcher:['리서처','Researcher'],director:['연출','Director'],viewer:['독립 검수자','Independent reviewer'],blind:['시청자','Viewer']}
  const label=(role:string)=>labels[role]?.[ko?0:1]??role
  // The sheet is shown as it is now, so once: at the newest proposal that points at it. Earlier ones keep their words.
  const card=[...chat.messages].reverse().find(m=>m.role==='note'&&m.meta?.stage==='proposal'&&typeof m.meta.sheet==='number')?.id;
  return <>
    {chat.messages.map(m => {
      if(m.role==='user'&&typeof m.meta?.sheet==='object')return <div key={m.id} className="message-row role-user sheet-said"><p title={m.text}>{m.text}</p></div>;
      if (m.role === 'user' || m.role === 'assistant') return <div key={m.id}>
        <article className={'message-row role-' + m.role}>
          <div className="message-body">
            <PlanningSources data={m.meta?.research}/>
            {m.meta?.stage==='proposal'&&<small className="pd-brief-label">{ko?'구성 제안 · 대화로 수정하거나 진행해요':'Proposed cut · refine or proceed in chat'}</small>}
            {m.meta?.stage==='review'&&<small className="pd-brief-label">{ko?'편집 반영 · 재생하며 확인해요':'Edit applied · review in playback'}</small>}
            {m.meta?.kind==='consult'&&m.meta.reviews?.length?<details className="pd-consult">
              <summary>{m.meta.reviews.map(r=>'v'+(r.revision??m.meta?.reviewRevision)+' '+label(r.role)+(r.unavailable?(ko?' 응답 없음':' unavailable'):'')).join(' · ')}
                {chat.revision!==undefined&&(m.meta.reviewRevision??0)<chat.revision&&(ko?' · 이전 버전 검수':' · review of an earlier version')}</summary>
              {m.meta.reviews.map((r,i)=><p key={i}><strong>{label(r.role)}</strong> · {r.reply||(ko?'검토 응답 없음':'Unavailable')}{r.basis&&!r.unavailable&&<><br/><small>{viewedBasis(r,ko)}</small></>}</p>)}
              {m.meta.reviews.map((r,i)=>{const again=r.unavailable?null:recheckedLines(r.coverage?.focus,ko);return again&&<details key={i}><summary><small>{again.title}</small></summary><ul>{again.lines.map(x=><li key={x}><small>{x}</small></li>)}</ul></details>})}
              {m.meta.references?.map(x=><small key={x.id}>{x.source} / {x.scene} @ {x.seconds}s </small>)}
            </details>:null}
            {m.meta?.trace&&<WorkTrace trace={m.meta.trace} ko={ko}/>}
            {m.meta?.kind==='team'&&<small>v{m.meta.reviewRevision} · {m.meta.references?.map(x=>x.source+' / '+x.scene+' @ '+x.seconds+'s').join(' · ')||'PD + Editor + Designer'}</small>}
            {m.role === 'assistant'
              ? <ReactMarkdown remarkPlugins={[remarkGfm]} components={{a: (props) => <a {...props} target="_blank" rel="noreferrer"/>}}>{m.text}</ReactMarkdown>
              : <p>{m.text}</p>}
          </div>
        </article>
        {m.role === 'assistant' && m.meta?.revisionAfter !== undefined && <div className="activity-row status-done">
          <span className="activity-indicator"><FilePenLine size={13} strokeWidth={1.8}/></span>
          <div>
            <strong>{t('pdChat.edit', {before: m.meta.revisionBefore ?? '', after: m.meta.revisionAfter})}</strong>
            <button type="button" className="pd-restore" disabled={chat.busy} onClick={() => void chat.restore(m)}><RotateCcw size={11} aria-hidden="true"/>{t('pdChat.restore')}</button>
          </div>
        </div>}
      </div>;
      const note=<div key={m.id} className="activity-row status-done pd-note">
        <span className="activity-indicator"><MessageSquareText size={13} strokeWidth={1.8}/></span>
        <div><strong>{m.meta?.stage==='proposal'?(ko?'구성 제안':'Proposed cut'):m.meta?.source === 'mcp' ? m.author : t('pdChat.note')}</strong><span>{m.text}</span></div>
      </div>;
      return m.id===card?<SheetNote key={m.id} id={chat.projectId} revision={m.meta!.sheet as number} words={m.text}>{note}</SheetNote>:note;
    })}
    {chat.pendingText && <article className="message-row role-user"><div className="message-body"><p>{chat.pendingText}</p></div></article>}
    {chat.busy && chat.pendingText && <div className="thinking-row"><span className="thinking-mark"><i/><i/><i/></span><span role="status">{chat.reviewing.length?chat.reviewing.map(label).join(' · ')+(ko?' 검토 중…':' reviewing…'):t('activity.thinking')}</span></div>}
  </>;
}

/** The standard composer, sending to the AI PD. */
export function PdChatComposer({chat, seed}: {chat: PdChat; seed?: {text: string; n: number}}) {
  const {t} = useI18n();
  const {draft = '', setDraft, models} = chat;
  const input = useRef<HTMLTextAreaElement>(null);
  const knowledge = useProjectKnowledge(chat.projectId);
  // A scene reference from the editor ("Discuss scene") is appended to the draft.
  useEffect(() => { if (seed?.text) { setDraft(d => d + (d ? '\n' : '') + seed.text + ' '); input.current?.focus({preventScroll: true}); } }, [seed?.n]);
  async function submit() {
    const text = draft.trim();
    if (!text || text.length>2000 || chat.busy || models?.blocked(LLM)) return;
    setDraft('');
    if (!await chat.send(text)) setDraft(text);
    input.current?.focus();
  }
  return <>
    {chat.error && <div className="inline-error" role="alert"><span>{chat.error}</span>
      <button type="button" onClick={chat.clearError} aria-label={t('error.dismiss')}><X size={15}/></button></div>}
    {knowledge.error && <div className="inline-error" role="alert"><span>{t(knowledge.error)}</span>
      <button type="button" onClick={knowledge.clearError} aria-label={t('error.dismiss')}><X size={15}/></button></div>}
    <div className={'composer' + (chat.busy ? ' is-busy' : '')}>
      {draft.trim().length>2000&&<small role="alert">{draft.trim().length} / 2000</small>}
      <textarea ref={input} value={draft} rows={1} maxLength={2000} disabled={!chat.projectId}
        aria-label={t('pdChat.label')} placeholder={t('pdChat.placeholder')}
        onChange={e => setDraft(e.target.value)}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void submit(); }
        }}/>
      <KnowledgeFiles knowledge={knowledge}/>
      {models && <RequestModelNotes models={models} roles={LLM} busy={chat.busy}/>}
      <div className="composer-controls">
        <KnowledgeAdd knowledge={knowledge} disabled={!chat.projectId}/>
        {models && <RequestModelPicker models={models} roles={LLM} busy={chat.busy || !chat.projectId} onSettings={chat.openConnections}/>}
        <label className="pd-frames" title={t('pdChat.frames.hint')}><input type="checkbox" checked={chat.frames} disabled={chat.busy || !chat.projectId}
          aria-label={t('pdChat.frames') + '. ' + t('pdChat.frames.hint')} onChange={e => chat.setFrames(e.target.checked)}/>{t('pdChat.frames')}</label>
        {chat.frames && <small className="pd-frames-note" role="status">{t('pdChat.frames.on')}</small>}
        <div className="composer-spacer"/>
        {chat.busy && chat.pendingText
          ? <button type="button" className="send-button stop" onClick={chat.stop} aria-label={t('composer.stop')} title={t('composer.stop')}><Pause size={17}/></button>
          : <button className="send-button" onClick={() => void submit()} disabled={chat.busy || !draft.trim() || draft.trim().length>2000 || !chat.projectId || models?.blocked(LLM)}
            aria-label={t('pdChat.send')} title={t('pdChat.send')}><ArrowUp size={19}/></button>}
      </div>
    </div>
  </>;
}
