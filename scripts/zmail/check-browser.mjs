/** Real packaged Worker/WASM/WebGPU execution using pinned local model files. Requires installed Chrome. */
import {chromium} from 'playwright-core';
import {createServer} from 'node:http';
import {readFile,stat,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {join,extname,resolve} from 'node:path';
import assert from 'node:assert/strict';
const root=resolve(process.argv[2] || fileURLToPath(new URL('../..', import.meta.url))),dist=join(root,'dist/dev'),models=resolve(root,'../zmail-models');
const server=createServer(async(req,res)=>{
 try{
  const path=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
  if(path==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Local AI integration</title>');return;}
  const base=path.startsWith('/model-files/')?models:dist, file=resolve(base,'.'+path.replace('/model-files/','/'));
  if(!file.startsWith(base+'/')){res.writeHead(403).end();return;}
  const s=await stat(file); res.setHeader('Content-Length',s.size);res.setHeader('Content-Type',({'.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.wasm':'application/wasm'})[extname(file)]||'application/octet-stream'); createReadStream(file).pipe(res);
 }catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser; const profile=await mkdtemp(join(tmpdir(),'zelf-ai-browser-'));
const manifest=JSON.parse(await readFile(join(root,'src/assets/zmail-models.json'),'utf8'));
for(const model of manifest.models.filter(m=>['search','compose'].includes(m.id)))for(const file of model.files){const hash=createHash('sha256');for await(const chunk of createReadStream(join(models,model.id,file.path)))hash.update(chunk);assert.equal(hash.digest('hex'),file.sha256,'Archived model integrity');}
try{
 browser=await chromium.launchPersistentContext(profile,{channel:'chrome',headless:true,args:['--enable-unsafe-webgpu']});
 const page=await browser.newPage();page.on('pageerror',e=>console.log('PAGE ERROR',e.message));page.on('console',m=>{if(m.type()==='error')console.log('CONSOLE ERROR',m.text().slice(0,600));});
 const outside=[];page.on('request',r=>{if(!r.url().startsWith('http://127.0.0.1:'))outside.push(r.url());});
 await page.goto(`http://127.0.0.1:${server.address().port}`);
 await page.evaluate(async(manifest)=>{
   const cache=await caches.open('zelf-zmail-models-v1');
   for(const model of manifest.models.filter(m=>['search','compose'].includes(m.id)))for(const file of model.files){
     const response=await fetch(`/model-files/${model.id}/${file.path}`);if(!response.ok)throw Error('Missing archive '+file.path);
     try { await cache.put(file.url,new Response(response.body,{headers:{'X-Zelf-SHA256':file.sha256}})); } catch(e) { throw Error(model.id+'/'+file.path+': '+e.message+' quota='+JSON.stringify(await navigator.storage.estimate())); }
   }
   window.worker=new Worker('/zmail-ai.js');let id=0;
   window.run=(action,data)=>new Promise((resolve,reject)=>{const requestId=++id;const timer=setTimeout(()=>reject(Error('Worker timeout')),180000);window.worker.onerror=e=>{clearTimeout(timer);reject(Error('Worker crashed '+e.message));};window.worker.onmessage=e=>{if(e.data.requestId===requestId&&e.data.progress===undefined){clearTimeout(timer);e.data.error?reject(Error(e.data.error)):resolve(e.data.result);}};window.worker.postMessage({requestId,action,...data});});
 },manifest);
 console.log('PASS verified model archive seeded into browser cache');
 const ranking=await page.evaluate(()=>window.run('search',{query:'factura de electricidad',texts:['Your electricity invoice is ready to pay.','Dinner and a movie with friends.']}));assert.equal(ranking[0].index,0);console.log('PASS browser Worker WASM multilingual search');
 const label=await page.evaluate(()=>window.run('label',{text:'The electricity bill is due tomorrow',examples:[{text:'Water bill payment reminder',label:'Invoices'},{text:'Dinner with friends on Friday',label:'Personal'}]}));assert.equal(label.label,'Invoices');console.log('PASS browser local label classification');
 console.log('WebGPU',await page.evaluate(()=>!!navigator.gpu));
 const compose=await page.evaluate(()=>window.run('compose',{prompt:'Write a short email in Spanish confirming a meeting tomorrow at 10 AM.'}));
 const message=compose?.[0]?.generated_text?.at(-1)?.content;assert.ok(message?.length>10,'Local model must generate a draft');assert.ok(!message.includes('<think>'),'Reasoning markup must not enter the draft');console.log('PASS browser WebGPU composition:',message.slice(0,160));
 assert.deepEqual(outside,[],'Inference must make no external requests');console.log('PASS no inference network traffic outside loopback');
}finally{await browser?.close();server.close();await rm(profile,{recursive:true,force:true});}
