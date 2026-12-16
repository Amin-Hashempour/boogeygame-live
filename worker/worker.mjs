// Only these three upstream feeds can be requested through this Worker.
const SOURCES = {
  Z: ['https://www.zoomg.ir/feed/', 'https://www.zoomg.ir/rss/'],
  V: ['https://vigiato.net/feed/'],
  G: ['https://gamefa.com/feed/'],
};
const SOURCE_HOSTS = { Z: 'zoomg.ir', V: 'vigiato.net', G: 'gamefa.com' };

const SITE_ORIGIN = 'https://amin-hashempour.github.io';

function cors(origin) {
  return {
    'Access-Control-Allow-Origin': origin === SITE_ORIGIN ? origin : SITE_ORIGIN,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin',
  };
}

async function fetchFeed(code) {
  const controller = new AbortController();
  // Leave time for the response to reach the browser's 12-second deadline.
  const timer = setTimeout(() => controller.abort(), 7000);
  let reason = 'upstream_unavailable';
  try {
    for (const url of SOURCES[code]) {
      try {
        const response = await fetch(url, {
          signal: controller.signal,
          headers: {
            'Accept': 'application/rss+xml, application/atom+xml, application/xml, text/xml',
            'User-Agent': 'Mozilla/5.0 (compatible; BoogeyGameNews/1.0)',
          },
          cf: { cacheEverything: true, cacheTtl: 60 },
        });
        if (!response.ok) { reason = 'upstream_http_' + response.status; await response.body?.cancel(); continue; }
        const xml = await response.text();
        if (!/<(?:rss|feed)(?:\s|>)/i.test(xml)) { reason = 'invalid_feed'; continue; }
        return xml;
      } catch {
        if (controller.signal.aborted) { reason = 'upstream_timeout'; break; }
        reason = 'upstream_connection_error';
      }
    }
    const error = new Error('feed unavailable'); error.reason = reason; throw error;
  } finally { clearTimeout(timer); }
}

function attribute(tag, name) {
  const match = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:["']([^"']*)["']|([^\\s>]+))`, 'i'));
  return match?.[1] || match?.[2] || '';
}

function articleURL(value, code) {
  try {
    const url = new URL(value);
    const host = SOURCE_HOSTS[code];
    return url.protocol === 'https:' && (url.hostname === host || url.hostname.endsWith(`.${host}`)) ? url : null;
  } catch { return null; }
}

function pageImage(html, article) {
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    const kind = attribute(tag, 'property') || attribute(tag, 'name');
    if (['og:image', 'og:image:secure_url', 'twitter:image', 'twitter:image:src'].includes(kind.toLowerCase())) {
      const content = attribute(tag, 'content');
      if (content) return new URL(content, article);
    }
  }
  for (const tag of html.match(/<(?:link|img)\b[^>]*>/gi) || []) {
    if (tag.toLowerCase().startsWith('<link') && attribute(tag, 'rel') !== 'image_src') continue;
    const content = attribute(tag, 'href') || attribute(tag, 'data-src') || attribute(tag, 'data-lazy-src') || attribute(tag, 'src');
    if (content) return new URL(content, article);
  }
  return null;
}

// Read the upstream body before committing a 200 response to the browser.
// A broken upstream stream must become a recoverable HTTP error, not half an image.
async function completeImage(response) {
  if (!response.body) throw new Error('empty image');
  const reader = response.body.getReader();
  const chunks = []; let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 5 * 1024 * 1024) throw new Error('image too large');
      chunks.push(value);
    }
    if (!size) throw new Error('empty image');
    const expected = Number(response.headers.get('Content-Length'));
    if (!response.headers.get('Content-Encoding') && expected > 0 && size !== expected) throw new Error('incomplete image');
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return bytes;
  } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  finally { reader.releaseLock(); }
}

async function articleCoverURL(value, code) {
  const article = articleURL(value, code);
  if (!article) throw new Error('invalid article');
  const page = await fetch(article, {
    headers: { 'Accept': 'text/html,application/xhtml+xml', 'User-Agent': 'Mozilla/5.0 (compatible; BoogeyGameNews/1.0)' },
    cf: { cacheEverything: true, cacheTtl: 900 },
  });
  if (!page.ok || !(page.headers.get('Content-Type') || '').includes('text/html')) throw new Error('article unavailable');
  const imageURL = pageImage(await page.text(), article);
  if (!imageURL || imageURL.protocol !== 'https:') throw new Error('image missing');
  return { article, imageURL };
}

async function fetchArticleImage(value, code) {
  const { article, imageURL } = await articleCoverURL(value, code);
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const headers = { 'Accept': 'image/avif,image/webp,image/*,*/*;q=0.8', 'User-Agent': 'Mozilla/5.0 (compatible; BoogeyGameNews/1.0)' };
      if (!attempt) headers.Referer = article.href;
      const image = await fetch(imageURL, {
        headers, signal: controller.signal,
        cf: { cacheEverything: true, cacheTtl: 3600 },
      });
      const type = image.headers.get('Content-Type') || '';
      if (!image.ok || !type.startsWith('image/')) { await image.body?.cancel(); throw new Error('image unavailable'); }
      return { body: await completeImage(image), type };
    } catch (error) { if (attempt === 1) throw error; }
    finally { clearTimeout(timer); }
  }

}

export default {
  async fetch(request) {
    const origin = request.headers.get('Origin') || SITE_ORIGIN;
    const headers = cors(origin);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers });

    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return Response.json({ ok: true }, { headers: { ...headers, 'Cache-Control': 'no-store', 'X-Boogey-Image-Version': '2', 'X-Boogey-Feed-Version': '2' } });
    }
    if (url.pathname === '/feeds') {
      const requested = url.searchParams.get('sources');
      if (requested !== null && !/^[ZVG](?:,[ZVG]){0,2}$/.test(requested)) return new Response('Invalid sources', { status: 400, headers });
      const codes = requested === null ? Object.keys(SOURCES) : [...new Set(requested.split(','))];
      const started = Date.now();
      const pairs = await Promise.all(codes.map(async code => {
        try { return [code, { xml: await fetchFeed(code), error: null }]; }
        catch (error) {
          const reason = error.reason || 'upstream_unavailable';
          return [code, { xml: '', error: 'Feed unavailable', reason, status: reason === 'upstream_timeout' ? 504 : 502 }];
        }
      }));
      return Response.json(Object.fromEntries(pairs), { headers: { ...headers,
        'Cache-Control': 'no-store', 'Server-Timing': `rss;dur=${Date.now() - started}`, 'X-Boogey-Batch-Version': '1',
      } });
    }
    const coverMatch = url.pathname.match(/^\/image-url\/([ZVG])$/);
    if (coverMatch) {
      if (!articleURL(url.searchParams.get('url') || '', coverMatch[1])) return new Response('Not found', { status: 404, headers });
      try {
        const { imageURL } = await articleCoverURL(url.searchParams.get('url'), coverMatch[1]);
        return Response.json({ url: imageURL.href }, { headers: { ...headers, 'Cache-Control': 'public, max-age=900' } });
      } catch { return Response.json({ error: 'Image URL unavailable' }, { status: 502, headers: { ...headers, 'Cache-Control': 'no-store' } }); }
    }
    const imageMatch = url.pathname.match(/^\/image\/([ZVG])$/);
    if (imageMatch) {
      if (!articleURL(url.searchParams.get('url') || '', imageMatch[1])) return new Response('Not found', { status: 404, headers });
      try {
        const image = await fetchArticleImage(url.searchParams.get('url') || '', imageMatch[1]);
        return new Response(image.body, {
          headers: { ...headers, 'Content-Type': image.type, 'X-Boogey-Image-Version': '2', 'Content-Length': String(image.body.byteLength), 'Cache-Control': 'public, max-age=3600' },
        });
      } catch {
        return new Response('Image unavailable', { status: 502, headers: { ...headers, 'Cache-Control': 'no-store' } });
      }
    }
    const match = url.pathname.match(/^\/feed\/([ZVG])$/);
    if (!match) return new Response('Not found', { status: 404, headers });

    const started = Date.now();
    try {
      const xml = await fetchFeed(match[1]);
      return new Response(xml, {
        headers: { ...headers, 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=60',
          'Server-Timing': `rss;dur=${Date.now() - started}`, 'X-Boogey-Feed-Version': '2' },
      });
    } catch (error) {
      const reason = error.reason || 'upstream_unavailable';
      console.warn('[BoogeyGame] upstream feed failed', { source: match[1], reason });
      return Response.json({ error: 'Feed unavailable', reason }, {
        status: reason === 'upstream_timeout' ? 504 : 502,
        headers: { ...headers, 'Cache-Control': 'no-store', 'Server-Timing': `rss;dur=${Date.now() - started}`, 'X-Boogey-Feed-Version': '2' },
      });
    }
  },
};
