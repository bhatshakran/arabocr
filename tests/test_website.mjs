import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import vm from 'node:vm';
const root=new URL('../',import.meta.url);
const read=p=>readFile(new URL(p,root),'utf8');
const pages=['site/index.html','site/downloads/index.html','site/privacy/index.html'];
for(const path of pages)test(`Website links: ${path}`,async()=>{
  const html=await read(path);
  assert.ok(html.includes('Open web app'));
  assert.ok(!/\b(?:Gemini|Google Cloud|Google Vision)\b/.test(html));
  assert.ok(html.includes('class="brand"'));
  const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);assert.equal(ids.length,new Set(ids).size);
  const pageUrl=new URL(path,root);
  for(const m of html.matchAll(/(?:href|src)="([^"]+)"/g)){
    const link=m[1];if(link.startsWith('#')||link.startsWith('https:'))continue;
    const target=new URL(link,pageUrl);target.hash='';
    // Reader is intentionally emitted by the production build, not stored in site/.
    if(target.href.startsWith(new URL('site/app/',root).href)){assert.ok(['','study-transfer.html'].includes(target.href.slice(new URL('site/app/',root).href.length)));continue;}
    await stat(target.href.endsWith('/')?new URL('index.html',target):target);
  }
});
test('Native releases are not fabricated',async()=>{
  const manifest=JSON.parse(await read('site/downloads/releases.json'));
  assert.equal(manifest.schemaVersion,1);assert.deepEqual(manifest.releases,{});
  const html=await read('site/downloads/index.html');assert.equal([...html.matchAll(/class="button button-unavailable release-button" disabled/g)].length,4);
});
test('Public reader refuses local or shared backend requests but permits explicit external API links',async()=>{
  let text=await read('web/platform.js');
  text=text.replaceAll('import.meta.env?.VITE_MUTALAAH_PUBLIC_WEB','"1"').replaceAll('import.meta.env?.VITE_API_BASE_URL','""').replaceAll('import.meta.env?.VITE_SUPABASE_URL','""').replaceAll('import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY','""').replaceAll('export function','function').replaceAll('export async function','async function');
  const requests=[];const ctx=vm.createContext({window:{},fetch:(url)=>{requests.push(url);return Promise.resolve({ok:true});},localStorage:{getItem:()=>"http://localhost:9000"}});
  vm.runInContext(text,ctx);
  assert.equal(ctx.isPublicWeb(),true);assert.equal(ctx.shouldUseLocalPdfServer(),false);assert.equal(await ctx.backendConfigured(),false);
  await assert.rejects(ctx.apiFetch('/api/pdf/open'),/Shared cloud services/);
  await assert.rejects(ctx.apiFetch('/api/ocr/page-image'),/Shared cloud services/);
  await ctx.apiFetch('https://example.test/optional');assert.deepEqual(requests,['https://example.test/optional']);
});
test('Public build is separate from native build output and includes guard',async()=>{
  const pkg=JSON.parse(await read('package.json'));assert.equal(pkg.scripts['site:build'],'node scripts/build-site.mjs');assert.ok(!pkg.scripts.build.includes('site-dist'));
  const build=await read('scripts/build-site.mjs');assert.ok(build.includes("VITE_MUTALAAH_PUBLIC_WEB:'1'"));assert.ok(build.includes("resolve(staging,'app')"));assert.ok(build.includes('captionreader_data'));
  const config=JSON.parse(await read('vercel.json'));assert.equal(config.outputDirectory,'site-dist');assert.equal(config.buildCommand,'npm run site:build');
});
