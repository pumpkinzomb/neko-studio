import {isSpecialist,evidenceKinds} from '../pd-specialists.mjs';
import {bound,step,rebase,proven,coversScenes,renderProof} from '../review-state.mjs';
import {knownGenres,likeness,NEAR,negates,queryParts,readNotes,RECALL_LIMIT,sameAdvice,samePrint,sameWords,wordPrint} from '../memory-core.mjs';
import {countVideos,foldVideos,ONE_VIDEO,sideOf,START,strongest,weightOf} from '../memory-engine.mjs';
import {mainGenre,toneOf} from '../genre-skills.mjs';
import {experience,EXPERIENCE_CHARS,inOwnWords,inWords,isMeasured,learnedView,onlyRelayed} from '../experience.mjs';
import {inGenre} from '../production-director.mjs';
import {form,PORTABLE} from './memory-forming.mjs';
import {editDigest} from '../edit-review.mjs';
import {opposite} from '../edit-facts.mjs';
import {isDeepStrictEqual as same} from 'node:util';
import {closeSteps,fillLog,logTrace,measureLog} from './edit-log.mjs';
import {createExperiences} from './experiences.mjs';
import {createMemories} from './memories.mjs';
import {CHARACTER_CHARS} from '../compaction.mjs';

function check(ok,statusCode=400){
  if(!ok)throw Object.assign(Error('Invalid review or stale revision'),{statusCode});
}
const string=x=>typeof x==='string'&&x.trim().length>0;
const positive=x=>Number.isFinite(x)&&x>0;
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const only=(o,keys)=>o&&typeof o==='object'&&Object.keys(o).every(k=>keys.split(' ').includes(k));

/**
 * Do server render checks back this fix? The prints it was retested and signed off on need a passed
 * check, the print it was found on must be a stored cut, and every edit digest is recomputed from
 * the stored revision. The answer decides how strong the evidence is, not whether it may exist.
 */
const provenBy=(account,id)=>{
  const cache=new Map();
  const load=(q,scope,revision)=>{
    const key=scope+(revision??'');
    if(!cache.has(key))cache.set(key,q.query('SELECT data::text AS data FROM edit_revisions WHERE account_id=$1 AND scope=$2 AND project_id=$3'+
      (revision?' AND revision=$4':' ORDER BY revision DESC LIMIT 1'),[account,scope,id,...(revision?[revision]:[])]).then(({rows})=>rows[0]&&JSON.parse(rows[0].data)));
    return cache.get(key);
  };
  return async(q,prints,baseline)=>{
    const renders=(await load(q,'review'))?.renders;
    if(prints.some(p=>renderProof(renders,p)!=='pass'))return false;
    for(const p of [baseline,...prints]){
      const draft=bound(p)&&await load(q,'timeline',p.timelineRevision);
      if(!draft||editDigest(draft,p.output)!==p.edit)return false;
    }
    return true;
  };
};

// Replay the append-only history. Evidence is derived here, never supplied as a rule by a model.
export function reflect(book,previous){
  check(only(book,'log phase version plan print')&&Array.isArray(book.log)&&book.log.length>0&&book.log.length<=500);
  check(Buffer.byteLength(JSON.stringify(book))<=800000,413);
  const start=previous?.log.length??0;
  check(same(book.log.slice(0,start),previous?.log??[]),409);
  let phase='draft',version=0,plan,print;
  const open=new Map(),closed=new Map(),edits=new Map(),out=[];
  for(const [i,x] of book.log.entries()){
    if((phase==='verified'||phase==='complete')&&open.size&&x.findings)phase='screening';
    check(only(x,'date note version phase plan print findings evidence skillUse adopt')&&string(x.note)&&x.note.length<=4000&&string(x.date)&&Number.isFinite(Date.parse(x.date)));
    check([x.plan,x.print,x.findings].filter(v=>v!==undefined).length<=1);
    check(x.adopt===undefined||x.phase==='complete'&&Array.isArray(x.adopt)&&x.adopt.length>0&&x.adopt.length<=200&&new Set(x.adopt).size===x.adopt.length);
    if(x.skillUse!==undefined){
      check(x.findings&&Array.isArray(x.skillUse)&&x.skillUse.length>0&&x.skillUse.length<=6);
      check(x.skillUse.every(s=>only(s,'id version hash')&&(s.hash===undefined||/^[a-f0-9]{12}$/.test(s.hash))&&typeof s.id==='string'&&/^[a-z][a-z0-9-]{1,47}$/.test(s.id)&&Number.isSafeInteger(s.version)&&s.version>0));
      check(new Set(x.skillUse.map(s=>s.id)).size===x.skillUse.length);
    }
    if(x.plan){
      plan=x.plan;
      check(x.phase==='review'&&only(plan,'title goal scenes')&&string(plan.title)&&string(plan.goal)&&Array.isArray(plan.scenes)&&plan.scenes.length>0&&plan.scenes.length<=200);
      check(plan.scenes.every(s=>only(s,'id intent seconds')&&string(s.id)&&string(s.intent)&&positive(s.seconds))&&new Set(plan.scenes.map(s=>s.id)).size===plan.scenes.length);
      version++; print=undefined; step(open,closed,x);
    }else if(x.print){
      const p=x.print;
      check(version>0&&x.phase==='screening'&&only(p,'name hash seconds edit timelineRevision output')&&hash(p.hash)&&hash(p.edit)&&string(p.name)&&positive(p.seconds));
      // The same file may gain a server identity once. That is a link, not a new cut.
      const seen=edits.get(p.hash),linked=!!seen&&!bound(seen)&&bound(p);
      // Watching a file again after a finding is no new cut either: its findings stay open, see retested().
      check(linked||!seen||seen.edit===p.edit);
      if(p.timelineRevision!==undefined){
        check(Number.isSafeInteger(p.timelineRevision)&&p.timelineRevision>0&&only(p.output,'resolution fps quality'));
        check([720,1080,1440,2160].includes(p.output.resolution)&&[24,25,30,50,60].includes(p.output.fps)&&['compact','standard','high'].includes(p.output.quality));
      }else check(p.output===undefined);
      edits.set(p.hash,p); print=p; rebase(open,p);
    }else if(x.findings){
      const rows=x.findings;
      const keys=['title_promise','scene_continuity','reading_and_placement','exit_and_reaction'];
      if(x.evidence!==undefined||print?.timelineRevision&&Array.isArray(rows)&&rows.some(f=>f.verdict==='pass'))
        check(only(x.evidence,keys.join(' '))&&keys.every(k=>string(x.evidence[k])&&x.evidence[k].length<=1000));
      check(phase==='screening'&&print&&Array.isArray(rows)&&coversScenes(plan.scenes,rows));
      for(const f of rows){
        check(only(f,'id role at verdict note issue')&&string(f.note)&&['pass','revise','hold'].includes(f.verdict)&&Number.isFinite(f.at)&&f.at>=0&&f.at<print.seconds&&[undefined,'text','direction','cut','sound'].includes(f.role));
        // A named issue must be open, in this scene and role. Never close another moment by mistake.
        if(f.issue!==undefined){
          const target=open.get(f.issue)?.finding;
          check(target&&target.id===f.id&&(target.role??'direction')===(f.role??'direction'));
        }
      }
      step(open,closed,x,print,i);
      const allPass=rows.every(f=>f.verdict==='pass');
      const expected=allPass&&!open.size?'verified':rows.some(f=>f.verdict==='revise')?'revise':'screening';
      // Historical, immutable false positives may be replayed but not newly submitted.
      check(x.phase===expected||(i<start&&allPass&&x.phase==='verified'));
    }else if(x.phase==='complete'){
      check(phase==='verified'&&(i<start||!open.size));
      // Older clients name fixes here. It is no longer needed: memory forms from the retests
      // themselves. A named fix still has to be one that was retested on another render.
      for(const key of x.adopt??[]){
        if(i<start)continue; // Stored adoptions were judged when they were made.
        const c=closed.get(key);
        check(proven(c));
        const old=c.before;
        out.push({rule:old.finding.note.slice(0,380)+' → '+c.finding.note.slice(0,380),
          evidence:{version,scene:c.finding.id,role:old.finding.role??'direction',before:old.index,after:c.index,oldAt:old.finding.at,at:c.finding.at,signoff:i},
          baseline:old.print,prints:[c.print,print]});
      }
      closed.clear();
    }else if(x.phase==='draft'){check(version>0);print=undefined;step(open,closed,x)}
    else check(x.phase==='approved'&&phase==='review');
    check(x.version===version);
    phase=x.phase;
  }
  check(same(plan,book.plan)&&same(print,book.print)&&phase===book.phase&&version===book.version);
  return out;
}

/** Minutes between the first list a video was missing from and the one that marks it as deleted. Set by hand. */
export const GONE_AFTER=10;
const strengthOf=sources=>Math.abs(strongest(foldVideos(sources),START));
const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const uuids=(list,max=40)=>[...new Set(list??[])].filter(x=>typeof x==='string'&&uuid.test(x)).slice(0,max);
const line=(x,max)=>String(x??'').replace(/\0/g,'').replace(/\s+/g,' ').trim().slice(0,max);
/** One consolidation at a time per project; triggers that arrive meanwhile share one more run. */
const runs=new WeakMap();
/** The sweep runs once per account after a start, and again after a pause ended. */
const sweeps=new WeakMap(),tidies=new WeakMap();

export function createPdMemory(db,account){
  const where='account_id=$1 AND project_id=$2';
  // Empty project_id is the account layer: what several jobs agree on, or what outlived its project.
  // What formed by itself is seen from every project: how much it says there is a matter of its weight. What the
  // creator limited to one project or channel stays there.
  const seenIf=open=>`l.account_id=$1 AND l.state IN ('approved','formed') AND l.valid_to IS NULL AND ${open}
        AND (l.project_id=$2 OR ${PORTABLE('l')} AND (l.scope='creator' OR l.scope='project' AND l.state='formed' OR l.scope='channel' AND l.channel<>'' AND (l.project_id='' OR l.channel=s.channel)
          AND l.channel=(SELECT channel FROM pd_reviews WHERE account_id=$1 AND project_id=$2)))`;
  const visible=seenIf('NOT s.paused AND NOT EXISTS (SELECT 1 FROM pd_reviews WHERE account_id=$1 AND project_id=$2 AND paused)');
  // For the creator to look at: what the project itself holds stays readable while learning is paused.
  const readable=seenIf('(l.project_id=$2 OR NOT s.paused)');
  const opted=`(s.semantic OR l.project_id='' AND l.embeddable) AND EXISTS (SELECT 1 FROM pd_reviews WHERE account_id=$1 AND project_id=$2 AND semantic)`;
  // Everything that changes items takes this first, so background work and corrections never deadlock.
  const hold=q=>q.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',['memory/'+account]);
  function vector(xs){
    check(Array.isArray(xs)&&xs.length>=8&&xs.length<=4096&&xs.every(Number.isFinite)&&Math.hypot(...xs)>0);
    return '['+xs.join(',')+']';
  }
  /** What a reader sees of one item: the advice, what the creator did about it, and where it comes from. */
  const view=project=>r=>{
    const live=r.sources.filter(s=>!s.void&&s.kind!=='contradicted'),videos=foldVideos(r.sources),n=countVideos(videos);
    // Against something measured is for its opposite, and the other way round. A sentence of the creator says what it says.
    const avoid=!inOwnWords(r)&&(r.stance==='avoid')!==(r.weight<0),last=r.sources.filter(sideOf).map(s=>s.at).sort().at(-1);
    // A scene is named by whoever planned it, so the name stays in its project.
    const scenes=live.filter(s=>s.scene!==undefined&&s.project===project).slice(-3).map(s=>({id:r.id,source:s.project,scene:s.scene,seconds:s.seconds??null}));
    return {id:r.id,source:r.source,rule:r.rule,scope:r.scope,role:r.role,...(r.source===project?{scene:r.scene,seconds:r.seconds}:{}),stance:avoid?'avoid':'use',
      ...(r.genres?.length?{genres:r.genres}:{}),
      // Videos in which the creator reacted for or against it. `quiet`: followed, and nothing was said.
      seen:{for:n.for,against:n.against,...(n.both?{both:n.both}:{}),...(n.quiet?{quiet:n.quiet}:{}),...(last?{last:last.slice(0,10)}:{note:'noticed, no reaction of the creator yet'})},
      from:[...new Set(live.filter(s=>s.kind!=='followed').map(s=>s.kind==='pair'?s.proof?'render_proof':'screening':s.kind))].slice(0,4),
      support:scenes.length?scenes:live.slice(-2).map(s=>({id:r.id,source:s.project}))};
  };
  /** How fast weights age and what silence says, as learned about this creator. */
  const engineOf=async()=>({...START,...(await db.query("SELECT engine FROM pd_reviews WHERE account_id=$1 AND project_id=''",[account])).rows[0]?.engine,now:Date.now()});
  /** The jobs before this one, latest first. A paused project tells nothing. */
  const earlier=async id=>(await db.query(`SELECT e.genres,e.record->>'tone' AS tone,e.record->>'worked_at' AS at,e.record->'left_open' AS left_open FROM pd_episodes e JOIN pd_reviews s USING(account_id,project_id)
    WHERE e.account_id=$1 AND e.project_id<>$2 AND NOT s.paused AND e.record ? 'left_open' ORDER BY e.record->>'worked_at' DESC LIMIT 20`,[account,id])).rows;
  const jobLike=(jobs,genre)=>jobs.find(j=>genre&&mainGenre(j.genres)===genre)??jobs[0];
  async function read(id,q=db){
    const {rows}=await q.query(`SELECT revision,channel,paused,semantic,book,'[]'::jsonb AS lessons FROM pd_reviews WHERE ${where}`,[account,id]);
    const lessons=(await q.query(`SELECT to_jsonb(l)-'account_id'-'project_id' AS item,project_id FROM pd_lessons l WHERE account_id=$1 AND project_id IN ($2,'')
      ORDER BY valid_to IS NOT NULL,strength DESC,created_at DESC,id LIMIT 200`,[account,id])).rows.map(r=>({...r.item,...(r.project_id===''?{shared:true}:{})}));
    return {...rows[0]??{revision:0,channel:'',paused:false,semantic:false,book:null},lessons};
  }
  /**
   * Deletes points that go with a project. What the creator had rewritten there from a point of another video is that
   * point again; nothing else would carry its later reactions. The earlier versions of a removed one go with it.
   */
  /** The versions of a point that came before it, whose texts say what it said then. */
  const lineage=async(q,ids)=>(await q.query(`WITH RECURSIVE l AS (SELECT id FROM pd_lessons WHERE account_id=$1 AND id=ANY($2::uuid[])
    UNION SELECT p.id FROM pd_lessons p JOIN l ON p.superseded_by=l.id WHERE p.account_id=$1) SELECT id FROM l`,[account,ids])).rows.map(r=>r.id);
  /** Job records quote points by id. text: what it says now; undefined: it is gone from there too. */
  async function requote(q,ids,next){
    const {rows}=await q.query('SELECT project_id,record FROM pd_episodes WHERE account_id=$1 AND EXISTS (SELECT 1 FROM unnest($2::text[]) x WHERE record::text LIKE $3||x||$3) FOR UPDATE',[account,ids,'%']);
    for(const {project_id,record} of rows){
      let touched=false;
      for(const key of ['fixed','said','taken_back'])if(record[key]?.some(x=>ids.includes(x.id))){touched=true;record[key]=record[key].flatMap(x=>!ids.includes(x.id)?[x]:next?[next]:[])}
      if(touched)await q.query('UPDATE pd_episodes SET record=$3 WHERE '+where,[account,project_id,record]);
    }
  }
  /** Sent blocks quote points too. The ones that quote any of these go. */
  const unsend=(q,ids)=>q.query('DELETE FROM pd_shown WHERE account_id=$1 AND ids && $2::uuid[]',[account,ids]);
  /** How a video ended is in blocks that do not say which video: with one of them gone, that line goes from all. */
  const lastJobs=q=>q.query("UPDATE pd_shown SET block=block-'last_job' WHERE account_id=$1 AND block ? 'last_job'",[account]);
  const pausedNow=async id=>!!(await db.query('SELECT paused FROM pd_reviews WHERE '+where,[account,id])).rows[0]?.paused;
  const xp=createExperiences(db,account,{hold,unsend}),mem=createMemories(db,account,{hold,unsend,xp,print:text=>wordPrint(text,account)});
  /** Sent blocks that quote something whose words are gone, in whichever table it was. */
  const unquote=q=>q.query(`DELETE FROM pd_shown s WHERE account_id=$1 AND EXISTS (SELECT 1 FROM unnest(s.ids) x WHERE NOT EXISTS (SELECT 1 FROM pd_lessons l WHERE l.account_id=$1 AND l.id=x AND l.rule<>'')
    AND NOT EXISTS (SELECT 1 FROM pd_experiences e WHERE e.account_id=$1 AND e.id=x AND e.state<>'removed')
    AND NOT EXISTS (SELECT 1 FROM pd_memories m WHERE m.account_id=$1 AND m.id=x AND m.state='live' AND NOT m.stale))`,[account]);
  /**
   * The creator removes a point: its words go, a print of them stays, and what happened under the records it rested on
   * is spent with it. before: the versions it came from.
   */
  async function dropPoint(q,lesson,before){
    const at=[account,lesson.project_id,lesson.id],mine='account_id=$1 AND project_id=$2 AND id=$3';
    // Its reactions are spent (memory-forming.mjs). The row says which those were. The texts go: from the earlier
    // versions, from the records of jobs and from the ledger lines that quoted it.
    const texts=(await q.query("SELECT rule,evidence->'past' AS past,evidence->'gone' AS gone FROM pd_lessons WHERE account_id=$1 AND id=ANY($2::uuid[])",[account,before])).rows;
    const said=[...new Set(texts.flatMap(r=>[r.rule,...r.past??[]]).filter(Boolean))],gone=said.map(x=>wordPrint(x,account)).filter(p=>p.length);
    await q.query("UPDATE pd_lessons SET state='rejected',valid_to=$4,invalid_reason='removed',skill=NULL,strength=0 WHERE "+mine,[...at,new Date()]);
    await q.query("UPDATE pd_lessons SET rule='' WHERE account_id=$1 AND id=ANY($2::uuid[]) AND id<>$3",[account,before,lesson.id]);
    await q.query("UPDATE pd_lessons SET evidence=evidence-'past' WHERE account_id=$1 AND id=ANY($2::uuid[])",[account,before]);
    // What agents passed on in about the same words goes with it, in every video, and is known again when it comes back.
    await q.query("UPDATE pd_lessons SET evidence=evidence||jsonb_build_object('gone',$4::jsonb) WHERE "+mine,[...at,JSON.stringify(gone)]);
    const passed=(await q.query("SELECT id,rule,sources,state,evidence FROM pd_lessons WHERE account_id=$1 AND valid_to IS NULL AND origin='reported'",[account])).rows.filter(r=>onlyRelayed(r)&&gone.some(p=>samePrint(p,wordPrint(r.rule,account)))).map(r=>r.id);
    if(passed.length){
      await q.query("DELETE FROM pd_vectors WHERE account_id=$1 AND id=ANY($2::uuid[])",[account,passed]);
      await q.query("UPDATE pd_lessons SET state='rejected',rule='',valid_to=now(),invalid_reason='removed',skill=NULL,strength=0,evidence=evidence||jsonb_build_object('gone',$3::jsonb) WHERE account_id=$1 AND id=ANY($2::uuid[])",[account,passed,JSON.stringify(gone)]);
      await requote(q,passed);
    }
    await unsend(q,[...before,...passed]);
    await requote(q,before);
    const quoted=lesson.sources.map(s=>/^said:(\d+):(\d+)(?:@\d+)?$/.exec(s.key??'')).filter(Boolean);
    for(const [,trace,n] of quoted)await q.query("UPDATE pd_traces SET notes=jsonb_set(notes,$3::text[],'\"\"') WHERE account_id=$1 AND id=$2 AND digested AND jsonb_typeof(notes->'said'->$4::int)='object'",[account,trace,['said',n,'quote'],Number(n)]);
    // What rested on this point is spent with it: under the same records and about the same thing (experiences.mjs).
    await xp.wipe(q,await xp.spent(q));
    await mem.settle(q);
  }
  /**
   * A memory is removed: the points that say the same thing go with it. The page says the same thing is not remembered
   * again, and a point is one of the places it would be read. Only by words: a call or a chat message can hold several
   * wishes, so a point that merely shares one with the memory is another matter and stays.
   * words: the memory's sentence and what stood under it said. records: those of what stood under it.
   */
  async function dropPointsOf(q,records,words){
    const own=words.filter(Boolean),messages=[...new Set(records.filter(r=>!r.context&&Number.isSafeInteger(r.message)).map(r=>r.message))];
    if(!own.length)return;
    // What the creator wrote in a message it rested on: of each message the one sentence nearest to the memory, and
    // only when it is near. The other sentences of that message are other wishes.
    const written=messages.length?(await q.query("SELECT text FROM conversation_messages WHERE account_id=$1 AND role='user' AND id=ANY($2::bigint[])",[account,messages])).rows:[];
    const near=s=>Math.max(...own.map(w=>likeness(s,w)));
    const theirs=written.map(m=>String(m.text??'').split(/[.!?。！？\n]+/).map(s=>s.trim()).filter(Boolean).map(s=>[s,near(s)]).sort((a,b)=>b[1]-a[1])[0]).filter(x=>x&&x[1]>=NEAR).map(x=>x[0]);
    const prints=[...own,...theirs].map(x=>({no:negates(x),p:wordPrint(x,account)})).filter(x=>x.p.length);
    const {rows}=await q.query("SELECT * FROM pd_lessons WHERE account_id=$1 AND valid_to IS NULL AND state IN ('approved','formed') AND NOT (evidence ? 'subject')",[account]);
    // A print does not see a "not": a sentence and its negation are not the same thing.
    const same=l=>{const p=wordPrint(l.rule,account),no=negates(l.rule);return p.length>0&&prints.some(g=>g.no===no&&samePrint(g.p,p))};
    for(const lesson of rows.filter(same)){
      await q.query('DELETE FROM pd_vectors WHERE account_id=$1 AND project_id=$2 AND id=$3',[account,lesson.project_id,lesson.id]);
      await dropPoint(q,lesson,await lineage(q,[lesson.id]));
    }
  }
  /** What could not be tidied when it happened is tidied before anything of the new tables is read: once per account. */
  const tidied=()=>{
    let mine=tidies.get(db);
    if(!mine)tidies.set(db,mine=new Map());
    if(!mine.has(account))mine.set(account,db.tx(async q=>{await hold(q);await xp.tidy(q);await mem.settle(q);await unquote(q)}).catch(()=>{mine.delete(account)}));
    return mine.get(account);
  };
  async function formOnce(id){
    return db.tx(async q=>{await hold(q);return form(q,account,id,{proved:provenBy(account,id)})});
  }
  return {read,
    /** The project is gone. Its records and what reaches other projects stay with the account. */
    clear:id=>db.tx(async q=>{
      await hold(q);
      await q.query("UPDATE pd_edit_log SET project_id='' WHERE "+where,[account,id]);
      await mem.keep(q,id);
      await xp.keep(q,id);
      await q.query("INSERT INTO pd_reviews(account_id,project_id) VALUES($1,'') ON CONFLICT DO NOTHING",[account]);
      // Deleting a video deletes no memory: every point it held stays with the account. One that other videos could
      // already read goes on being read. "This video only" and what only an agent wrote keep their reach, which is
      // now no video: they are kept and read nowhere. Only the creator removing a point takes its words away.
      await q.query(`UPDATE pd_lessons l SET project_id='',scope=CASE WHEN scope='project' AND state IN ('formed','rejected') AND ${PORTABLE('l')} THEN 'creator' ELSE scope END,
          embeddable=state<>'superseded' AND (scope IN ('creator','channel') OR state='formed' AND ${PORTABLE('l')}) AND coalesce((SELECT semantic FROM pd_reviews s WHERE s.account_id=$1 AND s.project_id=$2),false)
        WHERE ${where}`,[account,id]);
      await lastJobs(q);
      for(const table of ['pd_reviews','pd_traces','pd_episodes'])await q.query('DELETE FROM '+table+' WHERE '+where,[account,id]);
      return true;
    }),
    change:(id,a)=>db.tx(async q=>{
      const key=[account,id];
      check(typeof id==='string'&&id);
      if(a?.type!=='sync')await hold(q);
      if(a?.expectedTimeline!==undefined){
        await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',['edits/'+account+'/timeline/'+id]);
        const r=await q.query("SELECT MAX(revision) AS rev FROM edit_revisions WHERE account_id=$1 AND scope='timeline' AND project_id=$2",key);
        check((r.rows[0].rev??0)===a.expectedTimeline,409);
      }
      if(a?.revision===0)await q.query('INSERT INTO pd_reviews(account_id,project_id) VALUES($1,$2) ON CONFLICT DO NOTHING',key);
      const fields=a?.type==='sync'?'revision,book':'revision,channel';
      const row=(await q.query('SELECT '+fields+' FROM pd_reviews WHERE '+where+' FOR UPDATE',key)).rows[0];
      check(row&&a?.revision===row.revision,409);
      if(a.type==='sync'){
        // The locked revision pins the prefix. Rebuild it from trusted storage, not client input.
        if(a.offset!==undefined){
          check(row.book&&a.offset===row.book.log.length,409);
          check(Array.isArray(a.book?.log)&&a.book.log.length>0&&a.book.log.length<=500);
          a={...a,book:{...a.book,log:row.book.log.concat(a.book.log)}};
        }
        if(row.book&&same(a.book,row.book))return read(id,q);
        reflect(a.book,row.book);
        await q.query('UPDATE pd_reviews SET book=$3,revision=revision+1 WHERE '+where,[...key,a.book]);
        if(a.compact===true)return {ack:true,revision:row.revision+1};
      }else if(a.type==='settings'){
        check(typeof a.channel==='string'&&a.channel.length<=80&&typeof a.paused==='boolean');
        await q.query('UPDATE pd_reviews SET channel=$3,paused=$4 WHERE '+where,[...key,a.channel.trim(),a.paused]);
        // What a paused video holds leaves the role pages at once, and comes back with it.
        await mem.rebuild(q);
        // What was saved meanwhile has no record yet: the next sweep makes them.
        sweeps.get(db)?.delete(account);
      }else if(a.type==='semantic'){
        check(typeof a.enabled==='boolean');
        await q.query('UPDATE pd_reviews SET semantic=$3 WHERE '+where,[...key,a.enabled]);
        if(!a.enabled){
          await q.query('DELETE FROM pd_vectors WHERE '+where,key);
          await q.query(`WITH off AS (UPDATE pd_lessons SET embeddable=false WHERE account_id=$1 AND project_id='' AND embeddable AND sources @> $2::jsonb RETURNING id)
            DELETE FROM pd_vectors WHERE account_id=$1 AND id IN (SELECT id FROM off)`,[account,JSON.stringify([{project:id}])]);
        }
      }else if(a.type==='remove_experience'){
        // Its words go and a print of them stays, so the same wish is known when it is told again.
        check(typeof a.id==='string'&&uuid.test(a.id)&&(await q.query("SELECT 1 FROM pd_experiences WHERE account_id=$1 AND id=$2 AND state<>'removed'",[account,a.id])).rowCount===1);
        await xp.wipe(q,[a.id]);
        await mem.settle(q);
      }else if(a.type==='remove_memory'||a.type==='rewrite_memory'){
        // A memory's sentence: removed with what stood under it, or written by the creator and theirs from then on.
        check(typeof a.id==='string'&&uuid.test(a.id)&&(a.type==='remove_memory'||string(a.text)&&a.text.trim()&&a.text.length<=800));
        if(a.type==='remove_memory'){
          // Only what stands for it: what stands against it says the opposite, and that is not what is being removed.
          const {rows:under}=await q.query("SELECT e.records,e.off_text,e.told,e.brought FROM pd_memory_links l JOIN pd_experiences e ON e.id=l.experience_id WHERE l.account_id=$1 AND l.memory_id=$2 AND l.ended_at IS NULL AND l.side='for'",[account,a.id]);
          const {rows:[was]}=await q.query('SELECT text FROM pd_memories WHERE account_id=$1 AND id=$2',[account,a.id]);
          check(await mem.remove(q,a.id),409);
          // Removed means gone wherever it is shown or read: also as a point that says the same.
          await dropPointsOf(q,under.flatMap(u=>u.records??[]),[was?.text,...under.flatMap(u=>[u.off_text,u.told,u.brought])]);
        }else check(await mem.rewrite(q,a.id,id,a.text),409);
      }else if(a.type==='rewrite_character'||a.type==='remove_character'){
        // Written or emptied by the creator: no writer changes it afterwards.
        check(a.type==='remove_character'||string(a.text)&&a.text.length<=CHARACTER_CHARS*2);
        await xp.rewriteCharacter(q,id,a.type==='remove_character'?'':a.text.trim());
      }else{
        check(typeof a.id==='string'&&uuid.test(a.id));
        check(a.type==='remove'||a.type==='approve');
        // Every point this project shows, also one that comes from another video.
        const lesson=(await q.query(`SELECT l.* FROM pd_lessons l JOIN pd_reviews s USING(account_id,project_id) WHERE ${readable} AND l.id=$3`,[...key,a.id])).rows[0];
        // It was there and is not any more: rewritten, joined with another one or removed since this page was read.
        if(!lesson)check(false,(await q.query('SELECT 1 FROM pd_lessons WHERE account_id=$1 AND id=$2 AND valid_to IS NOT NULL',[account,a.id])).rowCount?409:400);
        const at=[account,lesson.project_id,a.id],mine='account_id=$1 AND project_id=$2 AND id=$3',before=(await lineage(q,[a.id]));
        await q.query('DELETE FROM pd_vectors WHERE '+mine,at);
        if(a.type==='remove'){
          await dropPoint(q,lesson,before);
        }else{
          check(string(a.rule)&&a.rule.length<=800&&['project','channel','creator'].includes(a.scope));
          const channel=a.scope==='channel'?row.channel:'';
          check(a.scope!=='channel'||channel);
          const at0=new Date().toISOString(),text=a.rule.trim(),measured=isMeasured(lesson),ids=[...lesson.evidence?.ids??[],a.id];
          // The words stay: only how far it reaches changes, and everything behind it stays behind it. What nobody but an
          // agent has said so far becomes the creator's sentence by being saved here.
          const kept=!onlyRelayed(lesson)&&(text===lesson.rule||measured&&lesson.rule.split(' · ').includes(text)),rule=kept?lesson.rule:text;
          // Other words: from now on the point means the sentence and nothing else. Whether it still says what was measured,
          // or the opposite, nobody here can tell, so nothing measured speaks for or against it any more. What the creator
          // does by hand from now on forms a point of its own. `was` only says what the earlier reactions were about.
          const {subject,whole,...rest}=lesson.evidence??{},past=[...rest.past??[],lesson.rule];
          const evidence=kept?{...lesson.evidence,ids}:{...rest,...(subject?{was:lesson.stance==='avoid'?opposite(subject):subject}:{}),written:at0,past,ids};
          // What happened so far was about the sentence before. It stays readable and is not counted for this one.
          const taught={key:'taught:'+a.id,kind:'taught',project:id,at:at0};
          const sources=kept?lesson.sources:[...lesson.sources.filter(s=>!s.void).map(s=>{const side=sideOf(s);return s.old?s:{...s,old:past.length,...(side?{for:side}:{})}}),taught];
          // Written in one video about a point from another: it belongs to whoever wrote it, not to that other video.
          const home=a.scope!=='creator'?id:lesson.project_id===id?id:'';
          if(!home)await q.query("INSERT INTO pd_reviews(account_id,project_id) VALUES($1,'') ON CONFLICT DO NOTHING",[account]);
          const {rows:[next]}=await q.query(`INSERT INTO pd_lessons(account_id,project_id,rule,scope,channel,evidence,replaces,state,origin,stance,stats,sources,embeddable,confirmed_at,strength,genres)
            VALUES($1,$2,$3,$4,$5,$6,$7,'approved',$8,$13,$14,$9,$10,now(),$11,$12) RETURNING id`,[account,home,rule,a.scope,channel,evidence,a.id,lesson.origin,
            JSON.stringify(sources),lesson.embeddable,kept?lesson.strength:strengthOf([taught]),/\[genre:/i.test(a.rule)?null:lesson.genres,kept&&measured?lesson.stance:'use',kept?lesson.stats:{}]);
          await q.query("UPDATE pd_lessons SET state='superseded',valid_to=now(),invalid_reason='corrected',superseded_by=$4,skill=NULL WHERE "+mine,[...at,next.id]);
          await requote(q,before,{id:next.id,text:rule.slice(0,160)});
        }
      }
      if(a.type!=='sync')await q.query('UPDATE pd_reviews SET revision=revision+1 WHERE '+where,key);
      return read(id,q);
    }),
    // Only the account worker can request embeddings. Re-check visibility on
    // every read, including after a provider call (rules may have changed).
    async pendingRules(id,model){
      check(string(model)&&model.length<=200);
      return (await db.query(`SELECT l.id,l.project_id AS source,
        CASE WHEN v.id IS NULL THEN l.rule END AS missing
        FROM pd_lessons l JOIN pd_reviews s USING(account_id,project_id)
        LEFT JOIN pd_vectors v ON v.account_id=l.account_id AND v.project_id=l.project_id AND v.id=l.id AND v.model=$3
        WHERE ${visible} AND ${opted}
        ORDER BY (v.id IS NULL) DESC,l.strength DESC,l.created_at DESC LIMIT 12`,[account,id,model])).rows;
    },
    async indexRules(id,model,items){
      check(string(model)&&model.length<=200&&Array.isArray(items)&&items.length<=12);
      const values=items.map(x=>({id:x.id,source:x.source,vec:vector(x.embedding)}));
      await db.query(`INSERT INTO pd_vectors(account_id,project_id,id,model,embedding)
        SELECT l.account_id,l.project_id,l.id,$3,x.vec::vector
        FROM pd_lessons l JOIN pd_reviews s USING(account_id,project_id)
        JOIN jsonb_to_recordset($4) AS x(id uuid,source text,vec text) ON x.id=l.id AND x.source=l.project_id
        WHERE ${visible} AND ${opted}
        ON CONFLICT(account_id,project_id,id) DO UPDATE SET model=excluded.model,embedding=excluded.embedding`,
        [account,id,model,JSON.stringify(values)]);
    },
    /** Taught rules this project may see, newest first, each with whether a render check really proved its fix. */
    async adopted(id){
      const {rows}=await db.query(`SELECT l.id,l.project_id AS source,l.rule,l.scope,l.evidence,l.genres,l.skill FROM pd_lessons l
        JOIN pd_reviews s USING(account_id,project_id) WHERE ${visible} AND l.state='approved' ORDER BY l.created_at DESC,l.id LIMIT 200`,[account,id]);
      // Fixes adopted before the proof was written down are checked against the stored renders.
      const proofs=new Map();
      const proofOf=source=>{
        if(!proofs.has(source))proofs.set(source,(async()=>{
          const {rows:[r]}=await db.query(`SELECT book,(SELECT data::text FROM edit_revisions WHERE account_id=$1 AND scope='review' AND project_id=$2
            ORDER BY revision DESC LIMIT 1) AS review FROM pd_reviews WHERE ${where}`,[account,source]);
          return {log:r?.book?.log??[],renders:r?.review?JSON.parse(r.review).renders:[]};
        })());
        return proofs.get(source);
      };
      return Promise.all(rows.map(async({evidence:e,...l})=>{
        let verified=e.proof==='render_check';
        if(!verified&&Number.isSafeInteger(e.after)&&Number.isSafeInteger(e.signoff)){
          const {log,renders}=await proofOf(l.source);
          const print=at=>log.slice(0,at+1).findLast(x=>x.print)?.print;
          verified=[print(e.after),print(e.signoff)].every(p=>renderProof(renders,p)==='pass');
        }
        return {...l,role:e.role,scene:e.scene,seconds:e.at,verified};
      }));
    },
    /**
     * The few items that matter for this job. query: text, or memoryQuery() parts. Role, scope, state
     * and genre are settled before anything is cut to `limit`; near-duplicates count once.
     * genres: what this job is, as judged now (undefined: do not filter). exclude: ids shown elsewhere.
     * standing: also offer up to two items with the most behind them for this kind of work that share no words with the query.
     */
    async recall(id,query,semantic=null,role=null,{genres,exclude=[],standing=false,limit=RECALL_LIMIT,tone=''}={}){
      const parts=queryParts(query);
      if(!parts.length)return [];
      check(role===null||isSpecialist(role));
      const args=[account,id,parts.map(p=>p.text),parts.map(p=>p.weight)];
      if(semantic)args.push(semantic.model,vector(semantic.embedding));
      const filter=role===null?'':`AND evidence->>'role' = ANY($${args.push(evidenceKinds(role))}::text[])`;
      const skip=`AND NOT l.id=ANY($${args.push(uuids(exclude,60))}::uuid[])`;
      const join=semantic?`LEFT JOIN pd_vectors v ON v.account_id=l.account_id AND v.project_id=l.project_id
        AND v.id=l.id AND v.model=$5`:'';
      const sim=semantic?`CASE WHEN ${opted} AND vector_dims(v.embedding)=vector_dims($6::vector)
        THEN 1-(v.embedding <=> $6::vector) ELSE 0 END`:'0';
      const {rows}=await db.query(`WITH c AS MATERIALIZED (SELECT l.id,l.project_id AS source,l.rule,l.scope,l.state,l.stance,l.turned,l.genres,l.strength,l.stats,l.sources,l.evidence,l.confirmed_at,l.created_at,
          evidence->>'role' AS role,evidence->>'scene' AS scene,evidence->'at' AS seconds,
          (SELECT max(w*greatest(word_similarity(t,l.rule),word_similarity(l.rule,t))) FROM unnest($3::text[],$4::real[]) AS p(t,w))::float8 AS lex,(${sim})::float8 AS sim
        FROM pd_lessons l JOIN pd_reviews s USING(account_id,project_id) ${join} WHERE ${visible} ${filter} ${skip})
        SELECT * FROM c ORDER BY greatest(lex,sim) DESC,strength DESC,id LIMIT 200`,args);
      const mine=(await db.query('SELECT genres,tone FROM pd_reviews WHERE '+where,[account,id])).rows[0],job=genres?mine?.genres??[]:[];
      const kind={genre:mainGenre([...genres??[],...mine?.genres??[]]),tone:tone||(mine?.tone??'')},opt=await engineOf();
      const pool=rows.filter(r=>!genres||inGenre(r,[...genres,...job])).map(r=>{
        const weight=weightOf(foldVideos(r.sources),kind,opt);
        return {...r,weight,score:(Math.max(r.lex,0)+(r.sim>=.55?.3+r.sim-.55:0))*(1+Math.abs(weight))};
      });
      const out=[];
      // Near copies of a note take one place. Sentences of the creator only when they are the same words.
      const same=(o,r)=>inWords(o)||inWords(r)?sameWords(o.rule,r.rule)&&o.evidence?.whole===r.evidence?.whole:sameAdvice(o.rule,r.rule);
      const take=r=>{
        const twin=out.find(o=>o.role===r.role&&(o.stance==='avoid')===(r.stance==='avoid')&&same(o,r));
        if(twin)twin.sources=[...twin.sources,...r.sources.filter(s=>!twin.sources.some(t=>t.key===s.key))];
        else if(out.length<limit)out.push(r);
      };
      for(const r of pool.filter(r=>r.lex>.08||r.sim>=.55).sort((a,b)=>b.score-a.score||Math.abs(b.weight)-Math.abs(a.weight)||(a.id<b.id?-1:1)))take(r);
      if(standing){
        const rest=pool.filter(r=>Math.abs(r.weight)>=ONE_VIDEO-.01&&!out.includes(r)&&!out.some(o=>same(o,r))).sort((a,b)=>Math.abs(b.weight)-Math.abs(a.weight)||(a.id<b.id?-1:1));
        for(const r of rest.slice(0,Math.max(0,Math.min(2,limit-out.length))))take(r);
      }
      return out.map(view(id));
    },
    /**
     * What happened on this creator's earlier videos, for whoever starts or goes on here (experience.mjs): {block, before}.
     * stages: only the lines of the work state, which every save reads, so it looks at a handful of rows.
     */
    async experience(id,{genres=[],tone,query=[],limit=EXPERIENCE_CHARS,stages=false,situation,role}={}){
      const [mine,jobs,engine]=await Promise.all([db.query('SELECT genres,tone,paused FROM pd_reviews WHERE '+where,[account,id]).then(r=>r.rows[0]),earlier(id),engineOf()]);
      if(mine?.paused)return {block:null,before:{}};
      const kind={genre:mainGenre(genres.length?genres:mine?.genres),tone:tone||(mine?.tone??'')},job=jobLike(jobs,kind.genre);
      // What happened on videos like this one, compressed (experiences.mjs). A read that fails is left out.
      const place={stage:role&&role!=='pd'?role:'',text:situation?String(situation).slice(0,200):'',kind};
      // An agent that takes a role over reads that role's page, and one line for the moment at hand.
      const page=stages||engine.experiences===false?[]:await tidied().then(()=>mem.rolePage(id,role,kind)).catch(()=>[]);
      const here=stages||engine.experiences===false?[]:await tidied().then(()=>xp.here(id,{query:[...queryParts(query),...(situation?[{text:String(situation).slice(0,200)}]:[])],most:limit<EXPERIENCE_CHARS||page.length?1:2,kind}))
        .then(found=>mem.prefer(id,found,place).catch(()=>found)).catch(()=>[]);
      const found=experience({last:job&&{genre:mainGenre(job.genres),tone:job.tone,at:job.at,left_open:job.left_open},limit,here,page:page.filter(p=>!here.some(h=>h.id===p.id))});
      return {block:found.block,before:found.before,ids:[...new Set([...found.here.flatMap(h=>h.ids??[h.id]),...found.page.map(p=>p.id)])]};
    },
    /** What the last job left open, the same job that `experience` tells about. */
    async lastOpen(id){
      const {rows:[mine]}=await db.query('SELECT genres,paused FROM pd_reviews WHERE '+where,[account,id]);
      return mine?.paused?null:jobLike(await earlier(id),mainGenre(mine?.genres))?.left_open??null;
    },
    /** For the creator: what has been noted, and the reactions behind each point (experience.mjs). */
    async learned(id){
      const {rows}=await db.query(`SELECT l.id,l.project_id,l.rule,l.scope,l.origin,l.state,l.stance,l.evidence,l.sources,count(*) OVER ()::int AS total FROM pd_lessons l JOIN pd_reviews s USING(account_id,project_id)
        WHERE ${readable} ORDER BY l.strength DESC,l.confirmed_at DESC NULLS LAST,l.id LIMIT 200`,[account,id]);
      const {rows:[mine]}=await db.query('SELECT genres,tone FROM pd_reviews WHERE '+where,[account,id]);
      const page=await tidied().then(async()=>({...await xp.page(id),memories:await mem.page(id).catch(()=>[]),more:await mem.beyond().catch(()=>0)})).catch(()=>({character:null,happened:[],memories:[]}));
      return {...learnedView(rows,{kind:{genre:mainGenre(mine?.genres),tone:mine?.tone??''},engine:await engineOf(),project:id}),total:rows[0]?.total??0,...page};
    },
    /** One or two earlier jobs of the same kind, in numbers: what was done and how it turned out. A record, not a rule. */
    async episodes(id,{genres=[],limit=2}={}){
      if(!genres.length)return [];
      const {rows}=await db.query(`SELECT e.* FROM pd_episodes e JOIN pd_reviews s USING(account_id,project_id) WHERE e.account_id=$1 AND e.project_id<>$2 AND e.genres && $3::text[] AND e.record ? 'facts' AND NOT s.paused
        AND NOT EXISTS (SELECT 1 FROM pd_reviews WHERE account_id=$1 AND project_id=$2 AND paused) ORDER BY e.updated_at DESC LIMIT 100`,[account,id,genres]);
      const fit=e=>e.genres.filter(g=>genres.includes(g)).length+(e.status==='signed_off'?.5:0);
      return rows.sort((a,b)=>fit(b)-fit(a)).slice(0,limit)
        .map(({project_id,brief,genres,status,record:r})=>({project:project_id,brief,genres,status,edits:r.edits,kept:r.kept,reversed:r.reversed,
          ...Object.fromEntries(['fixed','said','taken_back'].map(k=>[k,(r[k]??[]).slice(0,2).map(x=>x.text.slice(0,120))]).filter(([,v])=>v.length))}));
    },
    /** One compact question about two items of this job's reach, for whoever is working anyway. May be ignored. */
    question:id=>db.tx(async q=>{
      const {rows:[p]}=await q.query(`SELECT p.a,p.b,x.rule AS x,y.rule AS y FROM pd_pairs p JOIN pd_lessons x ON x.account_id=$1 AND x.id=p.a JOIN pd_lessons y ON y.account_id=$1 AND y.id=p.b
        WHERE p.account_id=$1 AND p.asked<3 AND (p.asked_at IS NULL OR p.asked_at<now()-interval '5 minutes') AND x.valid_to IS NULL AND y.valid_to IS NULL
        AND (x.project_id=$2 OR ${PORTABLE('x')}) AND (y.project_id=$2 OR ${PORTABLE('y')})
        AND NOT EXISTS (SELECT 1 FROM pd_reviews s WHERE s.account_id=$1 AND s.project_id IN ($2,x.project_id,y.project_id) AND s.paused)
        -- Whether two sentences of the creator say the same is not for an agent to answer.
        AND NOT (x.sources||y.sources) @? '$[*] ? (@.kind=="statement" || @.kind=="taught")'
        ORDER BY (x.project_id=$2 OR y.project_id=$2) DESC,p.likeness DESC,p.a,p.b LIMIT 1 FOR UPDATE OF p SKIP LOCKED`,[account,id]);
      if(!p)return null;
      await q.query('UPDATE pd_pairs SET asked=asked+1,asked_at=now() WHERE account_id=$1 AND a=$2 AND b=$3',[account,p.a,p.b]);
      return {a:{id:p.a,rule:p.x},b:{id:p.b,rule:p.y}};
    }),
    /** What this project is known to be, for callers that must filter before they search. */
    genres:async id=>(await db.query('SELECT genres FROM pd_reviews WHERE '+where,[account,id])).rows[0]?.genres??[],
    /**
     * Writes one line of the work ledger. Ids that this account cannot see are dropped. An edit without
     * its own reason, role or memory carries those of the last brief asked for over the same connection. Several
     * agents may share one: an edit that names its role goes by a brief for that role, or one that named none
     * (pd), before it goes by somebody else's.
     * block, quoted: the memory text that went out with this reply, and the ids it quotes.
     */
    trace:(id,t)=>db.tx(async q=>{
      const edit=Number.isSafeInteger(t.revisionAfter),client=line(t.client,80);
      const notes=readNotes(t.notes),tone=toneOf(t.genres,t.request);
      // The line itself waits for nobody: an edit answers while memory is being worked out behind it. Only what is
      // counted on points, or changes what is known about the project, takes its turn.
      const news=(t.genres?.length||tone)&&(await q.query('SELECT genres,tone FROM pd_reviews WHERE '+where,[account,id])).rows[0];
      const genres=t.genres?.length&&!same(news?.genres,knownGenres(t.genres)),feel=tone&&tone!==news?.tone;
      if(genres||feel||!edit&&t.shown?.length||t.source==='pd'||t.used?.length||notes.used.length)await hold(q);
      const {rows:[last]}=await q.query("SELECT shown,used,request,asked,role FROM pd_traces WHERE "+where+" AND client=$3 AND mcp_grant=$4 AND tool IN ('skills_resolve','project_read','timeline_read') AND at>now()-interval '6 hours' ORDER BY ($5<>'' AND role NOT IN ($5,'pd')),id DESC LIMIT 1",
        [account,id,client,line(t.grant,80),notes.role??'']);
      const carried=edit&&t.source!=='pd'&&last,asked=line(t.request||(carried?last.asked||last.request:''),1000);
      const {rows:mine}=await q.query('SELECT l.id FROM pd_lessons l JOIN pd_reviews s USING(account_id,project_id) WHERE '+visible+' AND l.id=ANY($3::uuid[])',[account,id,uuids([...t.shown??[],...t.used??[],...notes.used])]);
      const seen=new Set(mine.map(r=>r.id)),shown=uuids(t.shown).filter(x=>seen.has(x)),used=uuids([...t.used??[],...notes.used]).filter(x=>seen.has(x));
      const {rows:[row]}=await q.query(`INSERT INTO pd_traces(account_id,project_id,source,client,model,tool,message_id,request,genres,shown,used,skills,left_out,revision_before,revision_after,operations,role,why,next,rejected,notes,digested,asked,mcp_grant)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24) RETURNING id`,[account,id,line(t.source,20),client,line(t.model??notes.model,60),line(t.tool,40),t.messageId??null,
        line(t.request||(carried?last.request:''),300),knownGenres(t.genres),shown.length||!carried?shown:last.shown,used,JSON.stringify(t.skills??[]),(t.leftOut??[]).slice(0,20),
        edit?t.revisionBefore??0:null,edit?t.revisionAfter:null,(t.operations??[]).slice(0,12).map(o=>line(o,40)),notes.role??t.role??(t.source==='pd'?undefined:last?.role)??'pd',
        line(notes.why??t.why,600),notes.next??'',JSON.stringify(notes.rejected),JSON.stringify({said:notes.said,pairs:notes.pairs.filter(p=>uuid.test(p.a)&&uuid.test(p.b))}),!notes.said.length&&!notes.pairs.length,asked,line(t.grant,80)]);
      if(edit)await logTrace(q,account,id,{...t,model:t.model??notes.model,request:asked,why:notes.why??t.why},row.id);
      if(t.block)await q.query('INSERT INTO pd_shown(trace_id,account_id,project_id,block,ids) VALUES($1,$2,$3,$4,$5)',[row.id,account,id,JSON.stringify(t.block),uuids(t.quoted,100)]);
      // Reading the same brief again within one sitting is one showing.
      if(shown.length&&!edit||t.source==='pd'&&shown.length)await q.query(`UPDATE pd_lessons SET stats=jsonb_set(stats,'{shown}',to_jsonb(coalesce((stats->>'shown')::numeric,0)+1)) WHERE account_id=$1 AND id=ANY($2::uuid[])
        AND NOT EXISTS (SELECT 1 FROM pd_traces t WHERE t.account_id=$1 AND t.project_id=$3 AND t.id<>$4 AND t.at>now()-interval '30 minutes' AND pd_lessons.id=ANY(t.shown))`,[account,shown,id,row.id]);
      if(used.length)await q.query("UPDATE pd_lessons SET stats=jsonb_set(stats,'{used}',to_jsonb(coalesce((stats->>'used')::numeric,0)+1)) WHERE account_id=$1 AND id=ANY($2::uuid[])",[account,used]);
      if(genres)await q.query('INSERT INTO pd_reviews(account_id,project_id,genres) VALUES($1,$2,$3) ON CONFLICT(account_id,project_id) DO UPDATE SET genres=excluded.genres',[account,id,knownGenres(t.genres)]);
      // Only the word for the tone is kept. A request that names none leaves the last one standing.
      if(feel)await q.query('INSERT INTO pd_reviews(account_id,project_id,tone) VALUES($1,$2,$3) ON CONFLICT(account_id,project_id) DO UPDATE SET tone=excluded.tone WHERE pd_reviews.tone<>excluded.tone',[account,id,tone]);
      return Number(row.id);
    }),
    /**
     * What the creator played in the editor, in the output time of saved revisions: [{revision, from_ms, to_ms}].
     * Only their own page reports it (studio-tools.mjs). Nothing reads it yet.
     */
    viewed:(id,spans)=>db.tx(async q=>{
      const whole=n=>Number.isSafeInteger(n)&&n>=0&&n<2**31;
      check(Array.isArray(spans)&&spans.length>0&&spans.length<=50&&spans.every(s=>s&&[s.revision,s.from_ms,s.to_ms].every(whole)&&s.to_ms>s.from_ms));
      const key=[account,id],asked=[...new Set(spans.map(s=>s.revision))];
      check((await q.query("SELECT 1 FROM edit_revisions WHERE account_id=$1 AND scope='timeline' AND project_id=$2 AND revision=ANY($3::int[])",[...key,asked])).rowCount===asked.length);
      await q.query('INSERT INTO pd_reviews(account_id,project_id) VALUES($1,$2) ON CONFLICT DO NOTHING',key);
      if((await q.query('SELECT paused FROM pd_reviews WHERE '+where,key)).rows[0].paused)return false;
      // Playing on from where the last note ended is one stretch.
      let last=(await q.query('SELECT id,revision,from_ms,to_ms FROM pd_views WHERE '+where+' ORDER BY id DESC LIMIT 1',key)).rows[0];
      for(const s of spans){
        if(last?.revision===s.revision&&s.from_ms>=last.from_ms&&s.from_ms<=last.to_ms+250){
          last={...last,to_ms:Math.max(last.to_ms,s.to_ms)};
          await q.query('UPDATE pd_views SET to_ms=$2,at=now() WHERE id=$1',[last.id,last.to_ms]);
        }else last=(await q.query('INSERT INTO pd_views(account_id,project_id,revision,from_ms,to_ms) VALUES($1,$2,$3,$4,$5) RETURNING id,revision,from_ms,to_ms',[...key,s.revision,s.from_ms,s.to_ms])).rows[0];
      }
      await q.query('DELETE FROM pd_views WHERE '+where+' AND id<(SELECT id FROM pd_views WHERE '+where+' ORDER BY id DESC OFFSET 1999 LIMIT 1)',key);
      return true;
    }),
    /** The creator rendered a saved revision here. Which version they went with is read from this. */
    rendered:(id,revision)=>db.tx(async q=>{
      check(Number.isSafeInteger(revision)&&revision>0);
      await hold(q);
      // One line per revision: rendering it again only moves the date.
      await q.query("DELETE FROM pd_traces WHERE account_id=$1 AND project_id=$2 AND source='studio' AND tool='render' AND reactions->0->>'ref'=$3",[account,id,'r'+revision]);
      await q.query("INSERT INTO pd_traces(account_id,project_id,source,client,tool,operations,reactions,digested) VALUES($1,$2,'studio','Studio','render','{render}',$3,true)",
        [account,id,JSON.stringify([{what:'rendered',on:[],at:new Date().toISOString(),seen:'cut',ref:'r'+revision}])]);
      await closeSteps(q,account,id);
      await q.query('UPDATE pd_edit_log SET rendered_at=now() WHERE account_id=$1 AND video=$2 AND revision_before<$3 AND revision>=$3',[account,id,revision]);
      return true;
    }),
    // Experiences (experiences.mjs): a due stretch for a writer, what is stored of the answer, and the invitation to an agent.
    takeStretch:(id,opts)=>tidied().then(()=>xp.takeStretch(id,opts)),storeUnits:xp.storeUnits,failStretch:xp.failStretch,workerSeen:xp.workerSeen,
    // A merge is made of every video's readings: the agent of a paused video is offered none and reads none.
    prepareNote:(id,grant)=>tidied().then(()=>xp.prepareNote(id,grant)).then(async made=>{if(!await pausedNow(id))await Promise.resolve(mem.prepareMerge(grant)).catch(()=>null);return made}),
    /** What goes out with a brief, once a sitting: the note of a stretch, the pointer to a merge, or both. */
    async offerNote(id,grant){
      const note=await xp.offerNote(id,grant),merge=await pausedNow(id)?null:await Promise.resolve(mem.offerMerge(grant,{beside:!!note})).catch(()=>null);
      return note||merge?{...note,...(merge?{merge}:{})}:null;
    },
    /** An answer may hold a note's units, a merge, or both when both went out in one reply: each is taken by itself. */
    async answerNote(grant,memory,client){
      const merge=/^g\d+$/.test(String(memory?.merge??'')),note=/^n\d+$/.test(String(memory?.note??''));
      const units=note||!merge?await Promise.resolve(xp.answerNote(grant,memory,client)).catch(()=>0):0;
      return (merge?await mem.answerMerge(grant,memory):0)+units;
    },
    // Memories (memories.mjs): a due merge for the provider, what is applied of the answer, and the material an agent asked for.
    takeMerge:()=>tidied().then(()=>mem.takeMerge()),storeMerge:mem.storeMerge,failMerge:mem.failMerge,readMerge:async(grant,id)=>id&&await pausedNow(id)?null:tidied().then(()=>mem.readMerge(grant)),
    /**
     * These are the creator's videos now. A video that is not among them was deleted, also by the server before this
     * one or before there were records: its records stay and say so (`project_id=''`), what happened in it is kept
     * as from a deleted video, and nothing of it is handed to a writer again. Whether a video lives is not in the
     * database, so whoever knows the list says it.
     * Marking cannot be taken back, so it rests on more than one look: an empty list marks nothing, and a video is
     * marked only when it was missing from a list before, GONE_AFTER minutes or more ago, and from every list since.
     * A video made while a list was being read is in the next one.
     */
    known:(projects,{now=Date.now()}={})=>!Array.isArray(projects)||!projects.length?false:db.tx(async q=>{
      await hold(q);
      const {rows}=await q.query("SELECT DISTINCT project_id FROM pd_edit_log WHERE account_id=$1 AND project_id<>'' AND NOT project_id=ANY($2::text[])",[account,projects]);
      const {rows:[own]}=await q.query("SELECT engine->'missing' AS missing FROM pd_reviews WHERE account_id=$1 AND project_id=''",[account]);
      const before=own?.missing&&typeof own.missing==='object'?own.missing:{},missing={};
      let marked=0;
      for(const {project_id} of rows){
        const since=Date.parse(before[project_id]);
        if(!(now-since>=GONE_AFTER*60_000)){missing[project_id]=Number.isFinite(since)?before[project_id]:new Date(now).toISOString();continue}
        await q.query("UPDATE pd_edit_log SET project_id='' WHERE "+where,[account,project_id]);
        await mem.keep(q,project_id);
        await xp.keep(q,project_id);
        await q.query("DELETE FROM pd_compactions WHERE "+where+" AND status='claimed'",[account,project_id]);
        marked++;
      }
      if(JSON.stringify(missing)!==JSON.stringify(before)){
        await q.query("INSERT INTO pd_reviews(account_id,project_id) VALUES($1,'') ON CONFLICT DO NOTHING",[account]);
        await q.query("UPDATE pd_reviews SET engine=coalesce(engine,'{}')||jsonb_build_object('missing',$2::jsonb) WHERE account_id=$1 AND project_id=''",[account,JSON.stringify(missing)]);
      }
      return marked;
    }),
    /** Step 3 of the edit log (edit-log.mjs) for the changes of this project that were not measured yet. Nobody waits for it. */
    measure:(id,{open=false}={})=>measureLog(db,account,{project:id,open}),
    /**
     * Tidies what could not be tidied when it happened, and makes the records of changes that have none yet: from before
     * the edit log, from a pause that ended, from a server that did not write them. Returns how many records it made or measured.
     */
    async sweep({limit=200,open=false}={}){
      await db.tx(async q=>{await hold(q);await xp.tidy(q);await mem.settle(q);await unquote(q)});
      return await fillLog(db,account,limit)+await measureLog(db,account,{limit,open});
    },
    /** Ledger lines, newest first, for role records and to follow an edit back to the memory behind it. */
    async ledger(id,{role,ids,limit=60}={}){
      const {rows}=await db.query(`SELECT id::int,at,source,client,model,tool,message_id::int,request,genres,shown,used,skills,left_out,revision_before,revision_after,operations,role,why,next,rejected,parts,outcome,notes,subjects,reactions
        FROM pd_traces WHERE ${where} AND ($3::text IS NULL OR role=$3) AND ($4::bigint[] IS NULL OR id=ANY($4)) ORDER BY id DESC LIMIT $5`,[account,id,role??null,ids??null,Math.min(200,limit)]);
      return rows.map(r=>({...r,at:r.at.toISOString()}));
    },
    /** The sweep, until nothing is left to do, once per account. Nobody waits for it. */
    caughtUp(){
      let mine=sweeps.get(db);
      if(!mine)sweeps.set(db,mine=new Map());
      if(!mine.has(account))mine.set(account,(async()=>{for(let i=0;i<1000&&await this.sweep()>=200;i++);})().catch(()=>{mine.delete(account)}));
      return mine.get(account);
    },
    /** Turns finished work into memory. Safe to call after anything; nobody waits for it and no model is called. */
    consolidate(id){
      void this.caughtUp();
      let mine=runs.get(db);
      if(!mine)runs.set(db,mine=new Map());
      const key=account+'\n'+id,state=mine.get(key);
      if(state){state.again??=state.now.catch(()=>{}).then(()=>{mine.delete(key);return this.consolidate(id)});return state.again}
      const run={now:formOnce(id).then(async other=>{if(other)await formOnce(other).catch(()=>{})})};
      mine.set(key,run);
      run.now.catch(()=>{}).then(()=>{if(!run.again&&mine.get(key)===run)mine.delete(key)});
      return run.now;
    },
  };
}
