import {choiceProblem, connectionLabel, runs, serviceOf, suggestedModels, type CatalogState, type ChoiceProblem} from './connections';
import type {AgentConfig, AIConnection, ModelKind} from './types';

/** A model is one connection and one ID: the same ID on two keys is two rows, billed apart. */
export type ModelRow = {key: string; connection: AIConnection; label: string; model: string; unlisted: boolean};
/** `suggested`: a fixed list, not looked up. `unlisted`: no list at all. The rest is how reading the public list went. */
export type GroupStatus = 'key' | 'suggested' | 'unlisted' | Exclude<CatalogState, 'idle'>;
export type ModelGroup = {connection: AIConnection; label: string; status: GroupStatus; rows: ModelRow[]};
export type BrowserItem =
  | {kind: 'model'; key: string; row: ModelRow}
  | {kind: 'more'; key: string; connectionId?: string; count: number}
  | {kind: 'typed'; key: string; connection: AIConnection; label: string; model: string; problem?: ChoiceProblem};
export type BrowserSection = {group?: ModelGroup; items: BrowserItem[]};

export const rowKey = (connectionId: string, model: string) => connectionId + '\n' + model;
/** How many models each connection shows before one is picked, so a long list does not bury the others. */
const PEEK = 5;
export const PAGE = 100;

export function modelGroups(config: AgentConfig, role: ModelKind, catalog: {state: CatalogState; models: string[]}, openRouterOnly = false) {
  const groups: ModelGroup[] = [], unusable: AIConnection[] = [];
  for (const connection of config.connections ?? []) {
    if (!runs(connection, role, openRouterOnly)) { unusable.push(connection); continue; }
    const label = connectionLabel(connection, config.connections), suggested = suggestedModels(config, role, connection);
    const router = serviceOf(connection.base_url) === 'openrouter';
    const ready = router && catalog.state === 'ready', listed = new Set(ready ? catalog.models : []);
    const status: GroupStatus = !connection.has_api_key ? 'key'
      : router ? (catalog.state === 'idle' ? 'loading' : catalog.state) : suggested.length ? 'suggested' : 'unlisted';
    const models = connection.has_api_key ? [...new Set([...suggested, ...listed])] : [];
    groups.push({connection, label, status, rows: models.map((model) => ({
      key: rowKey(connection.id, model), connection, label, model, unlisted: ready && !listed.has(model),
    }))});
  }
  return {groups, unusable};
}

const flat = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** Lower is closer; undefined does not match. The model's own name and ID come before the connection's alias. */
export function modelScore(query: string, row: Pick<ModelRow, 'model' | 'label'>) {
  const id = row.model.toLowerCase(), name = id.slice(id.lastIndexOf('/') + 1);
  let total = 0;
  for (const word of query.trim().toLowerCase().split(/\s+/)) {
    const at = id.indexOf(word);
    if (word === id || word === name) continue;
    if (name.startsWith(word)) total += 1;
    else if (at === 0 || at > 0 && !/[\p{L}\p{N}]/u.test(id[at - 1])) total += 2;
    else if (at > 0) total += 3;
    else if (flat(word) && flat(id).includes(flat(word))) total += 4;
    else if (row.label.toLowerCase().includes(word)) total += 5;
    else return undefined;
  }
  return total;
}
export function rankModels(rows: ModelRow[], query: string) {
  return rows.flatMap((row) => { const score = modelScore(query, row); return score === undefined ? [] : [{row, score}]; })
    .sort((a, b) => a.score - b.score || a.row.model.localeCompare(b.row.model, undefined, {numeric: true}))
    .map(({row}) => row);
}

/** What the list shows, in the order the arrow keys walk it. */
export function browse({config, groups, role, scope, query, limit = PAGE}: {config: AgentConfig; groups: ModelGroup[]; role: ModelKind; scope?: string; query: string; limit?: number}) {
  const find = query.trim();
  const inside = scope ? groups.filter((g) => g.connection.id === scope) : groups;
  const models = (rows: ModelRow[]): BrowserItem[] => rows.map((row) => ({kind: 'model', key: row.key, row}));
  const page = (rows: ModelRow[]): BrowserItem[] => [...models(rows.slice(0, limit)),
    ...(rows.length > limit ? [{kind: 'more', key: 'more', count: rows.length - limit} as const] : [])];
  if (!find) {
    const sections: BrowserSection[] = inside.map((group) => ({group, items: scope || inside.length === 1 ? page(group.rows)
      : [...models(group.rows.slice(0, PEEK)), ...(group.rows.length > PEEK
        ? [{kind: 'more', key: 'more\n' + group.connection.id, connectionId: group.connection.id, count: group.rows.length} as const] : [])]}));
    return {sections, matches: inside.reduce((n, g) => n + g.rows.length, 0), items: sections.flatMap((s) => s.items)};
  }
  const rows = rankModels(inside.flatMap((g) => g.rows), find);
  const items = page(rows);
  const only = inside.length === 1 ? inside[0] : undefined;
  // An ID belongs to one connection, so it can be typed only once that one is known.
  if (only && only.status !== 'key' && !/\s/.test(find) && !only.rows.some((row) => row.model === find))
    items.push({kind: 'typed', key: 'typed', connection: only.connection, label: only.label, model: find, problem: choiceProblem(config, role, {connectionId: only.connection.id, model: find})});
  return {sections: [{items}] as BrowserSection[], matches: rows.length, items};
}
