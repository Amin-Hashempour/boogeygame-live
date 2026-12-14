const fs = require('node:fs');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const script = fs.readFileSync(require('node:path').join(__dirname, '../app.js'), 'utf8');
const helpers = script.slice(script.indexOf('async function readWithTimeout('), script.indexOf('function message('));
const item = {id:'one',title:'News',url:'https://example.org/article'};
const snapshot = {generatedAt:'2026-12-14T08:00:00Z',Z:{items:[item],error:null},V:{items:[item],error:null},G:{items:[item],error:null}};
function setup(fetch) {
  const ctx=vm.createContext({fetch,AbortController,DOMException,Date,clearTimeout,
    setTimeout: (callback,ms)=>setTimeout(callback,Math.min(ms,20)),
    names:{Z:'Z',V:'V',G:'G'},sourceBases:{},LIVE_API:'https://worker.example',NEWS_ENDPOINT:'news.json',parseFeed:()=>[item]});
  vm.runInContext(helpers,ctx); return ctx;
}
function stalled(signal) {
  return new Promise((resolve,reject)=>{
    const abort=()=>reject(new DOMException('Aborted','AbortError'));
    if(signal.aborted) abort(); else signal.addEventListener('abort',abort,{once:true});
  });
}
(async()=>{
 let backups=0;
 let ctx=setup((url,{signal})=>{
   if(url==='news.json'){backups++;return Promise.resolve({ok:true,json:async()=>snapshot});}
   return stalled(signal);
 });
 let result=await ctx.fetchLiveNews(new AbortController().signal);
 assert.equal(backups,1);
 for(const source of Object.values(result)) {assert.equal(source.items.length,1);assert.match(source.warning,/پشتیبان/);}
 // One slow response body must not discard other sources that succeeded.
 ctx=setup(async(url,{signal})=>{
   if(url==='news.json') return {ok:false};
   if(url.endsWith('/Z')) return {ok:true,text:()=>stalled(signal)};
   return {ok:true,text:async()=>'<rss/>'};
 });
 result=await ctx.fetchLiveNews(new AbortController().signal);
 assert.equal(result.Z.items.length,0); assert.ok(result.Z.error);
 assert.equal(result.V.items.length,1);assert.equal(result.G.items.length,1);
 const controller=new AbortController();
 ctx=setup((url,{signal})=>stalled(signal));
 const pending=ctx.fetchLiveNews(controller.signal);controller.abort();
 await assert.rejects(pending,{name:'AbortError'});
 console.log('PASS: stalled Worker uses one shared snapshot; response-body timeout; partial successes retained; explicit cancellation');
})().catch(error=>{console.error(error);process.exit(1);});
