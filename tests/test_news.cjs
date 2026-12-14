const fs = require('node:fs');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const script = fs.readFileSync(require('node:path').join(__dirname, '../app.js'), 'utf8');
const helpers = script.slice(script.indexOf('async function readWithTimeout('), script.indexOf('async function fetchFeedItems('));
function setup(fetch) {
  const ctx=vm.createContext({fetch,AbortController,clearTimeout,
    setTimeout: callback=>setTimeout(callback,20)});
  vm.runInContext(helpers,ctx); return ctx;
}
(async()=>{
 let requests=0;
 let ctx=setup(async(url,options)=>{
   requests++; assert.equal(url,'news.json');assert.equal(options.cache,'no-cache');
   return {ok:true,json:async()=>({Z:{items:[{id:'one'}]}})};
 });
 const result=await ctx.readWithTimeout('news.json',new AbortController().signal,r=>r.json());
 assert.equal(result.Z.items[0].id,'one');assert.equal(requests,1);
 ctx=setup(async()=>({ok:false,status:504,headers:new Headers({'Content-Type':'application/json'}),json:async()=>({reason:'upstream_timeout'})}));
 await assert.rejects(ctx.readWithTimeout('news.json',new AbortController().signal,r=>r.json()),error=>error.status===504 && error.message.includes('upstream_timeout'));
 ctx=setup(async(url,{signal})=>({ok:true,json:()=>new Promise((resolve,reject)=>{
   const abort=()=>reject(new DOMException('Aborted','AbortError'));
   if (signal.aborted) abort(); else signal.addEventListener('abort',abort,{once:true});
 })}));
 await assert.rejects(ctx.readWithTimeout('news.json',new AbortController().signal,r=>r.json()),{name:'AbortError'});
 const controller=new AbortController();
 const pending=ctx.readWithTimeout('news.json',controller.signal,r=>r.json());
 await Promise.resolve();controller.abort();
 await assert.rejects(pending,{name:'AbortError'});
 console.log('PASS: one revalidated JSON request; HTTP failure; response-body timeout; explicit cancellation');
})().catch(error=>{console.error(error);process.exit(1);});
