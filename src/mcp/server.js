#!/usr/bin/env node
/**
 * `luma-mcp` — Zero-Dependency Stdio MCP Server (JSON-RPC 2.0)
 *
 * Implements Model Context Protocol over stdio (protocol 2024-11-05 & 2025-03-26).
 * Runs 100% locally via pure HTTP against `api.lu.ma` — ZERO API key required,
 * ZERO headless browser, < 100 MB RSS.
 */

import {
  LUMA_CATEGORIES_LIST,
  LUMA_PLACES_LIST,
  discoverEvents,
  getCalendarEvents,
  getEvent
} from '../index.js';

export const SERVER_INFO = {
  name: 'luma-mcp',
  version: '1.0.2'
};

export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-03-26', '2024-11-05'];

export const MCP_TOOLS = [
  {
    name: 'discover_luma_events',
    description:
      'Discover live Luma (lu.ma / luma.com) events across 87 global tech hubs and 12 categories via pure HTTP (no API key). Supports city, category, keyword, pricing, and location-type filters, full ProseMirror descriptions, hidden registered guest counts, CRM social URLs, Stripe commercial signals, and bounded 1-hop organizer website email discovery.',
    inputSchema: {
      type: 'object',
      properties: {
        cities: {
          type: 'array',
          items: { type: 'string' },
          description: 'Luma hub slugs or names (e.g. ["sf", "nyc", "london", "singapore", "tokyo"])'
        },
        categories: {
          type: 'array',
          items: { type: 'string' },
          description: 'Luma category slugs or aliases (e.g. ["ai", "tech", "crypto", "climate"])'
        },
        keywords: {
          type: 'string',
          description: 'Optional search query (e.g. "hackathon", "demo day", "founders")'
        },
        pricingFilter: {
          type: 'string',
          enum: ['all', 'paid', 'free'],
          default: 'all',
          description: 'Filter by ticket pricing ("paid" highlights monetized events with budget)'
        },
        locationType: {
          type: 'string',
          enum: ['all', 'offline', 'online'],
          default: 'all',
          description: 'Filter by attendance format ("offline" for in-person, "online" for virtual)'
        },
        maxItems: {
          type: 'integer',
          minimum: 1,
          maximum: 200,
          default: 10,
          description: 'Maximum number of Zod-validated event records to return (default 10)'
        },
        includeDetails: {
          type: 'boolean',
          default: true,
          description: 'Fetch full event detail (/url) for ProseMirror description, hidden guest counts, and ticket tiers'
        },
        extractWebsiteEmails: {
          type: 'boolean',
          default: true,
          description: 'Perform bounded, domain-cached 1-hop organizer website scan for verified B2B contact emails'
        }
      }
    },
    annotations: { readOnlyHint: true, openWorldHint: true }
  },
  {
    name: 'get_luma_event',
    description:
      'Fetch and enrich a single Luma event by URL (https://lu.ma/<slug>, https://luma.com/<slug>) or bare slug, unlocking full ProseMirror description, hidden per-tier guest count, active ticket pricing, organizer socials, and optional 1-hop website contact emails.',
    inputSchema: {
      type: 'object',
      required: ['urlOrSlug'],
      properties: {
        urlOrSlug: {
          type: 'string',
          description: 'Luma event URL (https://lu.ma/... or https://luma.com/...) or bare slug'
        },
        extractWebsiteEmails: {
          type: 'boolean',
          default: true,
          description: 'Scan organizer/host external websites (1-hop, SSRF-protected) for clean contact emails'
        }
      }
    },
    annotations: { readOnlyHint: true, openWorldHint: true }
  },
  {
    name: 'get_luma_calendar_events',
    description:
      'Fetch upcoming and/or past events from any Luma organizer or community calendar (e.g. "https://lu.ma/fdotinc", "posthog", or a "cal-..." ID) with optional detail enrichment and 1-hop website email discovery.',
    inputSchema: {
      type: 'object',
      required: ['calendarUrlOrSlug'],
      properties: {
        calendarUrlOrSlug: {
          type: 'string',
          description: 'Luma calendar URL, bare slug (e.g. "fdotinc"), or calendar API ID ("cal-...")'
        },
        period: {
          type: 'string',
          enum: ['future', 'past', 'both'],
          default: 'future',
          description: 'Which calendar period to fetch ("future", "past", or "both")'
        },
        maxItems: {
          type: 'integer',
          minimum: 1,
          maximum: 200,
          default: 10,
          description: 'Maximum number of validated events to return (default 10)'
        },
        includeDetails: {
          type: 'boolean',
          default: true,
          description: 'Enrich each calendar event via /url for description and hidden guest counts'
        },
        extractWebsiteEmails: {
          type: 'boolean',
          default: true,
          description: 'Perform 1-hop website contact email discovery on organizer websites'
        }
      }
    },
    annotations: { readOnlyHint: true, openWorldHint: true }
  },
  {
    name: 'list_luma_hubs_and_categories',
    description:
      'Instant offline lookup of all 87 official Luma global city hubs (with slug, display name, continent, coordinates, and discplace API ID) and all 12 official Luma discovery categories.',
    inputSchema: {
      type: 'object',
      properties: {
        continent: {
          type: 'string',
          enum: ['all', 'na', 'europe', 'apac', 'sa', 'africa'],
          default: 'all',
          description: 'Optional continent filter for hubs ("na", "europe", "apac", "sa", "africa", or "all")'
        },
        search: {
          type: 'string',
          description: 'Optional case-insensitive substring filter matching city slug or name'
        }
      }
    },
    annotations: { readOnlyHint: true, idempotentHint: true }
  }
];

function okToolResult(payload) {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload
  };
}

/**
 * Execute one MCP tool call. Accepts optional dependency overrides for offline unit tests.
 *
 * @param {string} name
 * @param {object} [args]
 * @param {{ discoverEvents?: Function, getEvent?: Function, getCalendarEvents?: Function }} [deps]
 */
export async function handleToolCall(name, args = {}, deps = {}) {
  const safeArgs = args && typeof args === 'object' ? args : {};
  const discoverFn = deps.discoverEvents ?? discoverEvents;
  const getEventFn = deps.getEvent ?? getEvent;
  const getCalendarFn = deps.getCalendarEvents ?? getCalendarEvents;

  if (name === 'list_luma_hubs_and_categories') {
    const continent = String(safeArgs.continent || 'all').trim().toLowerCase();
    const search = String(safeArgs.search || '').trim().toLowerCase();
    let hubs = LUMA_PLACES_LIST;
    if (continent && continent !== 'all') {
      hubs = hubs.filter((p) => p.continent === continent);
    }
    if (search) {
      hubs = hubs.filter(
        (p) => p.slug.toLowerCase().includes(search) || p.name.toLowerCase().includes(search)
      );
    }
    return okToolResult({
      totalHubs: LUMA_PLACES_LIST.length,
      filteredHubsCount: hubs.length,
      totalCategories: LUMA_CATEGORIES_LIST.length,
      hubs,
      categories: LUMA_CATEGORIES_LIST
    });
  }

  if (name === 'discover_luma_events') {
    const result = await discoverFn({
      cities: safeArgs.cities,
      categories: safeArgs.categories,
      keywords: safeArgs.keywords,
      pricingFilter: safeArgs.pricingFilter ?? 'all',
      locationType: safeArgs.locationType ?? 'all',
      maxItems: Math.min(200, Math.max(1, Number(safeArgs.maxItems ?? 10))),
      includeDetails: safeArgs.includeDetails !== false,
      extractWebsiteEmails: safeArgs.extractWebsiteEmails !== false
    });
    return okToolResult({
      count: result.events.length,
      mode: result.mode,
      stoppedReason: result.stoppedReason,
      events: result.events,
      stats: result.stats,
      websiteEmailDiscovery: result.websiteEmailDiscovery
    });
  }

  if (name === 'get_luma_event') {
    if (!safeArgs.urlOrSlug || typeof safeArgs.urlOrSlug !== 'string') {
      return {
        isError: true,
        content: [{ type: 'text', text: 'Missing required argument: urlOrSlug (e.g. "https://lu.ma/finc-demoday")' }]
      };
    }
    const event = await getEventFn(safeArgs.urlOrSlug, {
      extractWebsiteEmails: safeArgs.extractWebsiteEmails !== false
    });
    if (!event) {
      return okToolResult({ found: false, urlOrSlug: safeArgs.urlOrSlug, event: null });
    }
    return okToolResult({ found: true, event });
  }

  if (name === 'get_luma_calendar_events') {
    if (!safeArgs.calendarUrlOrSlug || typeof safeArgs.calendarUrlOrSlug !== 'string') {
      return {
        isError: true,
        content: [{ type: 'text', text: 'Missing required argument: calendarUrlOrSlug (e.g. "https://lu.ma/fdotinc")' }]
      };
    }
    const result = await getCalendarFn(safeArgs.calendarUrlOrSlug, {
      period: safeArgs.period ?? 'future',
      maxItems: Math.min(200, Math.max(1, Number(safeArgs.maxItems ?? 10))),
      includeDetails: safeArgs.includeDetails !== false,
      extractWebsiteEmails: safeArgs.extractWebsiteEmails !== false
    });
    return okToolResult({
      found: Boolean(result.calendar),
      calendar: result.calendar,
      count: result.events.length,
      stoppedReason: result.stoppedReason,
      events: result.events,
      stats: result.stats
    });
  }

  throw new Error(`Unknown tool: ${name}`);
}

/**
 * Pure JSON-RPC 2.0 dispatcher returning a response object or `null` for notifications.
 *
 * @param {object} msg
 * @param {object} [deps]
 */
export async function dispatchJsonRpcMessage(msg, deps = {}) {
  if (!msg || typeof msg !== 'object') {
    return {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Invalid Request' }
    };
  }
  const { id, method, params } = msg;

  // Notifications carry no id and expect no reply.
  if (id === undefined || id === null) return null;

  try {
    if (method === 'initialize') {
      const requested = typeof params?.protocolVersion === 'string' ? params.protocolVersion : '2025-03-26';
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
        ? requested
        : SUPPORTED_PROTOCOL_VERSIONS[0];
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO
        }
      };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: MCP_TOOLS } };
    }

    if (method === 'resources/list') {
      return { jsonrpc: '2.0', id, result: { resources: [] } };
    }

    if (method === 'prompts/list') {
      return { jsonrpc: '2.0', id, result: { prompts: [] } };
    }

    if (method === 'tools/call') {
      try {
        const res = await handleToolCall(params?.name, params?.arguments || {}, deps);
        return { jsonrpc: '2.0', id, result: res };
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [{ type: 'text', text: `Tool execution error: ${err?.message || err}` }]
          }
        };
      }
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${method}` }
    };
  } catch (err) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: err?.message || String(err) }
    };
  }
}

/**
 * Start the stdio JSON-RPC 2.0 MCP server loop.
 * Redirects `console.log` -> `console.error` so stdout remains strictly clean JSON-RPC.
 */
export function startMcpServer({ input = process.stdin, output = process.stdout, deps = {} } = {}) {
  console.log = (...args) => console.error('[luma-mcp]', ...args);

  const sendResponse = (msg) => {
    if (msg) output.write(JSON.stringify(msg) + '\n');
  };

  let buffer = '';
  const processLine = async (rawLine) => {
    const line = rawLine.trim();
    if (!line || line.startsWith('Content-Length:') || line.startsWith('Content-Type:')) return;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      sendResponse({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error: invalid JSON' }
      });
      return;
    }
    const response = await dispatchJsonRpcMessage(parsed, deps);
    sendResponse(response);
  };

  let chain = Promise.resolve();
  input.setEncoding('utf8');
  input.on('data', (chunk) => {
    buffer += chunk;
    let newlineIdx;
    while ((newlineIdx = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newlineIdx);
      buffer = buffer.slice(newlineIdx + 1);
      chain = chain.then(() => processLine(line));
    }
  });
  input.on('end', () => {
    if (buffer.trim()) {
      const remainder = buffer;
      buffer = '';
      chain = chain.then(() => processLine(remainder));
    }
  });
}

const isDirectRun =
  process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('src/mcp/server.js');
if (isDirectRun) {
  startMcpServer();
}
