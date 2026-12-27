import {useEffect, useRef, useState, type KeyboardEvent} from 'react';
import {Check, ChevronDown, Search, X} from 'lucide-react';
import {connectionLabel, problemText, sameChoice, serviceOf, unusableReason, useCatalog} from './connections';
import {browse, modelGroups, PAGE, rowKey, type BrowserItem, type GroupStatus} from './modelBrowser';
import type {AgentConfig, ModelChoice, ModelKind} from './types';

function statusText(status: GroupStatus, ko: boolean) {
  return {
    key: ko ? 'API 키가 없어요. 설정에서 키를 추가하세요.' : 'No API key. Add one in Settings.',
    suggested: ko ? '추천 ID · 실제 조회 아님' : 'Suggested IDs · not looked up',
    unlisted: ko ? '제공되는 목록이 없어요. 이 연결을 고르고 모델 ID를 입력하세요.' : 'No list available. Pick this connection and type a model ID.',
    loading: ko ? '공개 목록을 불러오는 중…' : 'Loading the public list…',
    failed: ko ? '공개 목록을 불러오지 못했어요.' : 'Could not load the public list.',
    empty: ko ? '받은 공개 목록이 비어 있어요. 조회가 실패했을 수도 있어요.' : 'The public list came back empty. The lookup may have failed.',
    ready: ko ? '공개 목록 · 키별 조회 아님' : 'Public list · not checked for this key',
  }[status];
}

/**
 * One connection and one of its models: the same picker in Settings, the composer and the keyframe request.
 * Search and the chosen connection belong to this role alone and start over each time it opens.
 */
export function ModelPicker({id, role, mode, label, config, value, onChange, openRouterOnly, disabled, ko, emptyLabel}: {
  id: string; role: ModelKind; mode: 'default' | 'request'; label: string; config: AgentConfig;
  value?: ModelChoice; onChange: (value: ModelChoice) => void;
  openRouterOnly?: boolean; disabled?: boolean; ko: boolean; emptyLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const usual = config.defaults?.[role];
  const connection = config.connections?.find((c) => c.id === value?.connectionId);
  const changed = !!value && !sameChoice(value, usual);
  const tag = mode === 'request' ? (changed ? (ko ? '이번만' : 'This time') : usual ? (ko ? '기본값' : 'Default') : '')
    : changed ? (ko ? '저장 전' : 'Not saved') : '';
  const name = connection ? connectionLabel(connection, config.connections) : value ? (ko ? '없어진 연결' : 'Removed connection') : '';
  const now = value ? name + ' / ' + (value.model || (ko ? '모델 미선택' : 'no model')) : emptyLabel ?? (ko ? '모델 선택' : 'Choose a model');
  // In the composer the open list stands in for the form, trigger included, so focus waits until it is back.
  const refocus = useRef(false);
  const close = () => { refocus.current = true; setOpen(false); };
  useEffect(() => { if (!open && refocus.current) { refocus.current = false; trigger.current?.focus(); } }, [open]);
  useEffect(() => { if (disabled) setOpen(false); }, [disabled]);
  useEffect(() => {
    if (!open) return;
    // On click, not on press: closing moves what is below, and the press would miss its target.
    const outside = (event: MouseEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('click', outside, true);
    return () => document.removeEventListener('click', outside, true);
  }, [open]);
  return <div className="model-picker" ref={root} onKeyDown={(event) => {
    if (!open || event.key !== 'Escape' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    close();
  }}>
    <button type="button" id={id} ref={trigger} className="model-picker-now" disabled={disabled} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id + '-panel' : undefined}
      aria-label={[label, now, tag].filter(Boolean).join(' · ')} onClick={() => setOpen(!open)}>
      <span>{value ? <>{mode==='request' && <small>{name}</small>}<span>{value.model || (ko ? '모델 미선택' : 'No model')}</span></> : now}</span>
      {tag && <span className={'model-picker-tag' + (changed ? ' is-changed' : '')}>{tag}</span>}
      <ChevronDown size={14} aria-hidden="true"/>
    </button>
    {open && !disabled && <Panel initialScope={mode==='default'?value?.connectionId:undefined} id={id} role={role} label={label} config={config} value={value} openRouterOnly={openRouterOnly} ko={ko} onClose={close}
      onPick={(choice) => { onChange(choice); close(); }}/>}
  </div>;
}

function Panel({initialScope,id, role, label, config, value, openRouterOnly, ko, onPick, onClose}: {
  initialScope?:string; id: string; role: ModelKind; label: string; config: AgentConfig; value?: ModelChoice; openRouterOnly?: boolean; ko: boolean; onPick: (choice: ModelChoice) => void; onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<string|undefined>(initialScope);
  const [limit, setLimit] = useState(PAGE);
  const [active, setActive] = useState<string>();
  const panel = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const wanted = !!config.connections?.some((c) => c.has_api_key && c.roles.includes(role) && serviceOf(c.base_url) === 'openrouter' && (!scope || scope === c.id));
  const catalog = useCatalog(role, wanted);
  const {groups, unusable} = modelGroups(config, role, catalog, openRouterOnly);
  const here = groups.some((g) => g.connection.id === scope) ? scope : undefined;
  const {sections, items, matches} = browse({config, groups, role, scope: here, query, limit});
  const usual = config.defaults?.[role];
  const current = value && rowKey(value.connectionId, value.model);
  const at = items.findIndex((item) => item.key === active);
  const spot = at >= 0 ? at : query.trim() && items.length ? 0 : -1;
  const shown = groups.filter((g) => !here || g.connection.id === here);
  const troubled = query.trim() ? shown.filter((g) => !['ready', 'suggested'].includes(g.status)) : [];

  useEffect(() => {
    // A touch keyboard would cover the list before it is seen, so there the field waits for a tap.
    if (matchMedia('(pointer:fine)').matches) search.current?.focus({preventScroll: true});
    // The room there is above the composer: a phone keyboard shrinks only the visual viewport, and a parent may clip.
    const box = panel.current?.closest<HTMLElement>('.model-options') ?? undefined, view = window.visualViewport;
    const fit = () => {
      let top = view?.offsetTop ?? 0;
      for (let el = box?.offsetParent; el && el !== document.body; el = el.parentElement)
        if (getComputedStyle(el).overflowY !== 'visible') top = Math.max(top, el.getBoundingClientRect().top);
      const room = box ? box.getBoundingClientRect().bottom - top - 8 : view?.height ?? innerHeight;
      (box ?? panel.current)?.style.setProperty('--picker-room', room + 'px');
      if (!box) panel.current?.scrollIntoView({block: 'nearest'});
    };
    fit();
    view?.addEventListener('resize', fit);
    return () => view?.removeEventListener('resize', fit);
  }, []);
  useEffect(() => { setActive(undefined); setLimit(PAGE); if (list.current) list.current.scrollTop = 0; }, [query, here]);

  function pick(item: BrowserItem) {
    if (item.kind === 'model') return onPick({connectionId: item.row.connection.id, model: item.row.model});
    if (item.kind === 'typed') { if (!item.problem) onPick({connectionId: item.connection.id, model: item.model}); return; }
    if (item.connectionId) setScope(item.connectionId); else setLimit(limit + PAGE);
  }
  function move(event: KeyboardEvent<HTMLInputElement>) {
    // Enter that ends a Korean syllable is not a choice.
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === 'Enter') { event.preventDefault(); if (items[spot]) pick(items[spot]); return; }
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!step || !items.length) return;
    event.preventDefault();
    const next = spot < 0 ? (step > 0 ? 0 : items.length - 1) : (spot + step + items.length) % items.length;
    setActive(items[next].key);
    const row = list.current?.querySelector<HTMLElement>(`[data-index="${next}"]`), box = list.current;
    if (!row || !box) return;
    const a = row.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (a.top < b.top) box.scrollTop -= b.top - a.top; else if (a.bottom > b.bottom) box.scrollTop += a.bottom - b.bottom;
  }

  const retry = (status: GroupStatus) => (status === 'failed' || status === 'empty') &&
    <button type="button" onClick={() => void catalog.load()}>{ko ? '다시 시도' : 'Retry'}</button>;
  let index = -1;
  const option = (item: BrowserItem, grouped: boolean) => {
    const n = ++index;
    const shared = {id: id + '-option-' + n, 'data-index': n, role: 'option', onClick: () => pick(item)} as const;
    const lit = n === spot ? ' is-active' : '';
    if (item.kind === 'more') return <div key={item.key} {...shared} aria-selected={false} className={'model-picker-option is-more' + lit}>
      {item.connectionId ? (ko ? `이 연결의 ${item.count}개 모두 보기` : `Show all ${item.count} here`) : (ko ? `${item.count}개 더 있음` : `${item.count} more`)}</div>;
    if (item.kind === 'typed') return <div key={item.key} {...shared} aria-selected={false} aria-disabled={!!item.problem} className={'model-picker-option' + lit}>
      <span><span>{item.model}</span><small>{item.label} · {item.problem ? problemText(item.problem, ko)
        : ko ? '입력한 ID 그대로 사용 · 목록에 없어 실행은 확인되지 않음' : 'Use this ID as typed · not listed, so not verified'}</small></span></div>;
    const {row} = item;
    const note = [!grouped && row.label, usual && item.key === rowKey(usual.connectionId, usual.model) && (ko ? '저장된 기본값' : 'Saved default'),
      row.unlisted && (ko ? '공개 목록에 없음' : 'Not in the public list')].filter(Boolean).join(' · ');
    return <div key={item.key} {...shared} aria-selected={item.key === current} className={'model-picker-option' + lit}>
      <span><span>{row.model}</span>{note && <small>{note}</small>}</span>{item.key === current && <Check size={14} aria-hidden="true"/>}</div>;
  };

  return <div className="model-picker-panel" id={id + '-panel'} ref={panel} role="dialog" aria-label={label + ' · ' + (ko ? '모델 찾기' : 'Find a model')}>
    <div className="model-picker-title"><strong>{label}</strong><button type="button" onClick={onClose} aria-label={ko ? '모델 찾기 닫기' : 'Close model search'}><X size={15} aria-hidden="true"/></button></div>
    <div className="model-picker-search"><Search size={14} aria-hidden="true"/>
      <input ref={search} type="search" role="combobox" aria-expanded="true" aria-controls={id + '-list'} aria-autocomplete="list" aria-activedescendant={spot >= 0 ? id + '-option-' + spot : undefined}
        aria-label={label + ' · ' + (ko ? '이름이나 ID 검색' : 'Search by name or ID')} placeholder={ko ? '이름이나 모델 ID' : 'Name or model ID'}
        autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} enterKeyHint="search" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={move}/>
    </div>
    {groups.length > 1 && <span className="settings-select">
      <select aria-label={label + ' · ' + (ko ? '연결' : 'Connection')} value={here ?? ''} onChange={(event) => setScope(event.target.value || undefined)}>
        <option value="">{ko ? `전체 연결 ${groups.length}개` : `All ${groups.length} connections`}</option>
        {groups.map((g) => <option key={g.connection.id} value={g.connection.id}>{g.label}</option>)}
      </select><ChevronDown size={14} aria-hidden="true"/>
    </span>}
    <div className="model-picker-list" ref={list}>
      <div id={id + '-list'} role="listbox" aria-label={label}>
        {sections.map(({group, items: rows}) => group
          ? <div key={group.connection.id} role="group" aria-label={group.label}>
              <div className="model-picker-head"><strong>{group.label}</strong><small>{statusText(group.status, ko)} {retry(group.status)}</small></div>
              {rows.map((item) => option(item, true))}
            </div>
          : rows.map((item) => option(item, false)))}
      </div>
      {!!query.trim() && !matches && <small className="model-picker-note" role="status">{ko ? '검색과 일치하는 모델이 없어요.' : 'No model matches this search.'}
        {!here && groups.length > 1 && ' ' + (ko ? 'ID를 직접 쓰려면 위에서 연결을 먼저 고르세요.' : 'To use an ID as typed, pick a connection above first.')}</small>}
      {troubled.map((g) => <small key={g.connection.id} className="model-picker-note">{g.label}: {statusText(g.status, ko)} {retry(g.status)}</small>)}
      {!!unusable.length && <div className="model-picker-out"><small>{ko ? '이 용도로 고를 수 없는 연결' : 'Connections not available for this'}</small>
        {unusable.map((c) => <small key={c.id}>{connectionLabel(c, config.connections)} · {unusableReason(c, role, ko)}</small>)}</div>}
      <small className="model-picker-note">{ko ? '목록에 있어도 키 권한에 따라 제공사가 거절할 수 있어요.' : 'A listed model can still be refused, depending on what your key allows.'}</small>
    </div>
  </div>;
}
