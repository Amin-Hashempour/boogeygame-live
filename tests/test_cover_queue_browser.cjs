const {chromium}=require('playwright');const fs=require('node:fs');const path=require('node:path');const assert=require('node:assert/strict');
(async()=>{
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:1280,height:1800}});let active=0,peak=0,total=0,binary=0;const attempts=new Map();const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 const png=fs.readFileSync(path.join(__dirname,'../icons/boog3ygame-192.png'));
 await page.route('**/*',async route=>{
  const u=new URL(route.request().url());
  if(u.hostname==='site.test'){
   const f=path.join(__dirname,'..',u.pathname==='/'?'index.html':u.pathname.slice(1));return route.fulfill({body:fs.readFileSync(f),contentType:f.endsWith('.js')?'application/javascript':f.endsWith('.css')?'text/css':f.endsWith('.woff2')?'font/woff2':'text/html'});
  }
  if(u.pathname==='/image-url/V'){
   total++;const article=u.searchParams.get('url');const count=(attempts.get(article)||0)+1;attempts.set(article,count);
   active++;peak=Math.max(peak,active);
   await new Promise(resolve=>setTimeout(resolve,30));active--;
   if(article.endsWith('/0')&&count===1)return route.abort('connectionreset');
   return route.fulfill({json:{url:'https://cdn.example/'+article.split('/').pop()+'.png'}});
  }
  if(u.hostname==='cdn.example')return route.fulfill({body:png,contentType:'image/png'});
  if(u.pathname==='/image/V')binary++;
  return route.abort();
 });
 await page.addInitScript(()=>localStorage.setItem('noqte.news.v1',JSON.stringify({sources:{},items:Array.from({length:7},(_,i)=>({id:String(i),source:'V',url:'https://vigiato.net/r/'+i,title:'Cover '+i,image:''}))})));
 await page.goto('https://site.test/');
 await page.waitForFunction(()=>document.querySelectorAll('.image-wrap img').length===7&&[...document.querySelectorAll('.image-wrap img')].every(i=>i.naturalWidth>0));
 assert.ok(peak<=3);assert.equal(total,8);assert.equal(binary,0);assert.equal(attempts.get('https://vigiato.net/r/0'),2);
 await page.evaluate(()=>render());assert.equal(total,8);
 await page.locator('#clear-news').click();assert.equal(await page.locator('.card').count(),0);assert.deepEqual(errors,[]);
 console.log('PASS browser: 7 visible covers use at most 3 jobs; transient metadata reset retried; no simultaneous binary proxy requests; loaded covers preserved');
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exit(1)});
