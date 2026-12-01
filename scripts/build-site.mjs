import { cp, mkdir, readFile, readdir, rename, rm, stat } from 'node:fs/promises';
import { resolve, relative, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
const root=resolve(import.meta.dirname,'..');
const staging=resolve(root,'.mutalaah-site-build');
const destination=resolve(root,'site-dist');
const reader=resolve(staging,'app');
const env={...process.env,VITE_MUTALAAH_PUBLIC_WEB:'1'};
// Cloud mode is optional. It uses Supabase Auth (email OTP) and an explicitly
// configured HTTPS API. Only the public Supabase publishable key belongs here.
const cloudNames=['VITE_API_BASE_URL','VITE_SUPABASE_URL','VITE_SUPABASE_PUBLISHABLE_KEY'];
const configured=cloudNames.filter(k=>Boolean(env[k]));
if(configured.length && configured.length!==cloudNames.length) throw Error('Cloud mode needs all three public build variables: VITE_API_BASE_URL, VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY. Set all three, or remove all three for a static-only release.');
if(configured.length){
  for(const k of cloudNames.slice(0,2)){
    const u=new URL(env[k]);if(u.protocol!=='https:'||u.pathname!=='/'||u.username||u.password||u.search||u.hash)throw Error(`${k} must be an HTTPS origin.`);
  }
  if(!new URL(env.VITE_SUPABASE_URL).hostname.endsWith('.supabase.co')||!env.VITE_SUPABASE_PUBLISHABLE_KEY.startsWith('sb_publishable_'))throw Error('Use the Supabase project URL and its sb_publishable_ key only. Never use a secret or service_role key in a VITE_ variable.');
}
if(env.VITE_MUTALAAH_BOOK_ASSET_BASE_URL){
  const u=new URL(env.VITE_MUTALAAH_BOOK_ASSET_BASE_URL);
  if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash)throw Error('Book asset base must be a public HTTPS URL.');
}
// Prevent an accidental VITE_ secret from entering the shipped JavaScript.
for(const key of Object.keys(env))if(key.startsWith('VITE_')&&/(SECRET|TOKEN|API_KEY|SERVICE_ROLE|PASSWORD|PRIVATE)/i.test(key)&&key!=='VITE_SUPABASE_PUBLISHABLE_KEY')throw Error(`Unsafe client environment variable: ${key}`);
function run(path,args=[]){const r=spawnSync(process.execPath,[resolve(root,path),...args],{cwd:root,env,stdio:'inherit'});if(r.error)throw r.error;if(r.status!==0)throw Error(`${path} failed (${r.status})`);}
async function files(dir){let out=[];for(const item of await readdir(dir,{withFileTypes:true})){const path=resolve(dir,item.name);if(item.isDirectory())out.push(...await files(path));else if(item.isFile())out.push(path);else throw Error(`Unexpected non-file asset: ${path}`);}return out;}
await rm(staging,{recursive:true,force:true});
await mkdir(staging,{recursive:true});
try {
  await cp(resolve(root,'site'),staging,{recursive:true});
  run('scripts/prepare-web.mjs');
  run('node_modules/vite/bin/vite.js',['build','--outDir',reader]);
  run('scripts/finalize-web.mjs',[reader]);
  // Publisher must upload the corresponding packs to the configured object store first.
  if(env.VITE_MUTALAAH_BOOK_ASSET_BASE_URL)await rm(resolve(reader,'library/packs'),{recursive:true,force:true});
  for(const name of ['index.html','downloads/index.html','privacy/index.html','app/index.html','app/precache-manifest.js','app/library/catalogue.json','app/study-transfer.html'])await stat(resolve(staging,name));
  const html=await readFile(resolve(reader,'index.html'),'utf8');
  if(!html.includes('./assets/'))throw Error('Reader build did not emit relative asset paths.');
  const all=await files(staging);
  if(all.length>20000)throw Error('Static website exceeds the Cloudflare Pages free-tier file-count limit.');
  for(const path of all){
    const name=relative(staging,path).split(sep).join('/');
    if(/(?:^|\/)(?:\.env(?:\.|$)|backend\/|tools\/|captionreader_data\/)|\.(?:sqlite3(?:-wal|-shm)?|pem|key|pfx|p12)$/i.test(name))throw Error(`Refusing to publish private/backend asset: ${name}`);
    if((await stat(path)).size>25*1024*1024)throw Error(`Cloudflare Pages asset over 25 MiB: ${name}. Keep larger book packs/installers in object storage; do not publish them in this build.`);
  }
  await rm(destination,{recursive:true,force:true});
  await rename(staging,destination);
  console.log(`Website assembled: ${all.length} static files in site-dist/. Reader is at /app/. No Python server is included.`);
} catch(error){await rm(staging,{recursive:true,force:true});throw error;}
