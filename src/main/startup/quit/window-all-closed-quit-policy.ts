export function shouldQuitWhenAllWindowsClosed(options: {
  platform: NodeJS.Platform
  isQuitting: boolean
  isServeMode: boolean
  hasOpenedMainWindow: boolean
  /**
   * Defensive guard (W0-04 / Alma PM-186): true ONLY during genuine destroy+recreate main window
   * recovery (never for in-place reloads, so normal user X close on Windows/Linux always quits).
   */
  isRecoveringMainWindow?: boolean
}): boolean {
  if (options.isQuitting) {
    return true
  }
  if (options.isRecoveringMainWindow) {
    return false
  }
  // Hidden helper windows (extension native pages) can close before the first main window exists.
  if (options.isServeMode || !options.hasOpenedMainWindow) {
    return false
  }
  return options.platform !== 'darwin'
}
