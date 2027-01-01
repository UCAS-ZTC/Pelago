// Shared live hook for reading and toggling the global automation emergency stop state on a host.
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { stillRunningWords } from '@/components/pelago-org/pelago-matter-stop-words'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type {
  AutomationEmergencyStopSetResult,
  AutomationEmergencyStopStatusResponse,
  EmergencyStopResumeMode
} from '../../../../../shared/automations/automation-emergency-stop'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'

const EMERGENCY_STOP_SYNC_EVENT = 'pelago:automation-emergency-stop-sync'

type SyncEventDetail = {
  hostId: ExecutionHostId
  state: AutomationEmergencyStopStatusResponse
}

function broadcastEmergencyStopState(
  hostId: ExecutionHostId,
  state: AutomationEmergencyStopStatusResponse
): void {
  window.dispatchEvent(
    new CustomEvent<SyncEventDetail>(EMERGENCY_STOP_SYNC_EVENT, { detail: { hostId, state } })
  )
}

function buildUnreadableFallback(error: unknown): AutomationEmergencyStopStatusResponse {
  const message = error instanceof Error ? error.message : String(error)
  return {
    stopped: true,
    unreadable: true,
    unreadableReason: message,
    stoppedAt: null,
    stoppedByKind: null,
    stoppedByBotId: null,
    stoppedByName: null,
    reason: null,
    resumedAt: null,
    updatedAt: Date.now(),
    heldCount: 0,
    heldEventsCount: 0,
    heldOnceCount: 0,
    heldItems: [],
    replayingHeld: false
  }
}

export type UseAutomationEmergencyStopResult = {
  status: AutomationEmergencyStopStatusResponse | null
  loading: boolean
  saving: boolean
  refresh: () => Promise<void>
  stopAll: (options: { stopRunning: boolean; reason?: string }) => Promise<boolean>
  resumeAll: (options: { resumeHeldMode: EmergencyStopResumeMode; reason?: string }) => Promise<boolean>
}

export function useAutomationEmergencyStop(options?: {
  hostId?: ExecutionHostId
  target?: RuntimeClientTarget
  enabled?: boolean
}): UseAutomationEmergencyStopResult {
  const t = useTranslate()
  const fallback = ownBotHost()
  const hostId = options?.hostId ?? fallback.hostId
  const target = options?.target ?? fallback.target
  const enabled = options?.enabled ?? true

  const [status, setStatus] = useState<AutomationEmergencyStopStatusResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const mountedRef = useRef(true)
  const reqSeqRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const refresh = useCallback(async () => {
    if (!enabled) {
      return
    }
    const seq = ++reqSeqRef.current
    setLoading(true)
    const next = await callRuntimeRpc<AutomationEmergencyStopStatusResponse>(
      target,
      'automation.emergencyStop.get',
      {}
      // Fail-closed: if the emergency-stop state cannot be read, show stopped with the reason.
    ).catch(buildUnreadableFallback)
    if (mountedRef.current && reqSeqRef.current === seq) {
      setStatus(next)
      setLoading(false)
    }
  }, [enabled, target])

  useEffect(() => {
    if (!enabled) {
      return
    }
    void refresh()
  }, [enabled, hostId, refresh])

  useEffect(() => {
    if (!enabled) {
      return
    }
    const stopBots = onBotsChanged(
      () => {
        void refresh()
      },
      hostId,
      { kinds: ['org', 'automations'] }
    )
    const onLocalSync = (event: Event): void => {
      const detail = event instanceof CustomEvent ? (event.detail as SyncEventDetail | undefined) : undefined
      if (detail && detail.hostId === hostId && mountedRef.current) {
        setStatus(detail.state)
      }
    }
    window.addEventListener(EMERGENCY_STOP_SYNC_EVENT, onLocalSync)
    return () => {
      stopBots()
      window.removeEventListener(EMERGENCY_STOP_SYNC_EVENT, onLocalSync)
    }
  }, [enabled, hostId, refresh])

  // Quietly read again: fast while held items are caught up, so the banner clears when done, and slowly while
  // stopped, since items go on arriving.
  const readAgainMs = status?.replayingHeld ? 3_000 : status?.stopped ? 20_000 : null
  useEffect(() => {
    if (!enabled || readAgainMs === null) {
      return
    }
    const timer = window.setInterval(() => {
      void refresh()
    }, readAgainMs)
    return () => window.clearInterval(timer)
  }, [enabled, readAgainMs, refresh])

  const save = useCallback(
    async (
      change: Record<string, unknown>,
      reason: string | undefined
    ): Promise<{ result: AutomationEmergencyStopSetResult } | { error: string | null }> => {
      setSaving(true)
      const trimmed = reason?.trim()
      const saved = await callRuntimeRpc<AutomationEmergencyStopSetResult>(
        target,
        'automation.emergencyStop.set',
        { ...change, ...(trimmed ? { reason: trimmed } : {}) }
      ).then(
        (result) => ({ result }),
        (error: unknown) => ({ error: error instanceof Error ? error.message : null })
      )
      if (mountedRef.current) {
        setSaving(false)
        if ('result' in saved) {
          setStatus(saved.result.state)
        }
      }
      if ('result' in saved) {
        broadcastEmergencyStopState(hostId, saved.result.state)
      }
      return saved
    },
    [hostId, target]
  )

  const stopAll = useCallback(
    async ({ stopRunning, reason }: { stopRunning: boolean; reason?: string }): Promise<boolean> => {
      const saved = await save({ stopped: true, stopRunning }, reason)
      if ('error' in saved) {
        toast.error(
          saved.error ?? t('automations.emergencyStop.stopFailed', 'Could not stop automatic runs.')
        )
        return false
      }
      toast.success(
        t('automations.emergencyStop.stoppedToast', 'All automatic runs are now stopped.')
      )
      const { result } = saved
      const left = result.ok && result.stillRunning ? stillRunningWords({ stillRunning: result.stillRunning }, t) : null
      if (left) {
        toast.warning(left)
      }
      return true
    },
    [save, t]
  )

  const resumeAll = useCallback(
    async ({
      resumeHeldMode,
      reason
    }: {
      resumeHeldMode: EmergencyStopResumeMode
      reason?: string
    }): Promise<boolean> => {
      const saved = await save({ stopped: false, resumeHeldMode }, reason)
      if ('error' in saved) {
        toast.error(
          saved.error ??
            t('automations.emergencyStop.resumeFailed', 'Could not resume automatic runs.')
        )
        return false
      }
      const { result } = saved
      if (!result.ok) {
        toast.error(result.message)
        return false
      }
      const queued = result.resumeSummary?.queuedForSequentialReplay ?? 0
      toast.success(
        queued > 0
          ? t(
              'automations.emergencyStop.resumedCatchUpToast',
              'Automatic runs resumed. Catching up {{count}} held items one by one.',
              {
                count: queued,
                defaultValue_one:
                  'Automatic runs resumed. Catching up {{count}} held item one by one.'
              }
            )
          : t('automations.emergencyStop.resumedToast', 'Automatic runs have resumed.')
      )
      return true
    },
    [save, t]
  )

  return { status, loading, saving, refresh, stopAll, resumeAll }
}
