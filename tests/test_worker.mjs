import assert from 'node:assert/strict';
import worker from '../worker/worker.mjs';

const originalFetch = globalThis.fetch;
try {
  globalThis.fetch = async url => {
    assert.equal(url, 'https://www.zoomg.ir/feed/');
    return new Response('<rss><channel><item><title>News</title></item></channel></rss>');
  };
  const response = await worker.fetch(new Request('https://worker.example/feed/Z', {
    headers: { Origin: 'https://amin-hashempour.github.io' },
  }));
  assert.equal(response.status, 200);
  assert.match(await response.text(), /<title>News<\/title>/);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'https://amin-hashempour.github.io');

  const unknown = await worker.fetch(new Request('https://worker.example/feed/X'));
  assert.equal(unknown.status, 404);

  const health = await worker.fetch(new Request('https://worker.example/health'));
  assert.deepEqual(await health.json(), { ok: true });

  globalThis.fetch = async (url, options) => {
    if (String(url) === 'https://www.zoomg.ir/article') {
      return new Response('<meta property="og:image" content="https://cdn.example/cover.jpg">', { headers: { 'Content-Type': 'text/html' } });
    }
    assert.equal(String(url), 'https://cdn.example/cover.jpg');
    assert.equal(options.headers.Referer, 'https://www.zoomg.ir/article');
    return new Response('image bytes', { headers: { 'Content-Type': 'image/jpeg' } });
  };
  const image = await worker.fetch(new Request('https://worker.example/image/Z?url=https%3A%2F%2Fwww.zoomg.ir%2Farticle'));
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('Content-Type'), 'image/jpeg');
  const blocked = await worker.fetch(new Request('https://worker.example/image/Z?url=https%3A%2F%2Fevil.example%2Farticle'));
  assert.equal(blocked.status, 404);
  const requestedFeeds = [];
  globalThis.fetch = async url => {
    requestedFeeds.push(String(url));
    if (String(url).includes('vigiato.net')) return new Response('denied',{status:403});
    return new Response('<rss><channel><item><title>News</title></item></channel></rss>');
  };
  const batch = await worker.fetch(new Request('https://worker.example/feeds'));
  assert.equal(batch.status,200);const batchData=await batch.json();
  assert.match(batchData.Z.xml,/<rss>/);assert.match(batchData.G.xml,/<rss>/);
  assert.equal(batchData.V.reason,'upstream_http_403');assert.equal(batchData.V.status,502);
  assert.equal(requestedFeeds.length,3);assert.equal(batch.headers.get('X-Boogey-Batch-Version'),'1');
  assert.equal(batch.headers.get('Access-Control-Allow-Origin'),'https://amin-hashempour.github.io');
  requestedFeeds.length=0;
  const selected = await worker.fetch(new Request('https://worker.example/feeds?sources=V'));
  assert.deepEqual(Object.keys(await selected.json()),['V']);assert.equal(requestedFeeds.length,1);
  const invalidSources=await worker.fetch(new Request('https://worker.example/feeds?sources=https://evil.example'));
  assert.equal(invalidSources.status,400);assert.equal(requestedFeeds.length,1);
  console.log('PASS: grouped feeds preserve successful sources; retry subset; invalid sources rejected');
  let coverRequests = 0;
  globalThis.fetch = async url => {
    coverRequests++; assert.equal(String(url),'https://www.zoomg.ir/article');
    return new Response('<meta property="og:image" content="https://cdn.example/cover.jpg">',{headers:{'Content-Type':'text/html'}});
  };
  const cover = await worker.fetch(new Request('https://worker.example/image-url/Z?url=https%3A%2F%2Fwww.zoomg.ir%2Farticle'));
  assert.equal(cover.status,200);
  assert.deepEqual(await cover.json(),{url:'https://cdn.example/cover.jpg'});
  assert.equal(coverRequests,1); // Only article HTML, never the binary image.
  const unsafeCover = await worker.fetch(new Request('https://worker.example/image-url/Z?url=https%3A%2F%2Fevil.example%2Farticle'));
  assert.equal(unsafeCover.status,404);assert.equal(coverRequests,1);
  let attempts = 0;
  globalThis.fetch = async (url, options) => {
    if (String(url) === 'https://www.zoomg.ir/article') return new Response('<meta property="og:image" content="https://cdn.example/cover.jpg">', {headers:{'Content-Type':'text/html'}});
    attempts++;
    if (attempts === 1) return new Response(new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array([1,2])); },
      pull(controller) { controller.error(new Error('upstream connection reset')); },
    }), {headers:{'Content-Type':'image/jpeg'}});
    assert.equal(options.headers.Referer, undefined);
    return new Response(new Uint8Array([1,2,3,4]), {headers:{'Content-Type':'image/jpeg','Content-Length':'4'}});
  };
  const retried = await worker.fetch(new Request('https://worker.example/image/Z?url=https%3A%2F%2Fwww.zoomg.ir%2Farticle'));
  assert.equal(retried.status, 200); assert.equal(attempts,2);
  assert.equal(retried.headers.get('X-Boogey-Image-Version'),'2');
  assert.equal(retried.headers.get('Content-Length'),'4');
  assert.deepEqual([...new Uint8Array(await retried.arrayBuffer())],[1,2,3,4]);

  globalThis.fetch = async url => {
    if (String(url) === 'https://www.zoomg.ir/article') return new Response('<meta property="og:image" content="https://cdn.example/cover.jpg">', {headers:{'Content-Type':'text/html'}});
    return new Response(new Uint8Array([1,2]), {headers:{'Content-Type':'image/jpeg','Content-Length':'10'}});
  };
  const truncated = await worker.fetch(new Request('https://worker.example/image/Z?url=https%3A%2F%2Fwww.zoomg.ir%2Farticle'));
  assert.equal(truncated.status,502);
  assert.equal(await truncated.text(),'Image unavailable');
  assert.equal(truncated.headers.get('Cache-Control'),'no-store');
  assert.equal(truncated.headers.get('Access-Control-Allow-Origin'),'https://amin-hashempour.github.io');
  console.log('PASS: upstream image reset retried; full bytes before 200; truncated body returns recoverable 502');
  const nativeTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (callback, milliseconds, ...args) => nativeTimeout(callback, Math.min(milliseconds, 20), ...args);
  try {
    globalThis.fetch = async (url, {signal}) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('Aborted','AbortError')), {once:true});
    });
    const timedOut = await worker.fetch(new Request('https://worker.example/feed/V'));
    assert.equal(timedOut.status,504);
    assert.equal((await timedOut.json()).reason,'upstream_timeout');
    assert.match(timedOut.headers.get('Server-Timing'),/rss;dur=/);
    assert.equal(timedOut.headers.get('X-Boogey-Feed-Version'),'2');
    assert.equal(timedOut.headers.get('Cache-Control'),'no-store');
    globalThis.fetch = async (url, {signal}) => new Response(new ReadableStream({
      start(controller) { signal.addEventListener('abort',()=>controller.error(new Error('body timeout')),{once:true}); },
    }), {headers:{'Content-Type':'application/xml'}});
    const bodyTimeout = await worker.fetch(new Request('https://worker.example/feed/G'));
    assert.equal(bodyTimeout.status,504);
    assert.equal((await bodyTimeout.json()).reason,'upstream_timeout');
    globalThis.fetch = async () => new Response('denied',{status:403});
    const denied = await worker.fetch(new Request('https://worker.example/feed/V'));
    assert.equal(denied.status,502);
    assert.equal((await denied.json()).reason,'upstream_http_403');
  } finally { globalThis.setTimeout = nativeTimeout; }
  console.log('PASS: feed headers/body deadlines; 504 timeout vs 502 upstream denial; timing/version/CORS headers');
  console.log('PASS: Worker RSS, CORS, health, article allowlist and image proxy');
} finally {
  globalThis.fetch = originalFetch;
}
