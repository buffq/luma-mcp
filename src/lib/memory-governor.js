/**
 * V8 heap governor — keeps long pure-HTTP discovery & email-mining runs flat
 * in memory (< 100 MB RSS) without requiring `--expose-gc` at startup.
 *
 * The pipeline allocates in short-lived bursts (listing JSON pages, event
 * details, streaming HTML scans). Requesting a full GC whenever `heapTotal`
 * crosses a fixed soft limit frees dead bursts before V8 lazily expands RSS.
 *
 * The limit stays FIXED so V8's lazy unmapping cannot ratchet the ceiling up.
 */

import v8 from 'node:v8';
import vm from 'node:vm';

const MB = 1024 * 1024;

/** Collect once `heapTotal` passes this (a freshly initialised process sits near 50 MB). */
export const HEAP_SOFT_LIMIT_MB = 64;
/** Minimum spacing between two collections in the normal case. */
export const GC_MIN_INTERVAL_MS = 100;
/** Spacing reached after repeated collections that could not free anything. */
export const GC_MAX_BACKOFF_MS = 4000;

let cachedGc;

/**
 * `gc` from `--expose-gc` when the process has it, otherwise enabled at runtime
 * through V8 flags. Null when neither is possible — the governor then no-ops.
 */
function resolveGc() {
  if (cachedGc !== undefined) return cachedGc;
  try {
    v8.setFlagsFromString('--expose-gc');
    const gc = vm.runInNewContext('gc');
    cachedGc = typeof gc === 'function' ? gc : null;
  } catch {
    cachedGc = null;
  }
  return cachedGc;
}

/**
 * @param {object} [options]
 * @param {number} [options.softLimitMb]
 * @param {number} [options.minIntervalMs]
 * @param {number} [options.maxBackoffMs]
 * @param {() => void} [options.gc]          injectable for tests
 * @param {() => number} [options.now]       injectable clock
 * @param {() => { heapTotal: number, heapUsed: number }} [options.readMemory]
 */
export function createMemoryGovernor({
  softLimitMb = HEAP_SOFT_LIMIT_MB,
  minIntervalMs = GC_MIN_INTERVAL_MS,
  maxBackoffMs = GC_MAX_BACKOFF_MS,
  gc,
  now = Date.now,
  readMemory = () => process.memoryUsage()
} = {}) {
  const stats = { checks: 0, forcedGc: 0 };
  const softLimit = softLimitMb * MB;
  let nextEligibleAt = -Infinity;
  let spacingMs = minIntervalMs;
  let collectGarbage = gc;
  let disabled = false;

  return {
    stats,

    /** True when the heap was over the soft limit and a full GC was requested. */
    collect() {
      stats.checks += 1;
      const at = now();
      if (disabled || at < nextEligibleAt) return false;
      if (readMemory().heapTotal <= softLimit) return false;
      collectGarbage ??= resolveGc();
      if (typeof collectGarbage !== 'function') {
        disabled = true;
        return false;
      }

      try {
        collectGarbage();
        stats.forcedGc += 1;
      } catch {
        // A failed GC request must never take the run down — stop asking.
        disabled = true;
        return false;
      }
      // When live data alone is over the limit, collecting again cannot free
      // anything: back off exponentially instead of burning CPU on full GCs.
      const liveOverLimit = readMemory().heapUsed > softLimit;
      spacingMs = liveOverLimit ? Math.min(spacingMs * 2, maxBackoffMs) : minIntervalMs;
      nextEligibleAt = now() + spacingMs;
      return true;
    }
  };
}
