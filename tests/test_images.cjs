const fs = require('node:fs');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const script = fs.readFileSync(require('node:path').join(__dirname, '../app.js'), 'utf8');
const helpers = script.slice(script.indexOf('function httpURL('), script.indexOf('function feedURL('));
function context(hostname) {
  const candidates=[]; const timers=[];
  class Image {
    constructor(){candidates.push(this);this.naturalWidth=160;}
    decode(){return Promise.resolve();}
    removeAttribute(){this.src='';}
  }
  const ctx=vm.createContext({Image,AbortController,setTimeout:(cb,ms)=>{timers.push({cb,ms});return timers.length;},clearTimeout:()=>{},URL,location:{hostname},names:{Z:'Zoomg'},sourceBases:{Z:'https://www.zoomg.ir',V:'https://vigiato.net',G:'https://gamefa.com'},LIVE_API:'https://worker.example'});
  vm.runInContext(helpers,ctx);return {ctx,candidates,timers};
}
const item={source:'Z',url:'https://www.zoomg.ir/article',image:'https://cdn.example/cover.jpg'};
const proxy='https://worker.example/image/Z?url='+encodeURIComponent(item.url);
const local='/api/image/'+'a'.repeat(64);
for(const [host,image,urls] of [
 ['site.test',item.image,[item.image,proxy]],['site.test','',[proxy]],['site.test','https://vigiato.net/',[proxy]],
 ['site.test','javascript:alert(1)',[proxy]],['site.test',local,[proxy]],['127.0.0.1',local,[local]],
]) assert.deepEqual(Array.from(context(host).ctx.articleImageURLs({...item,image})),urls);
(async()=>{
 let {ctx,candidates,timers}=context('site.test');
 let replacement=null;let failed=0;
 let placeholder={alt:'Cover',replaceWith:node=>replacement=node};
 ctx.loadArticleImage(placeholder,item,()=>failed++);
 assert.equal(candidates[0].src,item.image);assert.equal(replacement,null);
 timers.find(t=>t.ms===8000).cb();
 assert.equal(candidates[0].src,item.image); // Do not cancel a slow/partial download.
 assert.equal(candidates[1].src,proxy);
 candidates[1].onerror();assert.equal(failed,0);
 await candidates[0].onload();assert.equal(replacement,candidates[0]);assert.equal(failed,0);
 assert.equal(replacement.referrerPolicy,'no-referrer');
 ({ctx,candidates,timers}=context('site.test'));
 replacement=null;failed=0;placeholder={alt:'Cover',replaceWith:node=>replacement=node};
 ctx.loadArticleImage(placeholder,item,()=>failed++);
 candidates[0].decode=()=>Promise.reject(new Error('corrupt'));
 await candidates[0].onload();assert.equal(replacement,null);assert.equal(candidates.length,2);
 candidates[1].onerror();assert.equal(failed,1);
 ({ctx,candidates,timers}=context('site.test'));
 failed=0;placeholder={alt:'Cover',replaceWith:()=>assert.fail('cancelled image displayed')};
 ctx.loadArticleImage(placeholder,item,()=>failed++);
 placeholder.cancelImageLoad();assert.equal(candidates[0].src,'');assert.equal(failed,0);
 console.log('PASS: safe URL candidates; slow direct survives failed proxy; display only after decode; corrupt image fallback; cancellation');
})().catch(error=>{console.error(error);process.exit(1);});
