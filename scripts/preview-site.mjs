import { createServer } from 'node:http';
import { createReadStream, existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
const root=resolve(import.meta.dirname,'..');
const arg=process.argv[2]||'site-dist';if(!['site','site-dist'].includes(arg))throw Error('Choose site or site-dist.');
const dir=resolve(root,arg);
if(!existsSync(resolve(dir,'index.html')))throw Error('Build first with npm run site:build.');
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.svg':'image/svg+xml','.json':'application/json','.webmanifest':'application/manifest+json','.wasm':'application/wasm','.woff2':'font/woff2','.woff':'font/woff','.ttf':'font/ttf','.jpg':'image/jpeg','.png':'image/png','.webp':'image/webp','.pdf':'application/pdf','.mutalaah':'application/octet-stream'};
const port=Number(process.env.PORT||4173);
createServer(async(req,res)=>{
  if(!['GET','HEAD'].includes(req.method)){res.writeHead(405).end();return;}
  try{
    const u=new URL(req.url,'http://localhost');const pathname=decodeURIComponent(u.pathname);if(pathname.includes('\\')||pathname.includes('\0'))throw Error('Invalid path');
    let file=resolve(dir,'.'+pathname);if(file!==dir&&!file.startsWith(dir+sep))throw Error('Invalid path');
    let info=await stat(file).catch(()=>null);
    if(info?.isDirectory()) {if(!u.pathname.endsWith('/')){res.writeHead(308,{Location:u.pathname+'/'+u.search}).end();return;}file=resolve(file,'index.html');info=await stat(file).catch(()=>null);}
    if(!info?.isFile()){res.writeHead(404,{'Content-Type':'text/html; charset=utf-8'}).end(arg==='site'&&pathname.startsWith('/app')?'<h1>Reader not built yet</h1><p>Run npm install, npm run site:build, then npm run site:preview.</p><a href="/">Back</a>':'<h1>Page not found</h1><a href="/">Back</a>');return;}
    res.writeHead(200,{'Content-Type':types[extname(file)]||'application/octet-stream','Content-Length':info.size,'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});if(req.method==='HEAD')res.end();else createReadStream(file).pipe(res);
  }catch{res.writeHead(400).end('Invalid request');}
}).listen(port,'127.0.0.1',()=>console.log(`${arg==='site'?'Marketing design preview (reader not built)':'Website and reader preview'}: http://127.0.0.1:${port}/`));
