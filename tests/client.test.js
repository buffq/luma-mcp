/**
 * Offline unit tests for `LumaClient` — query construction, retries/backoff,
 * 404 handling, and bounded SSRF-safe external website HTML fetching.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  LumaClient,
  LUMA_API_BASE,
  LUMA_PLACES_LIST,
  LUMA_CATEGORIES_LIST,
  SKIP_WEBSITE_DOMAINS,
  extractLumaSlug,
  isCrawlableExternalWebsite,
  resolveCategoryEntry,
  resolvePlaceEntry
} from '../src/lib/luma-client.js';

const noSleep = async () => {};

function makeRes({ status = 200, json = null, text = '', headers = {}, url = '' } = {}) {
  const headerMap = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return {
    status,
    ok: status >= 200 && status < 300,
    url,
    headers: { get: (k) => headerMap.get(String(k).toLowerCase()) ?? null },
    json: async () => json,
    text: async () => text
  };
}

describe('LumaClient — HTTP contract & retries', () => {
  test('fetchPlaceEvents builds correct query params and omits null/empty params', async () => {
    const requested = [];
    const client = new LumaClient({
      requestDelayMs: 0,
      sleepFn: noSleep,
      fetchImpl: async (url, init) => {
        requested.push({ url, init });
        return makeRes({ json: { entries: [], has_more: false } });
      }
    });

    await client.fetchPlaceEvents({ placeApiId: 'discplace-BDj7GNbGlsF7Cka', query: 'ai', cursor: 'cur-1', limit: 30 });
    const parsed = new URL(requested[0].url);
    assert.equal(parsed.origin, LUMA_API_BASE);
    assert.equal(parsed.pathname, '/discover/get-paginated-events');
    assert.equal(parsed.searchParams.get('discover_place_api_id'), 'discplace-BDj7GNbGlsF7Cka');
    assert.equal(parsed.searchParams.get('query'), 'ai');
    assert.equal(parsed.searchParams.get('pagination_cursor'), 'cur-1');
    assert.equal(parsed.searchParams.get('pagination_limit'), '30');
    assert.equal(requested[0].init.headers.Origin, 'https://luma.com');
  });

  test('fetchCategoryEventsByCoord passes slug, latitude, longitude, and limit', async () => {
    const urls = [];
    const client = new LumaClient({
      requestDelayMs: 0,
      sleepFn: noSleep,
      fetchImpl: async (url) => {
        urls.push(new URL(url));
        return makeRes({ json: { entries: [], has_more: false } });
      }
    });
    await client.fetchCategoryEventsByCoord({ categorySlug: 'ai', latitude: 37.7749, longitude: -122.4194, limit: 25 });
    assert.equal(urls[0].searchParams.get('slug'), 'ai');
    assert.equal(urls[0].searchParams.get('latitude'), '37.7749');
    assert.equal(urls[0].searchParams.get('longitude'), '-122.4194');
    assert.equal(urls[0].searchParams.get('pagination_limit'), '25');
    assert.equal(urls[0].searchParams.has('query'), false);
  });

  test('searchCategoryGlobal sends full world bounding box (-85..85, -180..180)', async () => {
    const urls = [];
    const client = new LumaClient({
      requestDelayMs: 0,
      sleepFn: noSleep,
      fetchImpl: async (url) => {
        urls.push(new URL(url));
        return makeRes({ json: { entries: [], has_more: false } });
      }
    });
    await client.searchCategoryGlobal({ categoryApiId: 'cat-ai', query: 'hackathon' });
    assert.equal(urls[0].searchParams.get('discover_category_api_id'), 'cat-ai');
    assert.equal(urls[0].searchParams.get('query'), 'hackathon');
    assert.equal(urls[0].searchParams.get('south'), '-85');
    assert.equal(urls[0].searchParams.get('north'), '85');
    assert.equal(urls[0].searchParams.get('west'), '-180');
    assert.equal(urls[0].searchParams.get('east'), '180');
  });

  test('fetchUrlData extracts slug from both lu.ma & luma.com and returns null on 404 or foreign URL', async () => {
    const urls = [];
    const client = new LumaClient({
      requestDelayMs: 0,
      sleepFn: noSleep,
      fetchImpl: async (url) => {
        urls.push(new URL(url));
        if (url.includes('missing')) return makeRes({ status: 404 });
        return makeRes({ json: { kind: 'event', data: {} } });
      }
    });

    assert.equal(await client.fetchUrlData('https://example.com/nope'), null);
    assert.equal(urls.length, 0);

    const ok = await client.fetchUrlData('https://luma.com/finc-demoday?pk=abc');
    assert.equal(ok.kind, 'event');
    assert.equal(urls[0].pathname, '/url');
    assert.equal(urls[0].searchParams.get('url'), 'finc-demoday');

    const missing = await client.fetchUrlData('missing');
    assert.equal(missing, null);
  });

  test('fetchCalendarItems targets /calendar/get-items with period and cursor', async () => {
    const urls = [];
    const client = new LumaClient({
      requestDelayMs: 0,
      sleepFn: noSleep,
      fetchImpl: async (url) => {
        urls.push(new URL(url));
        return makeRes({ json: { entries: [], has_more: false } });
      }
    });
    await client.fetchCalendarItems({ calendarApiId: 'cal-123', period: 'past', cursor: 'p2', limit: 50 });
    assert.equal(urls[0].pathname, '/calendar/get-items');
    assert.equal(urls[0].searchParams.get('calendar_api_id'), 'cal-123');
    assert.equal(urls[0].searchParams.get('period'), 'past');
    assert.equal(urls[0].searchParams.get('pagination_cursor'), 'p2');
    assert.equal(urls[0].searchParams.get('pagination_limit'), '50');
  });

  test('retries on HTTP 429 (honouring Retry-After) and HTTP 503 before succeeding', async () => {
    let calls = 0;
    const sleeps = [];
    const client = new LumaClient({
      requestDelayMs: 0,
      maxRetries: 3,
      sleepFn: async (ms) => { sleeps.push(ms); },
      fetchImpl: async () => {
        calls += 1;
        if (calls === 1) return makeRes({ status: 429, headers: { 'retry-after': '2' } });
        if (calls === 2) return makeRes({ status: 503 });
        return makeRes({ status: 200, json: { ok: true } });
      }
    });

    const data = await client.getJson('/url', { url: 'test' });
    assert.deepEqual(data, { ok: true });
    assert.equal(calls, 3);
    assert.equal(sleeps[0], 2000, 'Retry-After: 2 -> 2000 ms');
    assert.ok(sleeps[1] >= 600, '503 triggers exponential backoff');
  });

  test('does NOT retry non-429 4xx responses (e.g. 400 / 403)', async () => {
    let calls = 0;
    const client = new LumaClient({
      requestDelayMs: 0,
      maxRetries: 3,
      sleepFn: noSleep,
      fetchImpl: async () => {
        calls += 1;
        return makeRes({ status: 403 });
      }
    });

    await assert.rejects(() => client.getJson('/url', { url: 'forbidden' }), /HTTP 403/);
    assert.equal(calls, 1, '403 must fail fast without retrying');
  });

  test('retries transient network throws up to maxRetries then rethrows', async () => {
    let calls = 0;
    const client = new LumaClient({
      requestDelayMs: 0,
      maxRetries: 2,
      sleepFn: noSleep,
      fetchImpl: async () => {
        calls += 1;
        throw new Error('ECONNRESET');
      }
    });

    await assert.rejects(() => client.getJson('/url', { url: 'flaky' }), /ECONNRESET/);
    assert.equal(calls, 3, 'initial attempt + 2 retries');
  });

  test('polite throttling spaces consecutive requests when requestDelayMs > 0', async () => {
    const sleeps = [];
    const client = new LumaClient({
      requestDelayMs: 250,
      sleepFn: async (ms) => { sleeps.push(ms); },
      fetchImpl: async () => makeRes({ json: { ok: true } })
    });
    await client.getJson('/a');
    await client.getJson('/b');
    assert.ok(sleeps.length >= 1);
    assert.ok(sleeps[0] > 0 && sleeps[0] <= 250);
  });
});

describe('LumaClient — bounded 1-hop external website fetch & SSRF guards', () => {
  test('skips social platforms, private IPv4/IPv6, .local/.internal before any fetch', async () => {
    let calls = 0;
    const client = new LumaClient({
      fetchImpl: async () => {
        calls += 1;
        return makeRes({ text: '<html>hello@acme.com</html>', headers: { 'content-type': 'text/html' } });
      }
    });
    const blocked = [
      'https://lu.ma/fdotinc',
      'https://www.linkedin.com/company/acme',
      'https://x.com/acme',
      'https://github.com/buffq',
      'http://10.0.0.1/',
      'http://169.254.169.254/latest/meta-data/',
      'http://172.16.0.1/',
      'http://192.168.0.1/',
      'http://[::1]/',
      'http://printer.local/',
      'http://metadata.internal/'
    ];
    for (const url of blocked) {
      assert.equal(await client.fetchExternalWebsiteHtml(url), '', url);
    }
    assert.equal(calls, 0);
    assert.ok(SKIP_WEBSITE_DOMAINS.has('lu.ma'));
  });

  test('drops redirects that land on private IPs or skipped platforms (SSRF redirect protection)', async () => {
    const client = new LumaClient({
      fetchImpl: async () =>
        makeRes({
          status: 200,
          url: 'http://169.254.169.254/latest/meta-data/',
          headers: { 'content-type': 'text/html' },
          text: '<html>secret@internal.com</html>'
        })
    });
    assert.equal(await client.fetchExternalWebsiteHtml('https://legit-company.com'), '');
  });

  test('ignores non-HTML content types (PDF, JSON, images) and non-2xx responses', async () => {
    const clientPdf = new LumaClient({
      fetchImpl: async () => makeRes({ status: 200, headers: { 'content-type': 'application/pdf' }, text: 'pdf-bytes' })
    });
    assert.equal(await clientPdf.fetchExternalWebsiteHtml('https://acme.com/deck'), '');

    const client500 = new LumaClient({
      fetchImpl: async () => makeRes({ status: 500, headers: { 'content-type': 'text/html' }, text: 'error' })
    });
    assert.equal(await client500.fetchExternalWebsiteHtml('https://acme.com'), '');
  });

  test('caps streamed response body at maxBytes and cancels reader early', async () => {
    let cancelled = false;
    let reads = 0;
    const chunk = new TextEncoder().encode('A'.repeat(1024));
    const client = new LumaClient({
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        url: 'https://bigsite.com',
        headers: { get: () => 'text/html; charset=utf-8' },
        body: {
          getReader() {
            return {
              async read() {
                reads += 1;
                if (reads > 50) return { done: true, value: undefined };
                return { done: false, value: chunk };
              },
              async cancel() {
                cancelled = true;
              }
            };
          }
        }
      })
    });

    const html = await client.fetchExternalWebsiteHtml('https://bigsite.com', 2048);
    assert.equal(html.length, 2048);
    assert.equal(cancelled, true, 'stream reader must cancel as soon as maxBytes is reached');
    assert.equal(reads, 2);
  });

  test('swallows fetch errors cleanly and returns empty string', async () => {
    const client = new LumaClient({
      fetchImpl: async () => { throw new Error('AbortError: timeout'); }
    });
    assert.equal(await client.fetchExternalWebsiteHtml('https://slow-site.com'), '');
  });
});

describe('LumaClient — lookup tables & aliases', () => {
  test('all 87 hubs and 12 categories have unique slugs and valid apiIds', () => {
    assert.equal(LUMA_PLACES_LIST.length, 87);
    assert.equal(new Set(LUMA_PLACES_LIST.map((p) => p.slug)).size, 87);
    assert.ok(LUMA_PLACES_LIST.every((p) => p.apiId.startsWith('discplace-') && typeof p.lat === 'number' && typeof p.lng === 'number'));

    assert.equal(LUMA_CATEGORIES_LIST.length, 12);
    assert.equal(new Set(LUMA_CATEGORIES_LIST.map((c) => c.slug)).size, 12);
    assert.ok(LUMA_CATEGORIES_LIST.every((c) => c.apiId.startsWith('cat-')));
  });

  test('unknown discplace- / cat- IDs pass through cleanly while unknown words return null', () => {
    const customPlace = resolvePlaceEntry('discplace-CustomFutureHub1');
    assert.equal(customPlace.apiId, 'discplace-CustomFutureHub1');
    assert.equal(customPlace.lat, null);

    const customCat = resolveCategoryEntry('cat-robotics');
    assert.equal(customCat.apiId, 'cat-robotics');

    assert.equal(resolvePlaceEntry(''), null);
    assert.equal(resolvePlaceEntry(null), null);
    assert.equal(resolveCategoryEntry(''), null);
    assert.equal(extractLumaSlug('https://lu.ma/'), null);
    assert.equal(isCrawlableExternalWebsite('https://sub.tvotshow.com/contact'), true);
  });
});
