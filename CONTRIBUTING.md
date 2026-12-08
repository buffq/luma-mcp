# Contributing to `luma-mcp`

Thank you for contributing to `luma-mcp`! This project is designed to stay ultra-lean, fast, deterministic, and completely free of headless-browser or vendor lock-in.

## Design Principles

1. **Zero Headless Browsers**: Keep all Luma and 1-hop website fetching pure HTTP via Node's built-in `fetch` and streaming `htmlparser2`.
2. **Minimal Dependencies**: Runtime dependencies are intentionally limited to `htmlparser2` and `zod`. Avoid adding heavy frameworks or DOM libraries.
3. **Zero API Keys Required**: Every local CLI command, SDK call, and MCP tool must work out of the box with no credentials or third-party account.
4. **Strict Hygiene & SSRF Safety**: Never relax private IP / redirect SSRF protections or email false-positive filters without accompanying regression tests.

## Local Setup

Requires **Node.js >= 20.0.0**.

```bash
git clone https://github.com/buffq/luma-mcp.git
cd luma-mcp
npm install
npm test
```

## Running Tests

- **Offline deterministic test suite** (180 tests, runs in < 1 second, zero network):
  ```bash
  npm test
  ```
- **Live pure-HTTP smoke test** (queries live `api.lu.ma` and checks RSS < 200 MB):
  ```bash
  npm run test:live
  ```

## Pull Request Checklist

- [ ] `npm test` passes 100% locally with new unit tests covering your change.
- [ ] No new runtime dependencies added unless discussed first in an issue.
- [ ] Stdio MCP output (`bin/luma-mcp.js serve`) never writes non-JSON logs to `stdout` (all diagnostics go to `stderr`).
- [ ] No personal file paths, tokens, or live scraped personal data committed to fixtures.
- [ ] `README.md` (and `README_CN.md` if user-facing behavior changed) updated clearly.
