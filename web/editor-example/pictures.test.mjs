import {cp,mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {afterAll,beforeAll,expect,it} from 'vitest';
import {PICTURES,fingerprint,record} from './capture.mjs';
import {googleEntry} from '../google-entry.mjs';
import {loginSite} from '../login-site.mjs';
import {buildPage,outdated} from './pictures.mjs';

let dir;
beforeAll(async()=>{dir=await mkdtemp(path.join(tmpdir(),'pictures-test-'))});
afterAll(()=>rm(dir,{recursive:true,force:true}));
/** The page as it would be built after `edit` changed the source file ending in `name`. */
const page=async(folder,name='',edit=s=>s)=>{
  let hit=!name;
  await buildPage(path.join(dir,folder),[{name:'edit',enforce:'pre',transform(code,id){if(name&&id.split('?')[0].endsWith(name)){hit=true;return edit(code)}}}]);
  expect(hit,name).toBe(true);
  return path.join(dir,folder);
};

it('only what the page shows makes the pictures out of date',async()=>{
  const [now,comment,label,style]=await Promise.all([
    page('now'),
    page('comment','/src/PdChat.tsx',s=>'// a note\n'+s),
    page('label','/src/ManualEditor.tsx',s=>s+'\ndocument.title="changed";'),
    page('style','/src/editor.css',s=>s+'\n.manual{outline:1px solid red}'),
  ].map(async p=>fingerprint(await p)));
  expect(comment).toBe(now);
  expect(label).not.toBe(now);
  expect(style).not.toBe(now);
// Four full page builds: about 25 s alone, several times that on a busy machine.
},300000);

it('pictures count as current only with the record of this page and their own bytes',async()=>{
  const folder=path.join(dir,'small'),root=path.join(dir,'root');
  await mkdir(folder);await writeFile(path.join(folder,'index.html'),'one');
  await mkdir(path.join(root,'public/site'),{recursive:true});await mkdir(path.join(root,'editor-example'));
  const shots=new Map(PICTURES.map(name=>[name,Buffer.from('picture '+name)]));
  for(const [name,bytes] of shots)await writeFile(path.join(root,'public/site',name),bytes);
  expect(await outdated(folder,root)).toContain('no record');
  await writeFile(path.join(root,'editor-example/pictures.json'),await record(folder,shots));
  expect(await outdated(folder,root)).toBe('');
  await writeFile(path.join(root,'public/site/og.png'),'another');
  expect(await outdated(folder,root)).toContain('og.png');
  await writeFile(path.join(root,'public/site/og.png'),shots.get('og.png'));
  const changed=path.join(dir,'changed');
  await cp(folder,changed,{recursive:true});await writeFile(path.join(changed,'index.html'),'two');
  expect(await outdated(changed,root)).toContain('editor has changed');
  await rm(path.join(root,'public/site',PICTURES[0]));
  expect(await outdated(folder,root)).toContain(PICTURES[0]);
});

it('the share image has the headline of the Korean home',async()=>{
  const entry=googleEntry(loginSite({port:4174}),{NEKO_LOGIN_MASTER:'a'.repeat(64)},undefined,{dev:true});
  const home=await new Promise(resolve=>entry.handle({req:{method:'GET',headers:{}},res:{setHeader(){}},url:new URL('http://localhost:4174/'),send:(_,html)=>resolve(html)}));
  const headline=html=>html.match(/<h1[^>]*>(.*?)<\/h1>/)[1];
  expect(headline(await readFile(new URL('./share.html',import.meta.url),'utf8'))).toBe(headline(home));
});
