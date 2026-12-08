/**
 * Luma JSON parsers.
 *
 *  - `parseListingEntry(entry)`        — one card from `/discover/get-paginated-events`,
 *                                        `/calendar/get-items` (city / category / keyword /
 *                                        calendar flows) or the `data` object of `/url` (detail flow)
 *  - `parseEventDetailResponse(res)`   — `/url?url=<slug>` payload with `kind: "event"`
 *  - `mergeEventWithDetail(card, …)`   — overlay detail onto the card, dedupe emails
 *  - `collectCandidateWebsites(…)`     — up to 2 external organizer/host sites worth a 1-hop scan
 */

import {
  cleanMultilineText,
  cleanText,
  computeRegisteredGuests,
  extractCleanEmailsFromText,
  hostnameOf,
  normalizeSocialUrl,
  normalizeTicketPricing,
  normalizeWebsiteUrl,
  originOf,
  parseProseMirrorDoc,
  rankEmails,
  registrableDomain,
  toIsoTimestamp,
  uniqueStrings,
  isCrawlableCompanyWebsite
} from '../utils/normalizers.js';

export { normalizeTicketPricing, computeRegisteredGuests };

export const LUMA_WEB_BASE = 'https://lu.ma';
export const MAX_CANDIDATE_WEBSITES = 2;

const NULLISH_ADDRESS_RE = /^(?:null|undefined|nan)$/i;

function nonEmpty(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || NULLISH_ADDRESS_RE.test(text)) return null;
  return text;
}

function finiteOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

/** The event sub-object: listing/calendar entries nest it under `entry.event`. */
function eventOf(entry) {
  if (!entry || typeof entry !== 'object') return {};
  return entry.event && typeof entry.event === 'object' ? entry.event : entry;
}

/**
 * Smart address extraction from `event.geo_address_info`.
 *  - `mode: "shown"`      -> `localized.en.full_address || full_address || short_address || address`
 *  - `mode: "obfuscated"` -> `[sublocality, city_state || city]` ("Fort Mason, San Francisco, CA")
 */
export function extractGeoAddress(event = {}) {
  const geo = event.geo_address_info && typeof event.geo_address_info === 'object' ? event.geo_address_info : {};
  let venueAddress = null;

  if (geo.mode === 'shown') {
    const localized = geo.localized && typeof geo.localized === 'object' ? geo.localized : {};
    const english = localized.en && typeof localized.en === 'object' ? localized.en : {};
    venueAddress =
      nonEmpty(english.full_address) ||
      nonEmpty(geo.full_address) ||
      nonEmpty(english.short_address) ||
      nonEmpty(geo.short_address) ||
      nonEmpty(english.address) ||
      nonEmpty(geo.address) ||
      null;
  } else if (geo.mode === 'obfuscated') {
    venueAddress =
      [nonEmpty(geo.sublocality), nonEmpty(geo.city_state) || nonEmpty(geo.city)].filter(Boolean).join(', ') ||
      null;
  }

  let addressVisibility = nonEmpty(event.geo_address_visibility);
  if (addressVisibility !== 'public' && addressVisibility !== 'guests-only') {
    addressVisibility =
      geo.mode === 'shown' ? 'public' : geo.mode === 'obfuscated' ? 'guests-only' : null;
  }

  return {
    venueAddress,
    addressVisibility,
    city: nonEmpty(geo.city),
    region: nonEmpty(geo.region) || nonEmpty(geo.region_short),
    country: nonEmpty(geo.country),
    countryCode: nonEmpty(geo.country_code)?.toUpperCase() || null
  };
}

/**
 * Resolve city / region / country / coordinates. Event-level geo always wins;
 * `featuredCity` (the Discover hub the card came from) and then the organizer's
 * `calendar.location` are only consulted for offline events with no geo of their own.
 */
export function resolveEventLocation(event = {}, { featuredCity = null, calendar = null, locationType = null } = {}) {
  const geo = event.geo_address_info && typeof event.geo_address_info === 'object' ? event.geo_address_info : {};
  const address = extractGeoAddress(event);
  const calendarLocation = calendar && typeof calendar.location === 'object' ? calendar.location : null;
  const hasGeo = Object.keys(geo).some((key) => key !== 'mode' && geo[key] !== null && geo[key] !== undefined);
  const resolvedLocationType = locationType ?? (event.location_type === 'offline' ? 'offline' : 'online');
  const allowFallback = resolvedLocationType === 'offline' && !hasGeo;

  let latitude = finiteOrNull(event.coordinate?.latitude);
  let longitude = finiteOrNull(event.coordinate?.longitude);
  if (latitude === null && geo.place_coordinate) latitude = finiteOrNull(geo.place_coordinate.latitude);
  if (longitude === null && geo.place_coordinate) longitude = finiteOrNull(geo.place_coordinate.longitude);

  return {
    ...address,
    city: address.city || (allowFallback ? nonEmpty(featuredCity?.name) || nonEmpty(calendarLocation?.city) : null),
    region: address.region || (allowFallback ? nonEmpty(calendarLocation?.region) : null),
    country: address.country || (allowFallback ? nonEmpty(calendarLocation?.country) : null),
    countryCode:
      address.countryCode || (allowFallback ? nonEmpty(calendarLocation?.country_code)?.toUpperCase() : null) || null,
    latitude,
    longitude
  };
}

/** Normalize one Luma host (`hosts[]` / `personal_user`) into the CRM host shape. */
export function normalizeHost(host) {
  if (!host || typeof host !== 'object') return null;
  const name =
    nonEmpty(host.name) ||
    [nonEmpty(host.first_name), nonEmpty(host.last_name)].filter(Boolean).join(' ') ||
    null;
  if (!name && !host.api_id) return null;
  return {
    apiId: nonEmpty(host.api_id),
    name: name || null,
    username: nonEmpty(host.username),
    bio: cleanMultilineText(host.bio_short ?? host.bio),
    website: normalizeWebsiteUrl(host.website),
    linkedinUrl: normalizeSocialUrl(host.linkedin_handle, 'linkedin'),
    twitterUrl: normalizeSocialUrl(host.twitter_handle, 'twitter'),
    instagramUrl: normalizeSocialUrl(host.instagram_handle, 'instagram'),
    youtubeUrl: normalizeSocialUrl(host.youtube_handle, 'youtube'),
    tiktokUrl: normalizeSocialUrl(host.tiktok_handle, 'tiktok')
  };
}

export function normalizeHosts(hosts) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(hosts) ? hosts : []) {
    const host = normalizeHost(raw);
    if (!host) continue;
    const key = host.apiId || host.name?.toLowerCase();
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    out.push(host);
  }
  return out;
}

/**
 * Organizer fields from the managing calendar. Personal calendars
 * (`name: "Personal"`, no slug) fall back to the primary host's name / socials.
 */
export function normalizeOrganizer(calendar, hosts = []) {
  const cal = calendar && typeof calendar === 'object' ? calendar : {};
  const isPersonal = cal.is_personal === true || !nonEmpty(cal.name) || cal.name === 'Personal';
  const fallback = isPersonal ? hosts[0] || normalizeHost(cal.personal_user) : null;

  const pick = (calendarValue, fallbackValue) => calendarValue ?? fallbackValue ?? null;
  const calendarName = nonEmpty(cal.name);

  return {
    organizerName: isPersonal ? fallback?.name || calendarName : calendarName,
    organizerSlug: nonEmpty(cal.slug),
    organizerUrl: nonEmpty(cal.slug) ? `${LUMA_WEB_BASE}/${cal.slug}` : null,
    organizerBio: cleanMultilineText(cal.description_short) || fallback?.bio || null,
    organizerWebsite: pick(normalizeWebsiteUrl(cal.website), fallback?.website),
    organizerLinkedinUrl: pick(normalizeSocialUrl(cal.linkedin_handle, 'linkedin'), fallback?.linkedinUrl),
    organizerTwitterUrl: pick(normalizeSocialUrl(cal.twitter_handle, 'twitter'), fallback?.twitterUrl),
    organizerInstagramUrl: pick(normalizeSocialUrl(cal.instagram_handle, 'instagram'), fallback?.instagramUrl),
    organizerYoutubeUrl: pick(normalizeSocialUrl(cal.youtube_handle, 'youtube'), fallback?.youtubeUrl),
    organizerTiktokUrl: pick(normalizeSocialUrl(cal.tiktok_handle, 'tiktok'), fallback?.tiktokUrl),
    organizerLumaPlan: cleanText(cal.luma_plan),
    organizerStripeConnected: Boolean(nonEmpty(cal.stripe_account_id))
  };
}

/**
 * Parse a listing card (also used for the `data` object of an event detail response,
 * which carries the same `event` / `calendar` / `hosts` / `ticket_info` shape).
 *
 * @param {object} entry
 * @param {{ now?: Date, categoryName?: string|null }} [options]
 */
export function parseListingEntry(entry, { now = new Date(), categoryName = null } = {}) {
  if (!entry || typeof entry !== 'object') return null;
  const event = eventOf(entry);
  const eventId = nonEmpty(event.api_id) || nonEmpty(entry.api_id);
  const eventSlug = nonEmpty(event.url);
  const title = nonEmpty(event.name);
  if (!eventId || !eventSlug || !title) return null;

  const locationType = event.location_type === 'offline' ? 'offline' : 'online';
  const calendar = entry.calendar && typeof entry.calendar === 'object' ? entry.calendar : {};
  const hosts = normalizeHosts(entry.hosts);
  const organizer = normalizeOrganizer(calendar, hosts);
  const location = resolveEventLocation(event, {
    featuredCity: entry.featured_city,
    calendar,
    locationType
  });
  const pricing = normalizeTicketPricing(entry.ticket_info);
  const registeredGuestsCount = computeRegisteredGuests(
    { guest_count: entry.guest_count, ticket_count: entry.ticket_count, ticket_types: entry.ticket_types },
    { isDetailEnriched: false }
  );

  const contactEmails = rankEmails(
    [organizer.organizerBio, ...hosts.map((host) => host.bio)]
      .filter((bio) => typeof bio === 'string' && bio)
      .flatMap((bio) => extractCleanEmailsFromText(bio))
  );

  return {
    eventId,
    eventSlug,
    eventUrl: `${LUMA_WEB_BASE}/${eventSlug}`,
    title,
    description: null,
    startAtIso: toIsoTimestamp(event.start_at ?? entry.start_at),
    endAtIso: toIsoTimestamp(event.end_at),
    timezone: cleanText(event.timezone) || cleanText(calendar.timezone),
    locationType,
    ...location,
    ...pricing,
    registeredGuestsCount,
    categories: categoryName ? uniqueStrings([categoryName]) : [],
    ...organizer,
    hosts,
    primaryContactEmail: contactEmails[0] ?? null,
    contactEmails,
    coverImageUrl: nonEmpty(event.cover_url) || nonEmpty(event.social_image_url) || nonEmpty(calendar.cover_image_url),
    isDetailEnriched: false,
    scrapedAt: now.toISOString()
  };
}

/**
 * Parse the `/url?url=<slug>` response of a single event (`kind: "event"`).
 * Returns a detail record (record-shaped, `isDetailEnriched: true`) plus the
 * non-schema helpers `descriptionLinks` / `descriptionEmails`, or null when the
 * response is not an event.
 */
export function parseEventDetailResponse(urlResponse, { now = new Date() } = {}) {
  if (!urlResponse || typeof urlResponse !== 'object') return null;
  if (urlResponse.kind !== 'event') return null;
  const data = urlResponse.data;
  if (!data || typeof data !== 'object') return null;

  const base = parseListingEntry(data, { now });
  if (!base) return null;

  const prose = parseProseMirrorDoc(data.description_mirror);
  const pricing = normalizeTicketPricing(data.ticket_info, data.ticket_types, { now: now.getTime() });
  const categories = uniqueStrings((Array.isArray(data.categories) ? data.categories : []).map((c) => c?.name));
  const registeredGuestsCount = computeRegisteredGuests(data, { isDetailEnriched: true });
  const contactEmails = rankEmails([...base.contactEmails, ...prose.emails]);

  return {
    ...base,
    description: prose.text,
    descriptionLinks: prose.links,
    descriptionEmails: prose.emails,
    ...pricing,
    registeredGuestsCount,
    categories: uniqueStrings([...base.categories, ...categories]),
    contactEmails,
    primaryContactEmail: contactEmails[0] ?? null,
    isDetailEnriched: true,
    scrapedAt: now.toISOString()
  };
}

/** Fields copied verbatim from a detail record onto the listing card. */
const DETAIL_FIELDS = [
  'title',
  'description',
  'startAtIso',
  'endAtIso',
  'timezone',
  'locationType',
  'city',
  'region',
  'country',
  'countryCode',
  'venueAddress',
  'addressVisibility',
  'latitude',
  'longitude',
  'isFree',
  'minTicketPrice',
  'maxTicketPrice',
  'currency',
  'isSoldOut',
  'requireApproval',
  'registeredGuestsCount',
  'organizerName',
  'organizerSlug',
  'organizerUrl',
  'organizerBio',
  'organizerWebsite',
  'organizerLinkedinUrl',
  'organizerTwitterUrl',
  'organizerInstagramUrl',
  'organizerYoutubeUrl',
  'organizerTiktokUrl',
  'organizerLumaPlan',
  'organizerStripeConnected',
  'coverImageUrl'
];

/**
 * Parse the `/url?url=<slug>` response of a community / organizer calendar
 * (`kind: "calendar"`) into the bits the calendar flow needs.
 */
export function parseCalendarDetailResponse(urlResponse) {
  if (!urlResponse || typeof urlResponse !== 'object' || urlResponse.kind !== 'calendar') return null;
  const data = urlResponse.data;
  const calendar = data?.calendar && typeof data.calendar === 'object' ? data.calendar : null;
  if (!calendar) return null;
  const upcoming = data.upcoming && typeof data.upcoming === 'object' ? data.upcoming : null;
  return {
    calendarApiId: nonEmpty(calendar.api_id),
    slug: nonEmpty(calendar.slug),
    name: nonEmpty(calendar.name),
    website: normalizeWebsiteUrl(calendar.website),
    followerCount: finiteOrNull(data.follower_count),
    upcomingEventCount: finiteOrNull(data.upcoming_event_count),
    upcomingEntries: Array.isArray(upcoming?.entries) ? upcoming.entries : [],
    upcomingHasMore: upcoming?.has_more === true
  };
}

/**
 * Up to {@link MAX_CANDIDATE_WEBSITES} crawlable external company websites per event,
 * prioritizing `organizerWebsite`, then `hosts[].website`, then external URLs found in
 * `descriptionLinks`. Social platforms, Luma itself, assets and private hosts are skipped.
 *
 * @param {object} mergedRecord
 * @param {string[]} [descriptionLinks]
 * @returns {string[]} origin URLs (e.g. `https://tvotshow.com`)
 */
export function collectCandidateWebsites(mergedRecord, descriptionLinks = []) {
  const out = [];
  const seenHosts = new Set();
  const push = (raw) => {
    const normalized = normalizeWebsiteUrl(raw);
    if (!normalized || !isCrawlableCompanyWebsite(normalized)) return;
    const host = hostnameOf(normalized);
    if (!host || seenHosts.has(host)) return;
    seenHosts.add(host);
    out.push(originOf(normalized));
  };
  if (!mergedRecord || typeof mergedRecord !== 'object') return out;
  push(mergedRecord.organizerWebsite);
  for (const host of mergedRecord.hosts || []) push(host.website);
  for (const link of Array.isArray(descriptionLinks) ? descriptionLinks : []) push(link);
  return out.slice(0, MAX_CANDIDATE_WEBSITES);
}

/**
 * Merge a listing card with its detail payload and any extra (website) emails.
 *  - non-null detail values refine the card; null never erases card data
 *  - categories / hosts are unioned
 *  - `contactEmails` = card ∪ description ∪ bios ∪ `extraWebsiteEmails`,
 *    ranked so `primaryContactEmail` (`contactEmails[0]`) is the best outbound address
 *  - `isDetailEnriched: true` as soon as a detail payload is present
 *
 * @param {object} card
 * @param {object|null} detailPayload  result of `parseEventDetailResponse` (or null)
 * @param {string[]} [extraWebsiteEmails]
 * @param {{ now?: Date }} [options]
 */
export function mergeEventWithDetail(card, detailPayload, extraWebsiteEmails = [], { now = new Date() } = {}) {
  if (!card || typeof card !== 'object') return null;
  const detail = detailPayload && typeof detailPayload === 'object' ? detailPayload : null;
  const merged = { ...card };

  if (detail) {
    for (const field of DETAIL_FIELDS) {
      if (detail[field] === null || detail[field] === undefined) continue;
      merged[field] = detail[field];
    }
    if (Array.isArray(detail.hosts) && detail.hosts.length) merged.hosts = detail.hosts;
    merged.categories = uniqueStrings([...(merged.categories || []), ...(detail.categories || [])]);
    merged.contactEmails = uniqueStrings([
      ...(merged.contactEmails || []),
      ...(detail.contactEmails || []),
      ...(detail.descriptionEmails || [])
    ]);
  }

  // Mailboxes on the organizer's / hosts' own domains outrank off-domain addresses.
  const preferredDomains = [merged.organizerWebsite, ...(merged.hosts || []).map((host) => host?.website)]
    .filter(Boolean)
    .map((website) => registrableDomain(hostnameOf(website)))
    .filter(Boolean);
  merged.contactEmails = rankEmails([...(merged.contactEmails || []), ...(extraWebsiteEmails || [])], { preferredDomains });
  merged.primaryContactEmail = merged.contactEmails[0] ?? null;
  merged.isDetailEnriched = Boolean(detail) || merged.isDetailEnriched === true;
  merged.scrapedAt = now.toISOString();
  // Strip internal-only helpers so the record matches LumaRecordSchema strictly.
  delete merged.descriptionLinks;
  delete merged.descriptionEmails;
  return merged;
}
