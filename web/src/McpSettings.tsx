import {useEffect, useState} from 'react';
import {Copy, Plus, Unplug} from 'lucide-react';
import './pdChat.css';

type Device = {id: string; clientName: string; mcpClientName: string | null; userAgent: string; source: 'oauth' | 'manual';
  scopes: string[]; projects: string[] | null; createdAt: number; lastUsedAt: number | null; lastRefreshAt: number | null;
  accessExpiresAt: number | null; refreshExpiresAt: number | null; revokedAt: number | null; revokeReason: string | null;
  status: 'active' | 'expired' | 'revoked'};
type Issued = {access_token: string; refresh_token: string; expires_in: number; endpoint: string; tokenEndpoint: string; clientId: string; device: Device};
type Project = {sessionId: string; projectName: string};

const scopeLabel = (scope: string, ko: boolean) => (ko ? {read: '읽기', edit: '편집'} : {read: 'Read', edit: 'Edit'} as Record<string, string>)[scope] ?? scope;
const when = (t: number | null, ko: boolean, never = ko ? '없음' : 'Never') =>
  t ? new Date(t).toLocaleString(ko ? 'ko-KR' : undefined, {dateStyle: 'short', timeStyle: 'short'}) : never;

/** Config for clients that sign in by URL (OAuth). */
export const urlSnippet = (endpoint: string) => JSON.stringify({mcpServers: {'neko-studio': {type: 'http', url: endpoint}}}, null, 2);
/** Config for a pasted manual token. */
export const tokenSnippet = (issued: {endpoint: string; access_token: string}) =>
  JSON.stringify({mcpServers: {'neko-studio': {type: 'http', url: issued.endpoint, headers: {Authorization: 'Bearer ' + issued.access_token}}}}, null, 2);
export const refreshCommand = (issued: {tokenEndpoint: string; refresh_token: string; clientId: string}) =>
  `curl -X POST ${issued.tokenEndpoint} -d grant_type=refresh_token -d client_id=${issued.clientId} -d refresh_token=${issued.refresh_token}`;

/** Connected MCP devices. OAuth clients connect by URL; manual tokens are a fallback. */
export function McpSettings({ko}: {ko: boolean}) {
  const t = (k: string, e: string) => ko ? k : e;
  const [devices, setDevices] = useState<Device[]>();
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
  const [showRevoked, setShowRevoked] = useState(false);

  async function load() {
    try {
      const r = await fetch('/api/mcp-connections', {cache: 'no-store'});
      if (!r.ok) throw Error();
      const data = await r.json();
      setDevices(data.devices); setEndpoint(data.endpoint);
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
      if (!r.ok) throw Error(r.status === 409 ? t('연결은 최대 50개까지 둘 수 있어요. 쓰지 않는 기기를 해제해 주세요.', 'Up to 50 devices. Disconnect one first.') : t('연결을 만들지 못했어요. 입력을 확인해 주세요.', 'Could not create the connection.'));
      setIssued(data); setAdding(false); await load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  async function disconnect(target?: Device) {
    const question = target
      ? t(`"${target.mcpClientName || target.clientName}" 연결을 해제할까요? 이 기기는 다음 요청부터 바로 접근할 수 없어요.`, `Disconnect "${target.mcpClientName || target.clientName}"? It loses access on its next request.`)
      : t('연결된 기기를 모두 해제할까요? 모든 앱이 바로 접근할 수 없게 돼요.', 'Disconnect every device? All apps lose access immediately.');
    if (!confirm(question)) return;
    const r = await fetch('/api/mcp-connections?' + (target ? 'id=' + encodeURIComponent(target.id) : 'all=1'), {method: 'DELETE'});
    if (!r.ok) setError(t('해제하지 못했어요.', 'Could not disconnect.'));
    await load();
  }
  async function copy(label: string, text: string) {
    try { await navigator.clipboard.writeText(text); setCopied(label); setTimeout(() => setCopied(''), 1500); }
    catch { setError(t('복사하지 못했어요. 직접 선택해 복사해 주세요.', 'Copy failed. Select and copy manually.')); }
  }
  const CopyButton = ({id, text, label}: {id: string; text: string; label?: string}) =>
    <button type="button" className="studio-secondary" onClick={() => void copy(id, text)}><Copy size={13}/>{copied === id ? t('복사됨', 'Copied') : label ?? t('복사', 'Copy')}</button>;
  const live = devices?.filter(d => d.status !== 'revoked') ?? [];
  const revoked = devices?.filter(d => d.status === 'revoked') ?? [];
  const status = (d: Device) => d.status === 'active' ? t('활성', 'Active') : d.status === 'expired' ? t('만료 · 다시 연결 필요', 'Expired · reconnect')
    : d.revokeReason === 'refresh_reuse' ? t('해제됨 · 토큰 재사용 감지', 'Revoked · token reuse detected') : t('해제됨', 'Disconnected');

  return <section className="config-section mcp-settings">
    <header><h2>{t('MCP 연결', 'MCP connections')}</h2>
      <p>{t('Neko Agent, Claude Desktop, Claude Code, Codex 같은 앱이 이 계정의 프로젝트를 읽고 제목·자막을 편집할 수 있어요. 유료 생성과 게시는 MCP로 할 수 없어요.',
        'Apps such as Neko Agent, Claude Desktop, Claude Code and Codex can read projects and edit titles and captions. Paid generation and publishing are not available over MCP.')}</p>
    </header>
    <div className="mcp-body">
      {endpoint && <div className="mcp-url">
        <strong>{t('URL로 연결 (권장)', 'Connect by URL (recommended)')}</strong>
        <small>{t('앱에 이 주소를 MCP 서버로 추가하면 브라우저에서 승인 화면이 열려요. 승인 후에는 앱이 토큰을 알아서 갱신해요.',
          'Add this URL as an MCP server in the app. It opens an approval page in your browser, then refreshes its own tokens.')}</small>
        <code>{endpoint}</code>
        <div className="mcp-actions start"><CopyButton id="url" text={endpoint}/><CopyButton id="url-config" text={urlSnippet(endpoint)} label={t('설정 복사', 'Copy config')}/></div>
      </div>}

      {issued && <div className="mcp-issued" role="status">
        <strong>{t('수동 토큰이 만들어졌어요. 토큰은 지금 한 번만 보여요.', 'Manual token created. Shown only once.')}</strong>
        <small>{t('접근 토큰은 7일, 갱신 토큰은 30일 동안 유효해요. 갱신하면 두 토큰 모두 새로 바뀌고, 이전 갱신 토큰을 다시 쓰면 연결이 해제돼요.',
          'Access token lasts 7 days, refresh token 30 days. Refreshing replaces both; reusing an old refresh token disconnects the device.')}</small>
        <label>{t('접근 토큰', 'Access token')}<code>{issued.access_token}</code><CopyButton id="access" text={issued.access_token}/></label>
        <label>{t('갱신 토큰', 'Refresh token')}<code>{issued.refresh_token}</code><CopyButton id="refresh" text={issued.refresh_token}/></label>
        <label>{t('설정 예시', 'Config snippet')}<pre>{tokenSnippet(issued)}</pre><CopyButton id="config" text={tokenSnippet(issued)} label={t('설정 복사', 'Copy config')}/></label>
        <label>{t('갱신 방법', 'How to refresh')} · {t('토큰 엔드포인트', 'Token endpoint')} {issued.tokenEndpoint} · client_id <code>{issued.clientId}</code>
          <pre>{refreshCommand(issued)}</pre><CopyButton id="cmd" text={refreshCommand(issued)}/></label>
        <button type="button" className="studio-primary" onClick={() => setIssued(undefined)}>{t('저장했어요', 'Done')}</button>
      </div>}

      <div className="mcp-devices-head">
        <strong>{t('연결된 기기', 'Connected devices')}</strong>
        {live.length > 0 && <button type="button" className="studio-secondary" onClick={() => void disconnect()}><Unplug size={13}/>{t('모두 해제', 'Disconnect all')}</button>}
      </div>
      {devices === undefined ? <small role="status">{t('불러오는 중…', 'Loading…')}</small>
        : !live.length ? <small>{t('연결된 기기가 없어요.', 'No connected devices.')}</small> : null}
      <ul className="mcp-list">
        {[...live, ...(showRevoked ? revoked : [])].map(d => <li key={d.id} className={'is-' + d.status}>
          <div>
            <strong>{d.mcpClientName || d.clientName}<span className="mcp-type">{d.source === 'oauth' ? t('자동 로그인 연결', 'Signed-in app') : t('수동 토큰', 'Manual token')}</span></strong>
            <small>{status(d)} · {d.scopes.map(s => scopeLabel(s, ko)).join(' · ')} · {d.projects ? t(`프로젝트 ${d.projects.length}개`, `${d.projects.length} projects`) : t('모든 프로젝트', 'All projects')}
              {d.mcpClientName && d.mcpClientName !== d.clientName ? ' · ' + d.clientName : ''}{d.userAgent ? ' · ' + d.userAgent : ''}</small>
            <small>{t('연결', 'Connected')} {when(d.createdAt, ko)} · {t('마지막 사용', 'Last used')} {when(d.lastUsedAt, ko)} · {t('마지막 갱신', 'Last refresh')} {when(d.lastRefreshAt, ko)}</small>
            {d.status === 'active' && <small>{t('접근 만료', 'Access expires')} {when(d.accessExpiresAt, ko, t('갱신 필요', 'needs refresh'))} · {t('갱신 만료', 'Refresh expires')} {when(d.refreshExpiresAt, ko)}</small>}
          </div>
          {d.status !== 'revoked' && <button type="button" className="studio-secondary" onClick={() => void disconnect(d)}><Unplug size={13}/>{t('연결 해제', 'Disconnect')}</button>}
        </li>)}
      </ul>
      {revoked.length > 0 && <button type="button" className="mcp-link" onClick={() => setShowRevoked(v => !v)}>
        {showRevoked ? t('해제된 기기 숨기기', 'Hide disconnected') : t(`해제된 기기 ${revoked.length}개 보기`, `Show ${revoked.length} disconnected`)}</button>}

      {adding ? <form className="mcp-form" onSubmit={e => { e.preventDefault(); void create(); }}>
        <small>{t('URL 연결을 지원하지 않는 앱에 붙여 넣을 토큰을 만들어요.', 'Creates a token to paste into apps that cannot sign in by URL.')}</small>
        <label>{t('연결 이름', 'Name')}<input value={name} maxLength={60} required onChange={e => setName(e.target.value)} placeholder="Neko Agent"/></label>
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
          <button className="studio-primary" disabled={busy || !name.trim() || (!allProjects && !picked.length)}>{t(busy ? '만드는 중…' : '토큰 만들기', busy ? 'Creating…' : 'Create token')}</button>
        </div>
      </form> : <button type="button" className="studio-secondary mcp-add" onClick={() => { setAdding(true); setIssued(undefined); }}><Plus size={14}/>{t('새 연결 추가 (수동 토큰)', 'Add connection (manual token)')}</button>}
      {error && <small className="is-error" role="alert">{error}</small>}
    </div>
  </section>;
}
