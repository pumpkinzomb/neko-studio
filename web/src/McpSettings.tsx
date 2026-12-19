import {useEffect, useState} from 'react';
import {Copy, Plus, Trash2} from 'lucide-react';
import './pdChat.css';

type Connection = {id: string; name: string; scopes: string[]; projects: string[] | null; createdAt: number; lastUsedAt: number | null; revokedAt: number | null};
type Issued = {token: string; endpoint: string; connection: Connection};
type Project = {sessionId: string; projectName: string};

const scopeLabel = (scope: string, ko: boolean) => (ko ? {read: '읽기', edit: '편집', render: '렌더'} : {read: 'Read', edit: 'Edit', render: 'Render'})[scope] ?? scope;
const when = (t: number | null, ko: boolean) => t ? new Date(t).toLocaleString(ko ? 'ko-KR' : undefined, {dateStyle: 'short', timeStyle: 'short'}) : (ko ? '사용 전' : 'Never');

export function snippet(issued: {token: string; endpoint: string}) {
  return JSON.stringify({mcpServers: {'neko-studio': {type: 'http', url: issued.endpoint, headers: {Authorization: 'Bearer ' + issued.token}}}}, null, 2);
}

/** Account MCP connections. Each connection keeps working across logins until revoked. */
export function McpSettings({ko}: {ko: boolean}) {
  const t = (k: string, e: string) => ko ? k : e;
  const [items, setItems] = useState<Connection[]>();
  const [endpoint, setEndpoint] = useState('');
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('Neko Agent');
  const [edit, setEdit] = useState(false);
  const [allProjects, setAllProjects] = useState(true);
  const [picked, setPicked] = useState<string[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [issued, setIssued] = useState<Issued>();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState('');

  async function load() {
    try {
      const r = await fetch('/api/mcp-connections', {cache: 'no-store'});
      if (!r.ok) throw Error();
      const data = await r.json();
      setItems(data.connections); setEndpoint(data.endpoint);
    } catch { setError(t('연결 목록을 불러오지 못했어요.', 'Could not load connections.')); }
  }
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    if (!adding) return;
    void fetch('/api/sessions').then(r => r.json()).then(s => setProjects(s.sessions ?? [])).catch(() => setProjects([]));
  }, [adding]);

  async function create() {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const r = await fetch('/api/mcp-connections', {method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({name: name.trim(), scopes: edit ? ['read', 'edit'] : ['read'], projects: allProjects ? null : picked})});
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw Error(r.status === 409 ? t('연결은 최대 20개까지 만들 수 있어요.', 'Up to 20 connections.') : t('연결을 만들지 못했어요. 입력을 확인해 주세요.', 'Could not create the connection.'));
      setIssued(data); setAdding(false); await load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  async function revoke(c: Connection) {
    if (!confirm(t(`"${c.name}" 연결을 해지할까요? 이 토큰을 쓰는 앱은 바로 접근할 수 없게 돼요.`, `Revoke "${c.name}"? Apps using this token lose access immediately.`))) return;
    const r = await fetch('/api/mcp-connections?id=' + encodeURIComponent(c.id), {method: 'DELETE'});
    if (!r.ok) setError(t('해지하지 못했어요.', 'Could not revoke.'));
    await load();
  }
  async function copy(label: string, text: string) {
    try { await navigator.clipboard.writeText(text); setCopied(label); setTimeout(() => setCopied(''), 1500); }
    catch { setError(t('복사하지 못했어요. 직접 선택해 복사해 주세요.', 'Copy failed. Select and copy manually.')); }
  }
  const active = items?.filter(c => !c.revokedAt) ?? [];
  const revoked = items?.filter(c => c.revokedAt) ?? [];

  return <section className="config-section mcp-settings">
    <header><h2>{t('MCP 연결', 'MCP connections')}</h2>
      <p>{t('Neko Agent, Claude Desktop, Codex 같은 앱을 한 번 연결하면 해지할 때까지 이 계정의 프로젝트를 읽고 자막·제목을 편집할 수 있어요. 유료 생성과 게시는 MCP로 할 수 없어요.',
        'Connect an app once (Neko Agent, Claude Desktop, Codex). It can read projects and edit titles and captions until you revoke it. Paid generation and publishing are not available over MCP.')}</p>
    </header>
    <div className="mcp-body">
      {issued && <div className="mcp-issued" role="status">
        <strong>{t('새 연결이 만들어졌어요. 토큰은 지금 한 번만 보여요.', 'Connection created. The token is shown only once.')}</strong>
        <label>{t('엔드포인트', 'Endpoint')}<code>{issued.endpoint}</code>
          <button type="button" className="studio-secondary" onClick={() => void copy('endpoint', issued.endpoint)}><Copy size={13}/>{copied === 'endpoint' ? t('복사됨', 'Copied') : t('복사', 'Copy')}</button></label>
        <label>{t('토큰', 'Token')}<code>{issued.token}</code>
          <button type="button" className="studio-secondary" onClick={() => void copy('token', issued.token)}><Copy size={13}/>{copied === 'token' ? t('복사됨', 'Copied') : t('복사', 'Copy')}</button></label>
        <label>{t('설정 예시', 'Config snippet')}<pre>{snippet(issued)}</pre>
          <button type="button" className="studio-secondary" onClick={() => void copy('config', snippet(issued))}><Copy size={13}/>{copied === 'config' ? t('복사됨', 'Copied') : t('설정 복사', 'Copy config')}</button></label>
        <button type="button" className="studio-primary" onClick={() => setIssued(undefined)}>{t('저장했어요', 'Done')}</button>
      </div>}
      {items === undefined ? <small role="status">{t('불러오는 중…', 'Loading…')}</small>
        : !active.length && !issued ? <small>{t('연결된 앱이 없어요.', 'No connected apps.')}</small> : null}
      <ul className="mcp-list">
        {[...active, ...revoked].map(c => <li key={c.id} className={c.revokedAt ? 'is-revoked' : ''}>
          <div>
            <strong>{c.name}</strong>
            <small>{c.revokedAt ? t('해지됨', 'Revoked') : t('활성', 'Active')} · {c.scopes.filter(s => s !== 'render').map(s => scopeLabel(s, ko)).join(' · ')} · {c.projects ? t(`프로젝트 ${c.projects.length}개`, `${c.projects.length} projects`) : t('모든 프로젝트', 'All projects')}</small>
            <small>{t('마지막 사용', 'Last used')} {when(c.lastUsedAt, ko)} · {t('만든 날', 'Created')} {when(c.createdAt, ko)}</small>
          </div>
          {!c.revokedAt && <button type="button" className="studio-secondary" onClick={() => void revoke(c)}><Trash2 size={13}/>{t('해지', 'Revoke')}</button>}
        </li>)}
      </ul>
      {adding ? <form className="mcp-form" onSubmit={e => { e.preventDefault(); void create(); }}>
        <label>{t('연결 이름', 'Name')}<input value={name} maxLength={60} required onChange={e => setName(e.target.value)} placeholder="Claude Desktop"/></label>
        <fieldset><legend>{t('권한', 'Scopes')}</legend>
          <label><input type="checkbox" checked disabled/> {t('읽기 (프로젝트·타임라인·대화)', 'Read (projects, timeline, conversation)')}</label>
          <label><input type="checkbox" checked={edit} onChange={e => setEdit(e.target.checked)}/> {t('편집 (제목·자막·초점, 대화에 메모 남기기)', 'Edit (title, captions, focus, conversation notes)')}</label>
          <label className="is-muted"><input type="checkbox" disabled/> {t('렌더 · 준비 중', 'Render · coming later')}</label>
        </fieldset>
        <fieldset><legend>{t('프로젝트', 'Projects')}</legend>
          <label><input type="radio" checked={allProjects} onChange={() => setAllProjects(true)}/> {t('모든 프로젝트', 'All projects')}</label>
          <label><input type="radio" checked={!allProjects} onChange={() => setAllProjects(false)}/> {t('선택한 프로젝트만', 'Only selected projects')}</label>
          {!allProjects && <div className="mcp-projects">{projects.length ? projects.map(p => <label key={p.sessionId}>
            <input type="checkbox" checked={picked.includes(p.sessionId)} onChange={e => setPicked(cur => e.target.checked ? [...cur, p.sessionId] : cur.filter(x => x !== p.sessionId))}/> {p.projectName || p.sessionId}
          </label>) : <small>{t('프로젝트가 없어요.', 'No projects.')}</small>}</div>}
        </fieldset>
        <div className="mcp-actions">
          <button type="button" className="studio-secondary" onClick={() => setAdding(false)}>{t('취소', 'Cancel')}</button>
          <button className="studio-primary" disabled={busy || !name.trim() || (!allProjects && !picked.length)}>{t(busy ? '만드는 중…' : '연결 만들기', busy ? 'Creating…' : 'Create connection')}</button>
        </div>
      </form> : <button type="button" className="studio-secondary mcp-add" onClick={() => { setAdding(true); setIssued(undefined); }}><Plus size={14}/>{t('새 연결 추가', 'Add connection')}</button>}
      {endpoint && !issued && <small className="mcp-endpoint">{t('엔드포인트', 'Endpoint')}: <code>{endpoint}</code></small>}
      {error && <small className="is-error" role="alert">{error}</small>}
    </div>
  </section>;
}
