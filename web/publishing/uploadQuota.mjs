// Counts videos.insert attempts in this Studio deployment, not the provider's live quota.
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,lstatSync,openSync,closeSync,constants} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {PublishError} from './shared.mjs';

const pacific=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'});
const dayAt=ms=>pacific.format(ms);
const limit=(value,fallback)=>/^(?:0|[1-9]\d{0,6})$/.test(value??'')?Number(value):fallback;

export function persistentQuota(env=process.env){
 const root=env.NEKO_ACCOUNT_HOME||join(homedir(),'.neko-studio');
 return uploadQuota({file:join(root,'youtube-uploads.sqlite3'),env});
}

export function uploadQuota({file=':memory:',env={},now=Date.now}={}){
 const max=limit(env.NEKO_YOUTUBE_DAILY_LIMIT,100);
 const perAccount=Math.min(max,limit(env.NEKO_YOUTUBE_ACCOUNT_LIMIT,10));
 let db;
 function open(){
   if(db)return db;
   if(file!==':memory:'){
     const dir=join(file,'..');
     mkdirSync(dir,{recursive:true,mode:0o700});
     if(!lstatSync(dir).isDirectory())throw Error();
     const fd=openSync(file,constants.O_CREAT|constants.O_RDWR|constants.O_NOFOLLOW,0o600);
     closeSync(fd);
     const stat=lstatSync(file);
     if(!stat.isFile()||stat.nlink!==1)throw Error();
   }
   const conn=new DatabaseSync(file);
   try{
    conn.exec('PRAGMA busy_timeout=2500; CREATE TABLE IF NOT EXISTS attempts(day TEXT NOT NULL, actor TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(day,actor))');
    db=conn;return db;
   }catch(err){conn.close();throw err}
 }
 function counts(conn,day,actor){
   const {used,mine}=conn.prepare('SELECT COALESCE(SUM(n),0) used, COALESCE(SUM(CASE WHEN actor=? THEN n ELSE 0 END),0) mine FROM attempts WHERE day=?').get(actor,day);
   const personal=actor===':local'?max:perAccount;
   return {day,limit:max,used,personal,mine,remaining:Math.max(0,Math.min(max-used,personal-mine))};
 }
 function status(actor){
   try{return counts(open(),dayAt(now()),actor)}
   catch{return {unavailable:true,remaining:0}}
 }
 function reserve(actor){
   let conn;
   try{
     conn=open();
     conn.exec('BEGIN IMMEDIATE');
     const stamp=now(),day=dayAt(stamp);
     const q=counts(conn,day,actor);
     if(!q.remaining)throw new PublishError(429,'uploadQuota','Studio upload limit reached.');
     conn.prepare('INSERT INTO attempts(day,actor,n) VALUES(?,?,1) ON CONFLICT(day,actor) DO UPDATE SET n=n+1').run(day,actor);
     conn.prepare('DELETE FROM attempts WHERE day < ?').run(dayAt(stamp-7*86400000));
     conn.exec('COMMIT');
   }catch(err){
     if(conn?.isTransaction)conn.exec('ROLLBACK');
     if(err instanceof PublishError)throw err;
     throw new PublishError(503,'quotaUnavailable','Cannot verify upload allowance.');
   }
 }
 return {status,reserve,close(){db?.close();db=undefined}};
}
