// Live per-channel IM Bridge diagnostic runner with automatic checks on save & first connect.
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { formatPelagoUiError } from '@/lib/pelago-user-error'
import { runWithFinally } from '@/lib/run-with-finally'
import type {
  ImBridgeChannelId,
  ImBridgeSnapshot,
  ImChannelDiagnosticReport
} from '../../../../shared/im-bridge/im-bridge-schemas'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { diagnoseImBridgeChannel } from './pelago-im-bridge-client'

type BusyChannelMap = Record<ImBridgeChannelId, boolean>
type DiagnosticReportMap = Record<ImBridgeChannelId, ImChannelDiagnosticReport | null>

export function useImBridgePanelDiagnostics({
  target,
  offline,
  snapshot
}: {
  target: RuntimeClientTarget
  offline: boolean
  snapshot: ImBridgeSnapshot | null
}): {
  diagnosticReports: DiagnosticReportMap
  diagnosingChannels: BusyChannelMap
  handleDiagnose: (channel: ImBridgeChannelId, opts?: { silent?: boolean }) => void
  clearDiagnosticReport: (channel: ImBridgeChannelId) => void
} {
  const t = useTranslate()
  const [diagnosticReports, setDiagnosticReports] = useState<DiagnosticReportMap>({
    feishu: null,
    telegram: null
  })
  const [diagnosingChannels, setDiagnosingChannels] = useState<BusyChannelMap>({
    feishu: false,
    telegram: false
  })
  const mountedRef = useRef(true)
  const seqRef = useRef<Record<ImBridgeChannelId, number>>({ feishu: 0, telegram: 0 })
  const activeRunRef = useRef<Record<ImBridgeChannelId, number>>({ feishu: 0, telegram: 0 })
  const busyRef = useRef<BusyChannelMap>({ feishu: false, telegram: false })
  const autoDiagnosedConnectAtRef = useRef<Record<ImBridgeChannelId, number | null>>({
    feishu: null,
    telegram: null
  })

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const clearDiagnosticReport = useCallback((channel: ImBridgeChannelId) => {
    seqRef.current[channel] += 1
    setDiagnosticReports((prev) => ({ ...prev, [channel]: null }))
  }, [])

  const handleDiagnose = useCallback(
    (channel: ImBridgeChannelId, opts?: { silent?: boolean }) => {
      if (offline || busyRef.current[channel]) {
        return
      }
      const seq = ++seqRef.current[channel]
      const runId = ++activeRunRef.current[channel]
      busyRef.current = { ...busyRef.current, [channel]: true }
      setDiagnosingChannels((prev) => ({ ...prev, [channel]: true }))
      void runWithFinally(
        async () => {
          try {
            const report = await diagnoseImBridgeChannel(channel, target)
            if (!mountedRef.current || seqRef.current[channel] !== seq) {
              return
            }
            setDiagnosticReports((prev) => ({ ...prev, [channel]: report }))
            if (!opts?.silent) {
              if (report.ok) {
                toast.success(t('pelago.imBridge.diagnostics.toastPassed', 'Diagnostics passed'))
              } else {
                toast.warning(formatPelagoUiError(report.summary, t))
              }
            } else if (!report.ok) {
              toast.warning(formatPelagoUiError(report.summary, t))
            }
          } catch (err: unknown) {
            if (!opts?.silent && mountedRef.current && seqRef.current[channel] === seq) {
              toast.error(formatPelagoUiError(err, t))
            }
          }
        },
        () => {
          if (activeRunRef.current[channel] === runId) {
            busyRef.current = { ...busyRef.current, [channel]: false }
            if (mountedRef.current) {
              setDiagnosingChannels((prev) => ({ ...prev, [channel]: false }))
            }
          }
        }
      )
    },
    [offline, t, target]
  )

  // Automatically run silent diagnostics whenever a configured channel connects for the first time.
  const feishuConnectedAt =
    snapshot?.statuses.feishu.state === 'connected' ? (snapshot.statuses.feishu.connectedAt ?? null) : null
  const telegramConnectedAt =
    snapshot?.statuses.telegram.state === 'connected' ? (snapshot.statuses.telegram.connectedAt ?? null) : null

  useEffect(() => {
    if (offline) {
      return
    }
    const pending: { channel: ImBridgeChannelId; connectedAt: number }[] = []
    if (feishuConnectedAt && autoDiagnosedConnectAtRef.current.feishu !== feishuConnectedAt) {
      pending.push({ channel: 'feishu', connectedAt: feishuConnectedAt })
    }
    if (telegramConnectedAt && autoDiagnosedConnectAtRef.current.telegram !== telegramConnectedAt) {
      pending.push({ channel: 'telegram', connectedAt: telegramConnectedAt })
    }
    if (pending.length === 0) {
      return
    }
    const timer = setTimeout(() => {
      for (const item of pending) {
        if (
          autoDiagnosedConnectAtRef.current[item.channel] === item.connectedAt ||
          busyRef.current[item.channel]
        ) {
          continue
        }
        autoDiagnosedConnectAtRef.current[item.channel] = item.connectedAt
        handleDiagnose(item.channel, { silent: true })
      }
    }, 0)
    return () => {
      clearTimeout(timer)
    }
  }, [feishuConnectedAt, handleDiagnose, offline, telegramConnectedAt])

  return { diagnosticReports, diagnosingChannels, handleDiagnose, clearDiagnosticReport }
}
