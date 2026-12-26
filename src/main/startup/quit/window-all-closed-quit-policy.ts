export function shouldQuitWhenAllWindowsClosed(options: {
  platform: NodeJS.Platform
  isQuitting: boolean
  isServeMode: boolean
  hasOpenedMainWindow: boolean
  /** Defensive guard (W0-04 / Alma PM-186): never quit mid-recovery while recreating or reloading the main window. */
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
