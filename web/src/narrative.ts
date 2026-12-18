import type {Artifact, JsonValue} from './types';
import {isJsonObject} from './artifactPresentation';
import {translateEnglish, type Translate} from './i18n';

export function narrativeLabel(file: Artifact, t: Translate = translateEnglish) {
  if (file.kind !== 'document') return;
  const path = file.path;
  if (/^experimental\/script\.(md|json|txt)$/.test(path)) return t('narrative.codeScreenplay');
  if (/^experimental\/(?:draft_script|script_draft)\.(md|json|txt)$/.test(path)) return t('narrative.firstDraft');
  if (/^experimental\/revision_notes\.(md|txt)$/.test(path)) return t('narrative.revisionNotes');
  if (/^experimental\/story\.(md|txt)$/.test(path)) return t('narrative.codeStory');
  if (path === 'idea2video/story.txt') return t('narrative.story');
  if (/^(idea2video\/script\.json|script2video\/script\.txt)$/.test(path)) return t('narrative.screenplay');
  if (path === 'novel2video/novel/novel_compressed.txt') return t('narrative.synopsis');
  if (path === 'novel2video/novel/novel.txt') return t('narrative.novel');
  const event = path.match(/^novel2video\/events\/event_(\d+)\.json$/);
  if (event) return t('label.event', {n: Number(event[1]) + 1});
  const scene = path.match(/^novel2video\/scenes\/event_(\d+)\/scene_(\d+)\.json$/);
  if (scene) return t('label.event', {n: Number(scene[1]) + 1}) + ' · ' + t('label.scene', {n: Number(scene[2]) + 1});
}

export function narrativeSections(value: JsonValue, t: Translate = translateEnglish): {heading?: string; text: string}[] {
  if (typeof value === 'string') return [{text: value}];
  if (Array.isArray(value)) return value.flatMap((item) => narrativeSections(item, t));
  if (!isJsonObject(value)) return [];
  if (Array.isArray(value.scenes)) return narrativeSections(value.scenes, t);
  const heading = typeof value.scene_title === 'string' ? value.scene_title : typeof value.idx === 'number' ? t('label.scene', {n: value.idx + 1}) : undefined;
  const lines = [value.script ?? value.description, ...(Array.isArray(value.process_chain) ? value.process_chain : [])]
    .filter((s): s is string => typeof s === 'string' && !!s.trim());
  return lines.length ? [{heading, text: lines.join('\n\n')}] : [];
}
