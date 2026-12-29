// The briefing and memory review settings the Automations page shows beside the scheduled tasks.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchPelagoDesktopBriefingStatus } from '@/components/pelago-org/pelago-org-client'
import { fetchCombatMemoryStatus } from '@/components/settings/bots/ztc-shared/ztc-shared-bot-client'
import {
  readBriefingChannels,
  type BriefingChannel
} from '@/components/ztc-dashboard/pelago-briefing-channels'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import type {
  PelagoCombatMemoryStatusResponse,
  PelagoDesktopBriefingStatusResponse
} from '../../../../../shared/ztc-bots/pelago-operating-digest-schedule'

export type AutomaticSettings = {
  /** Each is null until read, and when this window may not read it. */
  briefing: PelagoDesktopBriefingStatusResponse | null
  channels: readonly BriefingChannel[]
  memoryReview: PelagoCombatMemoryStatusResponse | null
}

const NOTHING_READ: AutomaticSettings = { briefing: null, channels: [], memoryReview: null }

export function useAutomaticSettings(): AutomaticSettings & { refresh: () => Promise<void> } {
  const [settings, setSettings] = useState<AutomaticSettings>(NOTHING_READ)
  const latest = useRef(0)
  const refresh = useCallback(async () => {
    const read = (latest.current += 1)
    const { target } = ownBotHost()
    const [briefing, channels, memoryReview] = await Promise.all([
      fetchPelagoDesktopBriefingStatus(target).catch(() => null),
      readBriefingChannels(target),
      fetchCombatMemoryStatus(target).catch(() => null)
    ])
    if (read === latest.current) {
      setSettings({ briefing, channels: channels ?? [], memoryReview })
    }
  }, [])
  useEffect(() => {
    void refresh()
    const again = (): void => void refresh()
    window.addEventListener('focus', again)
    const stop = onBotsChanged(again, ownBotHost().hostId, { kinds: ['settings', 'imBridge'] })
    return () => {
      latest.current += 1
      window.removeEventListener('focus', again)
      stop()
    }
  }, [refresh])
  return useMemo(() => ({ ...settings, refresh }), [settings, refresh])
}
