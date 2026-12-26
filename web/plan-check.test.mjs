import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';
import {planningCases} from './test/planning.mjs';
import {challenge} from './plan-check.mjs';
import {checkDesign} from './scene-design.mjs';

planningCases(it);

// Opt-in read-only check of a creator-corrected sheet. Neither the data nor its path belongs in git.
const sample=process.env.NEKO_TEST_ROLELESS_SHEET;
it.skipIf(!sample)('checks the corrected 16-beat sheet without relabelling it or assuming an earlier cut',()=>{
 const {design}=JSON.parse(readFileSync(sample,'utf8'));
 const before=JSON.stringify(design);
 expect(checkDesign(design).status).toBe('ok');
 const q=challenge(design);
 expect(q.kind).toBe('mapping');
 expect(q.unmapped_count).toBe(16);
 expect(q.promise===design.promise).toBe(true);
 expect(q.evidence.some(b=>b.basis==='frame')).toBe(true);
 expect(q.evidence.some(b=>b.basis==='asr')).toBe(true);
 expect(q.evidence.every(b=>!b.role&&b.start_ms<b.end_ms)).toBe(true);
 expect(JSON.stringify(design)===before).toBe(true);
});
