const {chromium}=require('playwright');const fs=require('node:fs');const path=require('node:path');const assert=require('node:assert/strict');
(async()=>{
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
try{
 const page=await browser.newPage();let mode='recover';const batchRequests=[];let individual=0,snapshots=0;const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 const png=fs.readFileSync(path.join(__dirname,'../icons/boog3ygame-192.png'));
 const xml=code=>`<rss xmlns:media="http://search.yahoo.com/mrss/"><channel><item><title>${code}</title><link>https://example.org/${code}</link><media:thumbnail url="https://cdn.example/cover.png"/></item></channel></rss>`;
 await page.route('**/*',async r=>{
  const u=new URL(r.request().url());
  if(u.pathname==='/feeds'){
   batchRequests.push(u.search);if(mode==='legacy')return r.fulfill({status:404,body:'Not found'});const codes=(u.searchParams.get('sources')||'Z,V,G').split(',');const result={};
   for(const c of codes)result[c]=(c==='V'&&(mode==='fail'||u.search===''))?{error:'Feed unavailable',reason:'upstream_timeout',status:504}:{xml:xml(c),error:null};
   return r.fulfill({json:result});
  }
  if(u.pathname.startsWith('/feed/')){individual++;return r.fulfill({body:xml(u.pathname.split('/').pop()),contentType:'application/xml'});}
  if(u.hostname==='cdn.example')return r.fulfill({body:png,contentType:'image/png'});
  if(u.hostname==='site.test'){
   if(u.pathname==='/news.json'){snapshots++;return r.fulfill({json:{V:{items:[{id:'https://example.org/V',url:'https://example.org/V',title:'V',image:'https://cdn.example/cover.png'}],error:null},generatedAt:'2026-12-14T08:00:00Z'}});}
   const f=path.join(__dirname,'..',u.pathname==='/'?'index.html':u.pathname.slice(1));return r.fulfill({body:fs.readFileSync(f),contentType:f.endsWith('.js')?'application/javascript':f.endsWith('.css')?'text/css':f.endsWith('.woff2')?'font/woff2':'text/html'});
  }return r.abort();
 });
 await page.goto('https://site.test/');assert.equal(batchRequests.length,0);
 await page.locator('#refresh').click();await page.waitForFunction(()=>document.querySelectorAll('.card').length===3&&!document.querySelector('#refresh').disabled);
 assert.deepEqual(batchRequests,['','?sources=V']);assert.equal(individual,0);assert.equal(snapshots,0);
 assert.ok(!(await page.locator('#messages').textContent()).includes('تأیید نشد'));
 mode='fail';await page.locator('#refresh').click();await page.waitForFunction(()=>!document.querySelector('#refresh').disabled);
 assert.equal(snapshots,1);assert.equal(await page.locator('.card').count(),3);
 assert.ok((await page.locator('#messages').textContent()).includes('ویجیاتو'));
 assert.equal(individual,0);
 mode='legacy';await page.reload();await page.locator('#refresh').click();await page.waitForFunction(()=>!document.querySelector('#refresh').disabled);
 assert.equal(individual,3);assert.equal(await page.locator('.card').count(),3);assert.deepEqual(errors,[]);
 console.log('PASS browser: one grouped request; retry only failed source; successes preserved; honest partial snapshot fallback; no startup fetch or legacy connections');
}finally{await browser.close()}
})().catch(error=>{console.error(error);process.exit(1)});
