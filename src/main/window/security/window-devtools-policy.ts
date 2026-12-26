// Packaged DevTools gate for desktop BrowserWindows (W0-04).

/**
 * Enables Chromium DevTools automatically in unpackaged dev builds, while keeping packaged production
 * builds locked down unless explicitly opted in via `PELAGO_ALLOW_DEVTOOLS=1` (or `PELAGO_DEVTOOLS=1`).
 */
export function isWindowDevToolsEnabled(options: {
  isPackaged: boolean
  env?: NodeJS.ProcessEnv
}): boolean {
  if (!options.isPackaged) {
    return true
  }
  const env = options.env ?? process.env
  return env.PELAGO_ALLOW_DEVTOOLS === '1' || env.PELAGO_DEVTOOLS === '1'
}
