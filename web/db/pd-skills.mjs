import {PORTABLE} from './memory-forming.mjs';
import {isSpecialist} from '../pd-specialists.mjs';
import {isDeepStrictEqual} from 'node:util';

function requireValue(ok){
 if(!ok) throw Object.assign(Error('Invalid skill change'),{statusCode:400});
}
const validKey=k=>typeof k==='string'&&/^[a-z][a-z0-9-]{1,47}$/.test(k)&&!Object.hasOwn(Object.prototype,k);
const fields=['enabled','guidance','name','role','triggers'];
function clean(patch){
 requireValue(patch&&typeof patch==='object'&&!Array.isArray(patch)&&Object.keys(patch).length);
 for(const [k,v] of Object.entries(patch)){
  requireValue(fields.includes(k));
  if(k==='enabled')requireValue(typeof v==='boolean');
  else if(k==='role')requireValue(v==='pd'||isSpecialist(v));
  else requireValue(typeof v==='string'&&v.length<=({guidance:800,name:60,triggers:160})[k]&&!v.includes('\0')&&(k==='guidance'||v.trim()));
 }
 return patch;
}
export function createSkills(db,account){
 const where='account_id=$1 AND project_id=$2';
 return {
  async read(id){
   const ids=['',...(id?[id]:[])];
   const {rows}=await db.query('SELECT project_id, revision, rules FROM pd_skill_sets WHERE account_id=$1 AND project_id=ANY($2::text[])',[account,ids]);
   const layers=Object.fromEntries(ids.map(key=>{
    const found=rows.find(r=>r.project_id===key);
    return [key?'project':'personal',{revision:found?.revision??0,rules:found?.rules??{}}];
   }));
   // Learned guidance is a pointer to the memory item, so retiring the item takes it out of the skill.
   const learned=(await db.query(`SELECT l.skill AS key,l.id,l.rule AS text FROM pd_lessons l JOIN pd_reviews s USING(account_id,project_id) WHERE l.account_id=$1 AND l.skill IS NOT NULL AND l.valid_to IS NULL AND ${PORTABLE('l')} AND NOT s.paused
    AND NOT EXISTS (SELECT 1 FROM pd_reviews WHERE account_id=$1 AND project_id=$2 AND paused) ORDER BY l.strength DESC,l.id`,[account,id??''])).rows;
   return learned.length?{...layers,learned}:layers;
  },
  async history(id){
   return (await db.query('SELECT revision, history FROM pd_skill_sets WHERE '+where,[account,id])).rows[0]??{revision:0,history:[]};
  },
  async change(id,a){
   requireValue(typeof id==='string'&&Number.isSafeInteger(a?.revision)&&a.revision>=0&&validKey(a.key));
   const {revision,key,action,patch,target}=a;
   requireValue(['patch','reset','restore'].includes(action));
   requireValue((action==='patch')===(patch!==undefined)&&(action==='restore')===(target!==undefined));
   if(patch!==undefined)clean(patch);
   return db.tx(async q=>{
    const args=[account,id];
    await q.query('INSERT INTO pd_skill_sets(account_id,project_id) VALUES($1,$2) ON CONFLICT DO NOTHING',args);
    const row=(await q.query('SELECT revision,rules,history FROM pd_skill_sets WHERE '+where+' FOR UPDATE',args)).rows[0];
    if(row.revision!==revision)throw Object.assign(Error('Skills changed'),{statusCode:409,currentRevision:row.revision});
    const before=row.rules[key]??null;
    let after=null;
    if(action==='restore'){
     const entry=row.history.find(e=>e.revision===target&&e.key===key);
     requireValue(entry);after=entry.before;
    }else if(action==='patch'){
     after={...before,...patch};
     if(!key.startsWith('custom-')){
      requireValue(!after.name&&!after.role&&!after.triggers);
     }else requireValue(after.name&&after.role&&after.triggers&&after.guidance?.trim());
    }
    if(isDeepStrictEqual(before,after))return {status:'unchanged',revision};
    if(after)row.rules[key]=after;else delete row.rules[key];
    requireValue(Object.keys(row.rules).length<=40);
    const next=revision+1;
    const history=[{key,revision:next,before,after,at:new Date().toISOString()},...row.history].slice(0,30);
    await q.query('UPDATE pd_skill_sets SET rules=$3,history=$4,revision=$5 WHERE '+where,[...args,row.rules,JSON.stringify(history),next]);
    return {status:'saved',revision:next};
   });
  },
  clear:id=>{requireValue(typeof id==='string'&&id.length);return db.query('DELETE FROM pd_skill_sets WHERE '+where,[account,id]).then(()=>true)}
 };
}
