import type {Book,Finding,Evidence,Phase} from './src/productionReview'
export function unresolved(book:Book):Map<string,{finding:Finding}>
export function effectivePhase(book:Book):Phase
export function reviewPhase(book:Book,print:Book['print'],findings:Finding[],evidence?:Evidence):Phase
