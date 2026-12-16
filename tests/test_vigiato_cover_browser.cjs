const {chromium}=require('playwright');const fs=require('node:fs');const path=require('node:path');const assert=require('node:assert/strict');
(async()=>{
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
try{
 const page=await browser.newPage();let publisher=0,worker=0;const images=[];const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 const article='https://vigiato.net/r/new-york-game-awards-2027-nominees-revealed-alongside-three-new-categories';
 const thumb='https://vigiato.net/wp-content/uploads/2026/12/New-York-Game-Awards-350x197.webp';
 const png=fs.readFileSync(path.join(__dirname,'../icons/boog3ygame-192.png'));
 await page.route('**/*',async r=>{
  const u=new URL(r.request().url());
  if(u.hostname.endsWith('workers.dev')){worker++;return r.abort('connectionreset');}
  if(u.hostname==='vigiato.net'&&u.pathname==='/wp-json/wp/v2/posts'){
   publisher++;assert.equal(u.searchParams.get('slug'),article.split('/').pop());
   assert.equal(u.searchParams.get('_embed'),'wp:featuredmedia');assert.equal(u.searchParams.get('_fields'),'link,_links,_embedded');
   return r.fulfill({headers:{'Access-Control-Allow-Origin':'https://site.test'},json:[
    {link:'https://vigiato.net/r/wrong',_embedded:{'wp:featuredmedia':[{source_url:'https://vigiato.net/wrong.png'}]}},
    {link:article,_embedded:{'wp:featuredmedia':[{source_url:'https://vigiato.net/full-size.webp',media_details:{sizes:{'dotline-single-mobile':{source_url:thumb}}}}]}}
   ]});
  }
  if(u.hostname==='vigiato.net'){images.push(u.href);return r.fulfill({body:png,contentType:'image/png'});}
  if(u.hostname==='site.test'){
   const f=path.join(__dirname,'..',u.pathname==='/'?'index.html':u.pathname.slice(1));return r.fulfill({body:fs.readFileSync(f),contentType:f.endsWith('.js')?'application/javascript':f.endsWith('.css')?'text/css':f.endsWith('.woff2')?'font/woff2':'text/html'});
  }return r.abort();
 });
 await page.addInitScript(article=>localStorage.setItem('noqte.news.v1',JSON.stringify({sources:{},items:[{id:article,source:'V',url:article,title:'Vigiato cover',image:''}]})),article);
 await page.goto('https://site.test/');await page.waitForFunction(()=>document.querySelector('.image-wrap img')?.naturalWidth>0);
 assert.equal(publisher,1);assert.equal(worker,0);assert.deepEqual(images,[thumb]);
 await page.evaluate(()=>{window.cover=document.querySelector('.image-wrap img');render();});assert.equal(await page.evaluate(()=>cover===document.querySelector('.image-wrap img')),true);
 assert.deepEqual(errors,[]);
 console.log('PASS browser: Vigiato official CORS API supplies matching article thumbnail with Worker fully blocked; full-size/wrong-post images skipped; loaded cover retained');
}finally{await browser.close()}
})().catch(error=>{console.error(error);process.exit(1)});
