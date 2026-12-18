import {useEffect, useRef, useState} from 'react';
import {ChevronDown} from 'lucide-react';
import {getSkills, setSkillsEnabled, type SkillInfo} from './api';
import type {MessageKey} from './i18n';
import {useI18n} from './LocaleContext';

export function ComposerSkills({busy}: {busy: boolean}) {
  const [open, setOpen] = useState(false), [enabled, setEnabled] = useState(false);
  const {t} = useI18n();
  const [entries, setEntries] = useState<SkillInfo[]>(), [error, setError] = useState<MessageKey>();
  const [saving, setSaving] = useState(false), [retry, setRetry] = useState(0);
  const root = useRef<HTMLDivElement>(null), toggle = useRef<HTMLButtonElement>(null);
  const version = useRef(0);
  useEffect(() => {
    let live = true;
    const refresh = () => {
      const seq = ++version.current;
      getSkills(open).then(s => {
        if (!live) return;
        if (seq === version.current) setEnabled(s.enabled);
        if (open) setEntries(s.skills ?? []);
        setError(undefined);
      }).catch(() => { if (live) setError('skills.loadError'); });
    };
    refresh(); window.addEventListener('focus', refresh);
    return () => { live = false; window.removeEventListener('focus', refresh); };
  }, [open, retry]);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  async function change() {
    setSaving(true); setError(undefined); setOpen(true);
    try { const s = await setSkillsEnabled(!enabled); ++version.current; setEnabled(s.enabled); }
    catch {setError('skills.updateError');}
    finally {setSaving(false);}
  }
  return <div className="composer-skills" ref={root} onKeyDown={e => {
    if (open && e.key === 'Escape') {setOpen(false); toggle.current?.focus();}
  }}>
    <button type="button" ref={toggle} className="composer-model-trigger skills-toggle" role="switch"
      aria-label={t('skills.toggle')} aria-checked={enabled} title={t('skills.toggleTitle')} disabled={saving || busy}
      onClick={() => void change()}><i aria-hidden="true"/><span>{t('skills.short')}</span></button>
    <button className="composer-model-trigger skills-browse" title={t('skills.browse')} aria-label={t('skills.browse')}
      aria-expanded={open} onClick={() => setOpen(!open)}><ChevronDown size={13}/></button>
    {open && <section className="model-options skill-options" aria-label={t('skills.options')}>
      <header><strong>{t('skills.toggle')}</strong><small>{t(enabled ? 'common.on' : 'common.off')}</small></header>
      {error ? <div role="alert">{t(error)} <button onClick={() => setRetry(n=>n+1)}>{t('common.retry')}</button></div> :
        !entries ? <span role="status">{t('skills.loading')}</span> : !entries.length ? <p>{t('skills.none')}</p> :
        entries.map(s => <article key={s.name}><strong>{s.name}</strong><small>{s.source}</small><p>{s.description}</p></article>)}
    </section>}
  </div>;
}
