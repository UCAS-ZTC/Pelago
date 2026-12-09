import { useEffect } from 'react'
import { useAppStore } from '@/store/index'

const LOCAL_TARGET = { kind: 'local' } as const
// Defer background CLI update probes past startup and enforce a 24h TTL to prevent cold-boot CLI storms.
const STARTUP_CHECK_DELAY_MS = 60_000
const CLI_UPDATE_CHECK_TTL_MS = 24 * 60 * 60 * 1000
const LAST_CHECK_STORAGE_KEY = 'pelago.agentCliUpdateLastCheckAt.v1'

function isCheckDue(now: number): boolean {
  try {
    const raw = window.localStorage.getItem(LAST_CHECK_STORAGE_KEY)
    const parsed = raw ? Number(raw) : 0
    return !Number.isFinite(parsed) || parsed <= 0 || now - parsed >= CLI_UPDATE_CHECK_TTL_MS
  } catch {
    return true
  }
}

function recordCheckTimestamp(now: number): void {
  try {
    window.localStorage.setItem(LAST_CHECK_STORAGE_KEY, String(now))
  } catch {
    // Ignore storage quota or sandbox denials.
  }
}

/** Checks this computer's CLIs at most once per 24h after startup settles; other hosts are checked on chat start. */
export function useLocalAgentCliUpdateCheck(): void {
  const settingsLoaded = useAppStore((s) => s.settings !== null)
  const enabled = useAppStore((s) => s.settings?.checkAgentCliUpdates !== false)
  const checkAgentCliUpdates = useAppStore((s) => s.checkAgentCliUpdates)
  const clearAgentCliUpdates = useAppStore((s) => s.clearAgentCliUpdates)
  useEffect(() => {
    if (!settingsLoaded) {
      return
    }
    if (!enabled) {
      clearAgentCliUpdates()
      return
    }
    if (!isCheckDue(Date.now())) {
      return
    }
    const timer = window.setTimeout(() => {
      if (!isCheckDue(Date.now())) {
        return
      }
      void checkAgentCliUpdates(LOCAL_TARGET).then(() => {
        // Record TTL only after the check resolves so transient startup failures retry normally.
        recordCheckTimestamp(Date.now())
      })
    }, STARTUP_CHECK_DELAY_MS)
    return () => window.clearTimeout(timer)
  }, [checkAgentCliUpdates, clearAgentCliUpdates, enabled, settingsLoaded])
}
