// Shared live hook for reading and toggling the global automation emergency stop state on a host.
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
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
    try {
      const next = await callRuntimeRpc<AutomationEmergencyStopStatusResponse>(
        target,
        'automation.emergencyStop.get',
        {}
      )
      if (!mountedRef.current || reqSeqRef.current !== seq) {
        return
      }
      setStatus(next)
    } catch (error) {
      if (!mountedRef.current || reqSeqRef.current !== seq) {
        return
      }
      // Fail-closed: if the emergency-stop state cannot be read, show stopped with the reason.
      setStatus(buildUnreadableFallback(error))
    } finally {
      if (mountedRef.current && reqSeqRef.current === seq) {
        setLoading(false)
      }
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

  // Poll quietly while sequential catch-up replay is active so the banner clears when done.
  useEffect(() => {
    if (!enabled || !status?.replayingHeld) {
      return
    }
    const timer = window.setInterval(() => {
      void refresh()
    }, 3_000)
    return () => window.clearInterval(timer)
  }, [enabled, refresh, status?.replayingHeld])

  const stopAll = useCallback(
    async ({ stopRunning, reason }: { stopRunning: boolean; reason?: string }): Promise<boolean> => {
      setSaving(true)
      try {
        const result = await callRuntimeRpc<AutomationEmergencyStopSetResult>(
          target,
          'automation.emergencyStop.set',
          {
            stopped: true,
            stopRunning,
            ...(reason?.trim() ? { reason: reason.trim() } : {})
          }
        )
        if (mountedRef.current) {
          setStatus(result.state)
        }
        broadcastEmergencyStopState(hostId, result.state)
        toast.success(
          t('automations.emergencyStop.stoppedToast', 'All automatic runs are now stopped.')
        )
        return true
      } catch (error) {
        toast.error(
          error instanceof Error
            ? error.message
            : t('automations.emergencyStop.stopFailed', 'Could not stop automatic runs.')
        )
        return false
      } finally {
        if (mountedRef.current) {
          setSaving(false)
        }
      }
    },
    [hostId, t, target]
  )

  const resumeAll = useCallback(
    async ({
      resumeHeldMode,
      reason
    }: {
      resumeHeldMode: EmergencyStopResumeMode
      reason?: string
    }): Promise<boolean> => {
      setSaving(true)
      try {
        const result = await callRuntimeRpc<AutomationEmergencyStopSetResult>(
          target,
          'automation.emergencyStop.set',
          {
            stopped: false,
            resumeHeldMode,
            ...(reason?.trim() ? { reason: reason.trim() } : {})
          }
        )
        if (mountedRef.current) {
          setStatus(result.state)
        }
        broadcastEmergencyStopState(hostId, result.state)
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
      } catch (error) {
        toast.error(
          error instanceof Error
            ? error.message
            : t('automations.emergencyStop.resumeFailed', 'Could not resume automatic runs.')
        )
        return false
      } finally {
        if (mountedRef.current) {
          setSaving(false)
        }
      }
    },
    [hostId, t, target]
  )

  return { status, loading, saving, refresh, stopAll, resumeAll }
}
