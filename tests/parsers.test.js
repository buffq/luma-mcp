/**
 * Comprehensive offline parser, normalizer, ProseMirror, pricing, B2B email hygiene,
 * streaming `htmlparser2`, Zod schema, `WebsiteEmailMiner`, and V8 heap governor tests
 * against 11 real fixtures captured from `api.lu.ma` & organizer websites (`tests/fixtures/`).
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  centsToMajorUnit,
  cleanMultilineText,
  cleanText,
  computeRegisteredGuests,
  decodeCloudflareEmail,
  emailExtractionBackend,
  emailPriority,
  extractCleanEmailsFromHtml,
  extractCleanEmailsFromText,
  extractEmailFromMailto,
  isAssetUrl,
  isCleanBusinessEmail,
  isCrawlableCompanyWebsite,
  normalizeHostname,
  normalizeSocialUrl,
  normalizeTicketPricing,
  normalizeWebsiteUrl,
  originOf,
  parseProseMirrorDoc,
  priceObjectToMajorUnit,
  rankEmails,
  registrableDomain,
  stripUrlPunctuation,
  toIsoTimestamp,
  uniqueStrings,
  THREE_DECIMAL_CURRENCIES,
  ZERO_DECIMAL_CURRENCIES
} from '../src/utils/normalizers.js';
import { IANA_TLDS, isValidEmailTld } from '../src/utils/iana-tlds.js';
import {
  createMemoryGovernor,
  GC_MAX_BACKOFF_MS,
  GC_MIN_INTERVAL_MS,
  HEAP_SOFT_LIMIT_MB
} from '../src/lib/memory-governor.js';
import {
  MAX_DOMAIN_CACHE_ENTRIES,
  WEBSITE_DOMAIN_BUDGET_MS,
  WEBSITE_SCAN_CONCURRENCY,
  WEBSITE_TIMEOUT_MS,
  WebsiteEmailMiner
} from '../src/lib/website-miner.js';
import {
  collectCandidateWebsites,
  extractGeoAddress,
  mergeEventWithDetail,
  normalizeHost,
  normalizeHosts,
  normalizeOrganizer,
  parseCalendarDetailResponse,
  parseEventDetailResponse,
  parseListingEntry,
  resolveEventLocation
} from '../src/parsers/event-parser.js';
import { LumaRecordSchema, describeLumaRecordError, validateLumaRecord } from '../src/schemas/record-schema.js';
import {
  DEFAULT_CATEGORY_SLUGS,
  DEFAULT_CITY_SLUGS,
  InputValidationError,
  buildDiscoveryPlan,
  cardFilterReason,
  createSafeLogger,
  matchesAnyKeyword,
  matchesCardKeywords,
  matchesRecordKeywords,
  normalizeSearchOptions,
  toStringList
} from '../src/index.js';
import {
  DEFAULT_GLOBAL_HUB_SLUGS,
  LUMA_CATEGORIES_LIST,
  LUMA_PLACES_LIST,
  extractLumaSlug,
  isCrawlableExternalWebsite,
  resolveCategoryEntry,
  resolvePlaceEntry
} from '../src/lib/luma-client.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(HERE, 'fixtures');
const loadSample = (name) => readFileSync(join(FIXTURES, name), 'utf-8');
const loadJson = (name) => JSON.parse(loadSample(name));

const sample01 = loadJson('01_bootstrap_page.json');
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

/** Cloudflare-obfuscated `tracy@tvotshow.com` (first byte = XOR key). */
const cfHex = (() => {
  const key = 0x1b;
  return [key, ...Array.from('tracy@tvotshow.com').map((ch) => ch.charCodeAt(0) ^ key)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
})();

/** Fixture capture date — pricing validity windows are evaluated against this instant. */
const NOW = new Date('2026-12-04T12:00:00.000Z');
const card = (entry, options = {}) => parseListingEntry(entry, { now: NOW, ...options });
const finalize = (listingCard, detail = null, extraEmails = []) =>
  mergeEventWithDetail(listingCard, detail, extraEmails, { now: NOW });

// ---------------------------------------------------------------------------
// sample 01 — bootstrap page (87 hubs + 12 categories)
// ---------------------------------------------------------------------------
describe('01_bootstrap_page.json — 87 global hubs & 12 categories', () => {
  test('mirrors all 87 live places (slug + apiId)', () => {
    assert.equal(sample01.places.length, 87);
    assert.equal(LUMA_PLACES_LIST.length, 87);
    const liveSlugs = new Set(sample01.places.map((p) => p.place.slug));
    for (const place of LUMA_PLACES_LIST) assert.ok(liveSlugs.has(place.slug), `missing live hub ${place.slug}`);
    const liveIds = new Set(sample01.places.map((p) => p.place.api_id));
    for (const place of LUMA_PLACES_LIST) assert.ok(liveIds.has(place.apiId), `apiId drift for ${place.slug}`);
  });

  test('mirrors all 12 live categories', () => {
    assert.equal(sample01.categories.length, 12);
    assert.equal(LUMA_CATEGORIES_LIST.length, 12);
    const liveIds = sample01.categories.map((c) => c.api_id);
    for (const category of LUMA_CATEGORIES_LIST) assert.ok(liveIds.includes(category.apiId), `missing ${category.slug}`);
  });

  test('city aliases resolve cleanly (San Francisco, New York, Bangalore, Bay Area, HK, SG)', () => {
    assert.equal(resolvePlaceEntry('San Francisco').slug, 'sf');
    assert.equal(resolvePlaceEntry('Bay Area').slug, 'sf');
    assert.equal(resolvePlaceEntry('New York').slug, 'nyc');
    assert.equal(resolvePlaceEntry('Bangalore').slug, 'bengaluru');
    assert.equal(resolvePlaceEntry('Hong Kong').slug, 'hongkong');
    assert.equal(resolvePlaceEntry('SG').slug, 'singapore');
    assert.equal(resolvePlaceEntry('discplace-BDj7GNbGlsF7Cka').slug, 'sf');
    assert.equal(resolvePlaceEntry('https://lu.ma/sf').slug, 'sf');
    assert.equal(resolvePlaceEntry('Atlantis'), null);
  });

  test('category aliases resolve cleanly (Web3, ML, LLM, Food & Drink)', () => {
    assert.equal(resolveCategoryEntry('Web3').slug, 'crypto');
    assert.equal(resolveCategoryEntry('ML').slug, 'ai');
    assert.equal(resolveCategoryEntry('LLM').slug, 'ai');
    assert.equal(resolveCategoryEntry('Food & Drink').slug, 'food');
    assert.equal(resolveCategoryEntry('cat-tech').slug, 'tech');
    assert.equal(resolveCategoryEntry('yoga'), null);
  });

  test('extractLumaSlug accepts lu.ma, luma.com and bare slugs; rejects foreign hosts', () => {
    assert.equal(extractLumaSlug('https://lu.ma/finc-demoday?pk=abc'), 'finc-demoday');
    assert.equal(extractLumaSlug('https://luma.com/posthog-review-demos'), 'posthog-review-demos');
    assert.equal(extractLumaSlug(' fdotinc '), 'fdotinc');
    assert.equal(extractLumaSlug('https://example.com/finc-demoday'), null);
    assert.equal(extractLumaSlug(''), null);
  });

  test('isCrawlableExternalWebsite blocks social platforms, Luma and private hosts', () => {
    assert.equal(isCrawlableExternalWebsite('https://tvotshow.com'), true);
    assert.equal(isCrawlableExternalWebsite('https://lu.ma/fdotinc'), false);
    assert.equal(isCrawlableExternalWebsite('https://x.com/fdotinc'), false);
    assert.equal(isCrawlableExternalWebsite('http://192.168.1.10/'), false);
    assert.equal(isCrawlableExternalWebsite('http://127.0.0.1:8080/'), false);
    assert.equal(isCrawlableExternalWebsite('ftp://tvotshow.com'), false);
    assert.equal(isCrawlableExternalWebsite('not a url'), false);
  });
});

// ---------------------------------------------------------------------------
// samples 02 & 03 — San Francisco place pagination
// ---------------------------------------------------------------------------
describe('02_place_sf_p1.json / 03_place_sf_p2.json — SF city feed', () => {
  const cards02 = sample02.entries.map((e) => card(e));
  const cards03 = sample03.entries.map((e) => card(e));

  test('both pages carry 10 entries with distinct cursor-based pagination metadata', () => {
    assert.equal(sample02.entries.length, 10);
    assert.equal(sample02.has_more, true);
    assert.equal(typeof sample02.next_cursor, 'string');
    assert.equal(sample03.entries.length, 10);
    assert.equal(sample03.has_more, true);
    assert.notEqual(sample02.next_cursor, sample03.next_cursor);
  });

  test('page 2 holds 10 distinct events with zero overlap against page 1', () => {
    const ids02 = new Set(cards02.map((c) => c.eventId));
    const ids03 = new Set(cards03.map((c) => c.eventId));
    assert.equal(ids02.size, 10);
    assert.equal(ids03.size, 10);
    for (const id of ids03) assert.equal(ids02.has(id), false, `duplicate across pages: ${id}`);
  });

  test('every SF listing card parses into a Zod-valid un-enriched record', () => {
    for (const listingCard of [...cards02, ...cards03]) {
      assert.ok(listingCard);
      const record = finalize(listingCard);
      const parsed = LumaRecordSchema.safeParse(record);
      assert.equal(parsed.success, true, `${listingCard.eventId}: ${describeLumaRecordError(record)}`);
      assert.equal(record.isDetailEnriched, false);
      assert.equal(record.description, null);
      assert.equal(record.eventUrl, `https://lu.ma/${record.eventSlug}`);
      assert.equal(record.locationType, 'offline');
    }
  });

  test('Blueprint II Demo Day card: obfuscated Fort Mason address, plus plan, Stripe, socials', () => {
    const c = cards02[0];
    assert.equal(c.eventId, 'evt-KRoHzdQkv1dCLJO');
    assert.equal(c.eventSlug, 'finc-demoday');
    assert.equal(c.eventUrl, 'https://lu.ma/finc-demoday');
    assert.equal(c.title, 'Blueprint II Demo Day');
    assert.equal(c.startAtIso, '2026-12-03T20:30:00.000Z');
    assert.equal(c.endAtIso, '2026-12-04T01:00:00.000Z');
    assert.equal(c.timezone, 'America/Los_Angeles');
    assert.equal(c.venueAddress, 'Fort Mason, San Francisco, CA');
    assert.equal(c.addressVisibility, 'guests-only');
    assert.equal(c.city, 'San Francisco');
    assert.equal(c.region, 'California');
    assert.equal(c.country, 'United States');
    assert.equal(c.countryCode, 'US');
    assert.equal(c.organizerName, 'Founders, Inc. Events');
    assert.equal(c.organizerSlug, 'fdotinc');
    assert.equal(c.organizerUrl, 'https://lu.ma/fdotinc');
    assert.equal(c.organizerWebsite, 'https://f.inc');
    assert.equal(c.organizerLinkedinUrl, 'https://www.linkedin.com/company/foundersinc');
    assert.equal(c.organizerTwitterUrl, 'https://x.com/fdotinc');
    assert.equal(c.organizerInstagramUrl, 'https://www.instagram.com/fdotinc');
    assert.equal(c.organizerYoutubeUrl, 'https://www.youtube.com/@fdotinc');
    assert.equal(c.organizerTiktokUrl, null);
    assert.equal(c.organizerLumaPlan, 'plus');
    assert.equal(c.organizerStripeConnected, true);
    assert.equal(c.isFree, true);
    assert.equal(c.requireApproval, true);
    assert.equal(c.registeredGuestsCount, null);
  });

  test('Blueprint II hosts: /in/dongjinmshin and bare handles become full CRM URLs', () => {
    const hosts = cards02[0].hosts;
    assert.equal(hosts.length, 11);
    assert.equal(hosts[0].name, 'Mike Shin');
    assert.equal(hosts[0].linkedinUrl, 'https://www.linkedin.com/in/dongjinmshin');
    assert.equal(hosts[0].twitterUrl, 'https://x.com/mdjshin');
    assert.equal(hosts[3].website, 'https://adriannalakatos.com');
    assert.equal(hosts[8].website, 'https://dante.co');
    assert.equal(hosts[10].linkedinUrl, 'https://www.linkedin.com/company/foundersinc');
    assert.equal(hosts[2].youtubeUrl, null);
  });

  test('$15 sold-out "Book Swap+ Movie Night!" parses price OBJECT { cents: 1500, currency: usd }', () => {
    const c = cards02[9];
    assert.equal(c.title, 'Book Swap+ Movie Night!');
    assert.equal(c.isFree, false);
    assert.equal(c.minTicketPrice, 15);
    assert.equal(c.maxTicketPrice, 15);
    assert.equal(c.currency, 'USD');
    assert.equal(c.isSoldOut, true);
    assert.equal(c.registeredGuestsCount, 55);
    assert.equal(c.addressVisibility, 'public');
    assert.equal(c.organizerStripeConnected, true);
  });

  test('free sold-out event keeps isFree true + isSoldOut true', () => {
    const c = cards02[4];
    assert.equal(c.isFree, true);
    assert.equal(c.isSoldOut, true);
    assert.equal(c.minTicketPrice, null);
    assert.equal(c.city, 'Stanford');
    assert.equal(c.registeredGuestsCount, null);
  });

  test('guest_count > 0 is surfaced on un-enriched cards (735 / 220 / 297 / 168)', () => {
    assert.equal(cards02[2].registeredGuestsCount, 735);
    assert.equal(cards02[5].registeredGuestsCount, 220);
    assert.equal(cards02[6].registeredGuestsCount, 297);
    assert.equal(cards02[8].registeredGuestsCount, 168);
  });

  test('personal calendar falls back to primary host identity', () => {
    const c = cards02[7];
    assert.equal(c.organizerName, 'Swaraj Agarwal');
    assert.equal(c.organizerSlug, null);
    assert.equal(c.organizerUrl, null);
    assert.equal(c.organizerLumaPlan, 'free');
    assert.equal(c.organizerStripeConnected, false);
    assert.equal(c.hosts.length, 6);
    assert.equal(c.hosts[3].website, 'https://lorraineruppert.com');
  });

  test('event with zero hosts keeps its organization as organizer', () => {
    const c = cards02[8];
    assert.deepEqual(c.hosts, []);
    assert.equal(c.organizerName, 'The Berkeley Forum');
    assert.equal(c.organizerUrl, 'https://lu.ma/berkeleyforum');
  });

  test('page 2: $22 paid "END OF YEAR DAY BOX"', () => {
    const c = cards03[7];
    assert.equal(c.title, 'END OF YEAR DAY BOX');
    assert.equal(c.isFree, false);
    assert.equal(c.minTicketPrice, 22);
    assert.equal(c.maxTicketPrice, 22);
    assert.equal(c.currency, 'USD');
    assert.equal(c.isSoldOut, false);
  });

  test('page 2: localized null + shown mode uses full_address; obfuscated uses sublocality', () => {
    assert.equal(cards03[0].venueAddress, 'James Flood Building, 870 Market St, San Francisco, CA 94102, USA');
    assert.equal(cards03[1].venueAddress, 'Embarcadero, San Francisco, CA');
    assert.equal(cards03[1].addressVisibility, 'guests-only');
  });

  test('page 2: "Sapiens" card is identical across city and global feeds (dedupe stability)', () => {
    const from03 = cards03[3];
    const from09 = card(sample09.entries[9]);
    assert.equal(from03.eventId, from09.eventId);
    assert.equal(from03.title, from09.title);
    assert.equal(from03.venueAddress, from09.venueAddress);
  });
});

// ---------------------------------------------------------------------------
// sample 04 — category ai @ SF
// ---------------------------------------------------------------------------
describe('04_category_ai_sf_p1.json — category feed anchored at SF coordinates', () => {
  test('TVOT SF 2026 parses $1,475–$1,675 USD price objects & AI category tag', () => {
    assert.equal(sample04.entries.length, 10);
    const c = card(sample04.entries[0], { categoryName: 'AI' });
    assert.equal(c.title, 'TVOT SF 2026');
    assert.equal(c.eventId, 'evt-j8cClM9ecwcrLRY');
    assert.equal(c.isFree, false);
    assert.equal(c.minTicketPrice, 1475);
    assert.equal(c.maxTicketPrice, 1675);
    assert.equal(c.currency, 'USD');
    assert.equal(c.organizerStripeConnected, true);
    assert.equal(c.organizerWebsite, 'https://tvotshow.com');
    assert.deepEqual(c.categories, ['AI']);
  });

  test('featured_city is null on category feeds but geo resolves city & region', () => {
    const c = card(sample04.entries[0]);
    assert.equal(sample04.entries[0].featured_city, null);
    assert.equal(c.city, 'San Francisco');
    assert.equal(c.region, 'California');
  });

  test('localized.en.full_address beats full_address and short_address', () => {
    const entry = structuredClone(sample04.entries[4]);
    entry.event.geo_address_info.localized.en.full_address = 'LOCALIZED EN FULL ADDRESS';
    entry.event.geo_address_info.full_address = 'FALLBACK FULL ADDRESS';
    assert.equal(card(entry).venueAddress, 'LOCALIZED EN FULL ADDRESS');
    delete entry.event.geo_address_info.localized.en.full_address;
    assert.equal(card(entry).venueAddress, 'FALLBACK FULL ADDRESS');
    entry.event.geo_address_info.localized.en.short_address = 'LOCALIZED SHORT';
    delete entry.event.geo_address_info.full_address;
    assert.equal(card(entry).venueAddress, 'LOCALIZED SHORT');
  });

  test('every category-feed card validates; obfuscated San Mateo resolves cleanly', () => {
    const cards = sample04.entries.map((e) => card(e));
    for (const c of cards) assert.equal(LumaRecordSchema.safeParse(finalize(c)).success, true, c.eventId);
    assert.equal(cards[9].venueAddress, 'North Central, San Mateo, CA');
    assert.equal(cards[9].city, 'San Mateo');
    assert.equal(cards[4].city, 'Palo Alto');
  });
});

// ---------------------------------------------------------------------------
// samples 05 & 06 — event detail
// ---------------------------------------------------------------------------
describe('05_event_detail_1.json — Blueprint II Demo Day detail', () => {
  const detail = parseEventDetailResponse(sample05, { now: NOW });
  const merged = finalize(card(sample02.entries[0]), detail);

  test('parses kind:"event" into detail record and rejects non-event payloads', () => {
    assert.ok(detail);
    assert.equal(detail.isDetailEnriched, true);
    assert.equal(detail.eventId, 'evt-KRoHzdQkv1dCLJO');
    assert.equal(parseEventDetailResponse({ kind: 'calendar', data: {} }), null);
    assert.equal(parseEventDetailResponse(null), null);
    assert.equal(parseEventDetailResponse({ kind: 'event' }), null);
  });

  test('hidden guest count unlocked: 85 + 426 + 8 = 519 while guest_count is 0', () => {
    assert.equal(sample05.data.guest_count, 0);
    assert.equal(sample05.data.event.show_guest_list, false);
    assert.equal(detail.registeredGuestsCount, 519);
    assert.equal(merged.registeredGuestsCount, 519);
  });

  test('ProseMirror AST renders lossless plain text without glued paragraphs or split bold words', () => {
    const text = detail.description;
    assert.ok(text.startsWith('Blueprint II Demo Day\n\nAfter 10 weeks of building, testing, soldering, and shipping, the Blueprint II founders are ready to show what they’ve built.'));
    assert.ok(!text.includes('the  Blueprint'));
    assert.ok(text.includes('1:00 PM — Opening Remarks\nKickoff from Founders Inc.'));
    assert.ok(text.includes('Attendance is by approval only.\n\nFounders, Inc. backs early-stage founders'));
    assert.ok(!text.includes('\n\n\n'));
    assert.equal(text, text.trim());
  });

  test('categories, pricing, plan, Stripe and socials propagate from detail payload', () => {
    assert.deepEqual(detail.categories, ['Tech']);
    assert.equal(detail.isFree, true);
    assert.equal(detail.requireApproval, true);
    assert.equal(detail.organizerLumaPlan, 'plus');
    assert.equal(detail.organizerStripeConnected, true);
    assert.equal(detail.hosts.length, 11);
  });

  test('merged record passes LumaRecordSchema and strips internal helper keys', () => {
    const parsed = LumaRecordSchema.safeParse(merged);
    assert.equal(parsed.success, true, describeLumaRecordError(merged));
    assert.equal('descriptionLinks' in parsed.data, false);
    assert.equal('descriptionEmails' in parsed.data, false);
    assert.equal(parsed.data.isDetailEnriched, true);
  });
});

describe('06_event_detail_2.json — PostHog x Greptile detail', () => {
  const detail = parseEventDetailResponse(sample06, { now: NOW });
  const merged = finalize(card(sample02.entries[1]), detail);

  test('260 hidden registered guests and AI category', () => {
    assert.equal(sample06.data.guest_count, 0);
    assert.equal(detail.registeredGuestsCount, 260);
    assert.deepEqual(detail.categories, ['AI']);
    assert.equal(merged.registeredGuestsCount, 260);
  });

  test('organizer + host socials and websites normalized cleanly', () => {
    assert.equal(detail.organizerName, 'PostHog');
    assert.equal(detail.organizerWebsite, 'https://posthog.com');
    assert.equal(detail.organizerLinkedinUrl, 'https://www.linkedin.com/company/posthog');
    assert.equal(detail.organizerTwitterUrl, 'https://x.com/posthog');
    assert.equal(detail.organizerInstagramUrl, 'https://www.instagram.com/teamposthog');
    assert.equal(detail.organizerYoutubeUrl, 'https://www.youtube.com/@posthog');
    assert.equal(detail.organizerTiktokUrl, 'https://www.tiktok.com/@teamposthog');
    assert.equal(detail.organizerStripeConnected, false);
    assert.equal(detail.hosts[0].name, 'Greptile');
    assert.equal(detail.hosts[0].website, 'https://www.greptile.com');
  });

  test('ProseMirror link marks collected and inline links never split words', () => {
    assert.deepEqual(detail.descriptionLinks, ['https://posthog.com', 'https://greptile.com']);
    assert.ok(detail.description.includes('team members from PostHog and Greptile for demo feedback'));
    assert.equal(LumaRecordSchema.safeParse(merged).success, true);
  });

  test('collectCandidateWebsites prioritizes organizer then host sites (max 2, host-deduped)', () => {
    assert.deepEqual(collectCandidateWebsites(merged, detail.descriptionLinks), ['https://posthog.com', 'https://www.greptile.com']);
    assert.deepEqual(
      collectCandidateWebsites({ organizerWebsite: null, hosts: [] }, ['https://lu.ma/x', 'https://x.com/y', 'https://cdn.example.com/a.png', 'https://tvotshow.com/page']),
      ['https://tvotshow.com']
    );
    assert.deepEqual(collectCandidateWebsites(null, []), []);
  });
});

// ---------------------------------------------------------------------------
// samples 07 & 08 — calendar
// ---------------------------------------------------------------------------
describe('07_calendar_detail.json / 08_calendar_items_future.json — calendar flow', () => {
  test('kind:"calendar" resolves calendarApiId, slug, website and audience metrics', () => {
    const cal = parseCalendarDetailResponse(sample07);
    assert.equal(cal.calendarApiId, 'cal-iHkz5obZdong4ta');
    assert.equal(cal.slug, 'fdotinc');
    assert.equal(cal.name, 'Founders, Inc. Events');
    assert.equal(cal.website, 'https://f.inc');
    assert.equal(cal.followerCount, 2774);
    assert.equal(cal.upcomingEventCount, 3);
    assert.equal(cal.upcomingEntries.length, 3);
    assert.equal(cal.upcomingHasMore, false);
    assert.equal(parseCalendarDetailResponse(sample05), null);
  });

  test('embedded upcoming.entries parse identically to discover cards', () => {
    const c = card(sample07.data.upcoming.entries[0]);
    assert.equal(c.eventId, 'evt-KRoHzdQkv1dCLJO');
    assert.equal(c.title, 'Blueprint II Demo Day');
  });

  test('get-items entries (api_id calev-…) unwrap to canonical evt- IDs', () => {
    const cards = sample08.entries.map((e) => card(e));
    for (const [i, c] of cards.entries()) {
      assert.ok(sample08.entries[i].api_id.startsWith('calev-'));
      assert.match(c.eventId, /^evt-/);
      assert.equal(LumaRecordSchema.safeParse(finalize(c)).success, true);
    }
  });

  test('calendar card with featured_city null resolves geo + coordinates', () => {
    const c = card(sample08.entries[2]);
    assert.equal(c.venueAddress, 'Founders, Inc. | San Francisco Lab, 2 Marina Blvd B300, San Francisco, CA 94123, USA');
    assert.equal(c.city, 'San Francisco');
    assert.equal(c.hosts.length, 10);
  });
});

// ---------------------------------------------------------------------------
// sample 09 — global category keyword search
// ---------------------------------------------------------------------------
describe('09_category_search_hackathon.json — global "hackathon" search', () => {
  const cards = sample09.entries.map((e) => card(e));

  test('10 global entries all pass LumaRecordSchema', () => {
    assert.equal(cards.length, 10);
    for (const c of cards) assert.equal(LumaRecordSchema.safeParse(finalize(c)).success, true, c.eventId);
  });

  test('Bengaluru prefers localized.en address over non-English localization', () => {
    const c = cards[0];
    assert.equal(c.city, 'Bengaluru');
    assert.equal(c.countryCode, 'IN');
    assert.equal(c.registeredGuestsCount, 261);
    assert.equal(c.organizerName, 'Sanskruti Joshi');
  });

  test('Paris (FR), Toronto (CA), London (GB) obfuscated and shown variants', () => {
    assert.equal(cards[1].venueAddress, 'Porte-Saint-Denis, Paris, France');
    assert.equal(cards[1].countryCode, 'FR');
    assert.equal(cards[4].countryCode, 'CA');
    assert.equal(cards[7].venueAddress, 'London, United Kingdom');
    assert.equal(cards[7].addressVisibility, 'guests-only');
  });

  test('minimal obfuscated geo { mode: "obfuscated" } never fabricates an address', () => {
    const c = cards[2];
    assert.equal(c.venueAddress, null);
    assert.equal(c.city, null);
    assert.equal(c.organizerName, "Hack-Nation's Global AI Hackathons");
    assert.equal(c.organizerLumaPlan, 'plus');
  });
});

// ---------------------------------------------------------------------------
// samples 10 & 11 — paid conference + organizer website emails
// ---------------------------------------------------------------------------
describe('10_event_detail_paid.json & 11_organizer_website_sample.html', () => {
  const detail = parseEventDetailResponse(sample10, { now: NOW });
  const merged = finalize(card(sample04.entries[0], { categoryName: 'AI' }), detail);
  const websiteEmails = extractCleanEmailsFromHtml(sample11);

  test('ticket_info.price / max_price objects resolve to $1,475–$1,675 USD', () => {
    assert.equal(detail.minTicketPrice, 1475);
    assert.equal(detail.maxTicketPrice, 1675);
    assert.equal(detail.currency, 'USD');
    assert.equal(detail.isFree, false);
  });

  test('expired early-bird tiers ignored after valid_end_at, active before expiry', () => {
    const aug = normalizeTicketPricing(sample10.data.ticket_info, sample10.data.ticket_types, {
      now: Date.parse('2026-08-01T00:00:00Z')
    });
    assert.equal(aug.minTicketPrice, 875);
    assert.equal(aug.maxTicketPrice, 1675);
    const oct = normalizeTicketPricing(sample10.data.ticket_info, sample10.data.ticket_types, {
      now: Date.parse('2026-10-15T00:00:00Z')
    });
    assert.equal(oct.minTicketPrice, 1275);
  });

  test('hidden guest count across 5 paid tiers sums to 27 (4 + 0 + 2 + 19 + 2)', () => {
    assert.equal(detail.registeredGuestsCount, 27);
  });

  test('public 103 Montgomery St address + Stripe commercial signal', () => {
    assert.equal(detail.venueAddress, '103 Montgomery St, San Francisco, CA 94129, USA');
    assert.equal(detail.organizerStripeConnected, true);
    assert.equal(detail.hosts[0].linkedinUrl, 'https://www.linkedin.com/in/TRACYSWEDLOW');
  });

  test('ProseMirror preserves inline bold words and captures raw MORE INFO link', () => {
    assert.ok(detail.description.includes('in THE PRESIDIO, December 2nd and 3rd.'));
    assert.deepEqual(detail.descriptionLinks, ['https://tvotshow.com']);
    assert.deepEqual(collectCandidateWebsites(merged, detail.descriptionLinks), ['https://tvotshow.com']);
  });

  test('sample 11 HTML: exactly tracy@ and partnerships@ survive all false-positive traps', () => {
    assert.deepEqual(websiteEmails, ['tracy@tvotshow.com', 'partnerships@tvotshow.com']);
    const record = finalize(card(sample04.entries[0]), detail, websiteEmails);
    assert.equal(record.primaryContactEmail, 'tracy@tvotshow.com');
    assert.equal(LumaRecordSchema.safeParse(record).success, true);
  });
});

// ---------------------------------------------------------------------------
// normalizeSocialUrl & normalizeWebsiteUrl
// ---------------------------------------------------------------------------
describe('normalizeSocialUrl & normalizeWebsiteUrl', () => {
  test('returns null for empty, whitespace, "null", "/", "@"', () => {
    for (const raw of ['', '   ', 'null', 'N/A', '-', '/', '@']) {
      assert.equal(normalizeSocialUrl(raw, 'linkedin'), null);
      assert.equal(normalizeSocialUrl(raw, 'twitter'), null);
    }
    assert.equal(normalizeSocialUrl(null, 'twitter'), null);
    assert.equal(normalizeSocialUrl(undefined, 'website'), null);
  });

  test('linkedin canonicalizes /company/, /in/, /school/, /pub/ and bare handles', () => {
    assert.equal(normalizeSocialUrl('/company/foundersinc', 'linkedin'), 'https://www.linkedin.com/company/foundersinc');
    assert.equal(normalizeSocialUrl('/in/tracyswedlow', 'linkedin'), 'https://www.linkedin.com/in/tracyswedlow');
    assert.equal(normalizeSocialUrl('/school/stanford', 'linkedin'), 'https://www.linkedin.com/school/stanford');
    assert.equal(normalizeSocialUrl('@fdotinc', 'linkedin'), 'https://www.linkedin.com/in/fdotinc');
    assert.equal(normalizeSocialUrl('https://www.linkedin.com/company/acme?trk=public_profile', 'linkedin'), 'https://www.linkedin.com/company/acme');
  });

  test('twitter, instagram, youtube, and tiktok handles canonicalize properly', () => {
    assert.equal(normalizeSocialUrl('@fdotinc', 'twitter'), 'https://x.com/fdotinc');
    assert.equal(normalizeSocialUrl('x.com/PostHog?s=20', 'twitter'), 'https://x.com/PostHog');
    assert.equal(normalizeSocialUrl('teamposthog', 'instagram'), 'https://www.instagram.com/teamposthog');
    assert.equal(normalizeSocialUrl('fdotinc', 'youtube'), 'https://www.youtube.com/@fdotinc');
    assert.equal(normalizeSocialUrl('channel/UC123', 'youtube'), 'https://www.youtube.com/channel/UC123');
    assert.equal(normalizeSocialUrl('c/somechannel', 'youtube'), 'https://www.youtube.com/c/somechannel');
    assert.equal(normalizeSocialUrl('user/legacy', 'youtube'), 'https://www.youtube.com/user/legacy');
    assert.equal(normalizeSocialUrl('teamposthog', 'tiktok'), 'https://www.tiktok.com/@teamposthog');
  });

  test('website normalizer adds https://, drops tracking params, and rejects invalid TLDs/hosts', () => {
    assert.equal(normalizeSocialUrl('justmovetosf.com', 'website'), 'https://justmovetosf.com');
    assert.equal(normalizeWebsiteUrl('http://f.inc/?utm_source=luma'), 'https://f.inc');
    assert.equal(normalizeWebsiteUrl('not a website'), null);
    assert.equal(normalizeWebsiteUrl('mailto:info@x.com'), null);
    assert.equal(normalizeWebsiteUrl('ftp://x.com'), null);
    assert.equal(normalizeWebsiteUrl('localhost:3000'), null);
    assert.equal(normalizeWebsiteUrl('192.168.1.1'), null);
    assert.equal(normalizeSocialUrl('https://x.com/a', 'unknown-platform'), null);
  });
});

// ---------------------------------------------------------------------------
// parseProseMirrorDoc edge cases
// ---------------------------------------------------------------------------
describe('parseProseMirrorDoc — synthetic ASTs', () => {
  test('null / non-doc / empty paragraph returns { text: null, links: [], emails: [] }', () => {
    assert.deepEqual(parseProseMirrorDoc(null), { text: null, links: [], emails: [] });
    assert.deepEqual(parseProseMirrorDoc('x'), { text: null, links: [], emails: [] });
    assert.deepEqual(parseProseMirrorDoc({ type: 'doc', content: [] }), { text: null, links: [], emails: [] });
    assert.deepEqual(parseProseMirrorDoc({ type: 'doc', content: [{ type: 'paragraph' }] }), { text: null, links: [], emails: [] });
  });

  test('renders ordered lists, blockquotes, code blocks, URLs, and mailto links', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'ordered_list', content: [{ type: 'list_item', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'First' }] }] }, { type: 'list_item', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Second', marks: [{ type: 'italic' }] }] }] }] },
        { type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Quoted line' }] }] },
        { type: 'code_block', content: [{ type: 'text', text: 'const x = 1;\nconst y = 2;' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Visit https://example.com/path?q=1, then https://tvotshow.com. ' }, { type: 'text', text: 'Contact', marks: [{ type: 'link', attrs: { href: 'https://lu.ma/fdotinc' } }] }, { type: 'text', text: ' or ' }, { type: 'text', text: 'mail', marks: [{ type: 'link', attrs: { href: 'mailto:hello@acme.com?subject=Hi' } }] }, { type: 'text', text: '.' }] },
        { type: 'horizontal_rule' },
        { type: 'paragraph', content: [{ type: 'text', text: 'After rule' }] }
      ]
    };
    const { text, links, emails } = parseProseMirrorDoc(doc);
    assert.equal(text, 'First\nSecond\n\nQuoted line\n\nconst x = 1;\nconst y = 2;\n\nVisit https://example.com/path?q=1, then https://tvotshow.com. Contact or mail.\n\nAfter rule');
    assert.deepEqual(links, ['https://example.com/path?q=1', 'https://tvotshow.com', 'https://lu.ma/fdotinc']);
    assert.deepEqual(emails, ['hello@acme.com']);
  });

  test('renders table rows, image alt text, mention labels, and collapses 3+ newlines', () => {
    const doc = {
      type: 'doc',
      content: [
        {
          type: 'table',
          content: [
            { type: 'tableRow', content: [{ type: 'tableHeader', content: [{ type: 'text', text: 'Time' }] }, { type: 'tableHeader', content: [{ type: 'text', text: 'Speaker' }] }] },
            { type: 'tableRow', content: [{ type: 'tableCell', content: [{ type: 'text', text: '6pm' }] }, { type: 'tableCell', content: [{ type: 'mention', attrs: { label: '@alice' } }] }] }
          ]
        },
        { type: 'image', attrs: { alt: 'Venue map' } },
        { type: 'paragraph', content: [{ type: 'text', text: 'Super' }, { type: 'text', text: 'cali', marks: [{ type: 'bold' }] }, { type: 'text', text: 'fragilistic' }] },
        { type: 'paragraph', content: [{ type: 'hard_break' }, { type: 'hard_break' }, { type: 'hard_break' }, { type: 'text', text: 'x' }] }
      ]
    };
    const { text } = parseProseMirrorDoc(doc);
    assert.ok(text.includes('Time | Speaker\n6pm | @alice'));
    assert.ok(text.includes('Venue map'));
    assert.ok(text.includes('Supercalifragilistic\n\nx'));
  });
});

// ---------------------------------------------------------------------------
// currency & pricing
// ---------------------------------------------------------------------------
describe('normalizeTicketPricing / centsToMajorUnit', () => {
  test('zero-decimal (JPY/KRW), two-decimal (USD/EUR), and three-decimal (KWD) currencies', () => {
    assert.equal(centsToMajorUnit(5000, 'jpy'), 5000);
    assert.equal(centsToMajorUnit(15000, 'KRW'), 15000);
    assert.equal(centsToMajorUnit(12345, 'eur'), 123.45);
    assert.equal(centsToMajorUnit(1234, 'kwd'), 1.234);
    assert.equal(centsToMajorUnit(147500, 'usd'), 1475);
    assert.equal(centsToMajorUnit(null, 'usd'), null);
    assert.equal(centsToMajorUnit(-5, 'usd'), null);
    assert.equal(priceObjectToMajorUnit(2500), 25);
    assert.equal(priceObjectToMajorUnit('bad'), null);
    assert.equal(ZERO_DECIMAL_CURRENCIES.size, 16);
    assert.equal(THREE_DECIMAL_CURRENCIES.size, 7);
  });

  test('JPY price object resolves to 5000 JPY with max defaulting to min', () => {
    const p = normalizeTicketPricing({ price: { cents: 5000, currency: 'jpy' }, is_free: false, max_price: null, is_sold_out: false, require_approval: false });
    assert.deepEqual(p, { minTicketPrice: 5000, maxTicketPrice: 5000, currency: 'JPY', isFree: false, isSoldOut: false, requireApproval: false });
  });

  test('active tiers raise maxTicketPrice and ignore disabled/hidden/future tiers', () => {
    const p = normalizeTicketPricing({}, [
      { cents: 3000, currency: 'usd', is_disabled: true },
      { cents: 990, currency: 'usd', is_hidden: true },
      { cents: 500, currency: 'usd', valid_start_at: '2099-01-01T00:00:00Z' },
      { cents: 2000, currency: 'usd', require_approval: true },
      { cents: 5000, currency: 'usd' }
    ]);
    assert.equal(p.minTicketPrice, 20);
    assert.equal(p.maxTicketPrice, 50);
    assert.equal(p.currency, 'USD');
    assert.equal(p.requireApproval, true);
  });

  test('all-free active tiers infer isFree true; all-zero spots_remaining infers isSoldOut', () => {
    assert.equal(normalizeTicketPricing({}, [{ type: 'free' }]).isFree, true);
    assert.equal(normalizeTicketPricing(null).isFree, null);
    assert.equal(normalizeTicketPricing({ is_free: true }, [{ cents: 100, currency: 'usd' }]).isFree, true);
    assert.equal(normalizeTicketPricing({}, [{ cents: 100, currency: 'usd', spots_remaining: 0 }]).isSoldOut, true);
  });
});

// ---------------------------------------------------------------------------
// computeRegisteredGuests
// ---------------------------------------------------------------------------
describe('computeRegisteredGuests', () => {
  test('sums ticket_types[].num_guests on fixtures 05, 06, 10', () => {
    assert.equal(computeRegisteredGuests(sample05.data), 519);
    assert.equal(computeRegisteredGuests(sample06.data), 260);
    assert.equal(computeRegisteredGuests(sample10.data), 27);
  });

  test('falls back to num_tickets_registered, takes max with guest_count, respects ticket_count', () => {
    assert.equal(computeRegisteredGuests({ guest_count: 0, ticket_types: [{ num_guests: null, num_tickets_registered: 30 }, { num_guests: 3 }] }), 33);
    assert.equal(computeRegisteredGuests({ guest_count: 100, ticket_types: [{ num_guests: 50 }] }), 100);
    assert.equal(computeRegisteredGuests({ guest_count: 0, ticket_types: [{ num_guests: 0 }] }), 0);
    assert.equal(computeRegisteredGuests({ guest_count: 0, ticket_count: 12 }), 12);
  });

  test('returns null for un-enriched cards with guest_count 0, and 0 when detail-enriched', () => {
    assert.equal(computeRegisteredGuests({ guest_count: 0 }), null);
    assert.equal(computeRegisteredGuests({ guest_count: 0 }, { isDetailEnriched: false }), null);
    assert.equal(computeRegisteredGuests(null), null);
    assert.equal(computeRegisteredGuests({ guest_count: 0 }, { isDetailEnriched: true }), 0);
  });
});

// ---------------------------------------------------------------------------
// B2B email hygiene & streaming htmlparser2
// ---------------------------------------------------------------------------
describe('B2B email extraction, IANA TLD hygiene & streaming htmlparser2', () => {
  test('IANA TLD set has 1400+ entries and rejects non-TLD suffixes & punycode', () => {
    assert.ok(IANA_TLDS.size >= 1400);
    assert.equal(isValidEmailTld('com'), true);
    assert.equal(isValidEmailTld('ai'), true);
    assert.equal(isValidEmailTld('sophone'), false);
    assert.equal(isValidEmailTld('png'), false);
    assert.equal(isValidEmailTld('xn--p1ai'), false);
    assert.equal(isValidEmailTld(null), false);
  });

  test('rejects retina assets, Sentry DSNs, Wixpress, placeholders, and noreply addresses', () => {
    const dirty = [
      'Ritual-Ads-Logo-Stacked-White@15x-8-2-scaled.png',
      'hero-banner@2x.webp',
      'logo@3x.jpg',
      '9f8a7b6c5d4e@o123456.ingest.sentry.io',
      'abc@sentry-next.wixpress.com',
      'user@example.com',
      'noreply@lu.ma',
      'no-reply@acme.com',
      'donotreply@acme.com',
      'x@test.com',
      'someone@yourdomain.com',
      'billing@stripe.com'
    ];
    for (const email of dirty) assert.equal(isCleanBusinessEmail(email), false, email);
    assert.deepEqual(extractCleanEmailsFromText(dirty.join(' ')), []);
  });

  test('rejects template placeholders, invalid TLDs, and glued social handles while keeping real mailboxes', () => {
    const dirty = [
      'you@company.com',
      'name@brand.com',
      'jane.doe@brand.com',
      'john.doe@brand.com',
      'username@brand.com',
      'instagram@moms.who.ai',
      'saksena@humanic.sophone',
      'clubresourcesaboutpartnerships@moms.who.aiapply',
      '.leadingdot@acme.com',
      'double..dot@acme.com'
    ];
    for (const email of dirty) assert.equal(isCleanBusinessEmail(email), false, email);
    for (const email of ['annesophie@everyone.ai', 'katie@momswhoai.club', 'contact@superset.com', 'dantelentinics@gmail.com', 'first.last+tag@sub.acme.io']) {
      assert.equal(isCleanBusinessEmail(email), true, email);
    }
  });

  test('preferredDomains ranks on-domain and freemail mailboxes ahead of off-domain template contacts', () => {
    assert.equal(registrableDomain('a.b.tvotshow.com'), 'tvotshow.com');
    assert.equal(registrableDomain('acme.co.uk'), 'acme.co.uk');
    assert.equal(registrableDomain('sub.acme.co.uk'), 'acme.co.uk');
    const html = '<p>Demo: jane.smick@futuretechsummit2024.com, sponsors@futuretechsummit2024.com</p><a href="mailto:hello@organizer.com">mail</a> <span>founder@organizer.com</span> dante@gmail.com';
    assert.deepEqual(extractCleanEmailsFromHtml(html, { siteUrl: 'https://organizer.com' }), [
      'hello@organizer.com',
      'founder@organizer.com',
      'dante@gmail.com',
      'jane.smick@futuretechsummit2024.com',
      'sponsors@futuretechsummit2024.com'
    ]);
  });

  test('emailPriority & rankEmails put decision-makers ahead of generic and support roles', () => {
    assert.equal(emailPriority('founder@acme.com'), 0);
    assert.equal(emailPriority('team@acme.com'), 1);
    assert.equal(emailPriority('support@acme.com'), 2);
    assert.deepEqual(
      rankEmails(['support@x.com', 'Tracy@X.com', 'PARTNERSHIPS@X.com', 'info@x.com', 'tracy@x.com', 'privacy@x.com', 'team@x.com']),
      ['tracy@x.com', 'partnerships@x.com', 'info@x.com', 'team@x.com', 'support@x.com', 'privacy@x.com']
    );
  });

  test('mailto parsing strips query strings & URL-decodes; Cloudflare XOR hex decodes cleanly', () => {
    assert.equal(extractEmailFromMailto('mailto:tracy@tvotshow.com?subject=TVOT%20Inquiry'), 'tracy@tvotshow.com');
    assert.equal(extractEmailFromMailto('mailto:info%40acme.com'), 'info@acme.com');
    assert.equal(extractEmailFromMailto('https://acme.com'), null);
    assert.equal(extractEmailFromMailto('mailto:noreply@lu.ma'), null);
    assert.equal(decodeCloudflareEmail('75'), null);
    assert.equal(decodeCloudflareEmail('zz'), null);
    assert.equal(decodeCloudflareEmail(cfHex), 'tracy@tvotshow.com');
    const html = `<p><a href="/cdn-cgi/l/email-protection" data-cfemail="${cfHex}">[email&#160;protected]</a></p>`;
    assert.deepEqual(extractCleanEmailsFromHtml(html), ['tracy@tvotshow.com']);
  });

  test('streaming htmlparser2 reads mailto, Cloudflare, meta, JSON-LD, noscript; skips style & template text', () => {
    assert.equal(emailExtractionBackend(), 'stream');
    const html1 = `<style>.x::after{content:"fake@acme.com"}</style><script type="application/ld+json">{"email":"hello@acme.com"}</script><meta name="contact" content="press@acme.com"><a href="MAILTO:Sponsorships@Acme.com?x=1">s</a>`;
    assert.deepEqual(extractCleanEmailsFromHtml(html1), ['sponsorships@acme.com', 'press@acme.com', 'hello@acme.com']);

    const html2 = '<noscript><a href="mailto:fallback@acme.com">x</a> grace@acme.com</noscript><template><a href="mailto:cloned@acme.com">x</a> inert-text@acme.com</template><p>judy@acme.com</p>';
    assert.deepEqual(extractCleanEmailsFromHtml(html2), ['fallback@acme.com', 'cloned@acme.com', 'grace@acme.com', 'judy@acme.com']);

    const html3 = '<p>alice@acme.com</p><a>Home</a><td>bob@acme.com</td><td>carol@acme.com</td>';
    assert.deepEqual(extractCleanEmailsFromHtml(html3), ['alice@acme.com', 'bob@acme.com', 'carol@acme.com']);

    const html4 = '<A HREF="MAILTO:UPPER@ACME.COM">u</A><a href="mailto:info&#64;acme.com">i</a><a href="mailto:press%40acme.com?subject=Hi">p</a>';
    assert.deepEqual(extractCleanEmailsFromHtml(html4), ['upper@acme.com', 'info@acme.com', 'press@acme.com']);

    assert.deepEqual(extractCleanEmailsFromHtml(null), []);
    assert.deepEqual(extractCleanEmailsFromHtml('   '), []);
  });
});

// ---------------------------------------------------------------------------
// address, location, organizer, host, merge, Zod schema
// ---------------------------------------------------------------------------
describe('address, location, organizer, host & merge helpers', () => {
  test('extractGeoAddress handles shown & obfuscated modes cleanly', () => {
    const geo = { mode: 'shown', full_address: 'FULL', short_address: 'SHORT', address: 'ADDR', localized: null, city: 'C', region: 'R', country: 'Co', country_code: 'us' };
    assert.equal(extractGeoAddress({ geo_address_info: geo }).venueAddress, 'FULL');
    assert.equal(extractGeoAddress({ geo_address_info: { ...geo, localized: { en: { full_address: 'LOC' } } } }).venueAddress, 'LOC');
    assert.equal(extractGeoAddress({ geo_address_info: { mode: 'obfuscated', sublocality: 'Fort Mason', city_state: 'San Francisco, CA' } }).venueAddress, 'Fort Mason, San Francisco, CA');
    assert.equal(extractGeoAddress({ geo_address_info: null }).venueAddress, null);
  });

  test('resolveEventLocation uses featuredCity/calendar fallback for offline events only', () => {
    const offline = resolveEventLocation({ geo_address_info: { mode: 'obfuscated' }, location_type: 'offline' }, { featuredCity: { name: 'Paris' }, calendar: { location: { city: 'Org City', country_code: 'FR' } } });
    assert.equal(offline.city, 'Paris');
    assert.equal(offline.countryCode, 'FR');
    const online = resolveEventLocation({ geo_address_info: null, location_type: 'online' }, { featuredCity: { name: 'Paris' } });
    assert.equal(online.city, null);
    const coords = resolveEventLocation({ geo_address_info: { mode: 'shown', place_coordinate: { latitude: 1.5, longitude: 2.5 } } });
    assert.equal(coords.latitude, 1.5);
    assert.equal(coords.longitude, 2.5);
  });

  test('normalizeOrganizer & normalizeHosts handle personal vs org calendars and deduplicate hosts', () => {
    const hosts = normalizeHosts([
      { api_id: 'u1', name: 'Jane Doe', website: 'https://janedoe.com', linkedin_handle: '/in/janedoe', twitter_handle: '@janedoe' },
      { api_id: 'u1', name: 'Jane Doe Duplicate' },
      { api_id: 'u2', first_name: 'Ada', last_name: 'Lovelace', tiktok_handle: '@ada' },
      {}
    ]);
    assert.equal(hosts.length, 2);
    assert.equal(hosts[1].name, 'Ada Lovelace');
    assert.equal(hosts[1].tiktokUrl, 'https://www.tiktok.com/@ada');

    const personal = normalizeOrganizer({ name: 'Personal', is_personal: true, luma_plan: 'free' }, hosts);
    assert.equal(personal.organizerName, 'Jane Doe');
    assert.equal(personal.organizerWebsite, 'https://janedoe.com');

    const org = normalizeOrganizer({ name: 'Acme Events', slug: 'acme', twitter_handle: 'acmeevents', luma_plan: 'plus', stripe_account_id: 'acct_1' }, hosts);
    assert.equal(org.organizerName, 'Acme Events');
    assert.equal(org.organizerStripeConnected, true);
    assert.equal(normalizeHost(null), null);
  });

  test('mergeEventWithDetail preserves non-null card data, unions categories, and ranks emails', () => {
    const c = card(sample04.entries[0], { categoryName: 'AI' });
    const detail = { ...parseEventDetailResponse(sample10, { now: NOW }), city: null, minTicketPrice: null, categories: ['Tech'], descriptionEmails: ['support@tvotshow.com'] };
    const record = finalize(c, detail, ['founders@tvotshow.com', 'support@tvotshow.com']);
    assert.equal(record.city, 'San Francisco');
    assert.equal(record.minTicketPrice, 1475);
    assert.deepEqual(record.categories, ['AI', 'Tech']);
    assert.deepEqual(record.contactEmails, ['founders@tvotshow.com', 'support@tvotshow.com']);
    assert.equal(record.primaryContactEmail, 'founders@tvotshow.com');
    assert.equal(mergeEventWithDetail(null, null), null);
  });

  test('LumaRecordSchema validates clean records and rejects invalid shapes, extras, and broken invariants', () => {
    const base = finalize(card(sample02.entries[0]), parseEventDetailResponse(sample05, { now: NOW }));
    assert.equal(validateLumaRecord(base).eventId, 'evt-KRoHzdQkv1dCLJO');
    assert.equal(describeLumaRecordError(base), null);

    const { title, ...noTitle } = base;
    for (const invalid of [
      noTitle,
      { ...base, extra: 1 },
      { ...base, locationType: 'hybrid' },
      { ...base, countryCode: 'USA' },
      { ...base, currency: 'usd' },
      { ...base, eventUrl: 'https://lu.ma/wrong-slug' },
      { ...base, contactEmails: ['a@acme.com'], primaryContactEmail: null },
      { ...base, contactEmails: ['a@acme.com', 'a@acme.com'], primaryContactEmail: 'a@acme.com' },
      { ...base, contactEmails: ['logo@2x.png'], primaryContactEmail: 'logo@2x.png' },
      { ...base, minTicketPrice: 10, maxTicketPrice: 5, currency: 'USD' },
      { ...base, minTicketPrice: 10, maxTicketPrice: null, currency: 'USD' },
      { ...base, minTicketPrice: 10, maxTicketPrice: 10, currency: null }
    ]) {
      assert.equal(LumaRecordSchema.safeParse(invalid).success, false);
    }
    assert.match(describeLumaRecordError({ ...base, minTicketPrice: 10, maxTicketPrice: 5, currency: 'USD' }), /maxTicketPrice/);
  });

  test('small utilities: cleanText, cleanMultilineText, uniqueStrings, toIsoTimestamp, originOf, isAssetUrl', () => {
    assert.equal(cleanText('  a   b  '), 'a b');
    assert.equal(cleanText('null'), null);
    assert.equal(cleanMultilineText('line1\r\nline2'), 'line1\nline2');
    assert.deepEqual(uniqueStrings(['a', 'b', 'a', ' ', 123]), ['a', 'b']);
    assert.equal(toIsoTimestamp('2026-12-03T12:30:00-08:00'), '2026-12-03T20:30:00.000Z');
    assert.equal(toIsoTimestamp('nope'), null);
    assert.equal(normalizeHostname('WWW.PostHog.com:443'), 'posthog.com');
    assert.equal(originOf('https://tvotshow.com/about?x=1'), 'https://tvotshow.com');
    assert.equal(originOf('not-a-url'), null);
    assert.equal(stripUrlPunctuation('https://tvotshow.com.'), 'https://tvotshow.com');
    assert.equal(isAssetUrl('https://tvotshow.com/logo.png'), true);
    assert.equal(isAssetUrl('https://bit.ly/abc'), true);
    assert.equal(isCrawlableCompanyWebsite('https://tvotshow.com'), true);
    assert.equal(isCrawlableCompanyWebsite('https://organizer.sophone'), false);
    assert.deepEqual(toStringList('sf, nyc; london\ntokyo'), ['sf', 'nyc', 'london', 'tokyo']);
  });
});

// ---------------------------------------------------------------------------
// Discovery routing, filters & safe logger
// ---------------------------------------------------------------------------
describe('SDK pure helpers — discovery routing, filters & logger', () => {
  test('empty options default to sf + nyc × ai', () => {
    const input = normalizeSearchOptions({});
    assert.equal(input.discoveryMode, 'default');
    const plan = buildDiscoveryPlan(input);
    assert.equal(plan.feeds.length, DEFAULT_CITY_SLUGS.length * DEFAULT_CATEGORY_SLUGS.length);
    assert.deepEqual(plan.feeds.map((f) => [f.type, f.category.slug, f.city.slug]), [
      ['category-coord', 'ai', 'sf'],
      ['category-coord', 'ai', 'nyc']
    ]);
  });

  test('cities+categories, cities-only, categories+keywords, categories-only (13 hubs), keywords-only (4 cats)', () => {
    const both = buildDiscoveryPlan(normalizeSearchOptions({ cities: ['sf', 'nyc', 'london'], categories: ['ai', 'tech'], keywords: 'demo' }));
    assert.equal(both.mode, 'cities+categories');
    assert.equal(both.feeds.length, 6);

    const cities = buildDiscoveryPlan(normalizeSearchOptions({ cities: ['sf', 'nyc'] }));
    assert.equal(cities.mode, 'cities');
    assert.equal(cities.feeds[0].type, 'place');

    const catKw = buildDiscoveryPlan(normalizeSearchOptions({ categories: ['crypto'], keywords: 'hackathon' }));
    assert.equal(catKw.mode, 'categories+keywords');
    assert.equal(catKw.feeds[0].type, 'category-global');

    const cats = buildDiscoveryPlan(normalizeSearchOptions({ categories: ['ai'] }));
    assert.equal(cats.mode, 'categories');
    assert.equal(cats.feeds.length, DEFAULT_GLOBAL_HUB_SLUGS.length);

    const kw = buildDiscoveryPlan(normalizeSearchOptions({ keywords: 'founders' }));
    assert.equal(kw.mode, 'keywords');
    assert.equal(kw.feeds.length, 4);
  });

  test('directEventUrls or calendarUrls alone disable discovery', () => {
    assert.equal(normalizeSearchOptions({ directEventUrls: ['finc-demoday'] }).discoveryEnabled, false);
    assert.equal(normalizeSearchOptions({ calendarUrls: ['fdotinc'] }).discoveryEnabled, false);
    assert.equal(normalizeSearchOptions({ directEventUrls: ['finc-demoday'], cities: ['sf'] }).discoveryEnabled, true);
    assert.throws(() => normalizeSearchOptions({ cities: ['atlantis'] }), InputValidationError);
  });

  test('matchesAnyKeyword, cardFilterReason, and createSafeLogger work cleanly', () => {
    assert.equal(matchesAnyKeyword('AI Demo Night', ['demo']), true);
    const offline = card(sample02.entries[0]);
    const paid = card(sample02.entries[9]);
    assert.equal(matchesCardKeywords(offline, ['founders']), true);
    const merged = finalize(offline, parseEventDetailResponse(sample05, { now: NOW }));
    assert.equal(matchesRecordKeywords(merged, ['soldering']), true);
    assert.equal(cardFilterReason(offline, { locationType: 'online', pricingFilter: 'all', excludeKeywords: [] }), 'location_type');
    assert.equal(cardFilterReason(offline, { locationType: 'all', pricingFilter: 'paid', excludeKeywords: [] }), 'pricing');
    assert.equal(cardFilterReason(paid, { locationType: 'all', pricingFilter: 'paid', excludeKeywords: [] }), null);
    assert.equal(cardFilterReason(offline, { locationType: 'all', pricingFilter: 'all', excludeKeywords: ['demo'] }), 'exclude_keywords');

    const warned = [];
    const safe = createSafeLogger({ info() {}, warn: (m) => warned.push(m), error() {} });
    safe.warning('hello');
    assert.deepEqual(warned, ['hello']);
  });
});

// ---------------------------------------------------------------------------
// WebsiteEmailMiner
// ---------------------------------------------------------------------------
describe('WebsiteEmailMiner — domain cache, /contact fallback & bounded concurrency', () => {
  test('exports sane default constants', () => {
    assert.equal(MAX_DOMAIN_CACHE_ENTRIES, 300);
    assert.equal(WEBSITE_TIMEOUT_MS, 3000);
    assert.equal(WEBSITE_DOMAIN_BUDGET_MS, 6500);
    assert.equal(WEBSITE_SCAN_CONCURRENCY, 4);
  });

  test('fetches each domain once and probes /contact only when homepage is dry', async () => {
    const calls = [];
    const client = {
      fetchExternalWebsiteHtml: async (url) => {
        calls.push(url);
        if (url === 'https://tvotshow.com') return sample11;
        if (url === 'https://dry.com') return '<html><body>no mail here</body></html>';
        if (url === 'https://dry.com/contact') return '<a href="mailto:hello@dry.com">contact</a>';
        return '';
      }
    };
    const miner = new WebsiteEmailMiner(client);
    const first = await miner.emailsFor('https://tvotshow.com/about');
    const second = await miner.emailsFor('https://www.tvotshow.com/');
    assert.deepEqual(first, ['tracy@tvotshow.com', 'partnerships@tvotshow.com']);
    assert.deepEqual(second, first);
    assert.equal(miner.stats.cacheHits, 1);

    assert.deepEqual(await miner.emailsFor('https://dry.com'), ['hello@dry.com']);
    assert.equal(miner.stats.contactPageProbes, 1);
    assert.deepEqual(await miner.emailsFor('https://lu.ma/fdotinc'), []);
    assert.equal(calls.length, 3);
  });

  test('evicts oldest cached domain when maxDomains is reached and tolerates throwing clients', async () => {
    const miner = new WebsiteEmailMiner({ fetchExternalWebsiteHtml: async () => '<p>x</p>' }, { maxDomains: 3 });
    for (const host of ['a.com', 'b.com', 'c.com', 'd.com']) await miner.emailsFor(`https://${host}`);
    assert.equal(miner.domainEmailCache.size, 3);
    assert.equal(miner.domainEmailCache.has('a.com'), false);
    assert.equal(miner.domainEmailCache.has('d.com'), true);

    const throwing = new WebsiteEmailMiner({ fetchExternalWebsiteHtml: async () => { throw new Error('boom'); } });
    assert.deepEqual(await throwing.emailsFor('https://acme.com'), []);
  });

  test('fires collectGarbage hook per scanned page and respects concurrency cap + inflight dedup', async () => {
    let active = 0;
    let peakActive = 0;
    let gcCount = 0;
    const calls = [];
    const client = {
      fetchExternalWebsiteHtml: async (url) => {
        calls.push(url);
        active += 1;
        peakActive = Math.max(peakActive, active);
        await new Promise((r) => setTimeout(r, 15));
        active -= 1;
        return `<a href="mailto:founders@${new URL(url).hostname}">mail</a>`;
      }
    };
    const miner = new WebsiteEmailMiner(client, { concurrency: 2, collectGarbage: () => { gcCount += 1; } });
    const results = await Promise.all([
      miner.emailsFor('https://one.com'),
      miner.emailsFor('https://www.one.com/team'),
      miner.emailsFor('https://two.com'),
      miner.emailsFor('https://three.com'),
      miner.emailsFor('https://four.com')
    ]);
    assert.equal(peakActive, 2);
    assert.equal(calls.filter((u) => u === 'https://one.com').length, 1);
    assert.deepEqual(results[0], ['founders@one.com']);
    assert.deepEqual(results[1], ['founders@one.com']);
    assert.equal(gcCount, 4);
  });
});

// ---------------------------------------------------------------------------
// V8 heap governor
// ---------------------------------------------------------------------------
describe('memory governor — keeps RSS flat', () => {
  const MB = 1024 * 1024;
  const harness = ({ heapTotal, heapUsed = 20 * MB, ...rest } = {}) => {
    const state = { heapTotal, heapUsed, gcCalls: 0, now: 1_000_000 };
    const governor = createMemoryGovernor({
      readMemory: () => ({ heapTotal: state.heapTotal, heapUsed: state.heapUsed }),
      gc: () => {
        state.gcCalls += 1;
        if (state.afterGc) Object.assign(state, state.afterGc);
      },
      now: () => state.now,
      ...rest
    });
    return { governor, state };
  };

  test('defaults: fixed 64 MB soft limit, 100 ms spacing, 4 s max back-off', () => {
    assert.equal(HEAP_SOFT_LIMIT_MB, 64);
    assert.equal(GC_MIN_INTERVAL_MS, 100);
    assert.equal(GC_MAX_BACKOFF_MS, 4000);
  });

  test('no-op under soft limit; collects above limit without ratcheting ceiling up', () => {
    const under = harness({ heapTotal: 55 * MB });
    assert.equal(under.governor.collect(), false);
    assert.equal(under.state.gcCalls, 0);

    const over = harness({ heapTotal: 70 * MB });
    over.state.afterGc = { heapTotal: 90 * MB };
    assert.equal(over.governor.collect(), true);
    over.state.now += 1000;
    assert.equal(over.governor.collect(), true);
    assert.equal(over.state.gcCalls, 2);
  });

  test('enforces minimum interval and backs off exponentially when live data stays over limit', () => {
    const { governor, state } = harness({ heapTotal: 160 * MB, heapUsed: 100 * MB });
    assert.equal(governor.collect(), true);
    state.now += GC_MIN_INTERVAL_MS;
    assert.equal(governor.collect(), false);
    state.now += GC_MIN_INTERVAL_MS;
    assert.equal(governor.collect(), true);
    state.now += 2 * GC_MIN_INTERVAL_MS;
    assert.equal(governor.collect(), false);
    state.now += 2 * GC_MIN_INTERVAL_MS;
    state.heapUsed = 30 * MB;
    assert.equal(governor.collect(), true);
    state.now += GC_MIN_INTERVAL_MS;
    assert.equal(governor.collect(), true);
  });

  test('throwing gc disables hook cleanly; runtime V8 flag works without --expose-gc', () => {
    const broken = harness({ heapTotal: 120 * MB, gc: () => { throw new Error('denied'); } });
    assert.doesNotThrow(() => broken.governor.collect());
    broken.state.now += 1000;
    assert.equal(broken.governor.collect(), false);

    assert.equal(typeof globalThis.gc, 'undefined');
    const real = createMemoryGovernor({
      readMemory: () => ({ heapTotal: 500 * MB, heapUsed: 10 * MB }),
      minIntervalMs: 0
    });
    assert.equal(real.collect(), true);
    assert.equal(real.stats.forcedGc, 1);
  });
});
