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
  console.log('PASS: Worker RSS, CORS, health, article allowlist and image proxy');
} finally {
  globalThis.fetch = originalFetch;
}
