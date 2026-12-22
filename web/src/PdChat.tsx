import {stable} from './editCompare';
import {checkTimeline} from '../timeline.mjs';
import {createContext, useEffect, useRef, useState} from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {ArrowUp, FilePenLine, MessageSquareText, RotateCcw, X} from 'lucide-react';
import {useI18n} from './LocaleContext';
import type {MessageKey} from './i18n';
import {KnowledgeAdd, KnowledgeFiles, useProjectKnowledge} from './ProjectKnowledge';

export type PdMessage = {id: number; role: 'user' | 'assistant' | 'note' | 'system'; author: string; text: string; createdAt: string;
  meta?: {stage?:'clarify'|'proposal'|'review'|'answer';baseRevision?:number;revisionBefore?: number; revisionAfter?: number; kind?: string; source?: string; restoredFrom?: number; reviewRevision?:number;reviews?:{role:string;reply?:string;unavailable?:boolean}[]; references?:{id:string;source:string;scene:string;seconds:number}[]}};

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
  const [pendingText, setPendingText] = useState('');
  const [error, setError] = useState('');
  const history = (id: string, signal?: AbortSignal) => fetch('/api/pd-chat?session=' + encodeURIComponent(id), {signal, cache: 'no-store'})
    .then(r => r.ok ? r.json() : Promise.reject(Error()));

  useEffect(() => {
    setMessages([]); setError(''); setPendingText('');
    if (!projectId) return;
    const abort = new AbortController();
    history(projectId, abort.signal).then(data => setMessages(data.messages ?? []))
      .catch(() => { if (!abort.signal.aborted) setError(t('pdChat.loadFailed')); });
    return () => abort.abort();
  }, [projectId]);

  /** Resolves false when the text should stay in the composer. */
  async function send(text: string) {
    if (!text || busy || !projectId) return false;
    setBusy(true); setError(''); setPendingText(text);
    try {
      const revision=await baseRevision();
      if(revision===null){setError(mismatch);return false}
      const r = await fetch('/api/pd-chat', {method: 'POST', headers: {'Content-Type': 'application/json', 'x-neko-billing': 'byok', 'x-neko-project': projectId},
        body: JSON.stringify({session: projectId, text, revision})});
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        if(data.code==='timeline_changed'){setError(mismatch);return false}
        setError(t(errorKey(r.status, data.code)));
        // The user message is stored even when the model failed.
        const fresh = await history(projectId).catch(() => null);
        if (fresh?.messages) setMessages(fresh.messages);
        return true;
      }
      setMessages(cur => [...cur, ...data.messages]);
      return true;
    } catch {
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
    } catch { setError(t('pdChat.restore.failed')); }
    finally { setBusy(false); }
  }
  return {projectId, messages, busy, pendingText, reviewing, error, clearError: () => setError(''), send, restore,
    hasConversation: messages.length > 0 || !!pendingText};
}
export type PdChat = ReturnType<typeof usePdChat>;
/** The project's AI PD chat (account mode), so the full-screen editor can show it in its side panel. */
export const PdChatContext = createContext<PdChat | null>(null);

/** Messages in the conversation area, with the same rows as the local chat. */
export function PdChatStream({chat}: {chat: PdChat}) {
  const {t,locale} = useI18n();
  const ko=locale==='ko'
  const label=(role:string)=>role==='editor'?(ko?'편집자':'Editor'):(ko?'디자이너':'Designer')
  return <>
    {chat.messages.map(m => {
      if (m.role === 'user' || m.role === 'assistant') return <div key={m.id}>
        <article className={'message-row role-' + m.role}>
          <div className="message-body">
            {m.meta?.stage==='proposal'&&<small className="pd-brief-label">{ko?'구성 제안 · 대화로 수정하거나 진행해요':'Proposed cut · refine or proceed in chat'}</small>}
            {m.meta?.stage==='review'&&<small className="pd-brief-label">{ko?'편집 반영 · 재생하며 확인해요':'Edit applied · review in playback'}</small>}
            {m.meta?.kind==='consult'&&m.meta.reviews?.length?<details className="pd-consult">
              <summary>v{m.meta.reviewRevision} · {m.meta.reviews.map(r=>label(r.role)+(r.unavailable?(ko?' 응답 없음':' unavailable'):'')).join(' · ')}</summary>
              {m.meta.reviews.map(r=><p key={r.role}><strong>{label(r.role)}</strong> · {r.reply||(ko?'검토 응답 없음':'Unavailable')}</p>)}
              {m.meta.references?.map(x=><small key={x.id}>{x.source} / {x.scene} @ {x.seconds}s </small>)}
            </details>:null}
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
      return <div key={m.id} className="activity-row status-done pd-note">
        <span className="activity-indicator"><MessageSquareText size={13} strokeWidth={1.8}/></span>
        <div><strong>{m.meta?.stage==='proposal'?(ko?'구성 제안':'Proposed cut'):m.meta?.source === 'mcp' ? m.author : t('pdChat.note')}</strong><span>{m.text}</span></div>
      </div>;
    })}
    {chat.pendingText && <article className="message-row role-user"><div className="message-body"><p>{chat.pendingText}</p></div></article>}
    {chat.busy && chat.pendingText && <div className="thinking-row"><span className="thinking-mark"><i/><i/><i/></span><span role="status">{chat.reviewing.length?chat.reviewing.map(label).join(' · ')+(ko?' 검토 중…':' reviewing…'):t('activity.thinking')}</span></div>}
  </>;
}

/** The standard composer, sending to the AI PD. */
export function PdChatComposer({chat, seed}: {chat: PdChat; seed?: {text: string; n: number}}) {
  const {t} = useI18n();
  const [draft, setDraft] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const knowledge = useProjectKnowledge(chat.projectId);
  useEffect(() => { setDraft(''); }, [chat.projectId]);
  // A scene reference from the editor ("Discuss scene") is appended to the draft.
  useEffect(() => { if (seed?.text) { setDraft(d => d + (d ? '\n' : '') + seed.text + ' '); input.current?.focus({preventScroll: true}); } }, [seed?.n]);
  async function submit() {
    const text = draft.trim();
    if (!text || text.length>2000 || chat.busy) return;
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
      <div className="composer-controls">
        <KnowledgeAdd knowledge={knowledge} disabled={!chat.projectId}/>
        <div className="composer-spacer"/>
        <button className="send-button" onClick={() => void submit()} disabled={chat.busy || !draft.trim() || draft.trim().length>2000 || !chat.projectId}
          aria-label={t('pdChat.send')} title={t('pdChat.send')}><ArrowUp size={19}/></button>
      </div>
    </div>
  </>;
}
