import {useId, useMemo, useState} from 'react';
import {Aperture, ChevronDown} from 'lucide-react';
import {useI18n} from '../LocaleContext';
import {applyDirection, composeDirection, DIRECTION_AXES, DIRECTION_OPTIONS, selectionFromCamera, type DirectionAxis, type DirectionSelection} from './cameraDirection';
import {directionText, type DirectionKey} from './messages';
import './direction.css';

/**
 * Collapsed by default. Nothing reaches the beat until the person presses the
 * apply button; `onApply` receives the exact line shown in the preview.
 */
export function DirectionPicker({beatNumber, camera, maxLength, onApply}: {
  beatNumber: number;
  camera: string;
  maxLength: number;
  onApply: (line: string) => void;
}) {
  const {locale} = useI18n();
  const t = useMemo(() => directionText(locale), [locale]);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState<DirectionSelection>({});
  const [line, setLine] = useState('');

  function toggle() {
    if (!open) {
      // Start from what the picker last wrote, so reopening shows the current choice.
      const current = selectionFromCamera(camera);
      setSelection(current);
      setLine(composeDirection(current, locale));
    }
    setOpen(!open);
  }

  function choose(axis: DirectionAxis, optionId: string | undefined) {
    const next = {...selection};
    if (optionId) next[axis] = optionId;
    else delete next[axis];
    setSelection(next);
    setLine(composeDirection(next, locale));
  }

  const plan = applyDirection(camera, line, maxLength);
  const lines = camera.split('\n').filter((item) => item.trim());
  const replaced = plan.mode === 'replace' ? lines[lines.length - 1] : '';
  const ready = plan.mode === 'set' || plan.mode === 'append' || plan.mode === 'replace';
  const summary = composeDirection(selectionFromCamera(camera), locale);

  return (
    <div className={'dir-picker' + (open ? ' is-open' : '')}>
      <button type="button" className="dir-picker-toggle" aria-expanded={open} aria-controls={id + '-panel'}
        aria-label={t('picker.toggleLabel', {n: beatNumber})} onClick={toggle}>
        <Aperture size={13} aria-hidden="true" />
        <span>{t('picker.toggle')}</span>
        {!open && summary && <small className="dir-picker-summary">{summary}</small>}
        <ChevronDown size={13} aria-hidden="true" className="dir-picker-chevron" />
      </button>
      {open && (
        <div className="dir-picker-panel" id={id + '-panel'}>
          {DIRECTION_AXES.map((axis) => (
            <fieldset key={axis} className="dir-axis">
              <legend>{t(`picker.axis.${axis}` as DirectionKey)}</legend>
              <div className="dir-chips">
                <Chip name={id + axis} checked={!selection[axis]} onChange={() => choose(axis, undefined)} muted>{t('picker.auto')}</Chip>
                {DIRECTION_OPTIONS[axis].map((option) => (
                  <Chip key={option.id} name={id + axis} checked={selection[axis] === option.id} title={option[locale].phrase}
                    onChange={() => choose(axis, option.id)}>{option[locale].label}</Chip>
                ))}
              </div>
            </fieldset>
          ))}
          <label className="dir-preview" htmlFor={id + '-line'}>
            <span>{t('picker.preview')}</span>
            <input id={id + '-line'} value={line} maxLength={maxLength} placeholder={t('picker.previewHint')} spellCheck={false}
              onChange={(event) => setLine(event.target.value)} />
          </label>
          <div className="dir-apply-row">
            <small className="dir-apply-note">
              {replaced ? t('picker.replaces', {line: replaced.length > 48 ? replaced.slice(0, 47) + '…' : replaced})
                : plan.mode === 'append' ? t('picker.keeps') : ''}
            </small>
            <button type="button" className="planner-button is-primary dir-apply" disabled={!ready} onClick={() => onApply(line)}>
              {t(`picker.mode.${plan.mode}` as DirectionKey)}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Chip({name, checked, title, muted, onChange, children}: {
  name: string;
  checked: boolean;
  title?: string;
  muted?: boolean;
  onChange: () => void;
  children: string;
}) {
  return (
    <label className={'dir-chip' + (checked ? ' is-checked' : '') + (muted ? ' is-auto' : '')} title={title}>
      <input type="radio" name={name} checked={checked} onChange={onChange} />
      <span>{children}</span>
    </label>
  );
}
