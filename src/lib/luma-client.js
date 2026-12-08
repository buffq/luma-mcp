/**
 * Pure stateless HTTP client for Luma (`lu.ma` / `luma.com` / `api.lu.ma`)
 * plus bounded 1-hop external organizer website HTML fetcher for B2B contact email discovery.
 *
 * Verified live against `https://api.lu.ma` — zero headless browser, zero API key, < 100 MB RSS.
 */

export const LUMA_API_BASE = 'https://api.lu.ma';
export const LUMA_WEB_BASE = 'https://lu.ma';

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * All 87 official Luma Discover Places (captured live from `/discover/bootstrap-page`).
 * Each entry provides `slug`, `name`, `apiId` (`discplace-...`), `lat`, `lng`, and `continent`.
 */
export const LUMA_PLACES_LIST = [
  // North America
  { slug: 'sf', name: 'San Francisco', apiId: 'discplace-BDj7GNbGlsF7Cka', lat: 37.7749, lng: -122.4194, continent: 'na' },
  { slug: 'nyc', name: 'New York', apiId: 'discplace-Izx1rQVSh8njYpP', lat: 40.7306, lng: -73.9352, continent: 'na' },
  { slug: 'la', name: 'Los Angeles', apiId: 'discplace-OgfEAh5KgfMzise', lat: 34.0522, lng: -118.2437, continent: 'na' },
  { slug: 'austin', name: 'Austin', apiId: 'discplace-0tPy8KGz3xMycnt', lat: 30.2672, lng: -97.7413, continent: 'na' },
  { slug: 'seattle', name: 'Seattle', apiId: 'discplace-FQ4E58PeBMHGTKK', lat: 47.6061, lng: -122.3328, continent: 'na' },
  { slug: 'boston', name: 'Boston', apiId: 'discplace-VWeZ1zUvnawYHMj', lat: 42.3188, lng: -71.0852, continent: 'na' },
  { slug: 'chicago', name: 'Chicago', apiId: 'discplace-NdGm35qFD0vaXNF', lat: 41.8375, lng: -87.6866, continent: 'na' },
  { slug: 'miami', name: 'Miami', apiId: 'discplace-fSrrRYurTwydAGK', lat: 25.784, lng: -80.2101, continent: 'na' },
  { slug: 'dc', name: 'Washington, DC', apiId: 'discplace-AANPgOymN6bqFn8', lat: 38.9047, lng: -77.0163, continent: 'na' },
  { slug: 'toronto', name: 'Toronto', apiId: 'discplace-Cx3JMS6vXKAbhV5', lat: 43.6511, lng: -79.347, continent: 'na' },
  { slug: 'vancouver', name: 'Vancouver', apiId: 'discplace-4fa7ldlAkBTTivm', lat: 49.2827, lng: -123.1207, continent: 'na' },
  { slug: 'montreal', name: 'Montréal', apiId: 'discplace-CXKKcJmNkbj6ikW', lat: 45.5089, lng: -73.5617, continent: 'na' },
  { slug: 'waterloo_ca', name: 'Waterloo', apiId: 'discplace-idpnif8MiNuyYI7', lat: 43.4643, lng: -80.5204, continent: 'na' },
  { slug: 'calgary', name: 'Calgary', apiId: 'discplace-7AxSBoZHQy3igIZ', lat: 51.05, lng: -114.0667, continent: 'na' },
  { slug: 'edmonton', name: 'Edmonton', apiId: 'discplace-Boo0oZU0eJQMr24', lat: 53.5344, lng: -113.4903, continent: 'na' },
  { slug: 'denver', name: 'Denver', apiId: 'discplace-I94ZmQKKyVnCQKv', lat: 39.762, lng: -104.8758, continent: 'na' },
  { slug: 'sd', name: 'San Diego', apiId: 'discplace-MNBATdzid940kqJ', lat: 32.8313, lng: -117.1222, continent: 'na' },
  { slug: 'dallas', name: 'Dallas', apiId: 'discplace-Ez9iuaZfs6AZDls', lat: 32.7935, lng: -96.7667, continent: 'na' },
  { slug: 'houston', name: 'Houston', apiId: 'discplace-aQeJaEtqg3shHZ1', lat: 29.786, lng: -95.3885, continent: 'na' },
  { slug: 'atlanta', name: 'Atlanta', apiId: 'discplace-C6hWuH5suHJIUqC', lat: 33.7628, lng: -84.422, continent: 'na' },
  { slug: 'philadelphia', name: 'Philadelphia', apiId: 'discplace-VGLZZfVwOKRD1Yd', lat: 40.0077, lng: -75.1339, continent: 'na' },
  { slug: 'phoenix', name: 'Phoenix', apiId: 'discplace-Vk9M1gTb4AMVXuD', lat: 33.5722, lng: -112.0892, continent: 'na' },
  { slug: 'portland', name: 'Portland', apiId: 'discplace-HthnjGVBzGh90sQ', lat: 45.5231, lng: -122.6765, continent: 'na' },
  { slug: 'las-vegas', name: 'Las Vegas', apiId: 'discplace-RF9Yq9JDUxmcpTr', lat: 36.2333, lng: -115.2654, continent: 'na' },
  { slug: 'salt-lake-city', name: 'Salt Lake City', apiId: 'discplace-gxZJbB572Ls8RRu', lat: 40.7776, lng: -111.9311, continent: 'na' },
  { slug: 'minneapolis', name: 'Minneapolis', apiId: 'discplace-IHi0OqR5c6t4Hb3', lat: 44.9635, lng: -93.2678, continent: 'na' },
  { slug: 'detroit', name: 'Detroit', apiId: 'discplace-nkE8zpyEW5OBLlE', lat: 42.3834, lng: -83.1024, continent: 'na' },
  { slug: 'pittsburgh', name: 'Pittsburgh', apiId: 'discplace-Dt211oc2OdbLhnS', lat: 40.4397, lng: -79.9763, continent: 'na' },
  { slug: 'raleigh', name: 'Raleigh', apiId: 'discplace-gpqryTpxaqtM41R', lat: 35.8324, lng: -78.6429, continent: 'na' },
  { slug: 'cincinnati', name: 'Cincinnati', apiId: 'discplace-WdZuTYoQlHeu403', lat: 39.1413, lng: -84.506, continent: 'na' },
  { slug: 'sacramento', name: 'Sacramento', apiId: 'discplace-3ewzk9TI8gm2QCC', lat: 38.5677, lng: -121.4685, continent: 'na' },
  { slug: 'mexico-city', name: 'Mexico City', apiId: 'discplace-ntiNB0E437TyRqt', lat: 19.4326, lng: -99.1332, continent: 'na' },
  { slug: 'honolulu', name: 'Honolulu', apiId: 'discplace-Ce0yAAavKebPHcB', lat: 21.3294, lng: -157.846, continent: 'apac' },
  // Europe
  { slug: 'london', name: 'London', apiId: 'discplace-QCcNk3HXowOR97j', lat: 51.5099, lng: -0.1181, continent: 'europe' },
  { slug: 'berlin', name: 'Berlin', apiId: 'discplace-gCfX0s3E9Hgo3rG', lat: 52.52, lng: 13.405, continent: 'europe' },
  { slug: 'paris', name: 'Paris', apiId: 'discplace-NdLrh1xJfeotJZC', lat: 48.8566, lng: 2.3522, continent: 'europe' },
  { slug: 'amsterdam', name: 'Amsterdam', apiId: 'discplace-FC4SDMUVXiFtMOr', lat: 52.3728, lng: 4.8936, continent: 'europe' },
  { slug: 'zurich', name: 'Zurich', apiId: 'discplace-tSRc3NkTycobe0w', lat: 47.3769, lng: 8.5417, continent: 'europe' },
  { slug: 'munich', name: 'Munich', apiId: 'discplace-P00kEGGGHNLEYGe', lat: 48.1375, lng: 11.575, continent: 'europe' },
  { slug: 'dublin', name: 'Dublin', apiId: 'discplace-ffI8KmAB4gC5LMC', lat: 53.35, lng: -6.2603, continent: 'europe' },
  { slug: 'barcelona', name: 'Barcelona', apiId: 'discplace-WcS4REeayDPXV4n', lat: 41.3874, lng: 2.1686, continent: 'europe' },
  { slug: 'madrid', name: 'Madrid', apiId: 'discplace-03jiEcS4mvwJuDa', lat: 40.4168, lng: -3.7038, continent: 'europe' },
  { slug: 'lisbon', name: 'Lisbon', apiId: 'discplace-mgGFFo5EDdyekyE', lat: 38.7253, lng: -9.15, continent: 'europe' },
  { slug: 'stockholm', name: 'Stockholm', apiId: 'discplace-e7EG0Ef6S2aQnvN', lat: 59.3294, lng: 18.0686, continent: 'europe' },
  { slug: 'copenhagen', name: 'Copenhagen', apiId: 'discplace-CmmHAjPdBSsqmJf', lat: 55.6761, lng: 12.5683, continent: 'europe' },
  { slug: 'helsinki', name: 'Helsinki', apiId: 'discplace-gEii5B2Ju5KKRNH', lat: 60.1708, lng: 24.9375, continent: 'europe' },
  { slug: 'oslo', name: 'Oslo', apiId: 'discplace-Q5DXX8la0vuCuz2', lat: 59.9133, lng: 10.7389, continent: 'europe' },
  { slug: 'warsaw', name: 'Warsaw', apiId: 'discplace-PTcuEQVHuySJe8N', lat: 52.2297, lng: 21.0122, continent: 'europe' },
  { slug: 'prague', name: 'Prague', apiId: 'discplace-6xx9LRci5NFgdJ5', lat: 50.0875, lng: 14.4214, continent: 'europe' },
  { slug: 'vienna', name: 'Vienna', apiId: 'discplace-3YgdIjqj7Pveid3', lat: 48.2081, lng: 16.3713, continent: 'europe' },
  { slug: 'milan', name: 'Milan', apiId: 'discplace-9AyCYUvGH7xiqhh', lat: 45.4669, lng: 9.19, continent: 'europe' },
  { slug: 'rome', name: 'Rome', apiId: 'discplace-CLGg2G8Q96daz0w', lat: 41.8931, lng: 12.4828, continent: 'europe' },
  { slug: 'brussels', name: 'Brussels', apiId: 'discplace-CMxOe3Mv06uUk7l', lat: 50.8467, lng: 4.3525, continent: 'europe' },
  { slug: 'frankfurt', name: 'Frankfurt', apiId: 'discplace-9fJOlBTzIKNMSda', lat: 50.1106, lng: 8.6822, continent: 'europe' },
  { slug: 'hamburg', name: 'Hamburg', apiId: 'discplace-xZzD6rDcDK12oi7', lat: 53.55, lng: 10, continent: 'europe' },
  { slug: 'geneva', name: 'Geneva', apiId: 'discplace-RnVxN1SH4HYTeqF', lat: 46.2044, lng: 6.1432, continent: 'europe' },
  { slug: 'lausanne', name: 'Lausanne', apiId: 'discplace-SmrXTBH5rgPvd1h', lat: 46.5197, lng: 6.6323, continent: 'europe' },
  { slug: 'budapest', name: 'Budapest', apiId: 'discplace-zS3rBqHSdNGTSZB', lat: 47.4925, lng: 19.0514, continent: 'europe' },
  { slug: 'istanbul', name: 'Istanbul', apiId: 'discplace-0vKyo1D6kdT4ml6', lat: 41.0136, lng: 28.955, continent: 'europe' },
  // APAC & Middle East
  { slug: 'singapore', name: 'Singapore', apiId: 'discplace-mUbtdfNjfWaLQ72', lat: 1.2903, lng: 103.852, continent: 'apac' },
  { slug: 'tokyo', name: 'Tokyo', apiId: 'discplace-9H7asQEvWiv6DA9', lat: 35.6764, lng: 139.65, continent: 'apac' },
  { slug: 'osaka', name: 'Osaka', apiId: 'discplace-jiWYrxy3DvINpjv', lat: 34.6939, lng: 135.5022, continent: 'apac' },
  { slug: 'seoul', name: 'Seoul', apiId: 'discplace-eQieweHXBFCWbCj', lat: 37.5519, lng: 126.9918, continent: 'apac' },
  { slug: 'hongkong', name: 'Hong Kong', apiId: 'discplace-z9B5Guglh2WINA1', lat: 22.3, lng: 114.2, continent: 'apac' },
  { slug: 'taipei', name: 'Taipei', apiId: 'discplace-fi7MDZq99wfKWfa', lat: 25.0375, lng: 121.5625, continent: 'apac' },
  { slug: 'bengaluru', name: 'Bengaluru', apiId: 'discplace-G0tGUVYwl7T17Sb', lat: 12.9789, lng: 77.5917, continent: 'apac' },
  { slug: 'mumbai', name: 'Mumbai', apiId: 'discplace-Q5hkYsjZs1ZDJcU', lat: 19.0761, lng: 72.8775, continent: 'apac' },
  { slug: 'new-delhi', name: 'New Delhi', apiId: 'discplace-CzipmKodUYN2Dfx', lat: 28.61, lng: 77.23, continent: 'apac' },
  { slug: 'dubai', name: 'Dubai', apiId: 'discplace-d3kg1aLIJ5ROF6S', lat: 25.2048, lng: 55.2708, continent: 'apac' },
  { slug: 'tel-aviv', name: 'Tel Aviv-Yafo', apiId: 'discplace-fHkSoyCyugTZSbr', lat: 32.08, lng: 34.78, continent: 'apac' },
  { slug: 'sydney', name: 'Sydney', apiId: 'discplace-TPdKGPI56hGfOdi', lat: -33.8678, lng: 151.21, continent: 'apac' },
  { slug: 'melbourne', name: 'Melbourne', apiId: 'discplace-DlA8FnyHTxhIkN2', lat: -37.8142, lng: 144.9631, continent: 'apac' },
  { slug: 'brisbane', name: 'Brisbane', apiId: 'discplace-SQBjjDiskwFZwtG', lat: -27.4678, lng: 153.0281, continent: 'apac' },
  { slug: 'auckland', name: 'Auckland', apiId: 'discplace-NvBaYaVTkHmsPVy', lat: -36.8406, lng: 174.74, continent: 'apac' },
  { slug: 'bangkok', name: 'Bangkok', apiId: 'discplace-1bk5q2gBJbv7Ngw', lat: 13.7525, lng: 100.4942, continent: 'apac' },
  { slug: 'kuala-lumpur', name: 'Kuala Lumpur', apiId: 'discplace-O15L1VZiYe0GYGm', lat: 3.1478, lng: 101.6953, continent: 'apac' },
  { slug: 'jakarta', name: 'Jakarta', apiId: 'discplace-D0vMN5ttALav9XP', lat: -6.175, lng: 106.8275, continent: 'apac' },
  { slug: 'manila', name: 'Manila', apiId: 'discplace-XeAvnK62YmCW54R', lat: 14.5958, lng: 120.9772, continent: 'apac' },
  { slug: 'ho-chi-minh-city', name: 'Ho Chi Minh City', apiId: 'discplace-3ixpMOGpQaA4dWG', lat: 10.7756, lng: 106.7019, continent: 'apac' },
  // South America & Africa
  { slug: 'saopaulo', name: 'São Paulo', apiId: 'discplace-AQZnCu9wl4LmOIp', lat: -23.5558, lng: -46.6396, continent: 'sa' },
  { slug: 'rio', name: 'Rio de Janeiro', apiId: 'discplace-EWglyhh4fsHKo2F', lat: -22.9068, lng: -43.1729, continent: 'sa' },
  { slug: 'buenos-aires', name: 'Buenos Aires', apiId: 'discplace-wX2J5xGwAJpznew', lat: -34.5997, lng: -58.3819, continent: 'sa' },
  { slug: 'bogota', name: 'Bogotá', apiId: 'discplace-Rac9aE9RdKypLVS', lat: 4.7111, lng: -74.0722, continent: 'sa' },
  { slug: 'medellin', name: 'Medellín', apiId: 'discplace-K11Mq0Pw6sbManZ', lat: 6.2308, lng: -75.5906, continent: 'sa' },
  { slug: 'lagos', name: 'Lagos', apiId: 'discplace-ARF3ZNcu47bs56x', lat: 6.455, lng: 3.3841, continent: 'africa' },
  { slug: 'nairobi', name: 'Nairobi', apiId: 'discplace-YSx1DPerjjIyq7M', lat: -1.2864, lng: 36.8172, continent: 'africa' },
  { slug: 'capetown', name: 'Cape Town', apiId: 'discplace-YBoSEMjeIijj03X', lat: -33.9221, lng: 18.4231, continent: 'africa' }
];

/** Default global tech hubs iterated when filtering by `categories` without specifying `cities`. */
export const DEFAULT_GLOBAL_HUB_SLUGS = [
  'sf',
  'nyc',
  'london',
  'singapore',
  'toronto',
  'berlin',
  'austin',
  'seattle',
  'la',
  'paris',
  'tokyo',
  'bengaluru',
  'dubai'
];

const PLACE_ALIASES = {
  'san francisco': 'sf',
  'san-francisco': 'sf',
  'bay area': 'sf',
  'silicon valley': 'sf',
  'new york': 'nyc',
  'new-york': 'nyc',
  'new york city': 'nyc',
  ny: 'nyc',
  'los angeles': 'la',
  'los-angeles': 'la',
  'san diego': 'sd',
  'san-diego': 'sd',
  'washington dc': 'dc',
  'washington-dc': 'dc',
  'washington, dc': 'dc',
  washington: 'dc',
  'hong kong': 'hongkong',
  'hong-kong': 'hongkong',
  hk: 'hongkong',
  bangalore: 'bengaluru',
  delhi: 'new-delhi',
  'new delhi': 'new-delhi',
  'sao paulo': 'saopaulo',
  'sao-paulo': 'saopaulo',
  'cape town': 'capetown',
  'cape-town': 'capetown',
  'rio de janeiro': 'rio',
  waterloo: 'waterloo_ca',
  montreal: 'montreal',
  'montréal': 'montreal',
  'tel aviv': 'tel-aviv',
  'tel aviv-yafo': 'tel-aviv',
  sg: 'singapore',
  uk: 'london'
};

export const LUMA_PLACES_BY_SLUG = Object.fromEntries(LUMA_PLACES_LIST.map((p) => [p.slug, p]));

/**
 * Resolve any city slug, human name, alias, or `discplace-...` ID to a canonical Luma place object.
 * @param {string} raw
 */
export function resolvePlaceEntry(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('discplace-')) {
    return (
      LUMA_PLACES_LIST.find((p) => p.apiId === trimmed) || {
        slug: trimmed,
        name: trimmed,
        apiId: trimmed,
        lat: null,
        lng: null,
        continent: null
      }
    );
  }
  const lower = trimmed
    .toLowerCase()
    .replace(/^https?:\/\/(www\.)?(lu\.ma|luma\.com)\//i, '')
    .replace(/\/+$/, '');
  if (LUMA_PLACES_BY_SLUG[lower]) return LUMA_PLACES_BY_SLUG[lower];
  if (PLACE_ALIASES[lower] && LUMA_PLACES_BY_SLUG[PLACE_ALIASES[lower]]) {
    return LUMA_PLACES_BY_SLUG[PLACE_ALIASES[lower]];
  }
  const byName = LUMA_PLACES_LIST.find((p) => p.name.toLowerCase() === lower);
  return byName || null;
}

/**
 * All 12 official Luma Discover Categories (captured live from `/discover/bootstrap-page`).
 */
export const LUMA_CATEGORIES_LIST = [
  { slug: 'ai', name: 'AI', apiId: 'cat-ai' },
  { slug: 'tech', name: 'Tech', apiId: 'cat-tech' },
  { slug: 'crypto', name: 'Crypto', apiId: 'cat-crypto' },
  { slug: 'climate', name: 'Climate', apiId: 'cat-climate' },
  { slug: 'wellness', name: 'Wellness', apiId: 'cat-C1VaNLnt25w9t6c' },
  { slug: 'fitness', name: 'Fitness', apiId: 'cat-0Km9ZnuBjFAjwFl' },
  { slug: 'arts', name: 'Arts & Culture', apiId: 'cat-AzVAf6VmE9JEre4' },
  { slug: 'food', name: 'Food & Drink', apiId: 'cat-fooddrink' },
  { slug: 'running', name: 'Running', apiId: 'cat-running' },
  { slug: 'games', name: 'Games', apiId: 'cat-games' },
  { slug: 'books', name: 'Books', apiId: 'cat-books' },
  { slug: 'family', name: 'Family', apiId: 'cat-family' }
];

const CATEGORY_ALIASES = {
  'artificial intelligence': 'ai',
  'machine learning': 'ai',
  ml: 'ai',
  llm: 'ai',
  technology: 'tech',
  web3: 'crypto',
  blockchain: 'crypto',
  'arts & culture': 'arts',
  culture: 'arts',
  'food & drink': 'food',
  fooddrink: 'food'
};

export const LUMA_CATEGORIES_BY_SLUG = Object.fromEntries(LUMA_CATEGORIES_LIST.map((c) => [c.slug, c]));

/**
 * Resolve any category slug, name, alias, or `cat-...` ID to a canonical Luma category object.
 * @param {string} raw
 */
export function resolveCategoryEntry(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('cat-')) {
    return (
      LUMA_CATEGORIES_LIST.find((c) => c.apiId === trimmed) || {
        slug: trimmed,
        name: trimmed,
        apiId: trimmed
      }
    );
  }
  const lower = trimmed
    .toLowerCase()
    .replace(/^https?:\/\/(www\.)?(lu\.ma|luma\.com)\//i, '')
    .replace(/\/+$/, '');
  if (LUMA_CATEGORIES_BY_SLUG[lower]) return LUMA_CATEGORIES_BY_SLUG[lower];
  if (CATEGORY_ALIASES[lower] && LUMA_CATEGORIES_BY_SLUG[CATEGORY_ALIASES[lower]]) {
    return LUMA_CATEGORIES_BY_SLUG[CATEGORY_ALIASES[lower]];
  }
  const byName = LUMA_CATEGORIES_LIST.find((c) => c.name.toLowerCase() === lower);
  return byName || null;
}

/**
 * Extract clean path slug from a Luma URL (`https://lu.ma/finc-demoday?pk=...`, `https://luma.com/fdotinc`, or bare `finc-demoday`).
 * @param {string} rawUrlOrSlug
 */
export function extractLumaSlug(rawUrlOrSlug) {
  if (!rawUrlOrSlug || typeof rawUrlOrSlug !== 'string') return null;
  const trimmed = rawUrlOrSlug.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
      if (host !== 'lu.ma' && host !== 'luma.com') return null;
      const segs = parsed.pathname.split('/').filter(Boolean);
      if (segs.length === 0) return null;
      return segs[segs.length - 1];
    } catch {
      return null;
    }
  }
  return trimmed.replace(/^\/+|\/+$/g, '').split('?')[0].split('#')[0] || null;
}

/** Domains skipped during 1-hop external website contact email discovery (platforms/aggregators/local). */
export const SKIP_WEBSITE_DOMAINS = new Set([
  'lu.ma',
  'luma.com',
  'lumacdn.com',
  'linkedin.com',
  'x.com',
  'twitter.com',
  'instagram.com',
  'facebook.com',
  'youtube.com',
  'youtu.be',
  'tiktok.com',
  'github.com',
  'discord.gg',
  'discord.com',
  't.me',
  'telegram.me',
  'linktr.ee',
  'medium.com',
  'substack.com',
  'meetup.com',
  'eventbrite.com',
  'docs.google.com',
  'forms.gle',
  'drive.google.com',
  'zoom.us',
  'notion.so',
  'notion.site',
  'localhost',
  '127.0.0.1',
  '0.0.0.0'
]);

/**
 * Check if an external URL is a safe, standalone company/community website worth a 1-hop email scan.
 * Blocks private IPs, non-http(s) protocols, and generic social/platform domains.
 * @param {string} rawUrl
 */
export function isCrawlableExternalWebsite(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (!host || !host.includes('.')) return false;
  // Block private/loopback IPv4 & IPv6 literals (SSRF protection)
  if (
    /^(10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(host) ||
    host.startsWith('[') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return false;
  }
  for (const skipped of SKIP_WEBSITE_DOMAINS) {
    if (host === skipped || host.endsWith(`.${skipped}`)) return false;
  }
  return true;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class LumaClient {
  /**
   * @param {object} [options]
   * @param {typeof fetch} [options.fetchImpl]
   * @param {number} [options.requestDelayMs]
   * @param {number} [options.timeoutMs]
   * @param {number} [options.websiteTimeoutMs]
   * @param {number} [options.maxRetries]
   * @param {(ms: number) => Promise<void>} [options.sleepFn]
   */
  constructor(options = {}) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.requestDelayMs = Math.max(0, Number(options.requestDelayMs ?? 250));
    this.timeoutMs = Number(options.timeoutMs ?? 15000);
    this.websiteTimeoutMs = Number(options.websiteTimeoutMs ?? 5000);
    this.maxRetries = Number(options.maxRetries ?? 3);
    this._sleep = options.sleepFn ?? sleep;
    this._lastRequestAt = 0;
  }

  async _throttle() {
    if (this.requestDelayMs <= 0) return;
    const elapsed = Date.now() - this._lastRequestAt;
    if (elapsed < this.requestDelayMs) {
      await this._sleep(this.requestDelayMs - elapsed);
    }
    this._lastRequestAt = Date.now();
  }

  /**
   * Perform a JSON GET against `https://api.lu.ma` with polite pacing and exponential backoff on 429/5xx.
   * Returns `null` when `allowNotFound` is true and server responds `404`.
   */
  async getJson(pathname, queryParams = {}, { allowNotFound = false } = {}) {
    const url = new URL(pathname.startsWith('http') ? pathname : `${LUMA_API_BASE}${pathname}`);
    for (const [k, v] of Object.entries(queryParams)) {
      if (v !== undefined && v !== null && v !== '') {
        url.searchParams.set(k, String(v));
      }
    }

    let lastErr = null;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      await this._throttle();
      try {
        const res = await this.fetchImpl(url.toString(), {
          method: 'GET',
          headers: {
            Accept: 'application/json, text/plain, */*',
            'Accept-Language': 'en-US,en;q=0.9',
            Origin: 'https://luma.com',
            Referer: 'https://luma.com/',
            'User-Agent': DEFAULT_USER_AGENT
          },
          signal: AbortSignal.timeout(this.timeoutMs)
        });

        if (res.status === 404 && allowNotFound) {
          return null;
        }

        if (res.status === 429 || res.status >= 500) {
          const retryAfter = Number(res.headers?.get?.('retry-after')) || 0;
          const backoffMs = retryAfter > 0 ? retryAfter * 1000 : Math.min(8000, 600 * 2 ** attempt);
          lastErr = new Error(`Luma API HTTP ${res.status} on ${url.pathname}`);
          if (attempt < this.maxRetries) {
            await this._sleep(backoffMs);
            continue;
          }
          throw lastErr;
        }

        if (!res.ok) {
          throw new Error(`Luma API HTTP ${res.status} on ${url.pathname}`);
        }

        return await res.json();
      } catch (err) {
        lastErr = err;
        if (attempt < this.maxRetries && !/HTTP 4(?!29)\d\d/.test(String(err?.message || ''))) {
          await this._sleep(Math.min(6000, 500 * 2 ** attempt));
          continue;
        }
        throw lastErr;
      }
    }
    throw lastErr;
  }

  /**
   * Paginate events for a Luma Discover City (`discplace-...`).
   * Supports optional server-side `query` keyword filtering.
   */
  async fetchPlaceEvents({ placeApiId, query = null, cursor = null, limit = 25 }) {
    return this.getJson('/discover/get-paginated-events', {
      discover_place_api_id: placeApiId,
      query: query || undefined,
      pagination_cursor: cursor || undefined,
      pagination_limit: limit
    });
  }

  /**
   * Paginate events for a Luma Discover Category (`slug=ai`, `tech`, etc.) anchored at hub coordinates.
   * Contract: `api.lu.ma` requires `latitude` + `longitude` when paginating by category `slug`.
   */
  async fetchCategoryEventsByCoord({ categorySlug, latitude, longitude, query = null, cursor = null, limit = 25 }) {
    return this.getJson('/discover/get-paginated-events', {
      slug: categorySlug,
      latitude,
      longitude,
      query: query || undefined,
      pagination_cursor: cursor || undefined,
      pagination_limit: limit
    });
  }

  /**
   * Global keyword search across an entire Luma Category (`discover_category_api_id=cat-...` + world bounding box).
   */
  async searchCategoryGlobal({ categoryApiId, query, cursor = null, limit = 25 }) {
    return this.getJson('/discover/get-paginated-events', {
      discover_category_api_id: categoryApiId,
      query,
      south: -85,
      north: 85,
      west: -180,
      east: 180,
      pagination_cursor: cursor || undefined,
      pagination_limit: limit
    });
  }

  /**
   * Resolve any Luma slug (`finc-demoday`, `fdotinc`, `sf`, `ai`) via `/url?url=<slug>`.
   * Returns `{ kind: 'event' | 'calendar' | 'discover-place' | ..., data: {...} }`, or `null` on 404.
   */
  async fetchUrlData(slugOrUrl) {
    const slug = extractLumaSlug(slugOrUrl);
    if (!slug) return null;
    return this.getJson('/url', { url: slug }, { allowNotFound: true });
  }

  /**
   * Paginate events from a Luma Community / Organizer Calendar (`cal-...`).
   * @param {object} params
   * @param {string} params.calendarApiId - `cal-...`
   * @param {'future'|'past'} [params.period='future']
   * @param {string|null} [params.cursor=null]
   * @param {number} [params.limit=25]
   */
  async fetchCalendarItems({ calendarApiId, period = 'future', cursor = null, limit = 25 }) {
    return this.getJson('/calendar/get-items', {
      calendar_api_id: calendarApiId,
      period,
      pagination_cursor: cursor || undefined,
      pagination_limit: limit
    });
  }

  /**
   * Bounded, fast 1-hop HTTP fetch of an external organizer/host website (`maxBytes = 262144`, `5s` timeout)
   * to discover public `mailto:` and business contact emails (`info@`, `partnerships@`, founder emails).
   * Never throws — returns `''` if unreachable, blocked, non-HTML, or skipped.
   */
  async fetchExternalWebsiteHtml(websiteUrl, maxBytes = 262144) {
    if (!isCrawlableExternalWebsite(websiteUrl)) return '';
    try {
      const res = await this.fetchImpl(websiteUrl, {
        method: 'GET',
        redirect: 'follow',
        headers: {
          Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
          'Accept-Language': 'en-US,en;q=0.9',
          'User-Agent': DEFAULT_USER_AGENT
        },
        signal: AbortSignal.timeout(this.websiteTimeoutMs)
      });
      if (!res.ok) return '';
      const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase();
      if (contentType && !contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
        return '';
      }
      // Re-check final redirected URL against SSRF / platform skip list
      if (res.url && !isCrawlableExternalWebsite(res.url)) {
        return '';
      }
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8', { fatal: false });
        let total = 0;
        let out = '';
        while (total < maxBytes) {
          const { done, value } = await reader.read();
          if (done || !value) break;
          total += value.byteLength;
          out += decoder.decode(value, { stream: true });
          if (total >= maxBytes) {
            try {
              await reader.cancel();
            } catch {
              // ignore cancel errors
            }
            break;
          }
        }
        out += decoder.decode();
        return out.slice(0, maxBytes);
      }
      const text = await res.text();
      return text.slice(0, maxBytes);
    } catch {
      return '';
    }
  }
}
