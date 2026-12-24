// Suggestions for the creator's own skills, drawn only from fixes they adopted and approved after a
// proven retest. A suggestion never applies itself: skills_update does, when the creator asks.
// Reach follows the evidence. A project rule stays in its project, a genre rule in its genre, and
// only a rule approved for all work and proven in two projects may touch a general skill.
import {createHash} from 'node:crypto';
import {catalog} from './production-skills.mjs';
import {genreKey,genreIds} from './genre-skills.mjs';

export const proposalTool=(project,read)=>({name:'skill_proposals',title:'Suggest skill improvements',scope:'read',hints:read,
 description:'Suggest guidance for project, genre or general skills from verified fixes the creator adopted and approved. Never from candidates, benchmarks, reference edits, earlier versions or chat. Read-only: show a suggestion with its evidence and use skills_update only when the creator says yes to that one. held lists rules whose evidence does not reach further yet.',
 inputSchema:{type:'object',properties:{...project},required:['project_id'],additionalProperties:false}});

const REMEDY={cut:'cuts',text:'dialogue',direction:'planning',sound:'sound'};
const tidy=s=>s.normalize('NFC').replace(/\[genre:[a-z-]+\]/gi,'').trim().replace(/\s+/g,' ');
const tags=rule=>[...new Set([...rule.matchAll(/\[genre:([a-z-]+)\]/gi)].map(m=>m[1].toLowerCase()))];

/**
 * lessons: approved rows {id, source, rule, scope, role, verified}. personal: whether this
 * connection may see the account-wide skills at all.
 */
export function proposals(lessons,layers,projectId,personal){
 const skills=new Map(catalog(layers).map(s=>[s.id,s])),groups=new Map(),held=[];
 for(const l of lessons){
  const hold=reason=>held.push({id:l.id,source:l.source,reason});
  if(!l.verified){hold('no_render_proof');continue}
  const named=tags(l.rule),known=named.filter(k=>genreIds.includes(k));
  if(named.some(k=>k!=='all'&&!genreIds.includes(k))){hold('unknown_genre');continue}
  // Rules for one project or channel say nothing about other work.
  if(l.scope!=='creator'&&l.source!==projectId){hold('belongs_to_another_project');continue}
  const scope=l.scope==='creator'?'personal':'project';
  if(scope==='personal'&&!personal){hold('needs_account_access');continue}
  for(const key of known.length?known.map(genreKey):[REMEDY[l.role]??'planning']){
   const rule=tidy(l.rule),id=JSON.stringify([scope,key,rule]);
   const g=groups.get(id)??{scope,key,rule,general:!known.length,evidence:[]};
   g.evidence.push({id:l.id,source:l.source,scene:l.scene,seconds:l.seconds});groups.set(id,g);
  }
 }
 const out=[];
 for(const g of groups.values()){
  const projects=new Set(g.evidence.map(e=>e.source)).size;
  if(g.scope==='personal'&&g.general&&projects<2){for(const e of g.evidence)held.push({id:e.id,source:e.source,reason:'needs_a_second_project'});continue}
  const skill=skills.get(g.key),now=(g.scope==='personal'?skill?.personal:skill?.project)??'';
  if(!skill?.enabled){for(const e of g.evidence)held.push({id:e.id,source:e.source,reason:'skill_is_off'});continue}
  if(now.normalize('NFC').replace(/\s+/g,' ').includes(g.rule))continue;
  const guidance=(now?now+'\n':'')+g.rule;
  if(guidance.length>800){for(const e of g.evidence)held.push({id:e.id,source:e.source,reason:'guidance_is_full'});continue}
  out.push({id:'s-'+createHash('sha256').update(JSON.stringify([g.scope,g.key,guidance])).digest('hex').slice(0,12),
   reach:g.scope==='project'?'project':g.general?'general':'genre',skill:g.key,rule:g.rule,evidence:g.evidence,projects,
   change:{scope:g.scope,key:g.key,revision:layers[g.scope]?.revision??0,action:'patch',patch:{guidance}}});
 }
 return {proposals:out.slice(0,20),held:held.slice(0,40)};
}
