// Whether the window is wide enough for a drawer beside the list, and whether the computer has a network.
import { useSyncExternalStore } from 'react'

/** Below this the list beside the drawer would lose its columns: rail, list and drawer need that much. */
const BESIDE_FROM = '(min-width: 1660px)'

const wide = (): MediaQueryList | null =>
  typeof window.matchMedia === 'function' ? window.matchMedia(BESIDE_FROM) : null

export const useIsWideWindow = (): boolean =>
  useSyncExternalStore(
    (listener) => {
      const query = wide()
      query?.addEventListener('change', listener)
      return () => query?.removeEventListener('change', listener)
    },
    () => wide()?.matches === true,
    () => false
  )

export const useIsOffline = (): boolean =>
  useSyncExternalStore(
    (listener) => {
      window.addEventListener('online', listener)
      window.addEventListener('offline', listener)
      return () => {
        window.removeEventListener('online', listener)
        window.removeEventListener('offline', listener)
      }
    },
    () => navigator.onLine === false,
    () => false
  )
