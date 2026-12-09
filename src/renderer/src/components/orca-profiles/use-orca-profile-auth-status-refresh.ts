import { useEffect } from 'react'
import { useAppStore } from '../../store/index'

/** Refresh cached auth on surface mount so post-launch revocation appears; retain the cached display while fetching. */
export function useOrcaProfileAuthStatusRefresh(enabled = true): void {
  const fetchAuthStatus = useAppStore((state) => state.fetchOrcaProfileAuthStatus)
  useEffect(() => {
    if (!enabled) {
      return
    }
    void fetchAuthStatus()
  }, [enabled, fetchAuthStatus])
}
