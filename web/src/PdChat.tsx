import {useEffect, useRef, useState} from 'react';
import {ArrowUp, RotateCcw} from 'lucide-react';
import './pdChat.css';

export type PdMessage = {id: number; role: 'user' | 'assistant' | 'note' | 'system'; author: string; text: string; createdAt: string;
  meta?: {revisionBefore?: number; revisionAfter?: number; kind?: string; source?: string; restoredFrom?: number}};

const errorText = (status: number, code: string | undefined, ko: boolean) => {
  if (code === 'notConfigured') return ko ? '설정에서 LLM 키를 먼저 저장해 주세요.' : 'Add an LLM key in Settings first.';
  if (code === 'funding') return ko ? '계정에 저장한 내 키(BYOK)로만 실행돼요.' : 'Runs only with your own key (BYOK).';
  if (status === 409) return ko ? 'AI PD가 이 프로젝트에서 다른 요청을 처리 중이에요.' : 'The AI PD is busy with this project.';
  if (code === 'auth') return ko ? 'LLM 제공사가 키를 거부했어요.' : 'The provider rejected the key.';
  if (code === 'timeout') return ko ? '응답이 너무 늦어요. 다시 시도해 주세요.' : 'The model timed out. Try again.';
  return ko ? 'AI PD 요청이 실패했어요.' : 'The AI PD request failed.';
};

/** Account-mode project chat. History lives on the server; edits arrive in the timeline via TimelineSync. */
export function PdChat({projectId, ko}: {projectId: string; ko: boolean}) {
  const t = (k: string, e: string) => ko ? k : e;
  const [messages, setMessages] = useState<PdMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pendingText, setPendingText] = useState('');
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setMessages([]); setError('');
    if (!projectId) return;
    const abort = new AbortController();
    void fetch('/api/pd-chat?session=' + encodeURIComponent(projectId), {signal: abort.signal, cache: 'no-store'})
      .then(r => r.ok ? r.json() : Promise.reject(Error()))
      .then(data => setMessages(data.messages ?? []))
      .catch(() => { if (!abort.signal.aborted) setError(t('대화를 불러오지 못했어요.', 'Could not load the conversation.')); });
    return () => abort.abort();
  }, [projectId]);
  useEffect(() => { list.current?.scrollTo({top: list.current.scrollHeight}); }, [messages, pendingText]);

  async function send() {
    const text = draft.trim();
    if (!text || busy || !projectId) return;
    setBusy(true); setError(''); setPendingText(text); setDraft('');
    try {
      const r = await fetch('/api/pd-chat', {method: 'POST', headers: {'Content-Type': 'application/json', 'x-neko-billing': 'byok', 'x-neko-project': projectId},
        body: JSON.stringify({session: projectId, text})});
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        setError(errorText(r.status, data.code, ko));
        // The user message is stored even if the model failed; reload to show it.
        const fresh = await fetch('/api/pd-chat?session=' + encodeURIComponent(projectId), {cache: 'no-store'}).then(x => x.json()).catch(() => null);
        if (fresh?.messages) setMessages(fresh.messages);
        return;
      }
      setMessages(cur => [...cur, ...data.messages]);
    } catch { setError(t('서버에 연결하지 못했어요.', 'Could not reach the server.')); setDraft(text); }
    finally { setBusy(false); setPendingText(''); }
  }
  async function restore(m: PdMessage) {
    if (busy || !confirm(t(`v${m.meta?.revisionBefore} 상태로 되돌릴까요? 현재 버전도 기록에 남아요.`, `Restore v${m.meta?.revisionBefore}? The current version stays in history.`))) return;
    setBusy(true); setError('');
    try {
      const r = await fetch('/api/pd-chat/restore', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({session: projectId, messageId: m.id})});
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw Error();
      setMessages(cur => [...cur, data.message]);
    } catch { setError(t('복원하지 못했어요.', 'Restore failed.')); }
    finally { setBusy(false); }
  }

  if (!projectId) return <p className="pd-chat-empty">{t('프로젝트를 열면 AI PD와 대화할 수 있어요.', 'Open a project to chat with the AI PD.')}</p>;
  return <div className="pd-chat">
    <div className="pd-chat-list" ref={list} aria-live="polite">
      {!messages.length && !pendingText && <p className="pd-chat-empty">{t('AI PD에게 제목·자막·화면 초점 수정을 부탁해 보세요. 편집은 새 버전으로 저장되고 언제든 되돌릴 수 있어요.',
        'Ask the AI PD to change titles, captions or framing. Every edit is a new version you can restore.')}</p>}
      {messages.map(m => <div key={m.id} className={'pd-msg is-' + m.role}>
        {m.role !== 'user' && <small className="pd-author">{m.role === 'assistant' ? 'AI PD' : m.meta?.source === 'mcp' ? t(`${m.author} · 외부 메모`, `${m.author} · external note`) : m.author}</small>}
        <p>{m.text}</p>
        {m.role === 'assistant' && m.meta?.revisionAfter !== undefined && <div className="pd-revision">
          <span>{t('편집', 'Edit')} v{m.meta.revisionBefore} → v{m.meta.revisionAfter}</span>
          <button type="button" disabled={busy} onClick={() => void restore(m)}><RotateCcw size={12}/>{t('이전 버전 복원', 'Restore previous')}</button>
        </div>}
      </div>)}
      {pendingText && <div className="pd-msg is-user"><p>{pendingText}</p></div>}
      {busy && pendingText && <div className="pd-msg is-assistant"><small className="pd-author">AI PD</small><p className="pd-thinking">{t('생각하는 중…', 'Thinking…')}</p></div>}
    </div>
    {error && <small className="pd-error" role="alert">{error}</small>}
    <div className="composer pd-composer">
      <textarea value={draft} rows={1} maxLength={2000} aria-label={t('AI PD에게 메시지', 'Message the AI PD')}
        placeholder={t('AI PD에게 편집을 부탁하세요 · 내 LLM 키로 실행돼요', 'Ask the AI PD for an edit · runs on your key')}
        onChange={e => setDraft(e.target.value)}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(); }
        }}/>
      <button className="send-button" onClick={() => void send()} disabled={busy || !draft.trim()} aria-label={t('보내기', 'Send')}><ArrowUp size={19}/></button>
    </div>
  </div>;
}
