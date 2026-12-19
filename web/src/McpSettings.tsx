import {useEffect, useState} from 'react';
import {ChevronRight, Copy, Plus, Unplug} from 'lucide-react';
import {useI18n} from './LocaleContext';
import type {MessageKey} from './i18n';
import './mcpSettings.css';

type Device = {id: string; clientName: string; mcpClientName: string | null; userAgent: string; source: 'oauth' | 'manual';
  scopes: string[]; projects: string[] | null; createdAt: number; lastUsedAt: number | null; lastRefreshAt: number | null;
  accessExpiresAt: number | null; refreshExpiresAt: number | null; revokedAt: number | null; revokeReason: string | null;
  status: 'active' | 'expired' | 'revoked'};
type Issued = {access_token: string; refresh_token: string; endpoint: string; tokenEndpoint: string; clientId: string; device: Device};
type Project = {sessionId: string; projectName: string};

/** Config for clients that sign in by URL (OAuth). */
export const urlSnippet = (endpoint: string, space?: number) => JSON.stringify({mcpServers: {'neko-studio': {type: 'http', url: endpoint}}}, null, space);
/** Config for a pasted manual token. */
export const tokenSnippet = (issued: {endpoint: string; access_token: string}, space?: number) =>
  JSON.stringify({mcpServers: {'neko-studio': {type: 'http', url: issued.endpoint, headers: {Authorization: 'Bearer ' + issued.access_token}}}}, null, space);
export const refreshCommand = (issued: {tokenEndpoint: string; refresh_token: string; clientId: string}) =>
  `curl -X POST ${issued.tokenEndpoint} -d grant_type=refresh_token -d client_id=${issued.clientId} -d refresh_token=${issued.refresh_token}`;

/**
 * Settings › MCP connections. Same structure as the provider settings below it:
 * a small subheader with the primary action, then config sections.
 */
export function McpSettings() {
  const {t, locale} = useI18n();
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
  const [expanded, setExpanded] = useState<string>();
  // Scopes Settings may add to or remove from a live connection (read is always kept).
  const [grantable, setGrantable] = useState<string[]>([]);
  const when = (time: number | null, empty: MessageKey = 'mcp.never') =>
    time ? new Date(time).toLocaleString(locale === 'ko' ? 'ko-KR' : 'en-US', {dateStyle: 'short', timeStyle: 'short'}) : t(empty);

  async function load() {
    try {
      const r = await fetch('/api/mcp-connections', {cache: 'no-store'});
      if (!r.ok) throw Error();
      const data = await r.json();
      setDevices(data.devices); setEndpoint(data.endpoint);
      if (Array.isArray(data.grantableScopes)) setGrantable(data.grantableScopes.filter((x: unknown): x is string => typeof x === 'string'));
    } catch { setError(t('mcp.devices.loadFailed')); }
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
      if (!r.ok) throw Error(t(r.status === 409 ? 'mcp.manual.limit' : 'mcp.manual.failed'));
      setIssued(data); setAdding(false); await load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  async function disconnect(target?: Device) {
    if (!confirm(target ? t('mcp.disconnect.confirm', {name: target.mcpClientName || target.clientName}) : t('mcp.disconnectAll.confirm'))) return;
    const r = await fetch('/api/mcp-connections?' + (target ? 'id=' + encodeURIComponent(target.id) : 'all=1'), {method: 'DELETE'});
    if (!r.ok) setError(t('mcp.disconnect.failed'));
    await load();
  }
  // One click, no OAuth round trip: the device gets the new access on its next request.
  async function setScope(target: Device, scope: string, on: boolean) {
    setError('');
    const scopes = on ? [...new Set([...target.scopes, scope])] : target.scopes.filter(s => s !== scope);
    const r = await fetch('/api/mcp-connections?id=' + encodeURIComponent(target.id), {method: 'PATCH', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({scopes})}).catch(() => null);
    if (!r?.ok) setError(t('mcp.access.failed'));
    await load();
  }
  async function copy(id: string, text: string) {
    try { await navigator.clipboard.writeText(text); setCopied(id); setTimeout(() => setCopied(''), 1500); }
    catch { setError(t('mcp.copyFailed')); }
  }
  const CopyButton = ({id, text, label = 'mcp.copy'}: {id: string; text: string; label?: MessageKey}) =>
    <button type="button" className="studio-secondary" onClick={() => void copy(id, text)}><Copy size={13} aria-hidden="true"/>{t(copied === id ? 'mcp.copied' : label)}</button>;
  const ReadOnly = ({label, value, copyId, copyText = value, copyLabel}: {label: string; value: string; copyId: string; copyText?: string; copyLabel?: MessageKey}) =>
    <label className="config-field-wide">
      <span>{label}</span>
      <span className="mcp-copy-row">
        <input readOnly value={value} onFocus={e => e.currentTarget.select()} spellCheck={false}/>
        <CopyButton id={copyId} text={copyText} label={copyLabel}/>
      </span>
    </label>;
  // Active devices by default; revoked and expired ones fold into "previous connections".
  const live = devices?.filter(d => d.status === 'active') ?? [];
  const previous = devices?.filter(d => d.status !== 'active') ?? [];
  const status = (d: Device): MessageKey => d.status === 'active' ? 'mcp.status.active' : d.status === 'expired' ? 'mcp.status.expired'
    : d.revokeReason === 'refresh_reuse' ? 'mcp.status.reuse' : 'mcp.status.revoked';

  const DeviceRow = ({device: d}: {device: Device}) => {
    const open = expanded === d.id;
    const details: Array<[MessageKey, string]> = [
      ['mcp.detail.status', t(status(d))],
      ['mcp.detail.access', d.scopes.map(s => t(s === 'edit' ? 'mcp.scope.edit' : s === 'render' ? 'mcp.scope.render' : 'mcp.scope.read')).join(' · ')],
      ['mcp.detail.projects', d.projects ? t('mcp.projects.count', {count: d.projects.length}) : t('mcp.projects.all')],
      ['mcp.detail.client', [d.mcpClientName && d.mcpClientName !== d.clientName ? d.clientName : '', d.userAgent].filter(Boolean).join(' · ') || '—'],
      ['mcp.detail.connected', when(d.createdAt)],
      ['mcp.detail.lastRefresh', when(d.lastRefreshAt)],
      ...(d.status === 'active' ? [['mcp.detail.accessExpires', when(d.accessExpiresAt, 'mcp.needsRefresh')], ['mcp.detail.refreshExpires', when(d.refreshExpiresAt)]] as Array<[MessageKey, string]>
        : d.revokedAt ? [['mcp.detail.disconnected', when(d.revokedAt)]] as Array<[MessageKey, string]> : []),
    ];
    return <div className={'mcp-device is-' + d.status}>
      <div className="mcp-device-row">
        <button type="button" className="mcp-device-toggle" aria-expanded={open} title={t('mcp.details')} onClick={() => setExpanded(open ? undefined : d.id)}>
          <ChevronRight size={14} aria-hidden="true"/>
          <strong>{d.mcpClientName || d.clientName}</strong>
          <i>{t(d.scopes.includes('render') ? 'mcp.type.render' : d.source === 'oauth' ? 'mcp.type.oauth' : 'mcp.type.manual')}</i>
        </button>
        <span className="mcp-device-used">{t('mcp.device.lastUsed', {time: when(d.lastUsedAt)})}</span>
        {d.status === 'active' && !d.scopes.includes('render') && grantable.filter(s => s !== 'read').map(scope =>
          <label key={scope} className="mcp-device-scope" title={t('mcp.access.hint')}>
            <input type="checkbox" checked={d.scopes.includes(scope)} onChange={e => void setScope(d, scope, e.currentTarget.checked)}/>
            {scope === 'edit' ? t('mcp.access.allowEdit') : scope}
          </label>)}
        {d.status === 'active' && <button type="button" className="studio-secondary" onClick={() => void disconnect(d)}>{t('mcp.disconnect')}</button>}
      </div>
      {open && <dl className="mcp-device-details">
        {details.map(([label, value]) => <div key={label}><dt>{t(label)}</dt><dd>{value}</dd></div>)}
      </dl>}
    </div>;
  };

  return <>
    <div className="settings-subheader">
      <h2>{t('mcp.title')}</h2>
      {!adding && <button type="button" className="studio-primary" onClick={() => { setAdding(true); setIssued(undefined); setError(''); }}>
        <Plus size={15} aria-hidden="true"/>{t('mcp.add')}</button>}
    </div>
    <div className="settings-sections mcp-settings">
      {endpoint && <section className="config-section">
        <header><h2>{t('mcp.url.title')}</h2><p>{t('mcp.url.description')}</p></header>
        <div className="config-fields">
          <ReadOnly label={t('mcp.url.endpoint')} value={endpoint} copyId="url"/>
          <ReadOnly label={t('mcp.issued.config')} value={urlSnippet(endpoint)} copyId="url-config" copyText={urlSnippet(endpoint, 2)} copyLabel="mcp.copyConfig"/>
        </div>
      </section>}

      {adding && <section className="config-section">
        <header><h2>{t('mcp.manual.title')}</h2><p>{t('mcp.manual.description')}</p></header>
        <form className="config-fields" onSubmit={e => { e.preventDefault(); void create(); }}>
          <label className="config-field-wide"><span>{t('mcp.manual.name')}</span>
            <input value={name} maxLength={60} required onChange={e => setName(e.target.value)}/></label>
          <fieldset className="settings-segmented">
            <legend>{t('mcp.manual.scopes')}</legend>
            <div>
              <label><input type="radio" name="mcp-scope" checked={!edit} onChange={() => setEdit(false)}/><span className="settings-choice">{t('mcp.manual.readOnly')}</span></label>
              <label><input type="radio" name="mcp-scope" checked={edit} onChange={() => setEdit(true)}/><span className="settings-choice">{t('mcp.manual.readEdit')}</span></label>
            </div>
          </fieldset>
          <fieldset className="settings-segmented">
            <legend>{t('mcp.manual.projects')}</legend>
            <div>
              <label><input type="radio" name="mcp-projects" checked={allProjects} onChange={() => setAllProjects(true)}/><span className="settings-choice">{t('mcp.projects.all')}</span></label>
              <label><input type="radio" name="mcp-projects" checked={!allProjects} onChange={() => setAllProjects(false)}/><span className="settings-choice">{t('mcp.manual.selected')}</span></label>
            </div>
          </fieldset>
          {!allProjects && <div className="config-field-wide mcp-project-list">
            {projects.length ? projects.map(p => <label key={p.sessionId}>
              <input type="checkbox" checked={picked.includes(p.sessionId)} onChange={e => setPicked(cur => e.target.checked ? [...cur, p.sessionId] : cur.filter(x => x !== p.sessionId))}/>
              <span>{p.projectName || p.sessionId}</span>
            </label>) : <small>{t('mcp.manual.noProjects')}</small>}
          </div>}
          <div className="config-field-wide mcp-actions">
            <button type="button" className="studio-secondary" onClick={() => setAdding(false)}>{t('mcp.manual.cancel')}</button>
            <button type="submit" className="studio-primary" disabled={busy || !name.trim() || (!allProjects && !picked.length)}>{t(busy ? 'mcp.manual.creating' : 'mcp.manual.create')}</button>
          </div>
        </form>
      </section>}

      {issued && <section className="config-section" role="status">
        <header><h2>{t('mcp.issued.title')}</h2><p>{t('mcp.issued.description')}</p></header>
        <div className="config-fields">
          <ReadOnly label={t('mcp.issued.access')} value={issued.access_token} copyId="access"/>
          <ReadOnly label={t('mcp.issued.refresh')} value={issued.refresh_token} copyId="refresh"/>
          <ReadOnly label={t('mcp.issued.config')} value={tokenSnippet(issued)} copyId="config" copyText={tokenSnippet(issued, 2)} copyLabel="mcp.copyConfig"/>
          <ReadOnly label={t('mcp.issued.refreshCommand', {client: issued.clientId})} value={refreshCommand(issued)} copyId="cmd"/>
          <div className="config-field-wide mcp-actions">
            <button type="button" className="studio-primary" onClick={() => setIssued(undefined)}>{t('mcp.issued.done')}</button>
          </div>
        </div>
      </section>}

    </div>

    <div className="settings-subheader">
      <h2>{t('mcp.devices.title')}</h2>
      {live.length > 0 && <button type="button" className="studio-secondary mcp-danger" onClick={() => void disconnect()}>
        <Unplug size={14} aria-hidden="true"/>{t('mcp.disconnectAll')}</button>}
    </div>
    <div className="settings-sections mcp-devices">
      <p className="mcp-note">{t('mcp.devices.description')}</p>
      {devices === undefined ? <p className="mcp-note" role="status">{t('mcp.devices.loading')}</p>
        : !live.length ? <p className="mcp-note">{t('mcp.devices.empty')}</p> : null}
      {live.map(d => <DeviceRow key={d.id} device={d}/>)}
      {previous.length > 0 && <details className="mcp-previous">
        <summary>{t('mcp.previous', {count: previous.length})}</summary>
        {previous.map(d => <DeviceRow key={d.id} device={d}/>)}
      </details>}
      {error && <p className="mcp-error" role="alert">{error}</p>}
    </div>
  </>;
}
