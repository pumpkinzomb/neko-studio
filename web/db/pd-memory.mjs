import {isDeepStrictEqual as same} from 'node:util';

function check(ok,statusCode=400){
  if(!ok)throw Object.assign(Error('Invalid review or stale revision'),{statusCode});
}
const string=x=>typeof x==='string'&&x.trim().length>0;
const positive=x=>Number.isFinite(x)&&x>0;
const hash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const only=(o,keys)=>o&&typeof o==='object'&&Object.keys(o).every(k=>keys.split(' ').includes(k));

// Replay the append-only history. Evidence is derived here, never supplied as a rule by a model.
export function reflect(book,previous){
  check(only(book,'log phase version plan print')&&Array.isArray(book.log)&&book.log.length>0&&book.log.length<=500);
  check(Buffer.byteLength(JSON.stringify(book))<=800000,413);
  const start=previous?.log.length??0;
  check(same(book.log.slice(0,start),previous?.log??[]),409);
  let phase='draft',version=0,plan,print,passed;
  const pending=new Map(),edits=new Map(),out=[];
  for(const [i,x] of book.log.entries()){
    check(only(x,'date note version phase plan print findings')&&string(x.note)&&x.note.length<=4000&&string(x.date)&&Number.isFinite(Date.parse(x.date)));
    check([x.plan,x.print,x.findings].filter(v=>v!==undefined).length<=1);
    if(x.plan){
      plan=x.plan;
      check(x.phase==='review'&&only(plan,'title goal scenes')&&string(plan.title)&&string(plan.goal)&&Array.isArray(plan.scenes)&&plan.scenes.length>0&&plan.scenes.length<=200);
      check(plan.scenes.every(s=>only(s,'id intent seconds')&&string(s.id)&&string(s.intent)&&positive(s.seconds))&&new Set(plan.scenes.map(s=>s.id)).size===plan.scenes.length);
      version++; print=undefined; pending.clear();
    }else if(x.print){
      const p=x.print;
      check(['approved','screening','revise','verified','complete'].includes(phase)&&x.phase==='screening'&&only(p,'name hash seconds edit')&&hash(p.hash)&&hash(p.edit)&&string(p.name)&&positive(p.seconds));
      check((phase!=='revise'||p.hash!==print.hash)&&(!edits.has(p.hash)||edits.get(p.hash)===p.edit));
      edits.set(p.hash,p.edit); print=p;
    }else if(x.findings){
      const rows=x.findings;
      check(phase==='screening'&&print&&Array.isArray(rows)&&rows.length===plan.scenes.length);
      const ids=new Set(plan.scenes.map(s=>s.id));
      for(const f of rows){
        check(only(f,'id role at verdict note')&&ids.delete(f.id)&&string(f.note)&&['pass','revise','hold'].includes(f.verdict)&&Number.isFinite(f.at)&&f.at>=0&&f.at<print.seconds&&[undefined,'text','direction','cut','sound'].includes(f.role));
        if(f.verdict==='revise')pending.set(f.id,{i,hash:print.hash,f});
      }
      check(x.phase===(rows.every(f=>f.verdict==='pass')?'verified':rows.some(f=>f.verdict==='revise')?'revise':'screening'));
      passed=i;
    }else if(x.phase==='complete'){
      check(phase==='verified');
      for(const f of book.log[passed].findings){
        const old=pending.get(f.id);
        if(!old||old.hash===print.hash||i<start)continue;
        out.push({rule:old.f.note.slice(0,380)+' → '+f.note.slice(0,380),
          evidence:{version,scene:f.id,role:old.f.role??'direction',before:old.i,after:passed,oldAt:old.f.at,at:f.at,signoff:i}});
      }
      pending.clear();
    }else if(x.phase==='draft'){check(version>0);print=undefined;pending.clear()}
    else check(x.phase==='approved'&&phase==='review');
    check(x.version===version);
    phase=x.phase;
  }
  check(same(plan,book.plan)&&same(print,book.print)&&phase===book.phase&&version===book.version);
  return out;
}

export function createPdMemory(db,account){
  const where='account_id=$1 AND project_id=$2';
  const visible=`l.account_id=$1 AND state='approved' AND NOT s.paused
        AND NOT EXISTS (SELECT 1 FROM pd_reviews WHERE account_id=$1 AND project_id=$2 AND paused)
        AND ($4::text[] IS NULL OR (l.project_id=ANY($4) AND $2=ANY($4)))
        AND (l.project_id=$2 OR scope='creator' OR (scope='channel' AND l.channel<>'' AND l.channel=s.channel
          AND l.channel=(SELECT channel FROM pd_reviews WHERE account_id=$1 AND project_id=$2)))`;
  const opted='s.semantic AND EXISTS (SELECT 1 FROM pd_reviews WHERE account_id=$1 AND project_id=$2 AND semantic)';
  function vector(xs){
    check(Array.isArray(xs)&&xs.length>=8&&xs.length<=4096&&xs.every(Number.isFinite)&&Math.hypot(...xs)>0);
    return '['+xs.join(',')+']';
  }
    async function keyword(id,query,allowed=null){
      if(!string(query))return [];
      return (await db.query(`SELECT l.id,l.project_id AS source,l.rule,l.scope,evidence->>'role' AS role,
        evidence->>'scene' AS scene,evidence->'at' AS seconds
        FROM pd_lessons l JOIN pd_reviews s USING(account_id,project_id)
        WHERE ${visible}
        AND greatest(word_similarity($3,l.rule),word_similarity(l.rule,$3))>0.08
        ORDER BY greatest(word_similarity($3,l.rule),word_similarity(l.rule,$3)) DESC,(l.project_id=$2) DESC,created_at DESC LIMIT 4`,
        [account,id,query.slice(0,500),allowed])).rows;
    }
  async function read(id,q=db){
    const {rows}=await q.query(`SELECT revision,channel,paused,semantic,book,
      (SELECT coalesce(jsonb_agg(to_jsonb(l)-'account_id'-'project_id' ORDER BY created_at DESC,id),'[]')
       FROM pd_lessons l WHERE ${where}) lessons FROM pd_reviews WHERE ${where}`,[account,id]);
    return rows[0]??{revision:0,channel:'',paused:false,semantic:false,book:null,lessons:[]};
  }
  return {read,
    clear:id=>db.query('DELETE FROM pd_reviews WHERE '+where,[account,id]).then(()=>true),
    change:(id,a)=>db.tx(async q=>{
      const key=[account,id];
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
        const drafts=reflect(a.book,row.book);
        await q.query('UPDATE pd_reviews SET book=$3,revision=revision+1 WHERE '+where,[...key,a.book]);
        if(!drafts.length&&a.compact===true)return {ack:true,revision:row.revision+1};
        if(drafts.length)await q.query(`INSERT INTO pd_lessons(account_id,project_id,rule,evidence)
          SELECT $1,$2,rule,evidence FROM jsonb_to_recordset($3) AS d(rule text,evidence jsonb)`,[...key,JSON.stringify(drafts)]);
      }else if(a.type==='settings'){
        check(typeof a.channel==='string'&&a.channel.length<=80&&typeof a.paused==='boolean');
        await q.query('UPDATE pd_reviews SET channel=$3,paused=$4 WHERE '+where,[...key,a.channel.trim(),a.paused]);
      }else if(a.type==='semantic'){
        check(typeof a.enabled==='boolean');
        await q.query('UPDATE pd_reviews SET semantic=$3 WHERE '+where,[...key,a.enabled]);
        if(!a.enabled)await q.query('DELETE FROM pd_vectors WHERE '+where,key);
      }else if(a.type==='forget'){
        await q.query('DELETE FROM pd_lessons WHERE '+where,key);
        await q.query("UPDATE pd_reviews SET book=NULL,semantic=false,paused=true,channel='' WHERE "+where,key);
      }else{
        check(typeof a.id==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(a.id));
        const lesson=(await q.query('SELECT * FROM pd_lessons WHERE '+where+' AND id=$3',[...key,a.id])).rows[0];
        check(lesson);
        if(a.type==='remove'){
          await q.query('DELETE FROM pd_lessons WHERE '+where+' AND id=$3',[...key,a.id]);
        }else{
          check(a.type==='approve'&&lesson.state!=='superseded'&&string(a.rule)&&a.rule.length<=800&&['project','channel','creator'].includes(a.scope));
          const channel=a.scope==='channel'?row.channel:'';
          check(a.scope!=='channel'||channel);
          if(lesson.state==='approved'){
            await q.query('DELETE FROM pd_vectors WHERE '+where+' AND id=$3',[...key,a.id]);
            await q.query("UPDATE pd_lessons SET state='superseded' WHERE "+where+' AND id=$3',[...key,a.id]);
            await q.query(`INSERT INTO pd_lessons(account_id,project_id,rule,scope,channel,evidence,replaces,state)
              VALUES($1,$2,$3,$4,$5,$6,$7,'approved')`,[...key,a.rule.trim(),a.scope,channel,lesson.evidence,a.id]);
          }else await q.query("UPDATE pd_lessons SET rule=$4,scope=$5,channel=$6,state='approved' WHERE "+where+' AND id=$3',[...key,a.id,a.rule.trim(),a.scope,channel]);
        }
      }
      if(a.type!=='sync')await q.query('UPDATE pd_reviews SET revision=revision+1 WHERE '+where,key);
      return read(id,q);
    }),
    // Only the account worker can request embeddings. Re-check visibility on
    // every read, including after a provider call (rules may have changed).
    async pendingRules(id,model,allowed=null){
      check(string(model)&&model.length<=200);
      return (await db.query(`SELECT l.id,l.project_id AS source,
        CASE WHEN v.id IS NULL THEN l.rule END AS missing
        FROM pd_lessons l JOIN pd_reviews s USING(account_id,project_id)
        LEFT JOIN pd_vectors v ON v.account_id=l.account_id AND v.project_id=l.project_id AND v.id=l.id AND v.model=$3
        WHERE ${visible} AND ${opted}
        ORDER BY (v.id IS NULL) DESC,l.created_at DESC LIMIT 12`,[account,id,model,allowed])).rows;
    },
    async indexRules(id,model,items,allowed=null){
      check(string(model)&&model.length<=200&&Array.isArray(items)&&items.length<=12);
      const values=items.map(x=>({id:x.id,source:x.source,vec:vector(x.embedding)}));
      await db.query(`INSERT INTO pd_vectors(account_id,project_id,id,model,embedding)
        SELECT l.account_id,l.project_id,l.id,$3,x.vec::vector
        FROM pd_lessons l JOIN pd_reviews s USING(account_id,project_id)
        JOIN jsonb_to_recordset($5) AS x(id uuid,source text,vec text) ON x.id=l.id AND x.source=l.project_id
        WHERE ${visible} AND ${opted}
        ON CONFLICT(account_id,project_id,id) DO UPDATE SET model=excluded.model,embedding=excluded.embedding`,
        [account,id,model,allowed,JSON.stringify(values)]);
    },
    async recall(id,query,allowed=null,semantic=null){
      if(!string(query))return [];
      if(!semantic)return keyword(id,query,allowed);
      const args=[account,id,query.slice(0,500),allowed];
      args.push(semantic.model,vector(semantic.embedding));
      const lexical='greatest(word_similarity($3,l.rule),word_similarity(l.rule,$3))';
      const join=`LEFT JOIN pd_vectors v ON v.account_id=l.account_id AND v.project_id=l.project_id
        AND v.id=l.id AND v.model=$5`;
      const score=`CASE WHEN ${opted} AND vector_dims(v.embedding)=vector_dims($6::vector)
        THEN 1-(v.embedding <=> $6::vector) ELSE 0 END`;
      return (await db.query(`WITH ranked AS MATERIALIZED (
        SELECT l.id,l.project_id AS source,l.rule,l.scope,evidence->>'role' AS role,
          evidence->>'scene' AS scene,evidence->'at' AS seconds,l.created_at,
          ${lexical} AS lex,${score} AS sim
        FROM pd_lessons l JOIN pd_reviews s USING(account_id,project_id) ${join}
        WHERE ${visible}
      ) SELECT id,source,rule,scope,role,scene,seconds FROM ranked
        WHERE lex>0.08 OR sim>=0.55
        ORDER BY greatest(lex,CASE WHEN sim>=0.55 THEN sim ELSE 0 END) DESC,
          lex DESC,(source=$2) DESC,created_at DESC LIMIT 4`,args)).rows;
    }
  };
}
