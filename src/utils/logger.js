/**
 * Safe logger adapter guaranteeing `.info`, `.warn`, `.warning`, `.error`, and `.debug`.
 *
 * Node's built-in `console` exposes `.warn` rather than `.warning`, so wrapping
 * any injected or fallback logger here ensures `.warning` routes safely without
 * throwing `TypeError: log.warning is not a function`.
 *
 * @param {object} [rawLog]
 */
export function createSafeLogger(rawLog = console) {
  const target = rawLog && typeof rawLog === 'object' ? rawLog : console;
  const info =
    typeof target.info === 'function'
      ? target.info.bind(target)
      : typeof target.log === 'function'
        ? target.log.bind(target)
        : console.info.bind(console);
  const warning =
    typeof target.warning === 'function'
      ? target.warning.bind(target)
      : typeof target.warn === 'function'
        ? target.warn.bind(target)
        : console.warn.bind(console);
  const warn =
    typeof target.warn === 'function'
      ? target.warn.bind(target)
      : warning;
  const error =
    typeof target.error === 'function'
      ? target.error.bind(target)
      : console.error.bind(console);
  const debug =
    typeof target.debug === 'function'
      ? target.debug.bind(target)
      : info;

  return {
    info,
    warn,
    warning,
    error,
    debug
  };
}

/** Silent logger for clean programmatic SDK / CLI / MCP execution. */
export const silentLogger = Object.freeze({
  info() {},
  warn() {},
  warning() {},
  error() {},
  debug() {}
});
