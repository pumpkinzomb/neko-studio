import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,lstatSync,openSync,closeSync,constants} from 'node:fs';
import path from 'node:path';

// Standard short text requests only. USD per million tokens, not customer prices.
// https://developers.openai.com/api/docs/pricing/ — 2026-12-19
const rates=new Map([['gpt-6.3-astra',[8,.4,40]],['gpt-6.2-sol',[2,.1,10]],
  ['gpt-6.1-terra',[1,.05,5]],['gpt-6-luna',[.1,.01,.5]]]);
const count=n=>Number.isSafeInteger(n)&&n>=0&&n<=10000000?n:null;
export function measure(endpoint,payload){
  const u=payload?.usage;
  const input=count(u?.prompt_tokens??u?.input_tokens);
  const output=count(u?.completion_tokens??u?.output_tokens);
  const cached=count(u?.prompt_tokens_details?.cached_tokens??u?.input_tokens_details?.cached_tokens??0);
  const origin=new URL(endpoint.baseUrl).origin;
  const model=String(payload?.model||endpoint.model);
  const provider=origin==='https://openrouter.ai'?'openrouter':origin==='https://api.openai.com'?'openai':'other';
  const row={provider,model:/^[a-zA-Z0-9._:/-]{1,120}$/.test(model)?model:'other',input,output,cached:input!==null&&cached<=input?cached:null,usd:null,basis:'unknown'};
  if(provider==='openrouter'&&Number.isFinite(u?.cost)&&u.cost>=0&&u.cost<100000)
    return {...row,usd:u.cost,basis:'reported'};
  const rate=rates.get(model);
  if(provider==='openai'&&rate&&input!==null&&input<=32000&&output!==null&&cached!==null&&cached<=input&&
     !u.cache_creation_input_tokens&&!u.prompt_tokens_details?.cache_write_tokens&&
     [undefined,'default','standard'].includes(payload.service_tier)){
    const [i,c,o]=rate;
    return {...row,usd:((input-cached)*i+cached*c+output*o)/1e6,basis:'estimate'};
  }
  return row;
}
export const projectKey=id=>typeof id==='string'&&/^[A-Za-z0-9][A-Za-z0-9-]{0,95}$/.test(id)?id:'_scratch';
export function usageStore(root){
  let db;
  function open(){
    if(db)return db;
    const dir=path.join(root,'.vimax'), file=path.join(dir,'pd-usage.sqlite3');
    mkdirSync(dir,{recursive:true,mode:0o700});
    if(!lstatSync(dir).isDirectory())throw Error('Invalid usage directory');
    closeSync(openSync(file,constants.O_CREAT|constants.O_WRONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK,0o600));
    const stat=lstatSync(file);
    if(!stat.isFile()||stat.nlink!==1)throw Error('Invalid usage file');
    const conn=new DatabaseSync(file);
    try{
      conn.exec(`CREATE TABLE IF NOT EXISTS calls (
        ts INTEGER, project TEXT, kind TEXT, provider TEXT, model TEXT,
        input INTEGER, output INTEGER, cached INTEGER, usd REAL, basis TEXT, outcome TEXT)`);
      conn.exec('CREATE INDEX IF NOT EXISTS by_project ON calls(project,ts)');
      db=conn;return db;
    }catch(e){conn.close();throw e}
  }
  return {
    record(project,kind,endpoint,payload,outcome){
      const m=measure(endpoint,payload);
      open().prepare('INSERT INTO calls VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(
        Date.now(),projectKey(project),kind,m.provider,m.model,m.input,m.output,m.cached,m.usd,m.basis,outcome);
    },
    summary(project){
      return open().prepare(`SELECT kind,provider,model,basis,COUNT(*) calls,
        SUM(input) input,SUM(output) output,SUM(cached) cached,SUM(usd) usd,
        SUM(input IS NULL OR output IS NULL) incomplete,SUM(outcome!='ok') failed
        FROM calls WHERE project=? GROUP BY kind,provider,model,basis ORDER BY MAX(ts) DESC`).all(projectKey(project));
    },
    close(){db?.close();db=undefined}
  };
}
