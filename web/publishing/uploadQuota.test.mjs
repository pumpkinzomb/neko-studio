import {it,expect} from 'vitest';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {uploadQuota} from './uploadQuota.mjs';

it('shares the project cap across instances, keeps per-account counts across restart',()=>{
 const dir=mkdtempSync(join(tmpdir(),'studio-upload-'));
 const options={file:join(dir,'q.db'),env:{NEKO_YOUTUBE_DAILY_LIMIT:'3',NEKO_YOUTUBE_ACCOUNT_LIMIT:'2'}};
 const a=uploadQuota(options),b=uploadQuota(options);
 try{
   a.reserve('alice');b.reserve('alice');
   expect(()=>a.reserve('alice')).toThrow();
   expect(b.status('bob')).toMatchObject({used:2,mine:0,remaining:1});
   b.reserve('bob');a.close();b.close();
   expect(a.status('bob')).toMatchObject({used:3,mine:1,remaining:0});
   expect(()=>a.reserve(':local')).toThrow();
 }finally{a.close();b.close();rmSync(dir,{recursive:true,force:true})}
});
it.each(['2026-07-02T07:00:00Z','2026-12-02T08:00:00Z'])('resets at Pacific midnight %s',iso=>{
 let t=Date.parse(iso)-1;
 const q=uploadQuota({now:()=>t});
 try{q.reserve('a');expect(q.status('a').mine).toBe(1);t++;expect(q.status('a').used).toBe(0)}finally{q.close()}
});
it('handles disabled uploads and inaccessible stores without permitting a request',()=>{
 const q=uploadQuota({env:{NEKO_YOUTUBE_DAILY_LIMIT:'0'}});
 try{expect(()=>q.reserve('a')).toThrow();expect(q.status('a').remaining).toBe(0)}finally{q.close()}
 const bad=uploadQuota({file:join(tmpdir(),'bad\0name')});
 expect(bad.status('a')).toEqual({unavailable:true,remaining:0});
 expect(()=>bad.reserve('a')).toThrow(/allowance/);
});
