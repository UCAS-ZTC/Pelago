// Strict least-privilege preload exposure selector for secondary floating windows (Quick Chat & PiP).
import type { PreloadApi } from './api-types'

export const FLOATING_SURFACE_ARG_PREFIX = '--pelago-floating-surface='

export type FloatingSurfacePreloadMode = 'quick-chat' | 'pip'

export function resolveFloatingSurfacePreloadMode(
  argv: readonly string[]
): FloatingSurfacePreloadMode | null {
  for (const arg of argv) {
    if (!arg.startsWith(FLOATING_SURFACE_ARG_PREFIX)) {
      continue
    }
    const mode = arg.slice(FLOATING_SURFACE_ARG_PREFIX.length)
    if (mode === 'quick-chat' || mode === 'pip') {
      return mode
    }
  }
  return null
}

/** Returns ONLY the surface's own minimal IPC bridge so Quick Chat / PiP never expose unrelated window.api channels. */
export function buildFloatingSurfacePreloadApi(
  mode: FloatingSurfacePreloadMode,
  bridges: Pick<PreloadApi, 'quickChat' | 'pip'>
): Partial<PreloadApi> {
  if (mode === 'quick-chat') {
    return { quickChat: bridges.quickChat }
  }
  return { pip: bridges.pip }
}
