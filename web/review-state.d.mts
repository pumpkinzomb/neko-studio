import type {Book,Finding,Evidence,Phase,SceneBrief} from './src/productionReview'
type Open={finding:Finding;print?:Book['print'];index?:number}
export function issueKey(f:Finding,print?:Book['print']):string
export function unresolved(book:Book):Map<string,Open>
export type Settled={key:string;before:Open;finding:Finding;print?:Book['print'];index?:number;evidence?:Evidence}
export function adoptable(book:Book):Map<string,Settled>
export function settled(book:Book):Map<string,Settled>
export function proven(c:Settled|undefined):boolean
export function bound(print:Book['print']):boolean
export type RenderProof='pass'|'fail'|'unverified'|'missing'|'unbound'
export function renderProof(renders:{hash?:string;verdict:string;identity:string;revision?:number;variant_id?:string}[]|undefined,print:Book['print']):RenderProof
export function coversScenes(scenes:SceneBrief[],rows:Finding[]):boolean
export function effectivePhase(book:Book):Phase
export function reviewPhase(book:Book,print:Book['print'],findings:Finding[],evidence?:Evidence):Phase
