const fs = require('node:fs');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const script = fs.readFileSync(require('node:path').join(__dirname, '../app.js'), 'utf8');
const helpers = script.slice(script.indexOf('function httpURL('), script.indexOf('function feedURL('));
function context(hostname) {
  return vm.createContext({ setTimeout, clearTimeout, URL, location: { hostname }, names: {Z:'Zoomg'}, LIVE_API:'https://worker.example' });
}
function run(hostname, item, expected) {
  const ctx = context(hostname);
  vm.runInContext(helpers, ctx);
  let fallback = 0;
  const image = { addEventListener(type, cb) {this[type] = cb;}, removeEventListener(type) {this[type] = null;} };
  ctx.loadArticleImage(image, item, () => fallback++);
  for (const url of expected) {
    assert.equal(image.src, url);
    assert.equal(fallback, 0);
    image.error();
  }
  assert.equal(fallback, 1);
  assert.equal(image.error, null);
  assert.equal(image.referrerPolicy, 'no-referrer');
}
const item = { source:'Z', url:'https://www.zoomg.ir/article', image:'https://cdn.example/cover.jpg' };
const proxy = 'https://worker.example/image/Z?url=' + encodeURIComponent(item.url);
run('amin-hashempour.github.io', item, [item.image, proxy]);
run('amin-hashempour.github.io', {...item,image:''}, [proxy]);
run('amin-hashempour.github.io', {...item,image:'javascript:alert(1)'}, [proxy]);
const local = '/api/image/'+'a'.repeat(64);
run('amin-hashempour.github.io', {...item,image:local}, [proxy]);
run('127.0.0.1', {...item,image:local}, [local]);
console.log('PASS: direct image first, proxy fallback once, missing/unsafe/stale images, local proxy, no referrer');
{
  let tick; const ctx=context('amin-hashempour.github.io');
  ctx.setTimeout=callback=>{tick=callback;return 1;};ctx.clearTimeout=()=>{};
  vm.runInContext(helpers,ctx);
  const image={addEventListener(type,cb){this[type]=cb;},removeEventListener(type){this[type]=null;}};
  let failed=0;ctx.loadArticleImage(image,item,()=>failed++);
  assert.equal(image.src,item.image);tick();assert.equal(image.src,proxy);
  tick();assert.equal(failed,1);
  console.log('PASS: stalled direct image advances to proxy and both stalled paths terminate');
}
