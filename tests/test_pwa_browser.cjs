// Requires Playwright and Chromium. Uses a real HTTP server under the Pages subpath.
const {chromium}=require('playwright');const fs=require('node:fs');const path=require('node:path');const http=require('node:http');const assert=require('node:assert/strict');
(async()=>{
 const root=path.resolve(__dirname,'..');const prefix='/boogeygame-live/';
 const types={'.webmanifest':'application/manifest+json','.html':'text/html','.js':'application/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2'};
 const server=http.createServer((req,res)=>{const url=new URL(req.url,'http://localhost');if(!url.pathname.startsWith(prefix)){res.writeHead(404);res.end();return;}
 const relative=url.pathname.slice(prefix.length)||'index.html';const file=path.resolve(root,relative);
 if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end();return;}
 res.setHeader('Content-Type',types[path.extname(file)]||'application/octet-stream');res.end(fs.readFileSync(file));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;
 const profile=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'boogey-pwa-'));
 const browser=await chromium.launchPersistentContext(profile,{executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 try {
 const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(String(e)));let feeds=0;
 const png=fs.readFileSync(path.join(root,JSON.parse(fs.readFileSync(path.join(root,'manifest.webmanifest'),'utf8')).icons[0].src));
 await page.route('**/api/news',route=>{feeds++;const result={};for(const source of ['Z','V','G'])result[source]={items:[{id:source,url:'https://example.org/'+source,title:'Test '+source,image:'https://cdn.example/cover.png',published:'2026-12-14T10:00:00Z'}],error:null};return route.fulfill({json:result});});
 await page.route('https://cdn.example/**',route=>route.fulfill({body:png,contentType:'image/png'}));
 await page.goto(origin+prefix);assert.equal(feeds,0);
 const cdp=await page.context().newCDPSession(page);await cdp.send('Page.enable');
 const manifest=await cdp.send('Page.getAppManifest');assert.deepEqual(manifest.errors,[]);assert.ok(manifest.url.endsWith(prefix+'manifest.webmanifest'));
 const data=JSON.parse(manifest.data);assert.equal(data.name,'BOOG3YGAME');assert.equal(data.short_name,'BOOG3YGAME');assert.equal(await page.title(),'BOOG3YGAME');assert.equal(new URL(data.start_url,manifest.url).href,origin+prefix);assert.equal(new URL(data.scope,manifest.url).href,origin+prefix);assert.equal(data.display,'standalone');
 for(const icon of data.icons){const u=new URL(icon.src,manifest.url).href;const response=await page.request.get(u);assert.equal(response.status(),200);const size=await page.evaluate(async u=>{const image=new Image();image.src=u;await image.decode();return image.naturalWidth},u);assert.equal(size,parseInt(icon.sizes));}
 assert.equal((await page.request.get(new URL(await page.locator('link[rel=apple-touch-icon]').getAttribute('href'),origin+prefix).href)).status(),200);
 await page.locator('#refresh').click();await page.waitForFunction(()=>document.querySelectorAll('.card').length===3&&[...document.querySelectorAll('.image-wrap img')].filter(i=>i.naturalWidth>0).length===3);assert.equal(feeds,1);
 await page.locator('[data-filter=V]').click();assert.equal(await page.locator('.card:visible').count(),1);
 await page.locator('#clear-news').click();assert.equal(await page.locator('.card').count(),0);
 assert.deepEqual(await page.evaluate(()=>caches.keys()),[]);assert.equal(await page.evaluate(async()=>(await navigator.serviceWorker.getRegistrations()).length),0);assert.equal(await page.evaluate(()=>navigator.serviceWorker.controller),null);
 const eligibility=await cdp.send('Page.getInstallabilityErrors');console.log('Chromium installability:',JSON.stringify(eligibility));
 assert.deepEqual(eligibility.installabilityErrors,[]);
 assert.deepEqual(errors,[]);
 console.log('PASS: manifest/subpath/start/scope/icons; Chromium installability checks; manual news/images/filter/clear; no Service Worker or Cache Storage');
 }finally{await browser.close();fs.rmSync(profile,{recursive:true,force:true});await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exit(1)});
