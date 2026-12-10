/**
 * Offline unit + real child-process integration tests for:
 *  1. CLI (`bin/luma-mcp.js` & `src/cli.js`): `--help`, `--version`, `hubs`,
 *     arg parsing, JSON/CSV/Table formatters, and error exit codes.
 *  2. Zero-Dependency Stdio MCP Server (`src/mcp/server.js` & `luma-mcp serve`):
 *     raw JSON-RPC 2.0 handshake (`2024-11-05` & `2025-03-26`), `ping`, `tools/list` (4 tools),
 *     `tools/call` on `list_luma_hubs_and_categories` + mocked live tools, error responses,
 *     and zero-env-var startup verification.
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

import {
  CLI_VERSION,
  escapeCsvCell,
  formatEventDetailTable,
  formatEventsCsv,
  formatEventsTable,
  formatHubsTable,
  parseCliArgs,
  runCli
} from '../src/cli.js';
import {
  MCP_TOOLS,
  SERVER_INFO,
  dispatchJsonRpcMessage,
  handleToolCall
} from '../src/mcp/server.js';
import { LUMA_CATEGORIES_LIST, LUMA_PLACES_LIST } from '../src/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const BIN_PATH = join(HERE, '..', 'bin', 'luma-mcp.js');

const SAMPLE_EVENT = {
  eventId: 'evt-j8cClM9ecwcrLRY',
  eventSlug: '157p7eem',
  eventUrl: 'https://lu.ma/157p7eem',
  title: 'TVOT SF 2026, "AI & Media"',
  description: 'Two days in San Francisco.',
  startAtIso: '2026-12-02T16:00:00.000Z',
  endAtIso: '2026-12-04T01:30:00.000Z',
  timezone: 'America/Los_Angeles',
  locationType: 'offline',
  city: 'San Francisco',
  region: 'California',
  country: 'United States',
  countryCode: 'US',
  venueAddress: '103 Montgomery St, San Francisco, CA',
  addressVisibility: 'public',
  latitude: 37.8,
  longitude: -122.45,
  isFree: false,
  minTicketPrice: 1475,
  maxTicketPrice: 1675,
  currency: 'USD',
  isSoldOut: false,
  requireApproval: false,
  registeredGuestsCount: 27,
  categories: ['AI'],
  organizerName: 'TV of Tomorrow Show',
  organizerSlug: 'tvot',
  organizerUrl: 'https://lu.ma/tvot',
  organizerBio: 'Media conference',
  organizerWebsite: 'https://tvotshow.com',
  organizerLinkedinUrl: 'https://www.linkedin.com/in/tracyswedlow',
  organizerTwitterUrl: 'https://x.com/tvotshow',
  organizerInstagramUrl: null,
  organizerYoutubeUrl: null,
  organizerTiktokUrl: null,
  organizerLumaPlan: 'plus',
  organizerStripeConnected: true,
  hosts: [],
  primaryContactEmail: 'tracy@tvotshow.com',
  contactEmails: ['tracy@tvotshow.com', 'partnerships@tvotshow.com'],
  coverImageUrl: null,
  isDetailEnriched: true,
  scrapedAt: '2026-12-04T12:00:00.000Z'
};

function makeCapture() {
  let out = '';
  let err = '';
  return {
    stdout: { write: (s) => { out += s; } },
    stderr: { write: (s) => { err += s; } },
    getOut: () => out,
    getErr: () => err
  };
}

/** Run real stdio JSON-RPC conversation against `node bin/luma-mcp.js serve` with ZERO env tokens. */
function runStdioMcpSession(requests, { env = {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN_PATH, 'serve'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env }
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`MCP stdio session timed out. stdout=${stdout} stderr=${stderr}`));
    }, 10_000);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const lines = stdout
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const messages = lines.map((l) => JSON.parse(l));
      resolve({ code, messages, stderr });
    });

    for (const req of requests) {
      child.stdin.write(`${typeof req === 'string' ? req : JSON.stringify(req)}\n`);
    }
    child.stdin.end();
  });
}

describe('CLI — argument parser & formatters', () => {
  test('parseCliArgs handles subcommands, flags, --key=val, repeated flags, and --no-* negation', () => {
    const parsed = parseCliArgs([
      'search',
      '--cities',
      'sf,nyc',
      '--cities=london',
      '--categories',
      'ai',
      '--keywords',
      'demo day',
      '--limit=15',
      '--emails',
      '--no-details',
      '--format',
      'csv'
    ]);
    assert.equal(parsed.command, 'search');
    assert.deepEqual(parsed.flags.cities, ['sf,nyc', 'london']);
    assert.deepEqual(parsed.flags.categories, ['ai']);
    assert.equal(parsed.flags.keywords, 'demo day');
    assert.equal(parsed.flags.limit, '15');
    assert.equal(parsed.flags.emails, true);
    assert.equal(parsed.flags.details, false);
    assert.equal(parsed.flags.format, 'csv');
  });

  test('RFC 4180 CSV escaping quotes commas, quotes, and newlines properly', () => {
    assert.equal(escapeCsvCell('plain'), 'plain');
    assert.equal(escapeCsvCell(null), '');
    assert.equal(escapeCsvCell('a, b'), '"a, b"');
    assert.equal(escapeCsvCell('say "hi"'), '"say ""hi"""');
    const csv = formatEventsCsv([SAMPLE_EVENT]);
    const lines = csv.split('\n');
    assert.equal(lines.length, 2);
    assert.ok(lines[0].startsWith('eventId,title,startAtIso,'));
    assert.ok(lines[1].includes('"TVOT SF 2026, ""AI & Media"""'));
    assert.ok(lines[1].includes('tracy@tvotshow.com'));
  });

  test('formatEventsTable / formatEventDetailTable / formatHubsTable render clean ASCII output', () => {
    assert.equal(formatEventsTable([]), 'No events matched the given criteria.');
    const table = formatEventsTable([SAMPLE_EVENT]);
    assert.ok(table.includes('TITLE'));
    assert.ok(table.includes('1475-1675 USD'));
    assert.ok(table.includes('tracy@tvotshow.com'));

    const detail = formatEventDetailTable(SAMPLE_EVENT);
    assert.ok(detail.includes('Stripe connected'));
    assert.ok(detail.includes('https://tvotshow.com'));

    const hubs = formatHubsTable(LUMA_PLACES_LIST, LUMA_CATEGORIES_LIST);
    assert.ok(hubs.includes('Luma Global Hubs (87 cities)'));
    assert.ok(hubs.includes('Luma Discovery Categories (12)'));
    assert.ok(hubs.includes('San Francisco'));
    assert.ok(hubs.includes('cat-ai'));
  });
});

describe('CLI — command execution (unit + real bin/luma-mcp.js process)', () => {
  test('real process: node bin/luma-mcp.js --help and --version succeed cleanly', () => {
    const help = execFileSync(process.execPath, [BIN_PATH, '--help'], { encoding: 'utf8' });
    assert.ok(help.includes(`luma-mcp v${CLI_VERSION}`));
    assert.ok(help.includes('search [options]'));
    assert.ok(help.includes('serve'));

    const ver = execFileSync(process.execPath, [BIN_PATH, '--version'], { encoding: 'utf8' }).trim();
    assert.equal(ver, CLI_VERSION);
  });

  test('real process: node bin/luma-mcp.js hubs returns all 87 cities and 12 categories', () => {
    const tableOut = execFileSync(process.execPath, [BIN_PATH, 'hubs'], { encoding: 'utf8' });
    assert.ok(tableOut.includes('87 cities'));
    assert.ok(tableOut.includes('singapore'));
    assert.ok(tableOut.includes('tokyo'));

    const jsonOut = JSON.parse(
      execFileSync(process.execPath, [BIN_PATH, 'hubs', '--format', 'json'], { encoding: 'utf8' })
    );
    assert.equal(jsonOut.totalHubs, 87);
    assert.equal(jsonOut.hubs.length, 87);
    assert.equal(jsonOut.categories.length, 12);
  });

  test('hubs --continent europe filters down to European hubs only', async () => {
    const cap = makeCapture();
    const code = await runCli(['hubs', '--continent', 'europe', '--format', 'json'], cap);
    assert.equal(code, 0);
    const parsed = JSON.parse(cap.getOut());
    assert.ok(parsed.hubs.length > 10 && parsed.hubs.length < 87);
    assert.ok(parsed.hubs.every((h) => h.continent === 'europe'));
  });

  test('search / event / calendar dispatch cleanly to SDK and format json / csv / table', async () => {
    const capSearch = makeCapture();
    let capturedOpts = null;
    const code1 = await runCli(
      ['search', '--cities', 'sf,nyc', '--categories', 'ai', '--limit', '5', '--emails', '--format', 'json'],
      {
        ...capSearch,
        deps: {
          discoverEvents: async (opts) => {
            capturedOpts = opts;
            return { events: [SAMPLE_EVENT] };
          }
        }
      }
    );
    assert.equal(code1, 0);
    assert.equal(capturedOpts.cities, 'sf,nyc');
    assert.equal(capturedOpts.categories, 'ai');
    assert.equal(capturedOpts.maxItems, 5);
    assert.equal(capturedOpts.extractWebsiteEmails, true);
    assert.equal(JSON.parse(capSearch.getOut())[0].eventId, SAMPLE_EVENT.eventId);

    const capEvent = makeCapture();
    const code2 = await runCli(['event', '157p7eem', '--format', 'table'], {
      ...capEvent,
      deps: { getEvent: async () => SAMPLE_EVENT }
    });
    assert.equal(code2, 0);
    assert.ok(capEvent.getOut().includes('TVOT SF 2026'));

    const capCal = makeCapture();
    const code3 = await runCli(['calendar', 'fdotinc', '--period', 'both', '--format', 'csv'], {
      ...capCal,
      deps: { getCalendarEvents: async () => ({ calendar: { name: 'Founders Inc' }, events: [SAMPLE_EVENT] }) }
    });
    assert.equal(code3, 0);
    assert.ok(capCal.getOut().includes('tracy@tvotshow.com'));
  });

  test('invalid commands, missing positionals, and bad formats exit with code 1 and stderr message', async () => {
    for (const badArgv of [
      ['unknown-cmd'],
      ['event'],
      ['calendar'],
      ['hubs', '--continent', 'mars'],
      ['search', '--format', 'xml']
    ]) {
      const cap = makeCapture();
      const code = await runCli(badArgv, cap);
      assert.equal(code, 1, JSON.stringify(badArgv));
      assert.ok(cap.getErr().length > 0);
    }
  });
});

describe('MCP Server — JSON-RPC 2.0 unit & real stdio child-process tests', () => {
  test('real stdio `node bin/luma-mcp.js serve` handles initialize (2024-11-05 & 2025-03-26), ping, tools/list, and tools/call with ZERO API keys', async () => {
    const { code, messages } = await runStdioMcpSession([
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', clientInfo: { name: 'test', version: '1.0' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'ping' },
      { jsonrpc: '2.0', id: 3, method: 'tools/list' },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'list_luma_hubs_and_categories', arguments: {} } },
      { jsonrpc: '2.0', id: 5, method: 'resources/list' },
      { jsonrpc: '2.0', id: 6, method: 'prompts/list' }
    ]);

    assert.equal(code, 0);
    assert.equal(messages.length, 6, 'notification must produce no response');

    // 1. initialize
    assert.equal(messages[0].id, 1);
    assert.equal(messages[0].result.protocolVersion, '2024-11-05');
    assert.deepEqual(messages[0].result.serverInfo, SERVER_INFO);

    // 2. ping
    assert.equal(messages[1].id, 2);
    assert.deepEqual(messages[1].result, {});

    // 3. tools/list — exact 4 tools
    assert.equal(messages[2].id, 3);
    const toolNames = messages[2].result.tools.map((t) => t.name);
    assert.deepEqual(toolNames, [
      'discover_luma_events',
      'get_luma_event',
      'get_luma_calendar_events',
      'list_luma_hubs_and_categories'
    ]);

    // 4. tools/call list_luma_hubs_and_categories
    assert.equal(messages[3].id, 4);
    assert.equal(messages[3].result.isError, undefined);
    const payload = JSON.parse(messages[3].result.content[0].text);
    assert.equal(payload.totalHubs, 87);
    assert.equal(payload.filteredHubsCount, 87);
    assert.equal(payload.totalCategories, 12);
    assert.equal(messages[3].result.structuredContent.totalHubs, 87);

    // 5 & 6. resources/list & prompts/list
    assert.deepEqual(messages[4].result, { resources: [] });
    assert.deepEqual(messages[5].result, { prompts: [] });
  });

  test('initialize negotiates 2025-03-26 protocol version and handles invalid JSON with -32700', async () => {
    const { code, messages } = await runStdioMcpSession([
      { jsonrpc: '2.0', id: 10, method: 'initialize', params: { protocolVersion: '2025-03-26' } },
      '{not-valid-json'
    ]);
    assert.equal(code, 0);
    assert.equal(messages[0].result.protocolVersion, '2025-03-26');
    assert.equal(messages[1].error.code, -32700);
  });

  test('dispatchJsonRpcMessage routes all 4 tools cleanly with injected offline deps', async () => {
    assert.equal(MCP_TOOLS.length, 4);

    const discoverRes = await dispatchJsonRpcMessage(
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'discover_luma_events', arguments: { cities: ['sf'], categories: ['ai'], maxItems: 5 } }
      },
      {
        discoverEvents: async () => ({
          mode: 'cities+categories',
          stoppedReason: 'completed',
          events: [SAMPLE_EVENT],
          stats: { returned: 1 },
          websiteEmailDiscovery: { emailsFound: 2 }
        })
      }
    );
    assert.equal(discoverRes.result.structuredContent.count, 1);

    const eventRes = await dispatchJsonRpcMessage(
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_luma_event', arguments: { urlOrSlug: '157p7eem' } } },
      { getEvent: async () => SAMPLE_EVENT }
    );
    assert.equal(eventRes.result.structuredContent.found, true);
    assert.equal(eventRes.result.structuredContent.event.eventSlug, '157p7eem');

    const calRes = await dispatchJsonRpcMessage(
      {
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'get_luma_calendar_events', arguments: { calendarUrlOrSlug: 'fdotinc', period: 'future' } }
      },
      {
        getCalendarEvents: async () => ({
          calendar: { calendarApiId: 'cal-1', name: 'Founders Inc' },
          events: [SAMPLE_EVENT],
          stoppedReason: 'completed',
          stats: { returned: 1 }
        })
      }
    );
    assert.equal(calRes.result.structuredContent.found, true);
    assert.equal(calRes.result.structuredContent.count, 1);
  });

  test('list_luma_hubs_and_categories supports continent and substring search filters', async () => {
    const apac = await handleToolCall('list_luma_hubs_and_categories', { continent: 'apac', search: 'sing' });
    assert.equal(apac.structuredContent.filteredHubsCount, 1);
    assert.equal(apac.structuredContent.hubs[0].slug, 'singapore');
  });

  test('unknown method returns -32601 and unknown/invalid tool calls return isError: true', async () => {
    const unknownMethod = await dispatchJsonRpcMessage({ jsonrpc: '2.0', id: 9, method: 'nope/method' });
    assert.equal(unknownMethod.error.code, -32601);

    const unknownTool = await dispatchJsonRpcMessage({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'does_not_exist', arguments: {} }
    });
    assert.equal(unknownTool.result.isError, true);
    assert.match(unknownTool.result.content[0].text, /Unknown tool/);

    const missingSlug = await handleToolCall('get_luma_event', {});
    assert.equal(missingSlug.isError, true);

    const missingCal = await handleToolCall('get_luma_calendar_events', {});
    assert.equal(missingCal.isError, true);
  });
});
