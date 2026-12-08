/**
 * Domain-cached, bounded-concurrency 1-hop external organizer website email miner.
 *
 * Each hostname is fetched at most once per run (homepage, then a single `/contact`
 * probe when the homepage yielded nothing); total time per domain stays < 6.5s.
 * Simultaneous requests for the same domain coalesce onto one in-flight fetch.
 */

import { createSafeLogger, silentLogger } from '../utils/logger.js';
import {
  extractCleanEmailsFromHtml,
  hostnameOf,
  isCrawlableCompanyWebsite,
  normalizeHostname,
  originOf
} from '../utils/normalizers.js';

/** Domain email cache size: at most one homepage scan per organizer domain per run. */
export const MAX_DOMAIN_CACHE_ENTRIES = 300;
/** Per-request timeout for external organizer websites (homepage + optional /contact <= 6.5s per domain). */
export const WEBSITE_TIMEOUT_MS = 3000;
export const WEBSITE_DOMAIN_BUDGET_MS = 6500;
/** Bounded concurrency for external organizer website scans (keeps RSS flat while speeding up runs ~3x). */
export const WEBSITE_SCAN_CONCURRENCY = 4;

export class WebsiteEmailMiner {
  constructor(
    client,
    {
      log = silentLogger,
      maxDomains = MAX_DOMAIN_CACHE_ENTRIES,
      concurrency = WEBSITE_SCAN_CONCURRENCY,
      now = Date.now,
      collectGarbage = null
    } = {}
  ) {
    this.client = client;
    this.log = createSafeLogger(log);
    this.maxDomains = maxDomains;
    this.concurrency = Math.max(1, Number(concurrency) || WEBSITE_SCAN_CONCURRENCY);
    this._now = now;
    this.collectGarbage = collectGarbage;
    /** @type {Map<string, string[]>} */
    this.domainEmailCache = new Map();
    /** @type {Map<string, Promise<string[]>>} */
    this._inflight = new Map();
    this._active = 0;
    this._waiters = [];
    this.stats = { domainsProbed: 0, cacheHits: 0, contactPageProbes: 0, emailsFound: 0 };
  }

  async _acquire() {
    if (this._active < this.concurrency) {
      this._active += 1;
      return;
    }
    await new Promise((resolve) => this._waiters.push(resolve));
    this._active += 1;
  }

  _release() {
    this._active -= 1;
    const next = this._waiters.shift();
    if (next) next();
  }

  /** Emails for one external website URL (empty array when nothing public was found). */
  async emailsFor(websiteUrl) {
    const host = normalizeHostname(hostnameOf(websiteUrl));
    const origin = originOf(websiteUrl);
    if (!host || !origin || !isCrawlableCompanyWebsite(origin)) return [];
    if (this.domainEmailCache.has(host)) {
      this.stats.cacheHits += 1;
      return this.domainEmailCache.get(host);
    }
    if (this._inflight.has(host)) {
      this.stats.cacheHits += 1;
      return this._inflight.get(host);
    }

    const scanPromise = (async () => {
      await this._acquire();
      try {
        if (this.domainEmailCache.has(host)) {
          return this.domainEmailCache.get(host);
        }
        const startedAt = this._now();
        const emailsForHtml = (html, pageUrl) => extractCleanEmailsFromHtml(html, { siteUrl: pageUrl });
        let emails = [];
        try {
          const homepageHtml = await this.client.fetchExternalWebsiteHtml(origin);
          emails = emailsForHtml(homepageHtml, origin);
          this.collectGarbage?.();
          if (
            emails.length === 0 &&
            homepageHtml &&
            this._now() - startedAt < WEBSITE_DOMAIN_BUDGET_MS - WEBSITE_TIMEOUT_MS
          ) {
            this.stats.contactPageProbes += 1;
            const contactUrl = `${origin}/contact`;
            const contactHtml = await this.client.fetchExternalWebsiteHtml(contactUrl);
            emails = emailsForHtml(contactHtml, contactUrl);
            this.collectGarbage?.();
          }
        } catch (err) {
          this.log.warning(`[luma-mcp] website email scan failed for ${origin}: ${err?.message || err}`);
          emails = [];
        }

        this.stats.domainsProbed += 1;
        this.stats.emailsFound += emails.length;
        if (this.domainEmailCache.size >= this.maxDomains && !this.domainEmailCache.has(host)) {
          this.domainEmailCache.delete(this.domainEmailCache.keys().next().value);
        }
        this.domainEmailCache.set(host, emails);
        return emails;
      } finally {
        this._release();
        this._inflight.delete(host);
      }
    })();

    this._inflight.set(host, scanPromise);
    return scanPromise;
  }

  /** Concurrently scan candidate websites for one event under the miner's concurrency cap. */
  async emailsForMany(websites, { shouldStop = () => false } = {}) {
    if (!Array.isArray(websites) || websites.length === 0 || shouldStop()) return [];
    const results = await Promise.all(
      websites.map((website) => (shouldStop() ? Promise.resolve([]) : this.emailsFor(website)))
    );
    return [...new Set(results.flat())];
  }
}
