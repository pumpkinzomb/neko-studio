import {isSpecialist,evidenceKinds} from '../pd-specialists.mjs';
import {bound,step,rebase,proven,coversScenes,renderProof} from '../review-state.mjs';
import {ageFactor,FADED,knownGenres,queryParts,readNotes,RECALL_LIMIT,sameAdvice,strengthOf,strengthWord} from '../memory-core.mjs';
import {inGenre} from '../production-director.mjs';
import {form,PORTABLE} from './memory-forming.mjs';
import {editDigest} from '../edit-review.mjs';
import {isDeepStrictEqual as same} from 'node:util';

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

const uuid=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const uuids=(list,max=40)=>[...new Set(list??[])].filter(x=>typeof x==='string'&&uuid.test(x)).slice(0,max);
const line=(x,max)=>String(x??'').replace(/\s+/g,' ').trim().slice(0,max);
/** One consolidation at a time per project; triggers that arrive meanwhile share one more run. */
const runs=new WeakMap();

export function createPdMemory(db,account){
  const where='account_id=$1 AND project_id=$2';
  // Empty project_id is the account layer: what several jobs agree on, or what outlived its project.
  const visible=`l.account_id=$1 AND l.state IN ('approved','formed') AND l.valid_to IS NULL AND NOT s.paused
        AND NOT EXISTS (SELECT 1 FROM pd_reviews WHERE account_id=$1 AND project_id=$2 AND paused)
        AND (l.project_id=$2 OR ${PORTABLE('l')} AND (l.scope='creator' OR l.scope='channel' AND l.channel<>'' AND (l.project_id='' OR l.channel=s.channel)
          AND l.channel=(SELECT channel FROM pd_reviews WHERE account_id=$1 AND project_id=$2)))`;
  const opted=`(s.semantic OR l.project_id='' AND l.embeddable) AND EXISTS (SELECT 1 FROM pd_reviews WHERE account_id=$1 AND project_id=$2 AND semantic)`;
  // Everything that changes items takes this first, so background work and corrections never deadlock.
  const hold=q=>q.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',['memory/'+account]);
  function vector(xs){
    check(Array.isArray(xs)&&xs.length>=8&&xs.length<=4096&&xs.every(Number.isFinite)&&Math.hypot(...xs)>0);
    return '['+xs.join(',')+']';
  }
  /** What a reader sees of one item: the advice, how sure it is, and where it comes from. */
  const view=project=>r=>{
    const live=r.sources.filter(s=>!s.void&&s.kind!=='contradicted'),avoid=r.stance==='avoid'||r.turned;
    const projects=new Set(live.map(s=>s.project)).size,{kept=0,reversed=0}=r.stats;
    // A scene is named by whoever planned it, so the name stays in its project.
    const scenes=live.filter(s=>s.scene!==undefined&&s.project===project).slice(-3).map(s=>({id:r.id,source:s.project,scene:s.scene,seconds:s.seconds??null}));
    return {id:r.id,source:r.source,rule:r.rule,scope:r.scope,role:r.role,...(r.source===project?{scene:r.scene,seconds:r.seconds}:{}),stance:avoid?'avoid':'use',strength:strengthWord(r.strength),
      ...(r.genres?.length?{genres:r.genres}:{}),seen:{projects,...(kept?{kept:Math.round(kept*10)/10}:{}),...(reversed?{reversed:Math.round(reversed*10)/10}:{})},
      from:[...new Set(live.map(s=>s.kind==='pair'?s.proof?'render_proof':'screening':s.kind))].slice(0,4),
      support:scenes.length?scenes:live.slice(-2).map(s=>({id:r.id,source:s.project}))};
  };
  async function read(id,q=db){
    const {rows}=await q.query(`SELECT revision,channel,paused,semantic,book,'[]'::jsonb AS lessons FROM pd_reviews WHERE ${where}`,[account,id]);
    const lessons=(await q.query(`SELECT to_jsonb(l)-'account_id'-'project_id' AS item,project_id FROM pd_lessons l WHERE account_id=$1 AND project_id IN ($2,'')
      ORDER BY valid_to IS NOT NULL,strength DESC,created_at DESC,id LIMIT 200`,[account,id])).rows.map(r=>({...r.item,...(r.project_id===''?{shared:true}:{})}));
    return {...rows[0]??{revision:0,channel:'',paused:false,semantic:false,book:null},lessons};
  }
  /** Takes one project's evidence out of items that other projects share. Nothing left: the item goes. */
  async function withdraw(q,id){
    const {rows}=await q.query("SELECT id,project_id,sources,stats,stance FROM pd_lessons WHERE account_id=$1 AND project_id<>$2 AND sources @> $3::jsonb",[account,id,JSON.stringify([{project:id}])]);
    for(const r of rows){
      const sources=r.sources.filter(s=>s.project!==id);
      if(sources.some(s=>s.kind!=='contradicted'))await q.query('UPDATE pd_lessons SET sources=$3,strength=$4,embeddable=false WHERE account_id=$1 AND id=$2',[account,r.id,JSON.stringify(sources),strengthOf({...r,sources}).strength]);
      else await q.query('DELETE FROM pd_lessons WHERE account_id=$1 AND id=$2',[account,r.id]);
    }
  }
  async function formOnce(id){
    return db.tx(async q=>{await hold(q);return form(q,account,id,{proved:provenBy(account,id)})});
  }
  return {read,
    /** The project is gone. What reaches other projects stays with the account unless `forget`. */
    clear:(id,{forget=false}={})=>db.tx(async q=>{
      await hold(q);
      if(forget)await withdraw(q,id);
      else{
        await q.query("INSERT INTO pd_reviews(account_id,project_id) VALUES($1,'') ON CONFLICT DO NOTHING",[account]);
        await q.query(`UPDATE pd_lessons l SET project_id='',embeddable=(SELECT semantic FROM pd_reviews s WHERE s.account_id=$1 AND s.project_id=$2)
          WHERE ${where} AND scope IN ('creator','channel') AND state<>'superseded'`,[account,id]);
      }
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
      }else if(a.type==='semantic'){
        check(typeof a.enabled==='boolean');
        await q.query('UPDATE pd_reviews SET semantic=$3 WHERE '+where,[...key,a.enabled]);
        if(!a.enabled){
          await q.query('DELETE FROM pd_vectors WHERE '+where,key);
          await q.query(`WITH off AS (UPDATE pd_lessons SET embeddable=false WHERE account_id=$1 AND project_id='' AND embeddable AND sources @> $2::jsonb RETURNING id)
            DELETE FROM pd_vectors WHERE account_id=$1 AND id IN (SELECT id FROM off)`,[account,JSON.stringify([{project:id}])]);
        }
      }else if(a.type==='forget'){
        await withdraw(q,id);
        await q.query('DELETE FROM pd_lessons WHERE '+where,key);
        await q.query('DELETE FROM pd_traces WHERE '+where,key);
        await q.query('DELETE FROM pd_episodes WHERE '+where,key);
        await q.query("UPDATE pd_reviews SET book=NULL,semantic=false,paused=true,channel='',genres='{}',traits='{}',digested='{}',forgotten_at=now() WHERE "+where,key);
      }else{
        check(typeof a.id==='string'&&uuid.test(a.id));
        const lesson=(await q.query("SELECT * FROM pd_lessons WHERE account_id=$1 AND project_id IN ($2,'') AND id=$3",[...key,a.id])).rows[0];
        check(lesson);
        const at=[account,lesson.project_id,a.id],mine='account_id=$1 AND project_id=$2 AND id=$3';
        if(a.type==='remove'){
          // Kept as a refusal, so the same idea does not form again. Forgetting the project erases it.
          await q.query('DELETE FROM pd_vectors WHERE '+mine,at);
          await q.query("UPDATE pd_lessons SET state='rejected',valid_to=now(),invalid_reason='removed',skill=NULL WHERE "+mine,at);
        }else{
          check(a.type==='approve'&&!lesson.valid_to&&string(a.rule)&&a.rule.length<=800&&['project','channel','creator'].includes(a.scope));
          const channel=a.scope==='channel'?row.channel:'';
          check(a.scope!=='channel'||channel);
          // A correction is a new version. The creator's own wording is the strongest evidence there is.
          await q.query('DELETE FROM pd_vectors WHERE '+mine,at);
          const {rows:[next]}=await q.query(`INSERT INTO pd_lessons(account_id,project_id,rule,scope,channel,evidence,replaces,state,origin,stance,stats,sources,embeddable)
            VALUES($1,$2,$3,$4,$5,$6,$7,'approved',$8,$9,$10,$11,$12) RETURNING id`,[account,a.scope==='project'?id:lesson.project_id,a.rule.trim(),a.scope,channel,lesson.evidence,a.id,lesson.origin,
            lesson.stance==='avoid'||lesson.turned?'avoid':'use',lesson.turned?{}:lesson.stats,JSON.stringify([...lesson.sources.filter(s=>s.kind!=='taught'&&s.kind!=='contradicted'),{key:'taught:'+a.id,kind:'taught',project:id,at:new Date().toISOString()}]),lesson.embeddable]);
          const tagged=/\[genre:/i.test(a.rule);
          await q.query('UPDATE pd_lessons SET confirmed_at=now(),strength=$3,genres=$4 WHERE account_id=$1 AND id=$2',[account,next.id,strengthOf({sources:[{kind:'taught',project:id}]}).strength,tagged?null:lesson.genres]);
          await q.query("UPDATE pd_lessons SET state='superseded',valid_to=now(),invalid_reason='corrected',superseded_by=$4,skill=NULL WHERE "+mine,[...at,next.id]);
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
     * standing: also offer up to two strong items for this kind of work that share no words with the query.
     */
    async recall(id,query,semantic=null,role=null,{genres,exclude=[],standing=false,limit=RECALL_LIMIT}={}){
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
      const {rows}=await db.query(`WITH c AS MATERIALIZED (SELECT l.id,l.project_id AS source,l.rule,l.scope,l.state,l.stance,l.turned,l.genres,l.strength,l.stats,l.sources,l.confirmed_at,l.created_at,
          evidence->>'role' AS role,evidence->>'scene' AS scene,evidence->'at' AS seconds,
          (SELECT max(w*greatest(word_similarity(t,l.rule),word_similarity(l.rule,t))) FROM unnest($3::text[],$4::real[]) AS p(t,w))::float8 AS lex,(${sim})::float8 AS sim
        FROM pd_lessons l JOIN pd_reviews s USING(account_id,project_id) ${join} WHERE ${visible} ${filter} ${skip})
        SELECT * FROM c ORDER BY greatest(lex,sim) DESC,strength DESC,id LIMIT 200`,args);
      const job=genres?(await db.query('SELECT genres FROM pd_reviews WHERE '+where,[account,id])).rows[0]?.genres??[]:[];
      const now=Date.now(),pool=rows.filter(r=>(!genres||inGenre(r,[...genres,...job]))&&(r.strength>=FADED||r.state==='approved'))
        .map(r=>({...r,score:(Math.max(r.lex,0)+(r.sim>=.55?.3+r.sim-.55:0))*(.6+.8*r.strength)*ageFactor(r.confirmed_at??r.created_at,r.state==='approved',now)*(r.source===id?1.1:1)}));
      const out=[];
      const take=r=>{
        const twin=out.find(o=>o.role===r.role&&(o.stance==='avoid'||o.turned)===(r.stance==='avoid'||r.turned)&&sameAdvice(o.rule,r.rule));
        if(twin)twin.sources=[...twin.sources,...r.sources.filter(s=>!twin.sources.some(t=>t.key===s.key))];
        else if(out.length<limit)out.push(r);
      };
      for(const r of pool.filter(r=>r.lex>.08||r.sim>=.55).sort((a,b)=>b.score-a.score||b.strength-a.strength||(a.id<b.id?-1:1)))take(r);
      if(standing){
        const rest=pool.filter(r=>r.strength>=.5&&!r.turned&&!out.includes(r)&&!out.some(o=>sameAdvice(o.rule,r.rule))&&(r.state==='approved'||r.source===''||r.genres?.length)).sort((a,b)=>b.strength-a.strength||(a.id<b.id?-1:1));
        for(const r of rest.slice(0,Math.max(0,Math.min(2,limit-out.length))))take(r);
      }
      return out.map(view(id));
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
        ORDER BY (x.project_id=$2 OR y.project_id=$2) DESC,p.likeness DESC,p.a,p.b LIMIT 1 FOR UPDATE OF p SKIP LOCKED`,[account,id]);
      if(!p)return null;
      await q.query('UPDATE pd_pairs SET asked=asked+1,asked_at=now() WHERE account_id=$1 AND a=$2 AND b=$3',[account,p.a,p.b]);
      return {a:{id:p.a,rule:p.x},b:{id:p.b,rule:p.y}};
    }),
    /** What this project is known to be, for callers that must filter before they search. */
    genres:async id=>(await db.query('SELECT genres FROM pd_reviews WHERE '+where,[account,id])).rows[0]?.genres??[],
    /**
     * Writes one line of the work ledger. Ids that this account cannot see are dropped. An edit without
     * its own reason, role or memory carries those of the last brief the same client asked for.
     */
    trace:(id,t)=>db.tx(async q=>{
      await hold(q);
      const edit=Number.isSafeInteger(t.revisionAfter),client=line(t.client,80);
      const notes=readNotes(t.notes);
      const {rows:[last]}=await q.query("SELECT shown,used,request,role FROM pd_traces WHERE "+where+" AND client=$3 AND tool IN ('skills_resolve','project_read','timeline_read') AND at>now()-interval '6 hours' ORDER BY id DESC LIMIT 1",[account,id,client]);
      const carried=edit&&t.source!=='pd'&&last;
      const {rows:mine}=await q.query('SELECT l.id FROM pd_lessons l JOIN pd_reviews s USING(account_id,project_id) WHERE '+visible+' AND l.id=ANY($3::uuid[])',[account,id,uuids([...t.shown??[],...t.used??[],...notes.used])]);
      const seen=new Set(mine.map(r=>r.id)),shown=uuids(t.shown).filter(x=>seen.has(x)),used=uuids([...t.used??[],...notes.used]).filter(x=>seen.has(x));
      const {rows:[row]}=await q.query(`INSERT INTO pd_traces(account_id,project_id,source,client,model,tool,message_id,request,genres,shown,used,skills,left_out,revision_before,revision_after,operations,role,why,next,rejected,notes,digested)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22) RETURNING id`,[account,id,line(t.source,20),client,line(t.model??notes.model,60),line(t.tool,40),t.messageId??null,
        line(t.request||(carried?last.request:''),300),knownGenres(t.genres),shown.length||!carried?shown:last.shown,used,JSON.stringify(t.skills??[]),(t.leftOut??[]).slice(0,20),
        edit?t.revisionBefore??0:null,edit?t.revisionAfter:null,(t.operations??[]).slice(0,12).map(o=>line(o,40)),notes.role??t.role??(t.source==='pd'?undefined:last?.role)??'pd',
        line(notes.why??t.why,600),notes.next??'',JSON.stringify(notes.rejected),JSON.stringify({said:notes.said,pairs:notes.pairs.filter(p=>uuid.test(p.a)&&uuid.test(p.b))}),!notes.said.length&&!notes.pairs.length]);
      // Reading the same brief again within one sitting is one showing.
      if(shown.length&&!edit||t.source==='pd'&&shown.length)await q.query(`UPDATE pd_lessons SET stats=jsonb_set(stats,'{shown}',to_jsonb(coalesce((stats->>'shown')::numeric,0)+1)) WHERE account_id=$1 AND id=ANY($2::uuid[])
        AND NOT EXISTS (SELECT 1 FROM pd_traces t WHERE t.account_id=$1 AND t.project_id=$3 AND t.id<>$4 AND t.at>now()-interval '30 minutes' AND pd_lessons.id=ANY(t.shown))`,[account,shown,id,row.id]);
      if(used.length)await q.query("UPDATE pd_lessons SET stats=jsonb_set(stats,'{used}',to_jsonb(coalesce((stats->>'used')::numeric,0)+1)) WHERE account_id=$1 AND id=ANY($2::uuid[])",[account,used]);
      if(t.genres?.length)await q.query('INSERT INTO pd_reviews(account_id,project_id,genres) VALUES($1,$2,$3) ON CONFLICT(account_id,project_id) DO UPDATE SET genres=excluded.genres',[account,id,knownGenres(t.genres)]);
      return Number(row.id);
    }),
    /** Ledger lines, newest first, for role records and to follow an edit back to the memory behind it. */
    async ledger(id,{role,ids,limit=60}={}){
      const {rows}=await db.query(`SELECT id::int,at,source,client,model,tool,message_id::int,request,genres,shown,used,skills,left_out,revision_before,revision_after,operations,role,why,next,rejected,parts,outcome,notes
        FROM pd_traces WHERE ${where} AND ($3::text IS NULL OR role=$3) AND ($4::bigint[] IS NULL OR id=ANY($4)) ORDER BY id DESC LIMIT $5`,[account,id,role??null,ids??null,Math.min(200,limit)]);
      return rows.map(r=>({...r,at:r.at.toISOString()}));
    },
    /** Turns finished work into memory. Safe to call after anything; nobody waits for it and no model is called. */
    consolidate(id){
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
