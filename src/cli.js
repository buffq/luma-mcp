/**
 * `luma-mcp` CLI command runner, flag parser, and JSON / CSV / Table formatters.
 * Invoked by `bin/luma-mcp.js` and imported directly by offline tests.
 */

import {
  InputValidationError,
  LUMA_CATEGORIES_LIST,
  LUMA_PLACES_LIST,
  discoverEvents,
  getCalendarEvents,
  getEvent
} from './index.js';
import { SERVER_INFO, startMcpServer } from './mcp/server.js';

export const CLI_VERSION = SERVER_INFO.version;

export const HELP_TEXT = `luma-mcp v${CLI_VERSION} — Pure-HTTP Luma (lu.ma / luma.com) CLI & Local Stdio MCP Server
Zero API key · Zero headless browser · 87 global hubs · 12 categories

USAGE
  luma-mcp <command> [options]

COMMANDS
  search [options]               Discover events by city, category, or keyword
  event <url-or-slug> [options]  Fetch & enrich a single Luma event
  calendar <url-or-slug> [opts]  Fetch upcoming/past events from an organizer calendar
  hubs [options]                 List all 87 Luma global city hubs & 12 categories
  serve                          Start the zero-dependency stdio MCP server

SEARCH OPTIONS
  --cities <list>         City slugs/names, comma-separated (e.g. sf,nyc,london)
  --categories <list>     Category slugs/aliases (e.g. ai,tech,crypto,climate)
  --keywords <text>       Search query (e.g. "demo day", "hackathon")
  --pricing <mode>        all | paid | free (default: all)
  --location <mode>       all | offline | online (default: all)
  --limit <n>             Max events to return, 1..2000 (default: 10)
  --emails                Enable 1-hop organizer website contact email discovery
  --no-details            Skip /url detail enrichment (faster listing-only scan)
  --format <fmt>          json | csv | table (default: table)

EVENT OPTIONS
  --emails                Enable 1-hop organizer website contact email discovery
  --format <fmt>          json | table (default: json)

CALENDAR OPTIONS
  --period <mode>         future | past | both (default: future)
  --limit <n>             Max events to return (default: 10)
  --emails                Enable 1-hop organizer website contact email discovery
  --no-details            Skip /url detail enrichment
  --format <fmt>          json | csv | table (default: table)

HUBS OPTIONS
  --continent <region>    all | na | europe | apac | sa | africa (default: all)
  --format <fmt>          table | json (default: table)

GLOBAL OPTIONS
  -h, --help              Show this help message
  -v, --version           Print CLI version

EXAMPLES
  luma-mcp hubs
  luma-mcp search --cities sf,nyc --categories ai --limit 10 --emails --format table
  luma-mcp event https://lu.ma/finc-demoday --emails
  luma-mcp calendar fdotinc --period future --limit 10 --format json
  luma-mcp serve
`;

/**
 * Parse CLI argv into `{ command, positionals, flags }`.
 * Supports `--key value`, `--key=value`, repeated flags, `--no-*` negation, and `-h`/`-v`.
 *
 * @param {string[]} argv
 */
export function parseCliArgs(argv = []) {
  const positionals = [];
  const flags = {};

  const addFlag = (key, value) => {
    if (key === 'cities' || key === 'categories') {
      const list = Array.isArray(flags[key]) ? flags[key] : [];
      list.push(value);
      flags[key] = list;
    } else {
      flags[key] = value;
    }
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '-h' || token === '--help') {
      flags.help = true;
      continue;
    }
    if (token === '-v' || token === '--version') {
      flags.version = true;
      continue;
    }
    if (token.startsWith('--no-')) {
      flags[token.slice(5)] = false;
      continue;
    }
    if (token.startsWith('--')) {
      const eq = token.indexOf('=');
      if (eq !== -1) {
        addFlag(token.slice(2, eq), token.slice(eq + 1));
      } else {
        const key = token.slice(2);
        const next = argv[i + 1];
        const isBoolFlag = key === 'emails' || key === 'details';
        if (isBoolFlag || next === undefined || next.startsWith('-')) {
          flags[key] = true;
        } else {
          addFlag(key, next);
          i += 1;
        }
      }
      continue;
    }
    positionals.push(token);
  }

  const command = positionals[0] || null;
  return { command, positionals: positionals.slice(1), flags };
}

/** Escape one CSV cell per RFC 4180. */
export function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

const CSV_COLUMNS = [
  'eventId',
  'title',
  'startAtIso',
  'city',
  'countryCode',
  'locationType',
  'isFree',
  'minTicketPrice',
  'maxTicketPrice',
  'currency',
  'registeredGuestsCount',
  'organizerName',
  'organizerStripeConnected',
  'primaryContactEmail',
  'organizerLinkedinUrl',
  'organizerWebsite',
  'eventUrl'
];

/** Format an array of Luma event records as RFC 4180 CSV. */
export function formatEventsCsv(events) {
  const rows = [CSV_COLUMNS.join(',')];
  for (const ev of Array.isArray(events) ? events : []) {
    rows.push(CSV_COLUMNS.map((col) => escapeCsvCell(ev?.[col])).join(','));
  }
  return rows.join('\n');
}

function truncate(text, maxLen) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(1, maxLen - 1))}…`;
}

function renderAsciiTable(headers, rows) {
  const widths = headers.map((h, col) =>
    Math.max(h.length, ...rows.map((r) => String(r[col] ?? '').length))
  );
  const sep = widths.map((w) => '-'.repeat(w)).join('  ');
  const formatRow = (row) => row.map((cell, col) => String(cell ?? '').padEnd(widths[col])).join('  ');
  return [formatRow(headers), sep, ...rows.map(formatRow)].join('\n');
}

function formatPriceCell(ev) {
  if (ev.isFree === true) return 'Free';
  if (ev.minTicketPrice !== null && ev.minTicketPrice !== undefined) {
    const cur = ev.currency || '';
    if (ev.maxTicketPrice !== null && ev.maxTicketPrice !== ev.minTicketPrice) {
      return `${ev.minTicketPrice}-${ev.maxTicketPrice} ${cur}`.trim();
    }
    return `${ev.minTicketPrice} ${cur}`.trim();
  }
  return '-';
}

/** Format an array of Luma event records as a clean terminal table. */
export function formatEventsTable(events) {
  if (!Array.isArray(events) || events.length === 0) {
    return 'No events matched the given criteria.';
  }
  const headers = ['TITLE', 'DATE', 'CITY', 'PRICE', 'GUESTS', 'ORGANIZER', 'EMAIL', 'URL'];
  const rows = events.map((ev) => [
    truncate(ev.title, 34),
    ev.startAtIso ? ev.startAtIso.slice(0, 10) : '-',
    truncate(ev.city || (ev.locationType === 'online' ? 'Online' : '-'), 15),
    truncate(formatPriceCell(ev), 14),
    ev.registeredGuestsCount === null || ev.registeredGuestsCount === undefined ? '-' : String(ev.registeredGuestsCount),
    truncate(ev.organizerName || '-', 20),
    truncate(ev.primaryContactEmail || '-', 26),
    ev.eventUrl || '-'
  ]);
  return renderAsciiTable(headers, rows);
}

/** Format a single event record as a key-value summary table. */
export function formatEventDetailTable(event) {
  if (!event) return 'Event not found.';
  const pairs = [
    ['Title', event.title],
    ['URL', event.eventUrl],
    ['Start (UTC)', event.startAtIso || '-'],
    ['Timezone', event.timezone || '-'],
    ['Location', [event.locationType, event.city, event.countryCode].filter(Boolean).join(' · ')],
    ['Venue', event.venueAddress || '-'],
    ['Pricing', formatPriceCell(event)],
    ['Guests', event.registeredGuestsCount ?? 'Hidden / Unknown'],
    ['Categories', (event.categories || []).join(', ') || '-'],
    ['Organizer', event.organizerName || '-'],
    ['Org Website', event.organizerWebsite || '-'],
    ['Org LinkedIn', event.organizerLinkedinUrl || '-'],
    ['Org X/Twitter', event.organizerTwitterUrl || '-'],
    ['Stripe / Plan', `${event.organizerStripeConnected ? 'Stripe connected' : 'No Stripe'} · ${event.organizerLumaPlan || 'unknown'}`],
    ['Primary Email', event.primaryContactEmail || '-'],
    ['All Emails', (event.contactEmails || []).join(', ') || '-']
  ];
  return renderAsciiTable(['FIELD', 'VALUE'], pairs.map(([k, v]) => [k, truncate(v, 90)]));
}

const CONTINENT_LABELS = {
  na: 'North America',
  europe: 'Europe',
  apac: 'Asia-Pacific & Middle East',
  sa: 'South America',
  africa: 'Africa'
};

/** Format Luma hubs and categories as a clean readable table. */
export function formatHubsTable(places = LUMA_PLACES_LIST, categories = LUMA_CATEGORIES_LIST) {
  const lines = [];
  lines.push(`Luma Global Hubs (${places.length} cities)`);
  lines.push('='.repeat(64));
  const groups = new Map();
  for (const p of places) {
    const key = p.continent || 'other';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  for (const [continent, items] of groups.entries()) {
    lines.push('');
    lines.push(`[${CONTINENT_LABELS[continent] || continent.toUpperCase()} — ${items.length}]`);
    lines.push(
      renderAsciiTable(
        ['SLUG', 'CITY', 'COORDS', 'API ID'],
        items.map((p) => [p.slug, p.name, `${p.lat}, ${p.lng}`, p.apiId])
      )
    );
  }
  lines.push('');
  lines.push(`Luma Discovery Categories (${categories.length})`);
  lines.push('='.repeat(64));
  lines.push(
    renderAsciiTable(
      ['SLUG', 'NAME', 'API ID'],
      categories.map((c) => [c.slug, c.name, c.apiId])
    )
  );
  return lines.join('\n');
}

function validateFormat(raw, allowed, fallback) {
  const fmt = String(raw || fallback).trim().toLowerCase();
  if (!allowed.includes(fmt)) {
    throw new InputValidationError(`Unsupported --format "${raw}" — expected one of ${allowed.join(', ')}`);
  }
  return fmt;
}

/**
 * Execute the CLI with injectable streams and SDK functions (for deterministic unit tests).
 * Returns process exit code (`0` or `1`).
 */
export async function runCli(argv = process.argv.slice(2), io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const deps = io.deps ?? {};
  const writeOut = (text) => stdout.write(`${text}\n`);
  const writeErr = (text) => stderr.write(`${text}\n`);

  const { command, positionals, flags } = parseCliArgs(argv);

  if (flags.version) {
    writeOut(CLI_VERSION);
    return 0;
  }
  if (flags.help || !command || command === 'help') {
    writeOut(HELP_TEXT.trimEnd());
    return 0;
  }

  try {
    if (command === 'serve') {
      const startServer = deps.startMcpServer ?? startMcpServer;
      startServer();
      return 0;
    }

    if (command === 'hubs') {
      const continent = String(flags.continent || 'all').trim().toLowerCase();
      const validContinents = ['all', 'na', 'europe', 'apac', 'sa', 'africa'];
      if (!validContinents.includes(continent)) {
        throw new InputValidationError(
          `Unsupported --continent "${flags.continent}" — expected one of ${validContinents.join(', ')}`
        );
      }
      const format = validateFormat(flags.format, ['table', 'json'], 'table');
      const hubs =
        continent === 'all' ? LUMA_PLACES_LIST : LUMA_PLACES_LIST.filter((p) => p.continent === continent);
      if (format === 'json') {
        writeOut(
          JSON.stringify(
            {
              totalHubs: LUMA_PLACES_LIST.length,
              count: hubs.length,
              hubs,
              categories: LUMA_CATEGORIES_LIST
            },
            null,
            2
          )
        );
      } else {
        writeOut(formatHubsTable(hubs, LUMA_CATEGORIES_LIST));
      }
      return 0;
    }

    if (command === 'search') {
      const format = validateFormat(flags.format, ['json', 'csv', 'table'], 'table');
      const discoverFn = deps.discoverEvents ?? discoverEvents;
      const cities = Array.isArray(flags.cities) ? flags.cities.join(',') : flags.cities || '';
      const categories = Array.isArray(flags.categories) ? flags.categories.join(',') : flags.categories || '';
      const result = await discoverFn({
        cities,
        categories,
        keywords: flags.keywords || '',
        pricingFilter: flags.pricing || 'all',
        locationType: flags.location || 'all',
        maxItems: flags.limit !== undefined ? Number(flags.limit) : 10,
        includeDetails: flags.details !== false,
        extractWebsiteEmails: flags.emails === true
      });

      if (format === 'json') writeOut(JSON.stringify(result.events, null, 2));
      else if (format === 'csv') writeOut(formatEventsCsv(result.events));
      else writeOut(formatEventsTable(result.events));
      return 0;
    }

    if (command === 'event') {
      const target = positionals[0];
      if (!target) {
        throw new InputValidationError('Missing required argument: luma-mcp event <url-or-slug>');
      }
      const format = validateFormat(flags.format, ['json', 'table'], 'json');
      const getEventFn = deps.getEvent ?? getEvent;
      const event = await getEventFn(target, {
        extractWebsiteEmails: flags.emails === true
      });
      if (!event) {
        writeErr(`Event not found: ${target}`);
        return 1;
      }
      if (format === 'table') writeOut(formatEventDetailTable(event));
      else writeOut(JSON.stringify(event, null, 2));
      return 0;
    }

    if (command === 'calendar') {
      const target = positionals[0];
      if (!target) {
        throw new InputValidationError('Missing required argument: luma-mcp calendar <url-or-slug>');
      }
      const format = validateFormat(flags.format, ['json', 'csv', 'table'], 'table');
      const getCalendarFn = deps.getCalendarEvents ?? getCalendarEvents;
      const result = await getCalendarFn(target, {
        period: flags.period || 'future',
        maxItems: flags.limit !== undefined ? Number(flags.limit) : 10,
        includeDetails: flags.details !== false,
        extractWebsiteEmails: flags.emails === true
      });
      if (!result.calendar) {
        writeErr(`Calendar not found: ${target}`);
        return 1;
      }
      if (format === 'json') writeOut(JSON.stringify({ calendar: result.calendar, events: result.events }, null, 2));
      else if (format === 'csv') writeOut(formatEventsCsv(result.events));
      else writeOut(formatEventsTable(result.events));
      return 0;
    }

    writeErr(`Unknown command: "${command}". Run "luma-mcp --help" for usage.`);
    return 1;
  } catch (err) {
    writeErr(`Error: ${err?.message || err}`);
    return 1;
  }
}
