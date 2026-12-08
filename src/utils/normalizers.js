/**
 * Shared text / URL / currency / ProseMirror / B2B-email normalizers for
 * Luma (`api.lu.ma`) parsing.
 *
 * Pure functions only — no network, no state. Uses streaming `htmlparser2`
 * (zero DOM bloat, ~1 MB allocation per 256 KB page).
 */

import { Parser } from 'htmlparser2';

import { isCrawlableExternalWebsite } from '../lib/luma-client.js';
import { isValidEmailTld } from './iana-tlds.js';

// ---------------------------------------------------------------------------
// Generic text helpers
// ---------------------------------------------------------------------------

/** Values that carry no information when found in handle / bio / website fields. */
export const NULLISH_VALUE_RE = /^(?:null|undefined|nan|n\/a|-|–)$/i;

/** Trim + collapse inner whitespace; returns null for empty / "null" placeholders. */
export function cleanText(value) {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim();
  if (!text || NULLISH_VALUE_RE.test(text)) return null;
  return text;
}

/** Trim only (keeps line breaks inside bios / descriptions). */
export function cleanMultilineText(value) {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\r\n?/g, '\n').trim();
  if (!text || NULLISH_VALUE_RE.test(text)) return null;
  return text;
}

/** Pass Luma's ISO-8601 timestamps through, rejecting anything unparseable. */
export function toIsoTimestamp(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString();
}

/** Unique, order-preserving string list. */
export function uniqueStrings(values) {
  const out = [];
  for (const v of Array.isArray(values) ? values : []) {
    if (typeof v !== 'string') continue;
    const text = v.trim();
    if (text && !out.includes(text)) out.push(text);
  }
  return out;
}

// ---------------------------------------------------------------------------
// URL helpers
// ---------------------------------------------------------------------------

/** Query parameters that are pure tracking noise — never part of a canonical CRM URL. */
const TRACKING_PARAM_RE =
  /^(?:s|t|si|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|ref|ref_src|source|trk|tracking_id|igshid|utm_.*)$/i;

const SHORTENER_HOSTS = new Set([
  'bit.ly',
  't.co',
  'shorturl.at',
  'tinyurl.com',
  'goo.gl',
  'rb.gy',
  'lnkd.in',
  'cutt.ly',
  'buff.ly',
  'rebrand.ly',
  's.id'
]);

/** Asset / file extensions — a URL ending in one of these is never a website to crawl. */
export const ASSET_EXTENSION_RE = new RegExp(
  '\\.(?:png|jpe?g|gif|webp|svg|avif|ico|bmp|tiff?|css|js|mjs|map|json|xml|woff2?|ttf|eot|otf|mp4|webm|mp3|ogg|wav|pdf|zip|gz|rar|7z|csv|txt|docx?|xlsx?|pptx?)$',
  'i'
);

const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
const TLD_RE = /^[a-z]{2,12}$/;

/** Second-level public suffixes under which a registrable domain needs three labels. */
const TWO_LEVEL_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'me.uk',
  'com.au',
  'net.au',
  'org.au',
  'co.nz',
  'net.nz',
  'org.nz',
  'co.jp',
  'ne.jp',
  'or.jp',
  'ac.jp',
  'go.jp',
  'co.in',
  'net.in',
  'org.in',
  'com.br',
  'com.cn',
  'net.cn',
  'org.cn',
  'com.sg',
  'co.kr',
  'com.tr',
  'com.mx',
  'com.ar',
  'co.za',
  'com.es',
  'co.il',
  'com.tw',
  'com.hk',
  'co.id',
  'com.ph',
  'com.vn',
  'com.co',
  'com.ng',
  'com.eg',
  'com.sa',
  'com.ae',
  'com.pk',
  'com.bd'
]);

/** Registrable domain of a hostname: `a.b.tvotshow.com` -> `tvotshow.com`, `x.co.uk` -> `x.co.uk`. */
export function registrableDomain(hostname) {
  const host = normalizeHostname(hostname);
  if (!host) return null;
  const labels = host.split('.');
  if (labels.length <= 2) return host;
  const lastTwo = labels.slice(-2).join('.');
  return TWO_LEVEL_SUFFIXES.has(lastTwo) ? labels.slice(-3).join('.') : lastTwo;
}

/** Lowercase hostname without a leading `www.` — the key used for per-domain caching. */
export function normalizeHostname(hostname) {
  if (typeof hostname !== 'string') return null;
  const host = hostname.trim().toLowerCase().replace(/^\.+/, '').replace(/:\d+$/, '');
  if (!host) return null;
  return host.replace(/^www\./, '') || null;
}

/** `new URL(x).hostname` without ever throwing. */
export function hostnameOf(url) {
  try {
    return new URL(String(url)).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** `https://example.com/path?q=1` -> `https://example.com` (no trailing slash). */
export function originOf(url) {
  try {
    return new URL(String(url)).origin;
  } catch {
    return null;
  }
}

/**
 * Validate an http(s) URL and canonicalize it: https, lowercase host, no
 * tracking query params, no trailing slash. Returns null when unparseable.
 */
export function normalizeHttpUrl(raw) {
  if (typeof raw !== 'string') return null;
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (!parsed.hostname || !HOSTNAME_RE.test(parsed.hostname.toLowerCase())) return null;

  for (const key of [...parsed.searchParams.keys()]) {
    if (TRACKING_PARAM_RE.test(key)) parsed.searchParams.delete(key);
  }
  const pathname = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, '') : '';
  const search = parsed.searchParams.toString();
  return `https://${parsed.hostname.toLowerCase()}${pathname}${search ? `?${search}` : ''}${parsed.hash}`;
}

/**
 * Normalize a company / personal website value.
 *  - `justmovetosf.com`        -> `https://justmovetosf.com`
 *  - `http://f.inc/`           -> `https://f.inc`
 *  - `not a website`, `mailto:` -> null
 */
export function normalizeWebsiteUrl(raw) {
  if (typeof raw !== 'string') return null;
  let value = raw.trim();
  if (!value || NULLISH_VALUE_RE.test(value)) return null;
  if (!/^https?:\/\//i.test(value)) {
    if (/^\w[\w+.-]*:/.test(value)) return null;
    value = `https://${value}`;
  }
  const normalized = normalizeHttpUrl(value);
  if (!normalized) return null;
  const tld = hostnameOf(normalized).split('.').pop();
  if (!isValidEmailTld(tld)) return null;
  return normalized;
}

const PLATFORM_HOSTS = {
  linkedin: ['linkedin.com', 'www.linkedin.com'],
  twitter: ['twitter.com', 'www.twitter.com', 'x.com', 'www.x.com', 'mobile.twitter.com', 'mobile.x.com'],
  instagram: ['instagram.com', 'www.instagram.com'],
  youtube: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'],
  tiktok: ['tiktok.com', 'www.tiktok.com', 'vm.tiktok.com']
};

const SOCIAL_PLATFORMS = new Set([...Object.keys(PLATFORM_HOSTS), 'website']);

/**
 * Canonicalize a partial social handle into a full CRM-ready URL.
 *
 *  - null for empty / whitespace / "null" / "/" / "@"
 *  - full `http(s)://` URLs are validated + trimmed (tracking params dropped)
 *  - linkedin: `/company/foundersinc` -> https://www.linkedin.com/company/foundersinc,
 *              `/in/tracyswedlow`     -> https://www.linkedin.com/in/tracyswedlow,
 *              bare handle            -> https://www.linkedin.com/in/<handle>
 *  - twitter:  `@fdotinc` -> https://x.com/fdotinc
 *  - instagram / tiktok / youtube (channel/, c/, user/, @) / website auto-completed
 *
 * @param {string} raw
 * @param {'linkedin'|'twitter'|'instagram'|'youtube'|'tiktok'|'website'} platform
 */
export function normalizeSocialUrl(raw, platform) {
  if (typeof raw !== 'string') return null;
  const kind = String(platform || '').trim().toLowerCase();
  if (!SOCIAL_PLATFORMS.has(kind)) return null;
  if (kind === 'website') return normalizeWebsiteUrl(raw);

  let value = raw.trim();
  if (!value || NULLISH_VALUE_RE.test(value) || /^(?:\/+|@+)$/.test(value)) return null;

  if (/^https?:\/\//i.test(value)) {
    return normalizeHttpUrl(value);
  }

  value = value
    .replace(/^@+/, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
  const lowerValue = value.toLowerCase();
  for (const host of PLATFORM_HOSTS[kind]) {
    const prefix = `${host}/`;
    if (lowerValue.startsWith(prefix)) {
      value = value.slice(prefix.length);
      break;
    }
  }
  value = value
    .replace(/^@+/, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');

  const path = value.split('?')[0].split('#')[0];
  if (!path || /\s/.test(path)) return null;

  switch (kind) {
    case 'linkedin': {
      if (/^(?:company|school|in|pub)\/[^/]+/i.test(path)) return `https://www.linkedin.com/${path}`;
      return `https://www.linkedin.com/in/${path}`;
    }
    case 'twitter':
      return `https://x.com/${path}`;
    case 'instagram':
      return `https://www.instagram.com/${path}`;
    case 'youtube': {
      if (/^(?:channel|c|user)\/[^/]+/i.test(path) || path.startsWith('@')) {
        return `https://www.youtube.com/${path}`;
      }
      return `https://www.youtube.com/@${path}`;
    }
    case 'tiktok':
      return `https://www.tiktok.com/@${path.replace(/^@+/, '')}`;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// ProseMirror AST (description_mirror) -> lossless plain text + links
// ---------------------------------------------------------------------------

const RAW_URL_RE = /https?:\/\/[^\s<>)"'`]+/g;

/** Strip trailing punctuation that belongs to the sentence, not the URL (`https://x.com.`). */
export function stripUrlPunctuation(url) {
  return String(url).replace(/[.,;:!?]+$/, '');
}

/**
 * Recursively render a ProseMirror `doc` (Luma `description_mirror`) to plain text.
 *
 *  - block nodes (paragraph, heading, list_item, blockquote, horizontal_rule)
 *    are separated by `\n\n` (list items by `\n`)
 *  - `hard_break` becomes `\n`
 *  - adjacent inline `text` spans (bold / italic / link marks) are concatenated
 *    with NO inserted space, so words are never split
 *  - 3+ newlines collapse to `\n\n`, output is trimmed
 *  - `links` = every `link` mark `attrs.href` + every raw http(s) URL found in text
 *
 * @param {object} doc
 * @returns {{ text: string | null, links: string[], emails: string[] }}
 */
export function parseProseMirrorDoc(doc) {
  const links = [];
  const mailtos = [];
  const seenLinks = new Set();

  const recordHref = (href) => {
    if (typeof href !== 'string' || !href.trim()) return;
    const hrefTrimmed = href.trim();
    if (/^mailto:/i.test(hrefTrimmed)) {
      mailtos.push(hrefTrimmed);
      return;
    }
    if (!seenLinks.has(hrefTrimmed)) {
      seenLinks.add(hrefTrimmed);
      links.push(hrefTrimmed);
    }
  };

  const recordRawUrls = (text) => {
    for (const match of String(text).match(RAW_URL_RE) || []) recordHref(stripUrlPunctuation(match));
  };

  const renderInline = (nodes) => {
    let out = '';
    for (const node of Array.isArray(nodes) ? nodes : []) {
      if (!node || typeof node !== 'object') continue;
      if (node.type === 'hard_break') {
        out += '\n';
      } else if (typeof node.text === 'string') {
        out += node.text;
        recordRawUrls(node.text);
      } else if (node.attrs && typeof node.attrs.href === 'string' && node.type === 'link') {
        recordHref(node.attrs.href);
        out += renderInline(node.content);
      } else if (Array.isArray(node.content)) {
        out += renderInline(node.content);
      } else if (node.attrs && typeof node.attrs.label === 'string') {
        out += node.attrs.label;
      }
      if (Array.isArray(node.marks)) {
        for (const mark of node.marks) {
          if (mark && mark.type === 'link' && mark.attrs && typeof mark.attrs.href === 'string') {
            recordHref(mark.attrs.href);
          }
        }
      }
    }
    return out;
  };

  const renderBlock = (node) => {
    if (!node || typeof node !== 'object') return '';
    const children = Array.isArray(node.content) ? node.content : [];
    switch (node.type) {
      case 'text':
        return typeof node.text === 'string' ? node.text : '';
      case 'hard_break':
        return '\n';
      case 'paragraph':
      case 'heading':
      case 'title':
        return renderInline(children);
      case 'bullet_list':
      case 'ordered_list':
        return children
          .map((child) => renderBlock(child).trim())
          .filter(Boolean)
          .join('\n');
      case 'list_item':
        return children
          .map((child) => renderBlock(child).trim())
          .filter(Boolean)
          .join('\n');
      case 'blockquote':
      case 'doc':
        return children
          .map((child) => renderBlock(child).trim())
          .filter(Boolean)
          .join('\n\n');
      case 'code_block':
        return typeof node.textContent === 'string' ? node.textContent : renderInline(children);
      case 'horizontal_rule':
        return '';
      case 'image':
        return node.attrs && typeof node.attrs.alt === 'string' ? node.attrs.alt : '';
      case 'table':
        return children
          .map((child) => renderBlock(child).trim())
          .filter(Boolean)
          .join('\n');
      case 'tableRow':
        return children
          .map((child) => renderBlock(child).trim().replace(/\n+/g, ' '))
          .filter(Boolean)
          .join(' | ');
      case 'tableCell':
      case 'tableHeader':
        return children
          .map((child) => renderBlock(child).trim())
          .filter(Boolean)
          .join(' ');
      default:
        if (Array.isArray(node.content) && node.content.length) return renderBlock({ ...node, type: 'doc' });
        return renderInline([node]);
    }
  };

  if (!doc || typeof doc !== 'object') return { text: null, links: [], emails: [] };

  const blocks = (Array.isArray(doc.content) ? doc.content : [doc])
    .map((node) => renderBlock(node))
    .map((block) =>
      block
        .split('\n')
        .map((line) => line.trim())
        .join('\n')
        .trim()
    )
    .filter(Boolean);

  let text = blocks.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) text = null;

  const emails = extractCleanEmailsFromText(
    [text || '', ...mailtos.map((m) => m.replace(/^mailto:/i, ''))].join('\n')
  );

  return { text, links, emails };
}

// ---------------------------------------------------------------------------
// Currency & ticket pricing
// ---------------------------------------------------------------------------

/** Zero-decimal currencies: Luma/Stripe `cents` are already major units. */
export const ZERO_DECIMAL_CURRENCIES = new Set([
  'JPY',
  'KRW',
  'VND',
  'CLP',
  'BIF',
  'DJF',
  'GNF',
  'KMF',
  'MGA',
  'PYG',
  'RWF',
  'UGX',
  'VUV',
  'XAF',
  'XOF',
  'XPF'
]);

/** Three-decimal currencies (Stripe `cents` are 1/1000 of a unit). */
export const THREE_DECIMAL_CURRENCIES = new Set(['KWD', 'BHD', 'OMR', 'TND', 'JOD', 'IQD', 'LYD']);

/**
 * Convert a Luma/Stripe minor-unit amount to major currency units.
 *  - USD/EUR/...: `147500` -> `1475`
 *  - JPY/KRW/...: `5000`   -> `5000`
 * Returns null for null / non-numeric / negative input.
 */
export function centsToMajorUnit(cents, currency) {
  if (cents === null || cents === undefined || cents === '') return null;
  const value = Number(cents);
  if (!Number.isFinite(value) || value < 0) return null;
  const code = String(currency || '').trim().toUpperCase();
  if (ZERO_DECIMAL_CURRENCIES.has(code)) return Math.round(value);
  if (THREE_DECIMAL_CURRENCIES.has(code)) return Number((value / 1000).toFixed(3));
  return Number((value / 100).toFixed(2));
}

/** `{ cents, currency }` price object -> major units, or null. Accepts raw numbers too. */
export function priceObjectToMajorUnit(price) {
  if (price === null || price === undefined) return null;
  if (typeof price === 'number') return centsToMajorUnit(price, null);
  if (typeof price !== 'object') return null;
  return centsToMajorUnit(price.cents, price.currency);
}

function isTierActiveAt(tier, now) {
  if (!tier || typeof tier !== 'object') return false;
  if (tier.is_disabled === true || tier.is_hidden === true) return false;
  if (tier.valid_start_at) {
    const start = Date.parse(tier.valid_start_at);
    if (!Number.isNaN(start) && now < start) return false;
  }
  if (tier.valid_end_at) {
    const end = Date.parse(tier.valid_end_at);
    if (!Number.isNaN(end) && now > end) return false;
  }
  return true;
}

function tierIsFree(tier) {
  if (!tier) return false;
  if (tier.type === 'free') return true;
  const cents = priceObjectToMajorUnit(tier);
  return cents === null || cents === 0;
}

/**
 * Normalize Luma's ticket pricing into major currency units.
 *
 * CRITICAL LUMA CONTRACT: `ticket_info.price` / `ticket_info.max_price` are
 * OBJECTS `{ cents, currency, is_flexible }` (or null), never plain numbers.
 *
 * Expired (`valid_end_at` in the past), not-yet-open, disabled and hidden tiers
 * are ignored.
 *
 * @param {object} ticketInfo
 * @param {object[]} [ticketTypes]
 * @param {{ now?: number }} [options]
 * @returns {{ minTicketPrice: number|null, maxTicketPrice: number|null, currency: string|null,
 *             isFree: boolean|null, isSoldOut: boolean, requireApproval: boolean }}
 */
export function normalizeTicketPricing(ticketInfo, ticketTypes = [], { now = Date.now() } = {}) {
  const info = ticketInfo && typeof ticketInfo === 'object' ? ticketInfo : {};
  const at = Number.isFinite(now) ? now : Date.now();
  const activeTiers = (Array.isArray(ticketTypes) ? ticketTypes : []).filter((tier) => isTierActiveAt(tier, at));

  const priceCandidates = [];
  const pushCandidate = (source) => {
    const value = priceObjectToMajorUnit(source);
    if (value !== null && value > 0) priceCandidates.push(value);
  };
  pushCandidate(info.price);
  pushCandidate(info.max_price);
  for (const tier of activeTiers) pushCandidate(tier);

  const minTicketPrice = priceCandidates.length ? Math.min(...priceCandidates) : null;
  let maxTicketPrice = priceCandidates.length ? Math.max(...priceCandidates) : null;
  if (minTicketPrice !== null && maxTicketPrice === null) maxTicketPrice = minTicketPrice;

  const currencySource =
    (info.price && typeof info.price === 'object' && info.price.currency) ||
    (info.max_price && typeof info.max_price === 'object' && info.max_price.currency) ||
    (activeTiers.find((tier) => (priceObjectToMajorUnit(tier) ?? 0) > 0) || {}).currency ||
    null;
  const currency = currencySource ? String(currencySource).trim().toUpperCase() : null;

  let isFree;
  if (typeof info.is_free === 'boolean') {
    isFree = info.is_free;
  } else if (activeTiers.length) {
    isFree = activeTiers.every(tierIsFree);
  } else {
    isFree = priceCandidates.length ? false : null;
  }

  let isSoldOut;
  if (typeof info.is_sold_out === 'boolean') {
    isSoldOut = info.is_sold_out;
  } else if (activeTiers.length && activeTiers.every((tier) => tier.spots_remaining === 0)) {
    isSoldOut = true;
  } else {
    isSoldOut = false;
  }

  const requireApproval =
    info.require_approval === true || activeTiers.some((tier) => tier.require_approval === true);

  return { minTicketPrice, maxTicketPrice, currency, isFree, isSoldOut, requireApproval };
}

/**
 * Unlock the real number of registered guests even when `show_guest_list: false`
 * zeroes the top-level `guest_count` (e.g. 85 + 426 + 8 = 519 on Blueprint II Demo Day).
 *
 * Returns null when nothing is known (un-enriched listing card with `guest_count === 0`)
 * so callers are never misled by a fake `0`.
 *
 * @param {{ guest_count?: number, ticket_count?: number, ticket_types?: object[] }} data
 * @param {{ isDetailEnriched?: boolean }} [options]
 */
export function computeRegisteredGuests(data, { isDetailEnriched } = {}) {
  if (!data || typeof data !== 'object') return null;
  const tiers = Array.isArray(data.ticket_types) ? data.ticket_types : [];

  let sum = 0;
  let hasNumericTier = false;
  for (const tier of tiers) {
    const raw =
      tier && tier.num_guests !== null && tier.num_guests !== undefined
        ? tier.num_guests
        : tier && tier.num_tickets_registered;
    const value = Number(raw);
    if (raw === null || raw === undefined || raw === '' || !Number.isFinite(value)) continue;
    hasNumericTier = true;
    sum += value;
  }

  const rawGuestCount = Number(data.guest_count);
  const guestCount =
    data.guest_count === null || data.guest_count === undefined || !Number.isFinite(rawGuestCount)
      ? 0
      : rawGuestCount;
  const rawTicketCount = Number(data.ticket_count);
  const ticketCount =
    data.ticket_count === null || data.ticket_count === undefined || !Number.isFinite(rawTicketCount)
      ? 0
      : rawTicketCount;

  if (hasNumericTier || guestCount > 0) return Math.max(guestCount, sum);
  if (ticketCount > 0) return ticketCount;

  const enriched = typeof isDetailEnriched === 'boolean' ? isDetailEnriched : tiers.length > 0;
  return enriched ? 0 : null;
}

// ---------------------------------------------------------------------------
// B2B contact emails — extraction & strict false-positive hygiene
// ---------------------------------------------------------------------------

/** Local part / domain per RFC 5322 (dot-atom form) — the domain MUST contain a dot. */
export const EMAIL_RE =
  /[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+/gi;

/** Asset / source-map extensions that look like a TLD but never belong to a mailbox. */
export const EMAIL_ASSET_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'svg',
  'avif',
  'ico',
  'bmp',
  'css',
  'js',
  'mjs',
  'map',
  'json',
  'xml',
  'woff',
  'woff2',
  'ttf',
  'eot',
  'mp4',
  'webm',
  'mp3',
  'pdf',
  'zip'
]);

/** Telemetry / placeholder / platform domains that are never a decision-maker mailbox. */
export const EMAIL_NOISE_DOMAINS = new Set([
  'sentry.io',
  'sentry.dev',
  'wixpress.com',
  'example.com',
  'example.org',
  'example.net',
  'test.com',
  'test.org',
  'test.net',
  'domain.com',
  'domain.net',
  'domain.org',
  'email.com',
  'yourdomain.com',
  'yourdomain.net',
  'yourdomain.org',
  'your-email.com',
  'company.com',
  'company.org',
  'company.net',
  'yourcompany.com',
  'your-company.com',
  'yourbrand.com',
  'mydomain.com',
  'website.com',
  'lu.ma',
  'luma.com',
  'lumacdn.com',
  'luma-mail.com',
  'stripe.com',
  'cloudflare.com',
  'github.com',
  'gitlab.com',
  'npmjs.com',
  'wordpress.com',
  'sentry-next.wixpress.com'
]);

/** Mailbox names that only appear when "Instagram @handle.tld" style copy gets glued to an address. */
export const EMAIL_SOCIAL_LOCALS = new Set([
  'instagram',
  'insta',
  'facebook',
  'fb',
  'twitter',
  'linkedin',
  'youtube',
  'yt',
  'tiktok',
  'discord',
  'telegram',
  'threads',
  'snapchat',
  'whatsapp',
  'medium',
  'substack',
  'github',
  'x'
]);

/** Placeholder mailboxes printed by website templates ("you@company.com", "john.doe@…"). */
export const EMAIL_PLACEHOLDER_LOCALS = new Set([
  'you',
  'your',
  'yourname',
  'yournamehere',
  'yourfirstname',
  'yourlastname',
  'your-email',
  'your-email-address',
  'yourmail',
  'yourmailbox',
  'my-email',
  'my-email-address',
  'myemail',
  'firstname',
  'lastname',
  'firstnamelastname',
  'namesurname',
  'name',
  'names',
  'username',
  'emailaddress',
  'email-address',
  'emailaddresshere',
  'johndoe',
  'janedoe',
  'joebloggs',
  'johnpublic',
  'foobar',
  'foobaz',
  'foo',
  'baz',
  'qux',
  'lorem',
  'ipsum',
  'placeholder',
  'sample',
  'dummy',
  'insert',
  'enter',
  'asdf',
  'someone',
  'somebody',
  'anymail',
  'xxx'
]);

/** Free webmail providers — off-domain personal addresses on these are still real people. */
export const FREEMAIL_DOMAINS = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.co.uk',
  'hotmail.com',
  'outlook.com',
  'live.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'pm.me',
  'mail.com',
  'gmx.com',
  'yandex.com',
  'zoho.com',
  'fastmail.com',
  'hey.com'
]);

/** Machine / no-reply mailbox prefixes (normalized: `no-reply@` == `noreply@`). */
const NO_REPLY_PREFIX_RE = /^(?:noreply|donotreply|dontreply|ne pas repondre|noresponse|noreplyemail)/;

const HIGH_VALUE_ROLES = new Set([
  'founder',
  'founders',
  'partnership',
  'partnerships',
  'events',
  'event',
  'press',
  'media',
  'speaking',
  'speaker',
  'speakers',
  'sponsor',
  'sponsors',
  'sponsorship',
  'sponsorships',
  'hello',
  'info',
  'contact',
  'contactus'
]);

const LOW_VALUE_ROLES = new Set([
  'support',
  'privacy',
  'legal',
  'admin',
  'webmaster',
  'abuse',
  'security',
  'billing',
  'accounting',
  'invoicing',
  'hr',
  'jobs',
  'careers',
  'newsletter',
  'newsletters',
  'dev',
  'developers',
  'github',
  'postmaster',
  'hostmaster',
  'orders',
  'receipts',
  'notifications',
  'alerts',
  'noreply'
]);

/** Role words that are neither high nor low value (generic shared mailboxes). */
const GENERIC_ROLES = new Set([
  'team',
  'office',
  'marketing',
  'sales',
  'service',
  'services',
  'enquiries',
  'inquiries',
  'accounts',
  'help',
  'assistance',
  'customerservice',
  'social',
  'community',
  'operations',
  'ops',
  'partners',
  'investors',
  'ir',
  'pr',
  'comms',
  'communications'
]);

const PERSONAL_LOCAL_RE = /^[a-z]+(?:[._-][a-z]+){0,2}$/;
const RETINA_DOMAIN_RE = /^\d+x(?:[-.]|$)/;

function decodeEmailEntities(text) {
  return String(text)
    .replace(/&#x40;|&#64;|&commat;/gi, '@')
    .replace(/&#46;|&period;/g, '.');
}

/**
 * Strict mailbox validator — rejects image/asset names (`logo@2x.webp`,
 * `White@15x-8-2-scaled.png`), telemetry DSNs (`...@o123456.ingest.sentry.io`),
 * placeholders (`user@example.com`, `you@company.com`, `john.doe@…`),
 * invalid TLDs (`…@humanic.sophone`), glued social copy (`instagram@handle.tld`)
 * and machine senders (`noreply@lu.ma`).
 *
 * @param {string} email
 * @returns {boolean}
 */
export function isCleanBusinessEmail(email) {
  if (typeof email !== 'string') return false;
  const value = email.trim().toLowerCase();
  if (!value || value.length > 254) return false;
  const at = value.lastIndexOf('@');
  if (at <= 0 || at === value.length - 1) return false;
  const local = value.slice(0, at);
  const domain = value.slice(at + 1);
  if (!local || local.length > 64 || !/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/.test(local)) {
    return false;
  }
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  if (!HOSTNAME_RE.test(domain)) return false;

  const labels = domain.split('.');
  const tld = labels[labels.length - 1];
  if (EMAIL_ASSET_EXTENSIONS.has(tld)) return false;
  if (RETINA_DOMAIN_RE.test(domain)) return false;
  if (!TLD_RE.test(tld) || !isValidEmailTld(tld)) return false;

  for (const noise of EMAIL_NOISE_DOMAINS) {
    if (domain === noise || domain.endsWith(`.${noise}`)) return false;
  }

  const normalizedLocal = local.replace(/[._-]/g, '');
  if (NO_REPLY_PREFIX_RE.test(normalizedLocal)) return false;
  if (EMAIL_SOCIAL_LOCALS.has(normalizedLocal)) return false;
  if (EMAIL_PLACEHOLDER_LOCALS.has(normalizedLocal)) return false;
  return true;
}

/**
 * Outbound value of a mailbox: 0 = decision-maker / founder / partnerships / personal,
 * 1 = generic role (or an off-domain address when `preferredDomains` is given),
 * 2 = support-ish, 3 = off-domain support-ish.
 *
 * @param {string} email
 * @param {{ preferredDomains?: Iterable<string> }} [options]
 */
export function emailPriority(email, { preferredDomains } = {}) {
  if (typeof email !== 'string') return 1;
  const [rawLocal, domain] = email.toLowerCase().split('@');
  const local = String(rawLocal || '').replace(/[._-]/g, '');
  if (!local || !domain) return 1;
  let tier;
  if (LOW_VALUE_ROLES.has(local) || NO_REPLY_PREFIX_RE.test(local)) tier = 2;
  else if (HIGH_VALUE_ROLES.has(local)) tier = 0;
  else if (GENERIC_ROLES.has(local)) tier = 1;
  else {
    const firstToken = rawLocal.split(/[._-]/)[0];
    tier = PERSONAL_LOCAL_RE.test(rawLocal) && !GENERIC_ROLES.has(firstToken) ? 0 : 1;
  }
  if (preferredDomains) {
    const registrable = registrableDomain(domain);
    if (registrable && !preferredDomains.has(registrable) && !FREEMAIL_DOMAINS.has(registrable)) tier += 1;
  }
  return tier;
}

/**
 * Lowercase, de-duplicate and rank emails so the highest-value outbound
 * mailbox comes first (`tracy@tvotshow.com`, `partnerships@tvotshow.com`
 * before `support@…`). Order inside a tier is preserved.
 *
 * @param {string[]} emails
 * @param {{ preferredDomains?: Iterable<string> }} [options]
 */
export function rankEmails(emails, { preferredDomains } = {}) {
  const unique = [];
  const seen = new Set();
  for (const raw of Array.isArray(emails) ? emails : []) {
    if (typeof raw !== 'string') continue;
    const email = decodeEmailEntities(raw).trim().toLowerCase();
    if (!email || seen.has(email) || !isCleanBusinessEmail(email)) continue;
    seen.add(email);
    unique.push(email);
  }
  const preferred = preferredDomains
    ? new Set([...preferredDomains].map((d) => normalizeHostname(d)).filter(Boolean))
    : null;
  return unique
    .map((email, index) => ({ email, index, tier: emailPriority(email, { preferredDomains: preferred }) }))
    .sort((a, b) => a.tier - b.tier || a.index - b.index)
    .map((item) => item.email);
}

/** Extract clean business emails from plain text / bios / descriptions. */
export function extractCleanEmailsFromText(text, options = {}) {
  if (typeof text !== 'string' || !text) return [];
  const decoded = decodeEmailEntities(text);
  const matches = decoded.match(EMAIL_RE) || [];
  return rankEmails(matches, options);
}

/** `mailto:tracy@tvotshow.com?subject=…` -> `tracy@tvotshow.com` (null when not a mailto). */
export function extractEmailFromMailto(href) {
  if (typeof href !== 'string') return null;
  const match = href.trim().match(/^mailto:\s*([^?#/]+)/i);
  if (!match) return null;
  let address = match[1];
  try {
    address = decodeURIComponent(address);
  } catch {
    // keep raw
  }
  address = decodeEmailEntities(address).trim();
  return isCleanBusinessEmail(address) ? address.toLowerCase() : null;
}

/** Decode Cloudflare's hex email obfuscation (`data-cfemail="a2c3…"`). */
export function decodeCloudflareEmail(hex) {
  if (typeof hex !== 'string' || hex.length < 4 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  const key = parseInt(hex.slice(0, 2), 16);
  let out = '';
  for (let i = 2; i < hex.length; i += 2) {
    out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
  }
  return out || null;
}

/** Elements whose boundaries separate text runs during streaming HTML email extraction. */
const BLOCK_BOUNDARY_TAGS = new Set(
  'address,article,aside,blockquote,body,dd,details,div,dl,dt,fieldset,figcaption,figure,footer,form,h1,h2,h3,h4,h5,h6,header,hr,html,li,main,nav,ol,p,pre,section,summary,table,tbody,td,tfoot,th,thead,tr,ul,br,button,label,option,a'.split(
    ','
  )
);

/**
 * Containers that are never rendered: CSS and inert templates. `<noscript>` is
 * deliberately NOT here — nothing executes scripts, so its fallback content is
 * exactly what a visitor sees.
 */
const UNRENDERED_CONTAINERS = new Set(['style', 'template']);

/**
 * Gather raw email candidates from HTML in one single-pass streaming scan
 * via `htmlparser2` (zero DOM tree construction, ~1 MB memory vs ~30 MB DOM).
 */
function collectEmailCandidatesStreaming(html) {
  const mailtos = [];
  const cloudflare = [];
  const metas = [];
  const text = [];
  let unrenderedDepth = 0;

  const parser = new Parser(
    {
      onopentag(name, attribs) {
        if (UNRENDERED_CONTAINERS.has(name)) unrenderedDepth += 1;
        if (name === 'a' && attribs.href) {
          const email = extractEmailFromMailto(attribs.href);
          if (email) mailtos.push(email);
        }
        if (attribs['data-cfemail']) {
          const decoded = decodeCloudflareEmail(attribs['data-cfemail']);
          if (decoded && isCleanBusinessEmail(decoded)) cloudflare.push(decoded.toLowerCase());
        }
        if (name === 'meta' && attribs.content) metas.push(attribs.content);
        if (BLOCK_BOUNDARY_TAGS.has(name)) text.push(' ');
      },
      onclosetag(name) {
        if (UNRENDERED_CONTAINERS.has(name)) unrenderedDepth = Math.max(0, unrenderedDepth - 1);
        if (BLOCK_BOUNDARY_TAGS.has(name)) text.push(' ');
      },
      ontext(data) {
        if (unrenderedDepth === 0) text.push(data);
      }
    },
    { decodeEntities: true }
  );

  parser.write(html);
  parser.end();
  return [
    ...mailtos,
    ...cloudflare,
    ...metas.flatMap((content) => extractCleanEmailsFromText(content)),
    ...extractCleanEmailsFromText(text.join(''))
  ];
}

/** Active HTML extraction backend (always `'stream'` powered by `htmlparser2`). */
export function emailExtractionBackend() {
  return 'stream';
}

/**
 * Extract verified business emails from an organizer website's HTML in a single
 * streaming `htmlparser2` pass:
 *  - every `mailto:` anchor (query string stripped, URL-decoded)
 *  - Cloudflare `data-cfemail` XOR-obfuscated addresses
 *  - `<meta content="...">` tags
 *  - plain-text emails (incl. JSON-LD / inline scripts; skips `<style>` & `<template>` text)
 *  - strict IANA TLD + false-positive hygiene filter (retina images, Sentry DSNs, placeholders, noreply)
 *  - addresses on the website's own domain (`siteUrl`) rank ahead of off-domain ones
 *
 * @param {string} html
 * @param {{ siteUrl?: string }} [options]
 */
export function extractCleanEmailsFromHtml(html, { siteUrl } = {}) {
  if (typeof html !== 'string' || !html.trim()) return [];
  let found;
  try {
    found = collectEmailCandidatesStreaming(html);
  } catch {
    return [];
  }
  const siteDomain = siteUrl ? registrableDomain(hostnameOf(siteUrl)) : null;
  return rankEmails(found, { preferredDomains: siteDomain ? [siteDomain] : undefined });
}

// ---------------------------------------------------------------------------
// External website candidates (1-hop organizer email discovery)
// ---------------------------------------------------------------------------

/** True when a URL points at a downloadable asset or link shortener instead of a crawlable page. */
export function isAssetUrl(url) {
  try {
    const { pathname, hostname } = new URL(String(url));
    if (ASSET_EXTENSION_RE.test(pathname)) return true;
    return SHORTENER_HOSTS.has(normalizeHostname(hostname));
  } catch {
    return true;
  }
}

/** Safe external http(s) page worth a 1-hop scan (SSRF + social platform + asset + real TLD filtered). */
export function isCrawlableCompanyWebsite(rawUrl) {
  if (!isCrawlableExternalWebsite(rawUrl)) return false;
  if (isAssetUrl(rawUrl)) return false;
  const tld = hostnameOf(rawUrl).split('.').pop();
  return isValidEmailTld(tld);
}
