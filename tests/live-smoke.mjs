/**
 * Live pure-HTTP smoke test against live `https://api.lu.ma` (real network, ZERO API key).
 *
 * Verifies:
 *  - `discoverEvents` (SF × AI) with real detail enrichment & strict Zod schema validation
 *  - `getEvent` on a live `https://luma.com/<slug>` URL
 *  - `getCalendarEvents` on the live `fdotinc` calendar
 *  - Bounded 1-hop organizer website email discovery
 *  - Process RSS stays well below the 200 MB pure-HTTP budget
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  LumaClient,
  LumaRecordSchema,
  WebsiteEmailMiner,
  collectCandidateWebsites,
  describeLumaRecordError,
  discoverEvents,
  extractCleanEmailsFromHtml,
  getCalendarEvents,
  getEvent
} from '../src/index.js';

const RSS_LIMIT_MB = 200;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

function rssMb() {
  return Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10;
}

describe('live smoke — pure-HTTP api.lu.ma (real network, zero API key)', { timeout: 180_000 }, () => {
  let discovered = null;

  test('discoverEvents(sf × ai) returns live detail-enriched Zod-valid records', async () => {
    discovered = await discoverEvents({
      cities: ['sf'],
      categories: ['ai'],
      maxItems: 5,
      includeDetails: true,
      extractWebsiteEmails: true,
      requestDelayMs: 300
    });

    assert.ok(discovered.events.length >= 1, 'SF ai discovery must return at least 1 live event');
    assert.equal(discovered.mode, 'cities+categories');
    const ids = new Set(discovered.events.map((e) => e.eventId));
    assert.equal(ids.size, discovered.events.length, 'all returned events must be distinct');

    for (const record of discovered.events) {
      const parsed = LumaRecordSchema.safeParse(record);
      assert.equal(parsed.success, true, `record ${record.eventId} failed schema: ${describeLumaRecordError(record)}`);
      assert.match(record.eventId, /^evt-/);
      assert.equal(record.eventUrl, `https://lu.ma/${record.eventSlug}`);
      assert.equal(record.isDetailEnriched, true);
      assert.equal(record.primaryContactEmail, record.contactEmails[0] ?? null);
      for (const field of ['startAtIso', 'endAtIso', 'scrapedAt']) {
        if (record[field] !== null) assert.match(record[field], ISO_RE);
      }
      for (const email of record.contactEmails) {
        assert.doesNotMatch(email, /@2x\.|sentry\.io|wixpress|example\.com|noreply@/i);
      }
    }
    console.log(
      `[live-smoke] discovered ${discovered.events.length} SF AI events; ` +
        `with description: ${discovered.events.filter((e) => e.description).length}; ` +
        `with emails: ${discovered.events.filter((e) => e.primaryContactEmail).length}; ` +
        `domains probed: ${discovered.websiteEmailDiscovery.domainsProbed}`
    );
  });

  test('getEvent resolves a live https://luma.com/<slug> URL directly', async () => {
    assert.ok(discovered && discovered.events.length >= 1);
    const slug = discovered.events[0].eventSlug;
    const event = await getEvent(`https://luma.com/${slug}`, { extractWebsiteEmails: false });
    assert.ok(event, `live slug ${slug} must resolve`);
    assert.equal(event.eventSlug, slug);
    assert.equal(event.isDetailEnriched, true);
    assert.equal(LumaRecordSchema.safeParse(event).success, true);
  });

  test('getCalendarEvents resolves a live organizer calendar (fdotinc)', async () => {
    const res = await getCalendarEvents('https://lu.ma/fdotinc', {
      period: 'future',
      maxItems: 3,
      includeDetails: false,
      extractWebsiteEmails: false
    });
    if (!res.calendar) {
      console.warn('[live-smoke] fdotinc calendar no longer resolves — skipping calendar assertions');
      return;
    }
    assert.match(res.calendar.calendarApiId, /^cal-/);
    assert.ok(Array.isArray(res.events));
    for (const ev of res.events) {
      assert.equal(LumaRecordSchema.safeParse(ev).success, true);
    }
    console.log(`[live-smoke] calendar ${res.calendar.name} (${res.calendar.calendarApiId}) -> ${res.events.length} upcoming events`);
  });

  test('1-hop organizer website email scan stays bounded and noise-free', async () => {
    const client = new LumaClient({ requestDelayMs: 200, websiteTimeoutMs: 2500 });
    const withSite = discovered.events.find((e) => e.organizerWebsite);
    if (withSite) {
      const candidates = collectCandidateWebsites(withSite);
      if (candidates.length) {
        const miner = new WebsiteEmailMiner(client);
        const startedAt = Date.now();
        const emails = await miner.emailsFor(candidates[0]);
        const elapsed = Date.now() - startedAt;
        assert.ok(Array.isArray(emails));
        assert.ok(elapsed < 15_000, `website scan took ${elapsed}ms`);
        console.log(`[live-smoke] website ${candidates[0]} -> ${emails.length} clean emails in ${elapsed}ms`);
      }
    }
    assert.deepEqual(
      extractCleanEmailsFromHtml('<a href="mailto:tracy@tvotshow.com?subject=x">t</a> noreply@lu.ma logo@2x.webp'),
      ['tracy@tvotshow.com']
    );
  });

  test('memory footprint stays strictly under 200 MB RSS', () => {
    const mb = rssMb();
    assert.ok(mb < RSS_LIMIT_MB, `RSS ${mb} MB exceeded ${RSS_LIMIT_MB} MB pure-HTTP budget`);
    console.log(`[live-smoke] RSS after full live run: ${mb} MB`);
  });
});
