/**
 * Deep, fine-grained offline tests for B2B email hygiene, Cloudflare XOR decoding,
 * streaming `htmlparser2` edge cases, SSRF/URL boundary conditions, currency tiers,
 * and strict Zod schema invariants.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import {
  centsToMajorUnit,
  decodeCloudflareEmail,
  emailPriority,
  extractCleanEmailsFromHtml,
  extractCleanEmailsFromText,
  extractEmailFromMailto,
  isAssetUrl,
  isCleanBusinessEmail,
  isCrawlableCompanyWebsite,
  normalizeHttpUrl,
  normalizeSocialUrl,
  normalizeWebsiteUrl,
  parseProseMirrorDoc,
  rankEmails,
  registrableDomain
} from '../src/utils/normalizers.js';
import { isValidEmailTld } from '../src/utils/iana-tlds.js';
import { extractLumaSlug, isCrawlableExternalWebsite, resolveCategoryEntry, resolvePlaceEntry } from '../src/lib/luma-client.js';
import { LumaRecordSchema } from '../src/schemas/record-schema.js';

function encodeCf(email, key = 0x2a) {
  return [key, ...Array.from(email).map((ch) => ch.charCodeAt(0) ^ key)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

describe('Email hygiene — per-trap verification', () => {
  const rejectedTraps = [
    ['retina @2x webp', 'hero@2x.webp'],
    ['retina @3x png', 'brand-logo@3x.png'],
    ['retina @15x scaled png', 'Ritual-Ads-Logo-Stacked-White@15x-8-2-scaled.png'],
    ['retina @2x without image ext', 'sprite@2x-dark.com'],
    ['Sentry ingest DSN', 'a1b2c3d4@o123456.ingest.sentry.io'],
    ['Sentry dev DSN', 'deadbeef@sentry.dev'],
    ['Wixpress telemetry', '01234567@sentry-next.wixpress.com'],
    ['example.com placeholder', 'user@example.com'],
    ['example.org placeholder', 'contact@example.org'],
    ['yourdomain.com placeholder', 'hello@yourdomain.com'],
    ['company.com placeholder', 'you@company.com'],
    ['john.doe placeholder local', 'john.doe@startup.ai'],
    ['jane.doe placeholder local', 'jane.doe@startup.ai'],
    ['glued instagram handle', 'instagram@startup.ai'],
    ['glued twitter handle', 'twitter@startup.ai'],
    ['glued linkedin handle', 'linkedin@startup.ai'],
    ['luma platform noreply', 'noreply@lu.ma'],
    ['hyphenated no-reply', 'no-reply@acme.io'],
    ['do-not-reply sender', 'do-not-reply@acme.io'],
    ['stripe system domain', 'receipts@stripe.com'],
    ['invalid fake TLD .sophone', 'founder@humanic.sophone'],
    ['invalid fake TLD .aiapply', 'team@moms.who.aiapply'],
    ['CSS/JS source map ext', 'bundle@v1.map'],
    ['overlong local part (>64 chars)', `${'a'.repeat(65)}@acme.com`],
    ['missing dot in domain', 'founder@localhost']
  ];

  for (const [label, address] of rejectedTraps) {
    test(`rejects ${label}: ${address}`, () => {
      assert.equal(isCleanBusinessEmail(address), false);
    });
  }

  const acceptedEmails = [
    ['founder personal .com', 'tracy@tvotshow.com'],
    ['partnerships role .com', 'partnerships@tvotshow.com'],
    ['founder on .ai', 'sarah@everyone.ai'],
    ['founder on .io', 'alex.chen@builder.io'],
    ['founder on .inc', 'mike@f.inc'],
    ['plus-addressed mailbox', 'events+sf@acme.co.uk'],
    ['country ccTLD .sg', 'hello@techweek.com.sg'],
    ['country ccTLD .jp', 'info@tokyoai.co.jp'],
    ['freemail personal gmail', 'founder.name@gmail.com'],
    ['protonmail personal', 'organizer@proton.me']
  ];

  for (const [label, address] of acceptedEmails) {
    test(`accepts ${label}: ${address}`, () => {
      assert.equal(isCleanBusinessEmail(address), true);
    });
  }
});

describe('Cloudflare XOR decoding & HTML streaming edge cases', () => {
  test('decodes Cloudflare hex with arbitrary XOR keys (0x01, 0x2a, 0xff)', () => {
    for (const key of [0x01, 0x2a, 0x7f, 0xff]) {
      const hex = encodeCf('partnerships@acme.ai', key);
      assert.equal(decodeCloudflareEmail(hex), 'partnerships@acme.ai');
    }
  });

  test('ignores Cloudflare hex that decodes to a dirty/noreply address', () => {
    const html = `<span data-cfemail="${encodeCf('noreply@lu.ma')}">[protected]</span><span data-cfemail="${encodeCf('hello@acme.ai')}">[protected]</span>`;
    assert.deepEqual(extractCleanEmailsFromHtml(html), ['hello@acme.ai']);
  });

  test('decodes HTML entity-obfuscated emails (&#64;, &#x40;, &commat;, &period;)', () => {
    const html = '<p>Reach us at founder&#64;acme&#46;io or press&#x40;acme&period;io or info&commat;acme.io</p>';
    assert.deepEqual(extractCleanEmailsFromHtml(html), ['founder@acme.io', 'press@acme.io', 'info@acme.io']);
  });

  test('handles nested <style> and <template> containers without leaking CSS or template text', () => {
    const html = '<style>body{content:"css@acme.io"}</style><template><div><p>tpl@acme.io</p></div></template><footer>real@acme.io</footer>';
    assert.deepEqual(extractCleanEmailsFromHtml(html), ['real@acme.io']);
  });

  test('extracts contact email embedded inside JSON-LD Organization schema script', () => {
    const html = `<html><head><script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","email":"sponsorships@frontier.ai"}</script></head><body></body></html>`;
    assert.deepEqual(extractCleanEmailsFromHtml(html, { siteUrl: 'https://frontier.ai' }), ['sponsorships@frontier.ai']);
  });

  test('mailto with multiple query params, uppercase scheme, and surrounding whitespace', () => {
    assert.equal(extractEmailFromMailto('  MAILTO:Events@Acme.AI?subject=Sponsor&cc=x@y.com  '), 'events@acme.ai');
  });

  test('emailPriority tiers: founder(0) < team(1) < support(2) and off-domain penalty (+1)', () => {
    const preferred = new Set(['acme.io']);
    assert.equal(emailPriority('founder@acme.io', { preferredDomains: preferred }), 0);
    assert.equal(emailPriority('team@acme.io', { preferredDomains: preferred }), 1);
    assert.equal(emailPriority('support@acme.io', { preferredDomains: preferred }), 2);
    assert.equal(emailPriority('founder@other.io', { preferredDomains: preferred }), 1);
    assert.equal(emailPriority('support@other.io', { preferredDomains: preferred }), 3);
    assert.equal(emailPriority('founder@gmail.com', { preferredDomains: preferred }), 0, 'freemail not penalized');
  });

  test('rankEmails preserves order within same priority tier and deduplicates mixed case', () => {
    assert.deepEqual(
      rankEmails(['EVENTS@acme.io', 'hello@acme.io', 'events@acme.io', 'support@acme.io', 'press@acme.io']),
      ['events@acme.io', 'hello@acme.io', 'press@acme.io', 'support@acme.io']
    );
  });
});

describe('URL normalization, SSRF, TLD & multi-currency edge cases', () => {
  test('registrableDomain handles standard domains and 2-level public suffixes (co.uk, com.sg, com.au)', () => {
    assert.equal(registrableDomain('events.sub.acme.com'), 'acme.com');
    assert.equal(registrableDomain('www.company.com.sg'), 'company.com.sg');
    assert.equal(registrableDomain('app.startup.com.au'), 'startup.com.au');
    assert.equal(registrableDomain(''), null);
  });

  test('normalizeHttpUrl strips all UTM & ad tracking params while keeping meaningful params', () => {
    assert.equal(
      normalizeHttpUrl('http://ACME.IO/events/?utm_source=x&utm_medium=y&fbclid=1&ref=luma&page=2'),
      'https://acme.io/events?page=2'
    );
  });

  test('isCrawlableExternalWebsite blocks all RFC1918 & cloud metadata IP ranges', () => {
    for (const bad of [
      'http://10.1.2.3/',
      'http://127.0.0.1/',
      'http://169.254.169.254/',
      'http://172.16.0.1/',
      'http://172.31.255.254/',
      'http://192.168.100.1/',
      'http://0.0.0.0/',
      'http://[::1]/'
    ]) {
      assert.equal(isCrawlableExternalWebsite(bad), false, bad);
    }
    assert.equal(isCrawlableExternalWebsite('http://172.15.0.1/'), true);
  });

  test('isAssetUrl rejects downloadable files and all common URL shorteners', () => {
    for (const u of ['https://acme.io/deck.pdf', 'https://acme.io/img.webp', 'https://bit.ly/x', 'https://t.co/abc', 'https://lnkd.in/def']) {
      assert.equal(isAssetUrl(u), true, u);
      assert.equal(isCrawlableCompanyWebsite(u), false, u);
    }
  });

  test('zero-decimal currencies (VND, CLP, KRW, JPY) never divide by 100', () => {
    assert.equal(centsToMajorUnit(250000, 'VND'), 250000);
    assert.equal(centsToMajorUnit(10000, 'CLP'), 10000);
    assert.equal(centsToMajorUnit(50000, 'KRW'), 50000);
    assert.equal(centsToMajorUnit(3000, 'JPY'), 3000);
  });

  test('three-decimal currencies (KWD, BHD, OMR) divide by 1000', () => {
    assert.equal(centsToMajorUnit(15000, 'KWD'), 15);
    assert.equal(centsToMajorUnit(1250, 'BHD'), 1.25);
    assert.equal(centsToMajorUnit(500, 'OMR'), 0.5);
  });

  test('resolvePlaceEntry & resolveCategoryEntry handle full Luma URLs and trailing slashes', () => {
    assert.equal(resolvePlaceEntry('https://luma.com/tokyo/').slug, 'tokyo');
    assert.equal(resolvePlaceEntry('https://www.lu.ma/singapore').slug, 'singapore');
    assert.equal(resolveCategoryEntry('https://lu.ma/ai/').slug, 'ai');
    assert.equal(extractLumaSlug('https://lu.ma/calendar/cal-abc123'), 'cal-abc123');
    assert.equal(isValidEmailTld('io'), true);
    assert.equal(isValidEmailTld('dev'), true);
    assert.equal(normalizeWebsiteUrl('acme.ai/events'), 'https://acme.ai/events');
    assert.equal(normalizeSocialUrl('https://www.linkedin.com/in/alice/?utm_source=luma', 'linkedin'), 'https://www.linkedin.com/in/alice');
    assert.equal(parseProseMirrorDoc({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'link', attrs: { href: 'https://acme.ai' }, content: [{ type: 'text', text: 'Acme' }] }] }] }).links[0], 'https://acme.ai');
    assert.equal(LumaRecordSchema.safeParse({}).success, false);
  });
});
