# Changelog

All notable changes to `luma-mcp` are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.2] - 2026-12-10

### Changed
- Published as scoped public npm package **`@buffq/luma-mcp`** (`publishConfig.access = "public"`) for one-command `npx -y @buffq/luma-mcp serve` execution in Claude Desktop, Cursor, Windsurf, and Antigravity.
- Updated `README.md` and `README_CN.md` quickstart snippets, MCP config JSON, ESM SDK import paths, and badges.
- Added `glama.json` and production `Dockerfile` for Glama MCP Directory verification.

## [1.0.0] - 2026-12-08

### Added
- **Pure-HTTP Luma Engine (`src/lib/luma-client.js`)**: Zero-browser, zero-API-key client covering all **87 global Luma hubs** and **12 categories** via `/discover/get-paginated-events`, `/url`, and `/calendar/get-items` with retry/backoff and SSRF-safe bounded external HTML fetching.
- **Streaming Contact Email Miner (`src/lib/website-miner.js` + `src/utils/normalizers.js`)**: Domain-cached, bounded-concurrency 1-hop organizer website email discovery powered by streaming `htmlparser2` (zero DOM bloat), Cloudflare `data-cfemail` XOR decoding, full 1,435-entry IANA root TLD validation, and strict false-positive filtering (retina assets, Sentry DSNs, Wixpress, placeholders, noreply).
- **Lossless Event Parser & Strict Schema (`src/parsers/event-parser.js`, `src/schemas/record-schema.js`)**: ProseMirror `description_mirror` AST walker, hidden `ticket_types[].num_guests` summation, zero-decimal & three-decimal currency normalization, CRM-ready social URL canonicalizer, Stripe/Luma Plus commercial signals, and strict Zod `LumaRecordSchema`.
- **V8 Heap Governor (`src/lib/memory-governor.js`)**: Fixed soft-limit GC controller keeping peak RSS flat under 100 MB on sustained runs.
- **Public ESM SDK (`src/index.js`)**: Exports `discoverEvents`, `getEvent`, `getCalendarEvents`, `LumaClient`, `LUMA_PLACES_LIST`, `LUMA_CATEGORIES_LIST`, `parseProseMirrorDoc`, `extractCleanEmailsFromHtml`, and `LumaRecordSchema`.
- **Zero-Dependency Local Stdio MCP Server (`src/mcp/server.js`)**: Raw JSON-RPC 2.0 over stdio supporting `2024-11-05` and `2025-03-26` with 4 tools (`discover_luma_events`, `get_luma_event`, `get_luma_calendar_events`, `list_luma_hubs_and_categories`) and zero required API keys.
- **Developer CLI (`bin/luma-mcp.js`)**: `search`, `event`, `calendar`, `hubs`, and `serve` subcommands with `json`, `csv`, and `table` output formatters.
- **Tests & CI**: 180 offline deterministic tests against 11 captured fixtures (`npm test`), live pure-HTTP smoke test (`npm run test:live`), and GitHub Actions CI matrix on Node 20 & 22.
