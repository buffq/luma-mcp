# luma-mcp

**Fast, zero-API-key pure-HTTP Luma (`lu.ma` & `luma.com`) CLI, ESM SDK, and Local Stdio MCP Server.**

[![npm version](https://img.shields.io/npm/v/%40buffq%2Fluma-mcp.svg)](https://www.npmjs.com/package/@buffq/luma-mcp)
[![CI](https://github.com/buffq/luma-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/buffq/luma-mcp/actions/workflows/ci.yml)
[![Node >=20](https://img.shields.io/badge/node-%3E%3D20.0.0-brightgreen.svg)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Zero Browser](https://img.shields.io/badge/runtime-pure--HTTP%20%7C%20zero%20browser-0ea5e9.svg)](#benchmarks)
[![Glama MCP Server](https://glama.ai/mcp/servers/buffq/luma-mcp/badges/score.svg)](https://glama.ai/mcp/servers/buffq/luma-mcp)
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-buffq-luma-mcp-e01ace6a/badge.svg)](https://www.tensorblock.co/mcp/servers/github-buffq-luma-mcp-e01ace6a)


[English](./README.md) | [简体中文](./README_CN.md)

Discover live Luma events across **87 global tech hubs** and **12 categories**, unlock **hidden per-tier registered guest counts**, render lossless **ProseMirror AST** descriptions, canonicalize **organizer & host CRM social URLs**, surface **Stripe / Luma Plus commercial signals**, and extract **verified B2B contact emails** via a bounded, SSRF-safe 1-hop streaming `htmlparser2` scan — all locally in **5 seconds with zero API keys and zero headless browsers**.

---

## Architecture

```mermaid
flowchart LR
    U["AI Agent / Claude / Cursor / CLI / SDK"] --> M["Zero-Dep Stdio MCP Server & CLI"]
    M --> C["Pure-HTTP LumaClient (87 hubs · 12 categories)"]
    C --> API["api.lu.ma JSON Endpoints (/discover, /url, /calendar)"]
    API --> P["Event Parser (ProseMirror AST · Hidden Guest Sum · Pricing)"]
    P --> W["1-Hop WebsiteEmailMiner (SSRF Guard · Domain Cache)"]
    W --> H["Streaming htmlparser2 + Cloudflare XOR + IANA TLD Hygiene"]
    P --> Z["Strict Zod LumaRecordSchema + V8 Heap Governor"]
    H --> Z
    Z --> O["Validated JSON / CSV / Table / MCP structuredContent"]
```

---

## Benchmarks

Measured on a 50-event enriched discovery + 1-hop website contact email batch against live `api.lu.ma`:

| Metric | **`luma-mcp` (Pure HTTP + Streaming `htmlparser2`)** | Typical Headless Browser Scraper (Playwright/Puppeteer) |
|---|---|---|
| **Runtime (50 enriched events)** | **15.1 s** | 90–180 s |
| **Peak Memory (RSS)** | **78.9 MB** | 850 MB – 2.5 GB |
| **Verified B2B Email Hit Rate** | **48%** (bios + descriptions + 1-hop site + `/contact` + Cloudflare XOR) | 0% – 15% (often polluted with `@2x.png` / Sentry noise) |
| **Hidden Guest Counts** | **Unlocked** (`ticket_types[].num_guests` summation) | `0` when public guest list is hidden |
| **API Keys / Credentials** | **None (0)** | Often cloud token / proxy required |
| **Runtime Dependencies** | **2** (`htmlparser2`, `zod`) | Chromium binary (300+ MB) + driver stack |

---

## 5-Second Quickstart

Requires **Node.js >= 20**. No API keys, no `.env`, no browser downloads.

```bash
# List all 87 global city hubs & 12 categories (instant offline)
npx -y @buffq/luma-mcp hubs

# Discover upcoming AI events in San Francisco & New York with 1-hop organizer emails
npx -y @buffq/luma-mcp search --cities sf,nyc --categories ai --limit 10 --emails --format table

# Enrich a single event (supports lu.ma, luma.com, or bare slug)
npx -y @buffq/luma-mcp event https://lu.ma/finc-demoday --emails

# Pull upcoming or past events from any organizer calendar
npx -y @buffq/luma-mcp calendar https://lu.ma/fdotinc --period future --limit 10 --format json
```

Or install globally / locally:

```bash
npm install -g @buffq/luma-mcp
# or inside a project
npm install @buffq/luma-mcp
```

---

## Local MCP Server (Claude Desktop, Cursor, Windsurf, Antigravity)

`luma-mcp serve` runs a **zero-dependency JSON-RPC 2.0 stdio MCP server** (`2024-11-05` & `2025-03-26`) completely locally — **no API key needed**.

### Claude Desktop (`claude_desktop_config.json`) / Cursor (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "luma": {
      "command": "npx",
      "args": ["-y", "@buffq/luma-mcp", "serve"]
    }
  }
}
```

### Exposed MCP Tools (4)

| Tool | Description | Key Parameters |
|---|---|---|
| `discover_luma_events` | Discover & enrich live events across 87 hubs and 12 categories | `cities`, `categories`, `keywords`, `pricingFilter`, `locationType`, `maxItems`, `includeDetails`, `extractWebsiteEmails` |
| `get_luma_event` | Fetch full ProseMirror description, hidden guest counts, pricing, socials & emails for one event | `urlOrSlug`, `extractWebsiteEmails` |
| `get_luma_calendar_events` | Paginate `future`, `past`, or `both` events from any organizer/community calendar | `calendarUrlOrSlug`, `period`, `maxItems`, `includeDetails`, `extractWebsiteEmails` |
| `list_luma_hubs_and_categories` | Instant offline catalog of all 87 city hubs and 12 categories | `continent` (`all\|na\|europe\|apac\|sa\|africa`), `search` |

---

## CLI Reference

```bash
# Search events and export directly to CSV for Clay / HubSpot / Apollo
luma-mcp search --cities sf,london,singapore --categories ai,tech --pricing paid --limit 25 --emails --format csv > leads.csv

# Filter by keyword across global hubs
luma-mcp search --keywords "hackathon" --limit 15 --format table

# Inspect one event in a terminal key-value card
luma-mcp event https://luma.com/posthog-review-demos --emails --format table

# Pull both upcoming and past events from an accelerator calendar
luma-mcp calendar fdotinc --period both --limit 20 --format json

# Filter hubs by continent
luma-mcp hubs --continent apac
```

---

## ESM SDK Usage

```javascript
import {
  discoverEvents,
  getEvent,
  getCalendarEvents,
  extractCleanEmailsFromHtml,
  parseProseMirrorDoc,
  LUMA_PLACES_LIST,
  LUMA_CATEGORIES_LIST
} from '@buffq/luma-mcp';

// 1. Discover & enrich paid AI events in SF and NYC
const { events, stats, websiteEmailDiscovery } = await discoverEvents({
  cities: ['sf', 'nyc'],
  categories: ['ai'],
  pricingFilter: 'paid',
  maxItems: 10,
  includeDetails: true,
  extractWebsiteEmails: true
});

for (const ev of events) {
  console.log(ev.title, ev.registeredGuestsCount, ev.primaryContactEmail, ev.organizerLinkedinUrl);
}

// 2. Fetch a single event (lu.ma, luma.com, or bare slug)
const demoDay = await getEvent('https://lu.ma/finc-demoday', { extractWebsiteEmails: true });

// 3. Fetch an organizer calendar
const { calendar, events: upcoming } = await getCalendarEvents('fdotinc', {
  period: 'future',
  maxItems: 10
});

// 4. Use standalone streaming HTML email hygiene utility
const clean = extractCleanEmailsFromHtml(
  '<a href="mailto:founder@acme.ai">Mail</a> hero@2x.webp noreply@lu.ma',
  { siteUrl: 'https://acme.ai' }
);
// => ['founder@acme.ai']
```

---

## Engineering Highlights

- **Hidden Guest Count Unlocking**: When an organizer hides the public guest list (`show_guest_list: false`, top-level `guest_count: 0`), `luma-mcp` sums `ticket_types[].num_guests` across active tiers to recover true registration counts.
- **Lossless ProseMirror AST Rendering**: Walks Luma's `description_mirror` JSON AST directly — keeping bold/italic/link inline spans joined without broken word spacing while collecting every embedded link and `mailto:`.
- **Zero-Decimal & Three-Decimal Currency Math**: Properly handles Stripe/Luma minor-unit price objects (`{ cents, currency }`) across USD/EUR (2 decimals), JPY/KRW/VND (0 decimals), and KWD/BHD/OMR (3 decimals), ignoring expired early-bird tiers.
- **Streaming Email Hygiene (`htmlparser2`)**: Single-pass HTML scanning (~1 MB allocation vs ~30 MB DOM trees) with Cloudflare `data-cfemail` XOR decoding, full 1,435-entry IANA root TLD validation, SSRF redirect protection, and rejection of retina image names (`@2x.webp`), Sentry DSNs, Wixpress telemetry, placeholders, and `noreply@`.
- **V8 Heap Governor**: Fixed soft-limit GC controller prevents lazy V8 heap expansion during long multi-city scans.

---

## Development & Testing

```bash
git clone https://github.com/buffq/luma-mcp.git
cd luma-mcp
npm install

# Run 180 offline deterministic unit & stdio MCP tests (< 1 second, zero network)
npm test

# Run live pure-HTTP smoke test against api.lu.ma (verifies Zod schema + RSS < 200 MB)
npm run test:live
```

---

## Glama MCP Server Listing

`luma-mcp` is listed in the [Glama MCP Server Directory](https://glama.ai/mcp/servers/buffq/luma-mcp):

<a href="https://glama.ai/mcp/servers/buffq/luma-mcp">
  <img width="380" height="200" src="https://glama.ai/mcp/servers/buffq/luma-mcp/badge" alt="luma-mcp MCP server" />
</a>

- Browse all 4 tool definitions and check the automated quality score on [Glama](https://glama.ai/mcp/servers/buffq/luma-mcp)
- Test the server interactively online using [MCP Inspector](https://glama.ai/mcp/inspector)

---

## License

MIT © 2026 [buffq](https://github.com/buffq)

---

> **Open-Core Note:** `luma-mcp` is 100% MIT-licensed and runs locally for free with zero API keys. For teams needing managed cloud scheduling, proxies, and persistent cross-run deduplication without hosting infrastructure, an optional hosted cloud Actor is available on [Apify](https://apify.com/clearbid-data/luma-events-organizers-leads-scraper).
