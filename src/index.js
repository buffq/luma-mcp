/**
 * `luma-mcp` — Pure-HTTP Luma (`lu.ma` / `luma.com`) ESM SDK.
 *
 * Zero API key, zero headless browser, strict Zod record validation,
 * ProseMirror AST parsing, hidden guest-count unlocking, and bounded 1-hop
 * organizer website contact email discovery across 87 global hubs & 12 categories.
 */

import {
  DEFAULT_GLOBAL_HUB_SLUGS,
  LUMA_API_BASE,
  LUMA_CATEGORIES_BY_SLUG,
  LUMA_CATEGORIES_LIST,
  LUMA_PLACES_BY_SLUG,
  LUMA_PLACES_LIST,
  LUMA_WEB_BASE,
  LumaClient,
  SKIP_WEBSITE_DOMAINS,
  extractLumaSlug,
  isCrawlableExternalWebsite,
  resolveCategoryEntry,
  resolvePlaceEntry
} from './lib/luma-client.js';
import {
  GC_MAX_BACKOFF_MS,
  GC_MIN_INTERVAL_MS,
  HEAP_SOFT_LIMIT_MB,
  createMemoryGovernor
} from './lib/memory-governor.js';
import {
  MAX_DOMAIN_CACHE_ENTRIES,
  WEBSITE_DOMAIN_BUDGET_MS,
  WEBSITE_SCAN_CONCURRENCY,
  WEBSITE_TIMEOUT_MS,
  WebsiteEmailMiner
} from './lib/website-miner.js';
import {
  MAX_CANDIDATE_WEBSITES,
  collectCandidateWebsites,
  computeRegisteredGuests,
  extractGeoAddress,
  mergeEventWithDetail,
  normalizeHost,
  normalizeHosts,
  normalizeOrganizer,
  normalizeTicketPricing,
  parseCalendarDetailResponse,
  parseEventDetailResponse,
  parseListingEntry,
  resolveEventLocation
} from './parsers/event-parser.js';
import {
  LUMA_ADDRESS_VISIBILITIES,
  LUMA_LOCATION_TYPES,
  LumaHostSchema,
  LumaRecordSchema,
  describeLumaRecordError,
  validateLumaRecord
} from './schemas/record-schema.js';
import { createSafeLogger, silentLogger } from './utils/logger.js';
import {
  decodeCloudflareEmail,
  emailExtractionBackend,
  extractCleanEmailsFromHtml,
  extractCleanEmailsFromText,
  extractEmailFromMailto,
  isCleanBusinessEmail,
  normalizeSocialUrl,
  normalizeWebsiteUrl,
  parseProseMirrorDoc,
  rankEmails
} from './utils/normalizers.js';

export const MAX_ITEMS_CAP = 2000;
export const MAX_ITEMS_DEFAULT = 25;
export const REQUEST_DELAY_MIN_MS = 0;
export const REQUEST_DELAY_MAX_MS = 5000;
export const REQUEST_DELAY_DEFAULT_MS = 250;
export const MAX_PAGES_PER_FEED = 100;
export const MAX_CONSECUTIVE_NETWORK_ERRORS = 4;

/** Zero-config fallback: `{}` queries the `ai` category across San Francisco + New York. */
export const DEFAULT_CITY_SLUGS = ['sf', 'nyc'];
export const DEFAULT_CATEGORY_SLUGS = ['ai'];
/** Categories searched globally when only `keywords` is provided. */
export const KEYWORD_SEARCH_CATEGORY_IDS = ['cat-ai', 'cat-tech', 'cat-crypto', 'cat-climate'];

const VALID_LOCATION_TYPES = ['all', 'offline', 'online'];
const VALID_PRICING_FILTERS = ['all', 'paid', 'free'];
const VALID_CALENDAR_PERIODS = ['future', 'past', 'both'];

export class InputValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'InputValidationError';
  }
}

/** Normalize mixed user input (array vs comma/semicolon/newline separated string) into a clean string array. */
export function toStringList(value) {
  if (value === null || value === undefined) return [];
  if (Array.isArray(value)) {
    return value.map((v) => String(v ?? '').trim()).filter(Boolean);
  }
  const text = String(value).trim();
  if (!text) return [];
  return text
    .split(/[\n,;]+/)
    .map((v) => v.trim())
    .filter(Boolean);
}

function toBoundedInteger(value, field, min, max, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'boolean') {
    throw new InputValidationError(`${field} must be an integer between ${min} and ${max} (got "${value}")`);
  }
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new InputValidationError(`${field} must be an integer between ${min} and ${max} (got "${value}")`);
  }
  return num;
}

function toEnumValue(value, field, allowed, fallback) {
  const normalized = String(value ?? fallback ?? '')
    .trim()
    .toLowerCase();
  if (!normalized) return fallback;
  if (!allowed.includes(normalized)) {
    throw new InputValidationError(`Unsupported ${field} "${value}" — expected one of ${allowed.join(', ')}`);
  }
  return normalized;
}

function resolveCities(rawCities) {
  const cities = [];
  const unknown = [];
  for (const raw of rawCities) {
    const place = resolvePlaceEntry(raw);
    if (place) cities.push(place);
    else unknown.push(raw);
  }
  if (unknown.length) {
    const examples = LUMA_PLACES_LIST.slice(0, 12)
      .map((p) => p.slug)
      .join(', ');
    throw new InputValidationError(
      `Unsupported cities: ${unknown.join(', ')} — expected one of the ${LUMA_PLACES_LIST.length} Luma hubs (e.g. ${examples}, …) or a discplace-… ID`
    );
  }
  return cities;
}

function resolveCategories(rawCategories) {
  const categories = [];
  const unknown = [];
  for (const raw of rawCategories) {
    const category = resolveCategoryEntry(raw);
    if (category) categories.push(category);
    else unknown.push(raw);
  }
  if (unknown.length) {
    const valid = LUMA_CATEGORIES_LIST.map((c) => c.slug).join(', ');
    throw new InputValidationError(`Unsupported categories: ${unknown.join(', ')} — expected one of ${valid}`);
  }
  return categories;
}

function resolveLumaUrlList(value, field) {
  const items = toStringList(value);
  for (const item of items) {
    if (!extractLumaSlug(item)) {
      throw new InputValidationError(
        `${field} entry "${item}" is not a Luma URL or slug — expected https://lu.ma/<slug>, https://luma.com/<slug> or a bare slug`
      );
    }
  }
  return items;
}

function buildDiscoveryMode(input) {
  const { cityEntries, categoryEntries } = input;
  if (cityEntries.length && categoryEntries.length) return 'cities+categories';
  if (cityEntries.length) return 'cities';
  if (categoryEntries.length && input.keywords) return 'categories+keywords';
  if (categoryEntries.length) return 'categories';
  if (input.keywords) return 'keywords';
  return 'default';
}

function buildDirectMode(input) {
  const parts = [];
  if (input.directEventUrls.length) parts.push('direct');
  if (input.calendarUrls.length) parts.push('calendar');
  return parts.join('+') || 'default';
}

/**
 * Validate and normalize SDK search options. Throws {@link InputValidationError}
 * on unknown cities/categories, out-of-range limits, or invalid enum values.
 *
 * @param {object} [rawOptions]
 */
export function normalizeSearchOptions(rawOptions = {}) {
  if (rawOptions !== null && rawOptions !== undefined && (typeof rawOptions !== 'object' || Array.isArray(rawOptions))) {
    throw new InputValidationError('Options must be a plain object');
  }
  const raw = rawOptions || {};
  const locationType = toEnumValue(raw.locationType, 'locationType', VALID_LOCATION_TYPES, 'all');
  const pricingFilter = toEnumValue(raw.pricingFilter, 'pricingFilter', VALID_PRICING_FILTERS, 'all');
  const calendarPeriod = toEnumValue(raw.calendarPeriod ?? raw.period, 'calendarPeriod', VALID_CALENDAR_PERIODS, 'future');
  const maxItems = toBoundedInteger(raw.maxItems, 'maxItems', 1, MAX_ITEMS_CAP, MAX_ITEMS_DEFAULT);
  const requestDelayMs = toBoundedInteger(
    raw.requestDelayMs,
    'requestDelayMs',
    REQUEST_DELAY_MIN_MS,
    REQUEST_DELAY_MAX_MS,
    REQUEST_DELAY_DEFAULT_MS
  );
  const maxConsecutiveNetworkErrors = toBoundedInteger(
    raw.maxConsecutiveNetworkErrors,
    'maxConsecutiveNetworkErrors',
    1,
    100,
    MAX_CONSECUTIVE_NETWORK_ERRORS
  );

  const keywords = Array.isArray(raw.keywords)
    ? raw.keywords.map(String).join(' ').trim()
    : String(raw.keywords ?? '').trim();
  const mustIncludeKeywords = toStringList(raw.mustIncludeKeywords);
  const excludeKeywords = toStringList(raw.excludeKeywords);
  const directEventUrls = resolveLumaUrlList(raw.directEventUrls, 'directEventUrls');
  const calendarUrls = resolveLumaUrlList(raw.calendarUrls, 'calendarUrls');

  const includeDetails = raw.includeDetails !== false;
  const extractWebsiteEmails = raw.extractWebsiteEmails !== false;

  const cities = toStringList(raw.cities);
  const categories = toStringList(raw.categories);
  const cityEntries = resolveCities(cities);
  const categoryEntries = resolveCategories(categories);
  const discoveryRequested = cityEntries.length > 0 || categoryEntries.length > 0 || Boolean(keywords);
  const discoveryEnabled =
    discoveryRequested || (directEventUrls.length === 0 && calendarUrls.length === 0);

  const normalized = {
    cities,
    categories,
    cityEntries,
    categoryEntries,
    keywords,
    directEventUrls,
    calendarUrls,
    calendarPeriod,
    locationType,
    pricingFilter,
    maxItems,
    includeDetails,
    extractWebsiteEmails,
    mustIncludeKeywords,
    excludeKeywords,
    requestDelayMs,
    maxConsecutiveNetworkErrors,
    discoveryRequested,
    discoveryEnabled
  };
  normalized.discoveryMode = discoveryEnabled ? buildDiscoveryMode(normalized) : buildDirectMode(normalized);
  return normalized;
}

/**
 * Build the list of discovery feeds for normalized options.
 *
 *  - cities AND categories      -> (category, city) pairs via `fetchCategoryEventsByCoord`
 *  - cities only (+ keywords)   -> `fetchPlaceEvents` per city
 *  - categories + keywords      -> `searchCategoryGlobal` per category
 *  - categories only            -> every category across DEFAULT_GLOBAL_HUB_SLUGS (13 hubs)
 *  - keywords only              -> global search across KEYWORD_SEARCH_CATEGORY_IDS
 *  - nothing                    -> default `ai` × (sf, nyc)
 *
 * @param {object} input
 * @returns {{ mode: string, feeds: Array<object> }}
 */
export function buildDiscoveryPlan(input) {
  const { cityEntries = [], categoryEntries = [], keywords = '' } = input;
  const query = keywords || null;
  const feeds = [];

  if (cityEntries.length && categoryEntries.length) {
    for (const category of categoryEntries) {
      for (const city of cityEntries) {
        feeds.push({
          type: city.lat === null || city.lng === null ? 'place' : 'category-coord',
          category,
          city,
          query,
          categoryName: category.name,
          label: `${category.slug} @ ${city.slug}`
        });
      }
    }
    return { mode: 'cities+categories', feeds };
  }
  if (cityEntries.length) {
    for (const city of cityEntries) feeds.push({ type: 'place', city, query, categoryName: null, label: city.slug });
    return { mode: 'cities', feeds };
  }
  if (categoryEntries.length && query) {
    for (const category of categoryEntries) {
      feeds.push({
        type: 'category-global',
        category,
        query,
        categoryName: category.name,
        label: `${category.slug}+"${query}"`
      });
    }
    return { mode: 'categories+keywords', feeds };
  }
  if (categoryEntries.length) {
    for (const category of categoryEntries) {
      for (const slug of DEFAULT_GLOBAL_HUB_SLUGS) {
        const city = LUMA_PLACES_BY_SLUG[slug];
        feeds.push({
          type: 'category-coord',
          category,
          city,
          query: null,
          categoryName: category.name,
          label: `${category.slug} @ ${slug}`
        });
      }
    }
    return { mode: 'categories', feeds };
  }
  if (query) {
    for (const apiId of KEYWORD_SEARCH_CATEGORY_IDS) {
      const category = LUMA_CATEGORIES_LIST.find((c) => c.apiId === apiId) || { apiId, slug: apiId, name: apiId };
      feeds.push({
        type: 'category-global',
        category,
        query,
        categoryName: null,
        label: `${category.slug}+"${query}"`
      });
    }
    return { mode: 'keywords', feeds };
  }
  for (const categorySlug of DEFAULT_CATEGORY_SLUGS) {
    const category = resolveCategoryEntry(categorySlug);
    for (const citySlug of DEFAULT_CITY_SLUGS) {
      const city = LUMA_PLACES_BY_SLUG[citySlug];
      feeds.push({
        type: 'category-coord',
        category,
        city,
        query: null,
        categoryName: category.name,
        label: `${categorySlug} @ ${citySlug}`
      });
    }
  }
  return { mode: 'default', feeds };
}

/** Case-insensitive "at least one keyword matches" test. */
export function matchesAnyKeyword(haystack, keywords) {
  if (!haystack || !Array.isArray(keywords) || keywords.length === 0) return false;
  const lower = String(haystack).toLowerCase();
  return keywords.some((kw) => {
    const needle = String(kw).toLowerCase().trim();
    return needle.length > 0 && lower.includes(needle);
  });
}

/** Searchable text of a card / record: title, description, organizer, host names & bios, categories. */
export function recordKeywordHaystack(record) {
  if (!record || typeof record !== 'object') return '';
  const hosts = Array.isArray(record.hosts) ? record.hosts : [];
  return [
    record.title,
    record.description,
    record.organizerName,
    record.organizerBio,
    ...hosts.map((host) => host?.name),
    ...hosts.map((host) => host?.bio),
    ...(Array.isArray(record.categories) ? record.categories : [])
  ]
    .filter(Boolean)
    .join(' ');
}

/** Keywords matched against the listing card — applied before any detail fetch. */
export function matchesCardKeywords(card, keywords) {
  return matchesAnyKeyword(recordKeywordHaystack(card), keywords);
}

/** Keywords matched against the full merged record — applied before returning. */
export function matchesRecordKeywords(record, keywords) {
  return matchesAnyKeyword(recordKeywordHaystack(record), keywords);
}

/**
 * Pre-enrichment card filters (zero wasted detail requests).
 * Returns the reason the card is skipped, or null when it passes.
 */
export function cardFilterReason(card, input) {
  if (!card) return 'invalid';
  if (input.locationType === 'offline' && card.locationType !== 'offline') return 'location_type';
  if (input.locationType === 'online' && card.locationType !== 'online') return 'location_type';
  if (input.pricingFilter === 'paid' && card.isFree !== false) return 'pricing';
  if (input.pricingFilter === 'free' && card.isFree !== true) return 'pricing';
  if (input.excludeKeywords?.length && matchesCardKeywords(card, input.excludeKeywords)) return 'exclude_keywords';
  return null;
}

/** Lightweight network circuit-breaker for local/SDK execution. */
function createNetworkGuard(maxConsecutive = MAX_CONSECUTIVE_NETWORK_ERRORS) {
  return {
    consecutiveErrors: 0,
    totalErrors: 0,
    tripped: false,
    recordSuccess() {
      this.consecutiveErrors = 0;
    },
    recordError() {
      this.consecutiveErrors += 1;
      this.totalErrors += 1;
      if (this.consecutiveErrors >= maxConsecutive) {
        this.tripped = true;
      }
    },
    shouldStop() {
      return this.tripped;
    },
    getStopReason() {
      return this.tripped ? 'circuit_breaker_network_errors' : null;
    }
  };
}

function createEmptyStats() {
  return {
    feedsProcessed: 0,
    pagesFetched: 0,
    cardsSeen: 0,
    duplicatesWithinRun: 0,
    filteredByLocationType: 0,
    filteredByPricing: 0,
    excludedByKeywords: 0,
    excludedAfterDetail: 0,
    filteredByMustInclude: 0,
    invalidCards: 0,
    invalidRecords: 0,
    detailRequests: 0,
    detailFetched: 0,
    detailNotFound: 0,
    detailFetchErrors: 0,
    listingFetchErrors: 0,
    calendarNotFound: 0,
    directUrlsNotFound: 0,
    directUrlsUnsupported: 0,
    enriched: 0,
    recordsWithContactEmail: 0,
    recordsWithWebsiteEmail: 0,
    recordsPaid: 0,
    recordsStripeConnected: 0,
    returned: 0
  };
}

function createPipeline(input, { client, memory, log }) {
  const stats = createEmptyStats();
  const guard = createNetworkGuard(input.maxConsecutiveNetworkErrors);
  const websiteMiner = new WebsiteEmailMiner(client, {
    log,
    collectGarbage: () => memory.collect()
  });
  const processedIds = new Set();
  const events = [];
  const pageSize = Math.min(100, Math.max(25, input.maxItems * 2));

  const prepareCard = async (card, { preloadedDetail = null } = {}) => {
    if (!card) {
      stats.invalidCards += 1;
      return { status: 'invalid' };
    }
    if (guard.shouldStop()) return { status: guard.getStopReason() };
    if (events.length >= input.maxItems) return { status: 'max_items' };
    stats.cardsSeen += 1;

    if (processedIds.has(card.eventId)) {
      stats.duplicatesWithinRun += 1;
      return { status: 'duplicate_within_run' };
    }
    processedIds.add(card.eventId);

    const filterReason = cardFilterReason(card, input);
    if (filterReason) {
      if (filterReason === 'location_type') stats.filteredByLocationType += 1;
      else if (filterReason === 'pricing') stats.filteredByPricing += 1;
      else stats.excludedByKeywords += 1;
      return { status: `filtered_${filterReason}` };
    }

    let detail = preloadedDetail;
    let detailFetched = preloadedDetail !== null;
    if (input.includeDetails && !detailFetched && !guard.shouldStop()) {
      try {
        const res = await client.fetchUrlData(card.eventUrl);
        guard.recordSuccess();
        stats.detailRequests += 1;
        if (res) {
          const parsedDetail = parseEventDetailResponse(res);
          if (parsedDetail) {
            detail = parsedDetail;
            detailFetched = true;
            stats.detailFetched += 1;
          } else {
            stats.detailNotFound += 1;
          }
        } else {
          stats.detailNotFound += 1;
        }
      } catch (err) {
        stats.detailFetchErrors += 1;
        guard.recordError();
        log.warning(`[luma-mcp] detail fetch failed for ${card.eventId} (${err?.message || err})`);
        if (guard.shouldStop()) return { status: guard.getStopReason() };
      }
    }
    memory.collect();

    const candidates =
      input.extractWebsiteEmails && !guard.shouldStop()
        ? collectCandidateWebsites(detail || card, detail?.descriptionLinks)
        : [];
    const websiteEmailsPromise = candidates.length
      ? websiteMiner.emailsForMany(candidates, { shouldStop: () => guard.shouldStop() })
      : Promise.resolve([]);

    return { status: 'ready', card, detail, websiteEmailsPromise };
  };

  const commitCard = async ({ card, detail, websiteEmailsPromise }) => {
    const websiteEmails = await websiteEmailsPromise;
    if (guard.shouldStop()) return guard.getStopReason();
    if (events.length >= input.maxItems) return 'max_items';

    const record = mergeEventWithDetail(card, detail, websiteEmails, { now: new Date() });

    if (input.excludeKeywords.length && matchesRecordKeywords(record, input.excludeKeywords)) {
      stats.excludedAfterDetail += 1;
      return 'excluded_after_detail';
    }
    if (input.mustIncludeKeywords.length && !matchesRecordKeywords(record, input.mustIncludeKeywords)) {
      stats.filteredByMustInclude += 1;
      return 'filtered_must_include';
    }

    const parsed = LumaRecordSchema.safeParse(record);
    if (!parsed.success) {
      stats.invalidRecords += 1;
      log.warning(`[luma-mcp] record ${card.eventId} failed schema validation: ${describeLumaRecordError(record)}`);
      return 'invalid';
    }

    events.push(parsed.data);
    stats.returned += 1;
    if (parsed.data.isDetailEnriched) stats.enriched += 1;
    if (parsed.data.primaryContactEmail) stats.recordsWithContactEmail += 1;
    if (websiteEmails.length) stats.recordsWithWebsiteEmail += 1;
    if (parsed.data.isFree === false) stats.recordsPaid += 1;
    if (parsed.data.organizerStripeConnected) stats.recordsStripeConnected += 1;
    return 'returned';
  };

  const handleCard = async (card, options = {}) => {
    const prepared = await prepareCard(card, options);
    if (prepared.status !== 'ready') return prepared.status;
    return commitCard(prepared);
  };

  const paginate = async (feed, fetchPage) => {
    let cursor = null;
    for (let page = 0; page < MAX_PAGES_PER_FEED; page += 1) {
      if (guard.shouldStop() || events.length >= input.maxItems) return;
      let res;
      try {
        res = await fetchPage(cursor);
        guard.recordSuccess();
      } catch (err) {
        stats.listingFetchErrors += 1;
        guard.recordError();
        log.warning(`[luma-mcp] listing fetch failed for ${feed.label} (${err?.message || err})`);
        return;
      }
      stats.pagesFetched += 1;
      const entries = Array.isArray(res?.entries) ? res.entries : [];
      const nextCursor = res?.next_cursor || null;
      res = null;

      const pipelineWindow = input.extractWebsiteEmails ? WEBSITE_SCAN_CONCURRENCY : 1;
      const inFlight = [];
      const commitOldest = async () => {
        const next = inFlight.shift();
        if (next) await commitCard(next);
      };
      const drainInFlight = async () => {
        while (inFlight.length > 0) await commitOldest();
      };

      for (const entry of entries) {
        if (guard.shouldStop() || events.length >= input.maxItems) break;
        while (inFlight.length >= Math.max(1, Math.min(pipelineWindow, input.maxItems - events.length))) {
          await commitOldest();
          if (guard.shouldStop() || events.length >= input.maxItems) break;
        }
        if (guard.shouldStop() || events.length >= input.maxItems) break;

        const prepared = await prepareCard(parseListingEntry(entry, { categoryName: feed.categoryName ?? null }));
        if (prepared.status === 'ready') {
          inFlight.push(prepared);
          if (guard.consecutiveErrors > 0 || pipelineWindow === 1) {
            await drainInFlight();
          }
        } else if (guard.shouldStop()) {
          break;
        }
      }
      await drainInFlight();
      memory.collect();
      if (guard.shouldStop() || events.length >= input.maxItems) return;
      if (!nextCursor) return;
      cursor = nextCursor;
    }
  };

  const processCalendar = async (calendarDetail, rawUrl) => {
    const calendarApiId = calendarDetail?.calendarApiId;
    if (!calendarApiId) {
      stats.calendarNotFound += 1;
      log.warning(`[luma-mcp] could not resolve calendar for "${rawUrl}"`);
      return;
    }
    const periods = input.calendarPeriod === 'both' ? ['future', 'past'] : [input.calendarPeriod];
    for (const period of periods) {
      if (guard.shouldStop() || events.length >= input.maxItems) return;
      await paginate(
        { label: `calendar ${calendarDetail.name || calendarApiId} (${period})`, categoryName: null },
        (cursor) => client.fetchCalendarItems({ calendarApiId, period, cursor, limit: pageSize })
      );
    }
  };

  const handleDirectPayload = async (res, rawUrl, { allowCalendar = true } = {}) => {
    if (!res) {
      stats.directUrlsNotFound += 1;
      return;
    }
    if (res.kind === 'event') {
      const detail = parseEventDetailResponse(res);
      const card = parseListingEntry(res.data);
      if (!detail || !card) {
        stats.invalidCards += 1;
        return;
      }
      await handleCard(card, { preloadedDetail: detail });
      return;
    }
    if (res.kind === 'calendar' && allowCalendar) {
      await processCalendar(parseCalendarDetailResponse(res), rawUrl);
      return;
    }
    stats.directUrlsUnsupported += 1;
  };

  const stoppedEarly = () => guard.shouldStop() || events.length >= input.maxItems;

  const finish = () => {
    let stoppedReason = 'completed';
    if (guard.shouldStop()) stoppedReason = guard.getStopReason();
    else if (events.length >= input.maxItems) stoppedReason = 'max_items_reached';
    return {
      events,
      stoppedReason,
      stats,
      websiteEmailDiscovery: { ...websiteMiner.stats, domainsCached: websiteMiner.domainEmailCache.size },
      memoryRssMb: Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10
    };
  };

  return {
    events,
    stats,
    guard,
    pageSize,
    stoppedEarly,
    paginate,
    processCalendar,
    handleDirectPayload,
    finish
  };
}

/**
 * Discover Luma events by city, category, keyword, calendar, or direct URL.
 *
 * @param {object} [options]
 * @param {string[]|string} [options.cities]
 * @param {string[]|string} [options.categories]
 * @param {string} [options.keywords]
 * @param {string[]|string} [options.directEventUrls]
 * @param {string[]|string} [options.calendarUrls]
 * @param {'future'|'past'|'both'} [options.calendarPeriod='future']
 * @param {'all'|'offline'|'online'} [options.locationType='all']
 * @param {'all'|'paid'|'free'} [options.pricingFilter='all']
 * @param {number} [options.maxItems=25]
 * @param {boolean} [options.includeDetails=true]
 * @param {boolean} [options.extractWebsiteEmails=true]
 * @param {string[]|string} [options.mustIncludeKeywords]
 * @param {string[]|string} [options.excludeKeywords]
 * @param {number} [options.requestDelayMs=250]
 * @param {LumaClient} [options.client]
 * @param {object} [options.memory]
 * @param {object} [options.log]
 */
export async function discoverEvents(options = {}) {
  const input = normalizeSearchOptions(options);
  const log = createSafeLogger(options?.log ?? silentLogger);
  const client =
    options?.client ??
    new LumaClient({
      requestDelayMs: input.requestDelayMs,
      websiteTimeoutMs: WEBSITE_TIMEOUT_MS
    });
  const memory = options?.memory ?? createMemoryGovernor();
  const pipeline = createPipeline(input, { client, memory, log });

  // Source 1: direct event URLs
  if (!pipeline.stoppedEarly()) {
    for (const rawUrl of input.directEventUrls) {
      if (pipeline.stoppedEarly()) break;
      try {
        const res = await client.fetchUrlData(rawUrl);
        pipeline.guard.recordSuccess();
        pipeline.stats.detailRequests += 1;
        await pipeline.handleDirectPayload(res, rawUrl);
      } catch (err) {
        pipeline.stats.detailFetchErrors += 1;
        pipeline.guard.recordError();
        log.warning(`[luma-mcp] direct URL "${rawUrl}" failed (${err?.message || err})`);
      }
    }
  }

  // Source 2: organizer calendars
  if (!pipeline.stoppedEarly()) {
    for (const rawUrl of input.calendarUrls) {
      if (pipeline.stoppedEarly()) break;
      const slug = extractLumaSlug(rawUrl);
      try {
        if (/^cal-/.test(slug)) {
          await pipeline.processCalendar({ calendarApiId: slug, name: slug }, rawUrl);
          continue;
        }
        const res = await client.fetchUrlData(rawUrl);
        pipeline.guard.recordSuccess();
        if (res?.kind === 'event') {
          await pipeline.handleDirectPayload(res, rawUrl, { allowCalendar: false });
          continue;
        }
        if (!res) {
          pipeline.stats.calendarNotFound += 1;
          continue;
        }
        await pipeline.processCalendar(parseCalendarDetailResponse(res), rawUrl);
      } catch (err) {
        pipeline.stats.detailFetchErrors += 1;
        pipeline.guard.recordError();
        log.warning(`[luma-mcp] calendar "${rawUrl}" failed (${err?.message || err})`);
      }
    }
  }

  // Source 3: city / category / keyword discovery
  if (input.discoveryEnabled && !pipeline.stoppedEarly()) {
    const plan = buildDiscoveryPlan(input);
    for (const feed of plan.feeds) {
      if (pipeline.stoppedEarly()) break;
      pipeline.stats.feedsProcessed += 1;
      await pipeline.paginate(feed, (cursor) => {
        switch (feed.type) {
          case 'place':
            return client.fetchPlaceEvents({
              placeApiId: feed.city.apiId,
              query: feed.query,
              cursor,
              limit: pipeline.pageSize
            });
          case 'category-global':
            return client.searchCategoryGlobal({
              categoryApiId: feed.category.apiId,
              query: feed.query,
              cursor,
              limit: pipeline.pageSize
            });
          case 'category-coord':
          default:
            return client.fetchCategoryEventsByCoord({
              categorySlug: feed.category.slug,
              latitude: feed.city.lat,
              longitude: feed.city.lng,
              query: feed.query,
              cursor,
              limit: pipeline.pageSize
            });
        }
      });
    }
  }

  return {
    mode: input.discoveryMode,
    ...pipeline.finish()
  };
}

/**
 * Fetch and enrich a single Luma event by URL (`https://lu.ma/...` / `https://luma.com/...`) or bare slug.
 * Returns a strict Zod-validated event record, or `null` if the slug does not resolve to an event.
 *
 * @param {string} urlOrSlug
 * @param {object} [options]
 * @param {boolean} [options.extractWebsiteEmails=true]
 * @param {number} [options.requestDelayMs=250]
 * @param {LumaClient} [options.client]
 * @param {object} [options.memory]
 * @param {object} [options.log]
 */
export async function getEvent(urlOrSlug, options = {}) {
  const slug = extractLumaSlug(urlOrSlug);
  if (!slug) {
    throw new InputValidationError(
      `Invalid Luma event URL or slug "${urlOrSlug}" — expected https://lu.ma/<slug>, https://luma.com/<slug>, or a bare slug`
    );
  }
  const extractWebsiteEmails = options?.extractWebsiteEmails !== false;
  const requestDelayMs = toBoundedInteger(
    options?.requestDelayMs,
    'requestDelayMs',
    REQUEST_DELAY_MIN_MS,
    REQUEST_DELAY_MAX_MS,
    REQUEST_DELAY_DEFAULT_MS
  );
  const log = createSafeLogger(options?.log ?? silentLogger);
  const client =
    options?.client ??
    new LumaClient({
      requestDelayMs,
      websiteTimeoutMs: WEBSITE_TIMEOUT_MS
    });
  const memory = options?.memory ?? createMemoryGovernor();

  const res = await client.fetchUrlData(urlOrSlug);
  if (!res || res.kind !== 'event') return null;

  const detail = parseEventDetailResponse(res);
  const card = parseListingEntry(res.data);
  if (!detail || !card) return null;

  let websiteEmails = [];
  if (extractWebsiteEmails) {
    const candidates = collectCandidateWebsites(detail, detail.descriptionLinks);
    if (candidates.length) {
      const miner = new WebsiteEmailMiner(client, { log, collectGarbage: () => memory.collect() });
      websiteEmails = await miner.emailsForMany(candidates);
    }
  }

  const record = mergeEventWithDetail(card, detail, websiteEmails, { now: new Date() });
  const parsed = LumaRecordSchema.safeParse(record);
  memory.collect();
  if (!parsed.success) {
    log.warning(`[luma-mcp] event ${slug} failed schema validation: ${describeLumaRecordError(record)}`);
    return null;
  }
  return parsed.data;
}

/**
 * Fetch events from a Luma organizer / community calendar by URL, slug, or `cal-...` ID.
 *
 * @param {string} calendarUrlOrSlug
 * @param {object} [options]
 * @param {'future'|'past'|'both'} [options.period='future']
 * @param {number} [options.maxItems=25]
 * @param {boolean} [options.includeDetails=true]
 * @param {boolean} [options.extractWebsiteEmails=true]
 * @param {'all'|'paid'|'free'} [options.pricingFilter='all']
 * @param {'all'|'offline'|'online'} [options.locationType='all']
 * @param {string[]|string} [options.mustIncludeKeywords]
 * @param {string[]|string} [options.excludeKeywords]
 * @param {number} [options.requestDelayMs=250]
 * @param {LumaClient} [options.client]
 * @param {object} [options.memory]
 * @param {object} [options.log]
 */
export async function getCalendarEvents(calendarUrlOrSlug, options = {}) {
  const slug = extractLumaSlug(calendarUrlOrSlug);
  if (!slug) {
    throw new InputValidationError(
      `Invalid Luma calendar URL or slug "${calendarUrlOrSlug}" — expected https://lu.ma/<slug>, https://luma.com/<slug>, or a bare slug / cal-... ID`
    );
  }
  const input = normalizeSearchOptions({
    ...options,
    calendarUrls: [calendarUrlOrSlug],
    calendarPeriod: options?.period ?? options?.calendarPeriod ?? 'future'
  });
  const log = createSafeLogger(options?.log ?? silentLogger);
  const client =
    options?.client ??
    new LumaClient({
      requestDelayMs: input.requestDelayMs,
      websiteTimeoutMs: WEBSITE_TIMEOUT_MS
    });
  const memory = options?.memory ?? createMemoryGovernor();
  const pipeline = createPipeline(input, { client, memory, log });

  let calendar = null;
  if (/^cal-/.test(slug)) {
    calendar = {
      calendarApiId: slug,
      slug,
      name: slug,
      website: null,
      followerCount: null,
      upcomingEventCount: null
    };
  } else {
    const res = await client.fetchUrlData(calendarUrlOrSlug);
    if (!res || res.kind !== 'calendar') {
      pipeline.stats.calendarNotFound += 1;
      return {
        calendar: null,
        ...pipeline.finish(),
        stoppedReason: 'calendar_not_found'
      };
    }
    const parsed = parseCalendarDetailResponse(res);
    if (!parsed?.calendarApiId) {
      pipeline.stats.calendarNotFound += 1;
      return {
        calendar: null,
        ...pipeline.finish(),
        stoppedReason: 'calendar_not_found'
      };
    }
    calendar = {
      calendarApiId: parsed.calendarApiId,
      slug: parsed.slug,
      name: parsed.name,
      website: parsed.website,
      followerCount: parsed.followerCount,
      upcomingEventCount: parsed.upcomingEventCount
    };
  }

  await pipeline.processCalendar(calendar, calendarUrlOrSlug);
  return {
    calendar,
    ...pipeline.finish()
  };
}

export {
  DEFAULT_GLOBAL_HUB_SLUGS,
  GC_MAX_BACKOFF_MS,
  GC_MIN_INTERVAL_MS,
  HEAP_SOFT_LIMIT_MB,
  LUMA_ADDRESS_VISIBILITIES,
  LUMA_API_BASE,
  LUMA_CATEGORIES_BY_SLUG,
  LUMA_CATEGORIES_LIST,
  LUMA_LOCATION_TYPES,
  LUMA_PLACES_BY_SLUG,
  LUMA_PLACES_LIST,
  LUMA_WEB_BASE,
  LumaClient,
  LumaHostSchema,
  LumaRecordSchema,
  MAX_CANDIDATE_WEBSITES,
  MAX_DOMAIN_CACHE_ENTRIES,
  SKIP_WEBSITE_DOMAINS,
  WEBSITE_DOMAIN_BUDGET_MS,
  WEBSITE_SCAN_CONCURRENCY,
  WEBSITE_TIMEOUT_MS,
  WebsiteEmailMiner,
  collectCandidateWebsites,
  computeRegisteredGuests,
  createMemoryGovernor,
  createSafeLogger,
  decodeCloudflareEmail,
  describeLumaRecordError,
  emailExtractionBackend,
  extractCleanEmailsFromHtml,
  extractCleanEmailsFromText,
  extractEmailFromMailto,
  extractGeoAddress,
  extractLumaSlug,
  isCleanBusinessEmail,
  isCrawlableExternalWebsite,
  mergeEventWithDetail,
  normalizeHost,
  normalizeHosts,
  normalizeOrganizer,
  normalizeSocialUrl,
  normalizeTicketPricing,
  normalizeWebsiteUrl,
  parseCalendarDetailResponse,
  parseEventDetailResponse,
  parseListingEntry,
  parseProseMirrorDoc,
  rankEmails,
  resolveCategoryEntry,
  resolveEventLocation,
  resolvePlaceEntry,
  silentLogger,
  validateLumaRecord
};
