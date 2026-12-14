const {chromium}=require('playwright');
const fs=require('node:fs');const path=require('node:path');const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
 try {
  const page=await browser.newPage();let metadata=0;let direct=0;const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64');
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.hostname==='site.test'){
    const f=path.join(__dirname,'..',url.pathname==='/'?'index.html':url.pathname.slice(1));
    return route.fulfill({body:fs.readFileSync(f),contentType:f.endsWith('.js')?'application/javascript':f.endsWith('.css')?'text/css':f.endsWith('.woff2')?'font/woff2':'text/html'});
   }
   if(url.pathname==='/image-url/V'){metadata++;return route.fulfill({json:{url:'https://cdn.example/cover.png'}});}
   if(url.hostname==='cdn.example'){direct++;return route.fulfill({body:png,contentType:'image/png'});}
   return route.abort('connectionreset');
  });
  await page.addInitScript(()=>localStorage.setItem('noqte.news.v1',JSON.stringify({sources:{},items:[{id:'new',source:'V',url:'https://vigiato.net/r/new',title:'New story without RSS cover',image:''}]})));
  await page.goto('https://site.test/');
  await page.waitForFunction(()=>document.querySelector('.image-wrap img')?.naturalWidth>0);
  assert.equal(metadata,1);assert.equal(direct,1);assert.equal(await page.locator('[data-image-pending]').count(),0);
  await page.evaluate(()=>{window.cover=document.querySelector('.image-wrap img');render();});
  await page.locator('[data-filter=Z]').click();await page.locator('[data-filter=all]').click();
  assert.equal(await page.evaluate(()=>cover===document.querySelector('.image-wrap img')),true);
  assert.deepEqual(errors,[]);
  console.log('PASS browser: new story with no cover uses small URL response when binary proxy resets; decoded image remains across render/filter');
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1)});
