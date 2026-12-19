import {useEffect, useRef, useState} from 'react';
import {FileText, Plus, X} from 'lucide-react';
import {useI18n} from './LocaleContext';
import type {MessageKey} from './i18n';

export type KnowledgeFile = {id: number; name: string; chunks: number; embedded: number; createdAt: string};
const ACCEPT = '.pdf,.txt,.md,.markdown,.srt,.vtt,.csv,.json';
const errorKey = (code: string | undefined, status: number): MessageKey =>
  code === 'KNOWLEDGE_TYPE' ? 'knowledge.error.type' : code === 'KNOWLEDGE_TOO_LARGE' || status === 413 ? 'knowledge.error.size'
    : code === 'KNOWLEDGE_EMPTY' ? 'knowledge.error.empty' : code === 'KNOWLEDGE_LIMIT' ? 'knowledge.error.limit'
      : code === 'funding' ? 'pdChat.error.funding' : code === 'KNOWLEDGE_PROVIDER' ? 'knowledge.error.provider' : 'knowledge.error.failed';

/** Reference files of one project, kept on the server for the AI PD and MCP (knowledge_search). */
export function useProjectKnowledge(projectId: string) {
  const [files, setFiles] = useState<KnowledgeFile[]>([]);
  const [embedding, setEmbedding] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<MessageKey | ''>('');
  const query = 'session=' + encodeURIComponent(projectId);
  const load = (signal?: AbortSignal) => fetch('/api/knowledge?' + query, {cache: 'no-store', signal})
    .then(r => r.ok ? r.json() : Promise.reject(Error()))
    .then(data => { setFiles(data.files ?? []); setEmbedding(Boolean(data.embedding)); });
  useEffect(() => {
    setFiles([]); setError('');
    if (!projectId) return;
    const abort = new AbortController();
    load(abort.signal).catch(() => { /* The list stays empty; uploads still report errors. */ });
    return () => abort.abort();
  }, [projectId]);
  async function upload(list: File[]) {
    if (!projectId || !list.length) return;
    setUploading(true); setError('');
    try {
      for (const file of list) {
        const r = await fetch('/api/knowledge?' + query + '&name=' + encodeURIComponent(file.name), {method: 'POST', body: file,
          headers: {'Content-Type': file.type || 'application/octet-stream', 'x-neko-billing': 'byok'}});
        if (!r.ok) {
          const data = await r.json().catch(() => ({}));
          setError(errorKey(data.code, r.status));
          break;
        }
      }
      await load();
    } catch { setError('knowledge.error.failed'); }
    finally { setUploading(false); }
  }
  async function remove(file: KnowledgeFile) {
    const r = await fetch('/api/knowledge?' + query + '&id=' + file.id, {method: 'DELETE'}).catch(() => null);
    if (r?.ok) setFiles(cur => cur.filter(f => f.id !== file.id));
    else setError('knowledge.error.failed');
  }
  return {files, embedding, uploading, error, clearError: () => setError(''), upload, remove};
}
export type ProjectKnowledge = ReturnType<typeof useProjectKnowledge>;

/** Chips above the composer controls, in the same style as message attachments. */
export function KnowledgeFiles({knowledge}: {knowledge: ProjectKnowledge}) {
  const {t} = useI18n();
  if (!knowledge.files.length && !knowledge.uploading) return null;
  return <div className="composer-attachments" aria-live="polite">
    {knowledge.files.map(file => <span className="composer-attachment" key={file.id}
      title={t('knowledge.file', {name: file.name, chunks: file.chunks}) + (knowledge.embedding ? '' : ' · ' + t('knowledge.keywordOnly'))}>
      <FileText size={13}/>
      <span>{file.name}</span>
      <button type="button" aria-label={t('knowledge.remove', {name: file.name})}
        onClick={() => { if (confirm(t('knowledge.removeConfirm', {name: file.name}))) void knowledge.remove(file); }}><X size={12}/></button>
    </span>)}
    {knowledge.uploading && <span className="composer-uploading">{t('knowledge.uploading')}</span>}
    {!knowledge.embedding && knowledge.files.length > 0 && !knowledge.uploading && <span className="composer-uploading">{t('knowledge.keywordOnly')}</span>}
  </div>;
}

/** The composer's + button: adds reference files to the project. */
export function KnowledgeAdd({knowledge, disabled}: {knowledge: ProjectKnowledge; disabled?: boolean}) {
  const {t} = useI18n();
  const input = useRef<HTMLInputElement>(null);
  return <>
    <input ref={input} className="composer-file-input" type="file" multiple accept={ACCEPT} tabIndex={-1}
      onChange={e => { const list = Array.from(e.currentTarget.files || []); e.currentTarget.value = ''; void knowledge.upload(list); }}/>
    <button type="button" className="composer-add" onClick={() => input.current?.click()} disabled={disabled || knowledge.uploading}
      aria-label={t('knowledge.add')} aria-busy={knowledge.uploading} title={t('knowledge.add')}><Plus size={20}/></button>
  </>;
}
