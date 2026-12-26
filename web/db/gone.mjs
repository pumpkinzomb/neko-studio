// What the creator removed stays removed. When a point, a unit or a memory is removed, its words go and a print of
// them stays (memory-core.mjs wordPrint): enough to know the same sentence again, not enough to read it. This is the
// one place those prints are read, whichever table they are in. Everything that would write a sentence down asks
// here first: a unit's reading, a telling, what an agent brought, a memory's sentence from a writer, the reading a
// memory falls back on, and a point an agent passes on. What is shown is read from those rows and from nowhere else,
// so a sentence that was refused here is on no line, no page and in no recall.
import {samePrint} from '../memory-core.mjs';

/** print: text → its print, bound to the account. */
export function createGone(account,print){
 /** Every print the creator left behind by removing something, whichever table it was in. */
 const prints=async q=>[
  ...(await q.query("SELECT evidence->'gone' AS gone FROM pd_lessons WHERE account_id=$1 AND state='rejected' AND evidence ? 'gone'",[account])).rows,
  ...(await q.query('SELECT gone FROM pd_experiences WHERE account_id=$1 AND gone IS NOT NULL',[account])).rows,
  ...(await q.query('SELECT gone FROM pd_memories WHERE account_id=$1 AND gone IS NOT NULL',[account])).rows].flatMap(r=>r.gone??[]).filter(p=>Array.isArray(p)&&p.length);
 /** removed(text): whether the creator removed about this sentence. Read once, asked as often as needed. */
 const guard=async q=>{
  const all=await prints(q);
  return text=>{if(!text||!all.length)return false;const p=print(text);return p.length>0&&all.some(g=>samePrint(g,p))};
 };
 return {prints,guard};
}
