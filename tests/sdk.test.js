/**
 * Offline end-to-end tests for the public ESM SDK (`src/index.js`):
 * `discoverEvents`, `getEvent`, `getCalendarEvents`, option validation,
 * discovery routing, deduplication, pre/post filters, website email mining,
 * circuit breaker, and heap governor integration.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  InputValidationError,
  LumaRecordSchema,
  discoverEvents,
  getCalendarEvents,
  getEvent,
  normalizeSearchOptions,
  buildDiscoveryPlan
} from '../src/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, 'fixtures');
const loadSample = (name) => readFileSync(join(FIXTURES, name), 'utf-8');
const loadJson = (name) => JSON.parse(loadSample(name));

const sample02 = loadJson('02_place_sf_p1.json');
const sample03 = loadJson('03_place_sf_p2.json');
const sample04 = loadJson('04_category_ai_sf_p1.json');
const sample05 = loadJson('05_event_detail_1.json');
const sample06 = loadJson('06_event_detail_2.json');
const sample07 = loadJson('07_calendar_detail.json');
const sample08 = loadJson('08_calendar_items_future.json');
const sample09 = loadJson('09_category_search_hackathon.json');
const sample10 = loadJson('10_event_detail_paid.json');
const sample11 = loadSample('11_organizer_website_sample.html');

class FakeLumaClient {
  constructor() {
    this.calls = [];
    this.websiteEmails = new Map([['https://tvotshow.com', sample11]]);
  }

  _record(name, params) {
    this.calls.push({ name, params });
  }

  _detailFor(slug) {
    if (slug === 'finc-demoday') return structuredClone(sample05);
    if (slug === 'posthog-review-demos') return structuredClone(sample06);
    if (slug === '157p7eem') return structuredClone(sample10);
    if (slug === 'fdotinc') return structuredClone(sample07);
    const allCards = [...sample02.entries, ...sample03.entries, ...sample04.entries, ...sample08.entries, ...sample09.entries];
    const match = allCards.find((e) => e.event?.url === slug);
    if (!match) return null;
    return {
      kind: 'event',
      data: {
        ...structuredClone(match),
        description_mirror: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: `Full detail for ${match.event.name}.` }] }]
        },
        categories: [{ name: 'AI' }],
        ticket_types: [{ num_guests: 12 }]
      }
    };
  }

  async fetchCategoryEventsByCoord(params) {
    this._record('fetchCategoryEventsByCoord', params);
    if (params.query) {
      return {
        entries: structuredClone(
          sample09.entries.filter((e) => e.event.name.toLowerCase().includes(String(params.query).toLowerCase()))
        ),
        has_more: false
      };
    }
    return params.cursor
      ? { entries: [], has_more: false }
      : { entries: structuredClone(sample04.entries), has_more: true, next_cursor: 'cat-next' };
  }

  async fetchPlaceEvents(params) {
    this._record('fetchPlaceEvents', params);
    if (params.cursor === sample02.next_cursor) return { entries: structuredClone(sample03.entries), has_more: false };
    if (params.cursor) return { entries: [], has_more: false };
    return { entries: structuredClone(sample02.entries), has_more: true, next_cursor: sample02.next_cursor };
  }

  async searchCategoryGlobal(params) {
    this._record('searchCategoryGlobal', params);
    return params.cursor ? { entries: [], has_more: false } : { entries: structuredClone(sample09.entries), has_more: false };
  }

  async fetchUrlData(rawUrlOrSlug) {
    this._record('fetchUrlData', rawUrlOrSlug);
    const slug = String(rawUrlOrSlug)
      .replace(/^https?:\/\/(www\.)?(lu\.ma|luma\.com)\//, '')
      .replace(/\/+$/, '');
    if (slug === 'missing-slug') return null;
    if (slug === 'discover-place-slug') return { kind: 'discover-place', data: {} };
    return this._detailFor(slug);
  }

  async fetchCalendarItems({ calendarApiId, period, cursor }) {
    this._record('fetchCalendarItems', { calendarApiId, period, cursor });
    if (cursor) return { entries: [], has_more: false };
    if (period === 'past') return { entries: [structuredClone(sample03.entries[0])], has_more: false };
    return { entries: structuredClone(sample08.entries), has_more: false };
  }

  async fetchExternalWebsiteHtml(url) {
    this._record('fetchExternalWebsiteHtml', url);
    return this.websiteEmails.get(url) ?? '';
  }

  count(name) {
    return this.calls.filter((c) => c.name === name).length;
  }
}

describe('SDK — discoverEvents', () => {
  test('zero-config {} defaults to sf + nyc × ai and returns Zod-valid enriched events', async () => {
    const client = new FakeLumaClient();
    const res = await discoverEvents({ client });
    assert.equal(res.mode, 'default');
    assert.equal(res.stoppedReason, 'completed');
    assert.equal(res.events.length, 10);
    assert.equal(res.stats.returned, 10);
    assert.equal(res.stats.enriched, 10);
    assert.equal(res.stats.duplicatesWithinRun, 10, 'duplicate cards across SF & NYC feeds deduped');
    for (const ev of res.events) {
      assert.equal(LumaRecordSchema.safeParse(ev).success, true);
      assert.equal(ev.isDetailEnriched, true);
    }
    const tvot = res.events.find((e) => e.eventSlug === '157p7eem');
    assert.equal(tvot.primaryContactEmail, 'tracy@tvotshow.com');
    assert.deepEqual(tvot.contactEmails, ['tracy@tvotshow.com', 'partnerships@tvotshow.com']);
    assert.equal(res.websiteEmailDiscovery.emailsFound, 2);
    assert.ok(res.memoryRssMb < 250);
  });

  test('maxItems caps returned events cleanly with stoppedReason max_items_reached', async () => {
    const client = new FakeLumaClient();
    const res = await discoverEvents({ cities: ['sf'], maxItems: 3, includeDetails: false, extractWebsiteEmails: false, client });
    assert.equal(res.events.length, 3);
    assert.equal(res.stoppedReason, 'max_items_reached');
    assert.equal(client.count('fetchUrlData'), 0);
    assert.equal(client.count('fetchExternalWebsiteHtml'), 0);
  });

  test('city-only discovery paginates across page 1 and page 2 (20 distinct SF events)', async () => {
    const client = new FakeLumaClient();
    const res = await discoverEvents({ cities: ['San Francisco'], maxItems: 25, includeDetails: false, extractWebsiteEmails: false, client });
    assert.equal(res.mode, 'cities');
    assert.equal(res.events.length, 20);
    assert.equal(res.stats.pagesFetched, 2);
    assert.equal(new Set(res.events.map((e) => e.eventId)).size, 20);
  });

  test('pricingFilter: "paid" skips free cards before any detail fetch', async () => {
    const client = new FakeLumaClient();
    const res = await discoverEvents({ pricingFilter: 'paid', extractWebsiteEmails: false, client });
    assert.deepEqual(res.events.map((e) => e.eventSlug), ['157p7eem']);
    assert.equal(client.count('fetchUrlData'), 1);
    assert.equal(res.stats.filteredByPricing, 9);
  });

  test('locationType: "online" filters out offline events before detail enrichment', async () => {
    const client = new FakeLumaClient();
    const res = await discoverEvents({ locationType: 'online', extractWebsiteEmails: false, client });
    assert.equal(res.events.length, 0);
    assert.equal(client.count('fetchUrlData'), 0);
    assert.equal(res.stats.filteredByLocationType, 10);
  });

  test('excludeKeywords filters on card pre-enrichment and mustIncludeKeywords filters post-enrichment', async () => {
    const clientA = new FakeLumaClient();
    const excluded = await discoverEvents({ excludeKeywords: ['TVOT'], extractWebsiteEmails: false, client: clientA });
    assert.equal(excluded.stats.excludedByKeywords, 1);
    assert.equal(excluded.events.length, 9);

    const clientB = new FakeLumaClient();
    const included = await discoverEvents({
      directEventUrls: ['finc-demoday', 'posthog-review-demos'],
      mustIncludeKeywords: ['soldering'],
      extractWebsiteEmails: false,
      client: clientB
    });
    assert.deepEqual(included.events.map((e) => e.eventSlug), ['finc-demoday']);
    assert.equal(included.stats.filteredByMustInclude, 1);
  });

  test('keywords-only searches global categories across KEYWORD_SEARCH_CATEGORY_IDS', async () => {
    const client = new FakeLumaClient();
    const res = await discoverEvents({ keywords: 'hackathon', includeDetails: false, extractWebsiteEmails: false, client });
    assert.equal(res.mode, 'keywords');
    assert.equal(client.count('searchCategoryGlobal'), 4);
    assert.equal(res.events.length, 10);
  });

  test('directEventUrls handles missing slugs and unsupported kinds gracefully', async () => {
    const client = new FakeLumaClient();
    const res = await discoverEvents({
      directEventUrls: ['finc-demoday', 'missing-slug', 'discover-place-slug'],
      extractWebsiteEmails: false,
      client
    });
    assert.equal(res.mode, 'direct');
    assert.equal(res.events.length, 1);
    assert.equal(res.stats.directUrlsNotFound, 1);
    assert.equal(res.stats.directUrlsUnsupported, 1);
  });

  test('4 consecutive network errors trip the circuit breaker cleanly without throwing', async () => {
    const client = new FakeLumaClient();
    let failures = 0;
    client.fetchUrlData = async () => {
      failures += 1;
      throw new Error('HTTP 503');
    };
    const res = await discoverEvents({ extractWebsiteEmails: false, client });
    assert.equal(failures, 4);
    assert.equal(res.stoppedReason, 'circuit_breaker_network_errors');
    assert.equal(res.stats.detailFetchErrors, 4);
    assert.equal(res.events.length, 3);
    assert.ok(res.events.every((e) => e.isDetailEnriched === false));
  });

  test('memory governor collect() runs after pages, details, and website scans', async () => {
    const client = new FakeLumaClient();
    const memory = { stats: { forcedGc: 0 }, collect() { this.stats.forcedGc += 1; return true; } };
    const res = await discoverEvents({ client, memory });
    assert.equal(memory.stats.forcedGc, res.stats.pagesFetched + 10 + client.count('fetchExternalWebsiteHtml'));
  });

  test('validation throws InputValidationError for bad options', async () => {
    const badInputs = [
      { maxItems: 0 },
      { maxItems: 2001 },
      { requestDelayMs: -1 },
      { requestDelayMs: 5001 },
      { locationType: 'hybrid' },
      { pricingFilter: 'cheap' },
      { calendarPeriod: 'next' },
      { cities: ['atlantis'] },
      { categories: ['yoga'] },
      { directEventUrls: ['https://example.com/nope'] },
      'not-an-object',
      []
    ];
    for (const bad of badInputs) {
      await assert.rejects(() => discoverEvents(bad), (err) => err instanceof InputValidationError, JSON.stringify(bad));
    }
    const plan = buildDiscoveryPlan(normalizeSearchOptions({ cities: 'sf,nyc', categories: 'ai' }));
    assert.equal(plan.feeds.length, 2);
  });
});

describe('SDK — getEvent', () => {
  test('fetches and enriches a single event by bare slug, lu.ma URL, or luma.com URL', async () => {
    const client = new FakeLumaClient();
    const demo = await getEvent('https://luma.com/finc-demoday', { extractWebsiteEmails: false, client });
    assert.ok(demo);
    assert.equal(demo.eventId, 'evt-KRoHzdQkv1dCLJO');
    assert.equal(demo.registeredGuestsCount, 519);
    assert.equal(demo.isDetailEnriched, true);
    assert.equal(LumaRecordSchema.safeParse(demo).success, true);

    const tvot = await getEvent('https://lu.ma/157p7eem', { extractWebsiteEmails: true, client });
    assert.equal(tvot.primaryContactEmail, 'tracy@tvotshow.com');
    assert.deepEqual(tvot.contactEmails, ['tracy@tvotshow.com', 'partnerships@tvotshow.com']);
    assert.equal(tvot.minTicketPrice, 1475);
  });

  test('returns null on 404 or non-event slug (e.g. a calendar), throws on foreign URL', async () => {
    const client = new FakeLumaClient();
    assert.equal(await getEvent('missing-slug', { client }), null);
    assert.equal(await getEvent('fdotinc', { client }), null);
    await assert.rejects(() => getEvent('https://example.com/foo', { client }), InputValidationError);
  });
});

describe('SDK — getCalendarEvents', () => {
  test('resolves calendar metadata and fetches future / past / both events', async () => {
    const client = new FakeLumaClient();
    const future = await getCalendarEvents('https://lu.ma/fdotinc', { period: 'future', extractWebsiteEmails: false, client });
    assert.equal(future.calendar.calendarApiId, 'cal-iHkz5obZdong4ta');
    assert.equal(future.calendar.name, 'Founders, Inc. Events');
    assert.equal(future.calendar.followerCount, 2774);
    assert.equal(future.events.length, 3);
    assert.ok(future.events.every((e) => LumaRecordSchema.safeParse(e).success));

    const both = await getCalendarEvents('fdotinc', { period: 'both', extractWebsiteEmails: false, client });
    assert.equal(both.events.length, 4, '3 upcoming + 1 past');
  });

  test('accepts bare cal-... ID directly without extra /url lookup', async () => {
    const client = new FakeLumaClient();
    const res = await getCalendarEvents('cal-iHkz5obZdong4ta', { includeDetails: false, extractWebsiteEmails: false, client });
    assert.equal(client.count('fetchUrlData'), 0);
    assert.equal(res.calendar.calendarApiId, 'cal-iHkz5obZdong4ta');
    assert.equal(res.events.length, 3);
  });

  test('returns calendar: null on missing calendar and throws on foreign URL', async () => {
    const client = new FakeLumaClient();
    const missing = await getCalendarEvents('missing-slug', { client });
    assert.equal(missing.calendar, null);
    assert.deepEqual(missing.events, []);
    assert.equal(missing.stoppedReason, 'calendar_not_found');
    await assert.rejects(() => getCalendarEvents('https://google.com/cal', { client }), InputValidationError);
  });
});
