// Keeps the pictures of the editor on the signed-out home, and the share image, in step with the editor itself.
//   npm run editor-example                          takes all pictures again and records what they show
//   npm run editor-example -- look <dir> [part]     a look first: writes there, only names containing that part
//   npm run editor-example -- check                 exit 1 if the editor has changed since the pictures were taken
// `npm run build` only warns, so local work never needs a browser. `npm run build:release` fails instead.
// The Dockerfile uses `stage`: the page to photograph, or nothing when the committed pictures are current.
// Checking builds the example page (a few seconds, no browser). Comments, tests and code the page does not use change nothing.
import {copyFile,cp,mkdir,mkdtemp,readFile,readdir,rename,rm,writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build,mergeConfig} from 'vite';
import config from '../vite.config.ts';
import {PICTURES,capture,fingerprint,record,sha256} from './capture.mjs';

const here=path.dirname(fileURLToPath(import.meta.url)),web=path.dirname(here);
const RECORD='editor-example/pictures.json';
export const COMMAND='npm run editor-example';

/** Builds everything capture.mjs needs into `folder`, scripts included. */
export async function buildPage(folder,plugins=[]){
  // Vite follows an inherited NODE_ENV over its mode; a development build has source lines in it.
  process.env.NODE_ENV='production';
  // Left to itself, Vite looks for PostCSS and workspace settings in the folders above this project. They are not ours to
  // read, and they would make the pictures depend on where the checkout is.
  await build(mergeConfig(config,{configFile:false,root:here,envDir:here,mode:'production',logLevel:'error',publicDir:false,
    css:{postcss:{}},server:{fs:{allow:[web]}},
    build:{outDir:folder,emptyOutDir:false,chunkSizeWarningLimit:1e5,reportCompressedSize:false},
    plugins:[{name:'example-project',enforce:'pre',resolveId(id,from){
      if(id==='./audioAnalysis'&&from?.endsWith('/src/TrackStack.tsx'))return path.join(here,'audioAnalysis.ts');
    }},...plugins]}));
  for(const name of ['capture.mjs','browser.mjs','share.html'])await copyFile(path.join(here,name),path.join(folder,name));
  for(const name of ['mark.svg','space-grotesk.woff2'])await copyFile(path.join(web,'public/site',name),path.join(folder,name));
  await cp(path.join(web,'public/fonts'),path.join(folder,'fonts'),{recursive:true});
}
/** '' when the pictures under `root` show this page and are the ones that were taken, otherwise the reason. */
export async function outdated(folder,root=web){
  const saved=await readFile(path.join(root,RECORD),'utf8').then(JSON.parse).catch(()=>null);
  if(!saved)return 'there is no record of what the pictures show';
  if(saved.page!==await fingerprint(folder))return 'the editor has changed since the pictures were taken';
  for(const name of PICTURES){
    const bytes=await readFile(path.join(root,'public/site',name)).catch(()=>null);
    if(!bytes||sha256(bytes)!==saved.files[name])return name+' is not the picture that was taken';
  }
  return '';
}
async function withPage(use){
  const folder=await mkdtemp(path.join(tmpdir(),'editor-page-'));
  try{await buildPage(folder);return await use(folder)}finally{await rm(folder,{recursive:true,force:true})}
}

async function main([command='take',target,only]){
  if(command==='take')return withPage(async folder=>{
    const shots=await capture(folder),site=path.join(web,'public/site');
    // Nothing is replaced until every picture has succeeded, and the record comes last.
    for(const [name,bytes] of shots){await writeFile(path.join(site,name+'.new'),bytes);await rename(path.join(site,name+'.new'),path.join(site,name))}
    await writeFile(path.join(web,RECORD),await record(folder,shots));
  });
  if(command==='look'&&target)return withPage(async folder=>{
    const shots=await capture(folder,only);
    await mkdir(target,{recursive:true});
    for(const [name,bytes] of shots)await writeFile(path.join(target,name),bytes);
  });
  if(command==='check'||command==='warn')return withPage(async folder=>{
    const reason=await outdated(folder);
    if(!reason)return console.log('Editor pictures are current.');
    const text=`Editor pictures are out of date: ${reason}. Run \`${COMMAND}\` in web/ and commit the result. A Docker build takes new ones itself.`;
    console.log(process.env.GITHUB_ACTIONS?'::warning::'+text:text);
    if(command==='check')process.exitCode=1;
  });
  if(command==='stage'&&target){
    if(existsSync(target)&&(await readdir(target)).length)throw Error(target+' is not empty');
    return withPage(async folder=>{
      const reason=await outdated(folder);
      await mkdir(target,{recursive:true});
      console.log(reason?`Taking new editor pictures: ${reason}.`:'Editor pictures are current.');
      if(reason)await cp(folder,target,{recursive:true});
    });
  }
  throw Error('Usage: '+COMMAND+' [-- check | look <dir> [part-of-name]]');
}
if(import.meta.url===pathToFileURL(process.argv[1]??'').href)await main(process.argv.slice(2));
