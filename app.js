'use strict';
const STORAGE = 'noqte.news.v1';
const NEWS_ENDPOINT = ['localhost', '127.0.0.1'].includes(location.hostname) ? '/api/news' : 'news.json';
const LIVE_API = 'https://boogeygame-news.m-a-hashempour.workers.dev';
const sourceBases = { Z: 'https://www.zoomg.ir', V: 'https://vigiato.net', G: 'https://gamefa.com' };
const names = { Z: 'زومجی', V: 'ویجیاتو', G: 'گیمفا' };
let state = { items: [], sources: {}, lastUpdate: null };
let storageWarning = false;
let activeRefresh = null;
let refreshGeneration = 0;
try {
  const saved = JSON.parse(localStorage.getItem(STORAGE));
  if (saved && Array.isArray(saved.items) && saved.sources && typeof saved.sources === 'object') state = saved;
} catch { storageWarning = true; }
let filter = 'all';
const $ = id => document.getElementById(id);
const articleCards = new Map();
function httpURL(value) {
  try { const url = new URL(value); return ['https:', 'http:'].includes(url.protocol) ? url.href : ''; } catch { return ''; }
}
function imageURL(value) {
  if (typeof value === 'string' && /^\/api\/image\/[a-f0-9]{64}$/.test(value)) return value;
  const url = httpURL(value);
  // Older versions accidentally saved the publisher homepage as an image.
  if (url && Object.values(sourceBases).some(base => url === base + '/' || url === base)) return '';
  return url;
}
// Prefer the publisher CDN: workers.dev may be unreachable on a reader's network.
// Local image tokens belong to the Python server and cannot work on Pages.
function articleImageURLs(item) {
  const direct = imageURL(item.image);
  if (['localhost', '127.0.0.1'].includes(location.hostname)) return direct ? [direct] : [];
  const candidates = [];
  if (httpURL(direct)) candidates.push(direct);
  if (names[item.source] && httpURL(item.url)) {
    candidates.push(`${LIVE_API}/image/${item.source}?url=${encodeURIComponent(item.url)}`);
  }
  return [...new Set(candidates)];
}
// Vigiato exposes public featured-media metadata with CORS for this site.
async function publisherCoverURL(item, signal) {
  if (item.source !== 'V') return '';
  const article = new URL(item.url);
  if (article.origin !== sourceBases.V || !/^\/r\/[^/]+\/?$/.test(article.pathname)) return '';
  const slug = decodeURIComponent(article.pathname.split('/')[2]);
  const endpoint = new URL('/wp-json/wp/v2/posts', sourceBases.V);
  endpoint.searchParams.set('slug', slug);
  endpoint.searchParams.set('_embed', 'wp:featuredmedia');
  endpoint.searchParams.set('_fields', 'link,_links,_embedded');
  const posts = await readWithTimeout(endpoint.href, signal, response => response.json(), 8000);
  if (!Array.isArray(posts)) return '';
  const post = posts.find(post => {
    try { const link = new URL(post.link); return link.origin === article.origin && link.pathname.replace(/\/$/, '') === article.pathname.replace(/\/$/, ''); }
    catch { return false; }
  });
  const media = post?._embedded?.['wp:featuredmedia']?.[0];
  const sizes = media?.media_details?.sizes || {};
  for (const value of [sizes['dotline-single-mobile']?.source_url, sizes['dotline-small-video']?.source_url, sizes.medium?.source_url, media?.source_url]) {
    const url = imageURL(value);
    if (url.startsWith('https://')) return url;
  }
  return '';
}
// Keep visible cover jobs bounded; feed requests do not wait for this queue.
const coverJobs = [];
let activeCoverJobs = 0;
function scheduleCover(job) {
  const entry = { job, cancelled: false, started: false };
  const drain = () => {
    while (activeCoverJobs < 3 && coverJobs.length) {
      const current = coverJobs.shift();
      if (current.cancelled) continue;
      current.started = true; activeCoverJobs++;
      let released = false;
      current.job(() => {
        if (released) return;
        released = true; activeCoverJobs--; drain();
      });
    }
  };
  coverJobs.push(entry); drain();
  return () => { if (!entry.started) entry.cancelled = true; };
}
function loadArticleImage(image, item, fallback) {
  const urls = articleImageURLs(item);
  const pending = new Set();
  let next = 0; let done = false; let observer; let hedge; let deadline;
  let releaseSlot; let queued = false; let cancelQueued = () => {};
  const metadataController = new AbortController();
  const cleanup = winner => {
    clearTimeout(hedge); clearTimeout(deadline); observer?.disconnect(); metadataController.abort();
    cancelQueued();
    for (const candidate of pending) {
      candidate.onload = candidate.onerror = null;
      if (candidate !== winner) candidate.removeAttribute('src');
    }
    pending.clear(); releaseSlot?.();
  };
  image.cancelImageLoad = () => { done = true; cleanup(); };
  const failed = () => {
    if (!done && !pending.size && next === urls.length) {
      done = true; cleanup(); fallback();
    }
  };
  const start = () => {
    if (done || next === urls.length) return;
    const candidate = new Image();
    candidate.alt = image.alt;
    candidate.decoding = 'async';
    candidate.referrerPolicy = 'no-referrer';
    pending.add(candidate);
    candidate.onload = async () => {
      try {
        await candidate.decode();
        if (!candidate.naturalWidth) throw new Error('invalid image');
        if (done) return;
        done = true; cleanup(candidate);
        image.replaceWith(candidate);
      } catch { candidate.onerror?.(); }
    };
    candidate.onerror = () => {
      if (done) return;
      pending.delete(candidate); candidate.onload = candidate.onerror = null;
      candidate.removeAttribute('src'); start(); failed();
    };
    candidate.src = urls[next++];
  };
  const run = async () => {
    if (done) { cleanup(); return; }
    if (!urls.length) { done = true; cleanup(); fallback(); return; }
    // Queueing time does not consume the actual loading deadline.
    deadline = setTimeout(() => { if (!done) { done = true; cleanup(); fallback(); } }, 45000);
    if (!imageURL(item.image) && !['localhost', '127.0.0.1'].includes(location.hostname)) {
      let direct = '';
      try { direct = await publisherCoverURL(item, metadataController.signal); }
      catch { /* The existing Worker remains a fallback when publisher CORS/API fails. */ }
      if (done) return;
      for (let attempt = 0; !direct && attempt < 2; attempt++) {
        try {
          const data = await readWithTimeout(`${LIVE_API}/image-url/${item.source}?url=${encodeURIComponent(item.url)}`,
            metadataController.signal, response => response.json(), 10000);
          direct = imageURL(data.url);
          if (!httpURL(direct)) throw new Error('missing image URL');
        } catch (error) {
          if (done) return;
          if (error.status === 404) break;
        }
      }
      if (direct && !urls.includes(direct)) urls.unshift(direct);
    }
    if (done) return;
    start();
    // Only hedge the image itself, after URL resolution has finished.
    hedge = setTimeout(start, 8000);
  };
  const begin = () => {
    if (done || queued) return;
    queued = true; observer?.disconnect();
    cancelQueued = scheduleCover(release => { releaseSlot = release; run(); });
  };
  if (typeof IntersectionObserver === 'function') {
    observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) begin();
    }, { rootMargin: '200px' });
    observer.observe(image);
  } else begin();
}

function feedURL(value, base) {
  if (typeof value !== 'string' || !value.trim()) return '';
  try { const url = new URL(value, base); return ['https:', 'http:'].includes(url.protocol) ? url.href : ''; } catch { return ''; }
}
function imageFromHTML(value, base) {
  if (!value) return '';
  const document = new DOMParser().parseFromString(value, 'text/html');
  const image = document.querySelector('img');
  return feedURL(image?.dataset.src || image?.dataset.lazySrc || image?.dataset.original || image?.getAttribute('src') || '', base);
}
function parseFeed(xml, base) {
  const document = new DOMParser().parseFromString(xml, 'application/xml');
  if (document.querySelector('parsererror')) throw new Error('invalid feed');
  const entries = [...document.getElementsByTagName('*')].filter(node => ['item', 'entry'].includes(node.localName));
  const seen = new Set(); const items = [];
  for (const entry of entries) {
    let title = ''; let link = ''; let published = ''; let image = '';
    for (const node of entry.querySelectorAll('*')) {
      const tag = node.localName;
      if (tag === 'title' && !title) title = node.textContent.trim();
      else if (tag === 'link' && !link && (node.getAttribute('rel') || 'alternate') === 'alternate') link = node.getAttribute('href') || node.textContent;
      else if (['pubDate', 'published', 'updated'].includes(tag) && !published) published = node.textContent;
      if (['thumbnail', 'content', 'enclosure'].includes(tag)) {
        const candidate = node.getAttribute('url') || node.getAttribute('href') || node.getAttribute('src') || node.getAttribute('file') || '';
        if (candidate && (tag !== 'enclosure' || (node.getAttribute('type') || '').startsWith('image/'))) image ||= feedURL(candidate, base);
      }
      if (['description', 'encoded', 'content'].includes(tag) && !image) image = imageFromHTML(node.textContent, base);
    }
    link = feedURL(link.trim(), base);
    if (!title || !link || seen.has(link)) continue;
    seen.add(link); items.push({ id: link, url: link, title, image, published });
  }
  if (!items.length) throw new Error('empty feed');
  if (items.every(item => !Number.isNaN(Date.parse(item.published)))) items.sort((a, b) => Date.parse(b.published) - Date.parse(a.published));
  return items;
}
// Bound each transport separately, including reading its response body.
async function readWithTimeout(url, signal, read, milliseconds = 15000) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  const timer = setTimeout(abort, milliseconds);
  try {
    const response = await fetch(url, { cache: 'no-cache', signal: controller.signal });
    if (!response.ok) {
      let reason = '';
      if ((response.headers.get('Content-Type') || '').includes('application/json')) {
        try { const body = await response.json();
          if (typeof body.reason === 'string' && /^upstream_[a-z0-9_]+$/.test(body.reason)) reason = body.reason;
        } catch { /* Preserve the HTTP status if the error body is unreadable. */ }
      }
      const error = new Error('HTTP ' + response.status + (reason ? ': ' + reason : '')); error.status = response.status; throw error;
    }
    return await read(response);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}
async function fetchFeedItems(code, signal) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return await readWithTimeout(`${LIVE_API}/feed/${code}`, signal,
        async response => parseFeed(await response.text(), sourceBases[code]), 12000);
    } catch (error) {
      if (!signal.aborted) console.warn('[BoogeyGame] دریافت خبر ناموفق', {
        source: code, attempt: attempt + 1,
        reason: error.name === 'AbortError' ? 'timeout' : error.message,
        status: error.status || null,
      });
      if (signal.aborted || attempt === 1) throw error;
    }
  }
}
async function fetchBatchNews(signal) {
  const completed = {};
  let remaining = Object.keys(names);
  for (let attempt = 0; attempt < 2 && remaining.length; attempt++) {
    try {
      const query = attempt ? '?sources=' + remaining.join(',') : '';
      const response = await readWithTimeout(`${LIVE_API}/feeds${query}`, signal, result => result.json(), 12000);
      for (const code of remaining) {
        const source = response[code];
        try {
          if (source?.error || typeof source?.xml !== 'string') throw new Error(source?.reason || 'invalid_batch_feed');
          completed[code] = { items: parseFeed(source.xml, sourceBases[code]) };
        } catch (error) {
          console.warn('[BoogeyGame] دریافت خبر ناموفق', { source: code, attempt: attempt + 1, reason: error.message, status: source?.status || null });
        }
      }
      remaining = remaining.filter(code => !completed[code]);
    } catch (error) {
      if (signal.aborted) throw error;
      if (error.status === 404 && attempt === 0) return null; // Older Worker compatibility.
      console.warn('[BoogeyGame] دریافت گروهی ناموفق', { source: 'batch', attempt: attempt + 1,
        reason: error.name === 'AbortError' ? 'timeout' : error.message, status: error.status || null });
    }
  }
  return completed;
}
async function fetchLiveNews(signal) {
  let snapshot;
  const backup = () => snapshot ||= readWithTimeout(NEWS_ENDPOINT, signal, response => response.json(), 8000);
  const batch = await fetchBatchNews(signal);
  const pairs = await Promise.all(Object.keys(names).map(async code => {
    try {
      const items = batch === null ? await fetchFeedItems(code, signal) : batch[code]?.items;
      if (!items?.length) throw new Error('live source unavailable');
      if (items.some(item => !item.image)) {
        try {
          const saved = await backup();
          const images = new Map((saved[code]?.items || []).map(item => [item.id, item.image]));
          for (const item of items) if (!item.image) item.image = images.get(item.id) || '';
        } catch { /* Optional image metadata must not discard a successful feed. */ }
      }
      return [code, { items, error: null, live: true }];
    } catch {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      try {
        const saved = await backup();
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        const source = saved[code];
        if (!Array.isArray(source?.items) || !source.items.length || source.error) throw new Error('no backup');
        const date = new Date(saved.generatedAt);
        const when = Number.isNaN(date.getTime()) ? 'نامشخص' : date.toLocaleString('fa-IR');
        return [code, { ...source, live: false, warning: `ارتباط زنده با ${names[code]} برقرار نشد؛ نسخهٔ پشتیبان با زمان تهیهٔ ${when} نمایش داده شد.` }];
      } catch {
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        return [code, { items: [], error: `دسترسی به خبرهای زنده و پشتیبان ${names[code]} ممکن نشد؛ مطالب قبلی حفظ شدند.` }];
      }
    }
  }));
  return Object.fromEntries(pairs);
}
function message(text, error = false) {
  const node = document.createElement('div'); node.className = 'notice' + (error ? ' error' : ''); node.textContent = text; $('messages').append(node);
}
function persist() {
  try { localStorage.setItem(STORAGE, JSON.stringify(state)); }
  catch { message('حافظهٔ مرورگر در دسترس نیست؛ فهرست با بستن صفحه ذخیره نمی‌شود.', true); }
}
function render({ retryImages = false } = {}) {
  const selected = state.items.filter(item => filter === 'all' || item.source === filter);
  const desired = []; const retained = new Set();
  for (const item of state.items) {
    if (!httpURL(item.url) || !names[item.source]) continue;
    const key = item.source + ':' + item.id;
    retained.add(key);
    const signature = JSON.stringify([item.url, item.title, item.image, item.published]);
    const previous = articleCards.get(key);
    if (previous?.signature === signature && !(retryImages && previous.card.dataset.imageFailed === 'true')) {
      previous.card.hidden = filter !== 'all' && item.source !== filter;
      desired.push(previous.card); continue;
    }
    previous?.card.querySelector('[data-image-pending]')?.cancelImageLoad?.();
    const card = document.createElement('article'); card.className = 'card';
    card.hidden = filter !== 'all' && item.source !== filter;
    const letter = document.createElement('span'); letter.className = 'source-letter'; letter.textContent = item.source; letter.title = names[item.source];
    const link = document.createElement('a'); link.className = 'story-link'; link.href = httpURL(item.url); link.target = '_blank'; link.rel = 'noopener noreferrer';
    const imageWrap = document.createElement('div'); imageWrap.className = 'image-wrap';
    const fallback = () => { card.dataset.imageFailed = 'true'; imageWrap.replaceChildren(); const mark = document.createElement('span'); mark.textContent = item.source; imageWrap.append(mark); };
    if (articleImageURLs(item).length) {
      const image = document.createElement('span'); image.dataset.imagePending = 'true';
      image.textContent = item.source; image.alt = item.title;
      imageWrap.append(image); loadArticleImage(image, item, fallback);
    } else fallback();
    const title = document.createElement('h2'); title.textContent = item.title;
    const meta = document.createElement('div'); meta.className = 'card-meta';
    const source = document.createElement('span'); source.textContent = names[item.source];
    const time = document.createElement('time'); const date = new Date(item.published);
    if (!Number.isNaN(date.getTime())) { time.dateTime = date.toISOString(); time.textContent = new Intl.DateTimeFormat('fa-IR', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date); }
    const storyCopy = document.createElement('div'); storyCopy.className = 'story-copy';
    meta.append(source, time); storyCopy.append(meta, title); link.append(imageWrap, storyCopy); card.append(letter, link);
    articleCards.set(key, { card, signature }); desired.push(card);
  }
  for (const [key, record] of articleCards) {
    if (!retained.has(key)) { record.card.querySelector('[data-image-pending]')?.cancelImageLoad?.(); articleCards.delete(key); }
  }
  const container = $('articles');
  desired.forEach((card, index) => {
    if (container.children[index] !== card) container.insertBefore(card, container.children[index] || null);
  });
  const keep = new Set(desired);
  for (const card of [...container.children]) if (!keep.has(card)) card.remove();
  $('total').textContent = state.items.length.toLocaleString('fa-IR');
  $('empty').hidden = selected.length > 0;
  if (state.items.length && !selected.length) {
    $('empty').querySelector('h2').textContent = 'هنوز مطلبی از این منبع نداریم';
    $('empty').querySelector('p').textContent = 'منبع دیگری را انتخاب کن یا دوباره تازه‌ها را بگیر.';
  } else if (!state.items.length) {
    $('empty').querySelector('h2').textContent = 'یک رفرش تا تازه‌ترین‌ها';
    $('empty').querySelector('p').textContent = 'دکمهٔ بنفش را بزن؛ آخرین مطلب هر سه رسانه اینجا می‌آید. دفعه‌های بعد، مطالب جدید به این فهرست اضافه می‌شوند.';
  }
  $('update-time').textContent = state.lastUpdate
    ? 'آخرین بررسی موفق: ' + new Date(state.lastUpdate).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })
    : 'هنوز به‌روزرسانی نشده';
}
// The first successful response establishes a separate baseline for each source.
// Retain all baseline IDs, but display only its newest item. Later refreshes add
// entries before the most recent known entry, avoiding old posts resurfacing.
function mergeSource(current, code, incoming) {
  if (!incoming.length) return 0;
  const previous = current.sources[code];
  const incomingById = new Map(incoming.map(item => [item.id, item]));
  // Refresh metadata for saved stories too. This replaces image URLs saved by
  // older versions with the current local image proxy URL.
  current.items = current.items.map(item => {
    const latest = item.source === code ? incomingById.get(item.id) : null;
    return latest ? { ...item, ...latest, image: imageURL(latest.image) || imageURL(item.image), source: code } : item;
  });
  let fresh;
  if (!previous) fresh = incoming.slice(0, 1);
  else {
    const known = new Set(previous.seen);
    const boundary = incoming.findIndex(item => known.has(item.id));
    const candidates = boundary < 0 ? incoming : incoming.slice(0, boundary);
    fresh = candidates.filter(item => !known.has(item.id));
  }
  const existing = new Set(current.items.map(item => item.source + ':' + item.id));
  fresh = fresh.filter(item => !existing.has(code + ':' + item.id));
  current.items.unshift(...fresh.map(item => ({ ...item, source: code })));
  current.sources[code] = { seen: [...new Set([...(previous?.seen || []), ...incoming.map(item => item.id)])] };
  return fresh.length;
}
async function refresh() {
  if (activeRefresh) return;
  const generation = refreshGeneration;
  const button = $('refresh');
  button.disabled = true; button.setAttribute('aria-busy', 'true');
  $('refresh-label').textContent = 'در حال بررسی…'; $('messages').replaceChildren();
  const controller = new AbortController(); activeRefresh = controller; const timeout = setTimeout(() => controller.abort(), 45000);
  try {
    const local = ['localhost', '127.0.0.1'].includes(location.hostname);
    const result = local
      ? await readWithTimeout(NEWS_ENDPOINT, controller.signal, response => response.json(), 45000)
      : await fetchLiveNews(controller.signal);
    if (generation !== refreshGeneration) return;
    let added = 0; let success = 0; const delayed = [];
    for (const code of Object.keys(names)) {
      const source = result[code];
      if (!source || source.error || !Array.isArray(source.items) || !source.items.length) {
        message(source?.error || `پاسخی از ${names[code]} دریافت نشد.`, true);
        continue;
      }
      const items = source.items.filter(item => item && typeof item.id === 'string' && typeof item.title === 'string' && httpURL(item.url));
      if (!items.length) { message(`فهرست ${names[code]} قابل خواندن نیست.`, true); continue; }
      if (source.live === false) delayed.push(names[code]);
      added += mergeSource(state, code, items); success++;
    }
    if (success) {
      state.items.sort((a, b) => (Date.parse(b.published) || 0) - (Date.parse(a.published) || 0));
      state.lastUpdate = new Date().toISOString(); persist(); render({ retryImages: true });
      if (delayed.length) message(`دریافت لحظه‌ای ${delayed.join('، ')} در دسترس نیست؛ فایل دوره‌ای سایت نمایش داده شد و ممکن است خبرهای جدیدتر را نداشته باشد.`);
      message(added ? `${added.toLocaleString('fa-IR')} مطلب تازه به فهرست اضافه شد.` : (delayed.length ? 'در فایل موجود مطلب دیگری نیست؛ دریافت خبرهای همین لحظه تأیید نشد.' : 'بررسی شد؛ مطلب تازه‌ای منتشر نشده است.'));
    }
  } catch (error) {
    if (generation !== refreshGeneration) return;
    message(error.name === 'AbortError' ? 'دریافت بیش از حد طول کشید؛ دوباره امتحان کن.' : 'دریافت خبرها ممکن نشد؛ اتصال اینترنت را بررسی کن و دوباره تلاش کن.', true);
  } finally {
    clearTimeout(timeout);
    if (activeRefresh === controller) activeRefresh = null;
    if (generation === refreshGeneration) {
      button.disabled = false; button.removeAttribute('aria-busy');
      $('refresh-label').textContent = 'تازه‌ها رو بگیر';
    }
  }
}
document.querySelectorAll('.filter').forEach(button => button.addEventListener('click', () => {
  filter = button.dataset.filter;
  document.querySelectorAll('.filter').forEach(item => { const active = item === button; item.classList.toggle('active', active); item.setAttribute('aria-pressed', String(active)); });
  render();
}));
$('refresh').addEventListener('click', () => refresh());
$('clear-news').addEventListener('click', () => {
  refreshGeneration++;
  activeRefresh?.abort();
  activeRefresh = null;
  $('refresh').disabled = false;
  $('refresh').removeAttribute('aria-busy');
  $('refresh-label').textContent = 'تازه‌ها رو بگیر';
  state = { items: [], sources: {}, lastUpdate: null };
  $('messages').replaceChildren();
  try { localStorage.removeItem(STORAGE); }
  catch { message('پاک‌کردن سابقهٔ مرورگر ممکن نشد.', true); }
  filter = 'all';
  document.querySelectorAll('.filter').forEach(button => {
    const active = button.dataset.filter === 'all';
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  render();
  message('همهٔ مطالب نمایش‌داده‌شده پاک شدند.');
});
const backToTop = $('back-to-top');
function updateBackToTop() {
  backToTop.classList.toggle('visible', window.scrollY > 320);
}
backToTop.addEventListener('click', () => {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: 0, behavior: reducedMotion ? 'auto' : 'smooth' });
});
window.addEventListener('scroll', updateBackToTop, { passive: true });
updateBackToTop();
render();
if (storageWarning) message('ذخیرهٔ قبلی خوانده نشد؛ در این صفحه از فهرست تازه استفاده می‌شود.', true);
if (location.protocol === 'file:') message('برای دریافت خبرها، python3 server.py را اجرا کن و آدرس http://127.0.0.1:8765 را در مرورگر باز کن.', true);
