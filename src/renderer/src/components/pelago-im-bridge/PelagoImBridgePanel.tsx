// Main IM Channels panel hosted inside Automations -> Integrations -> IM Channels.
import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, WifiOff } from 'lucide-react'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { useHostBots } from '@/lib/bot-catalog'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
import { formatPelagoUiError } from '@/lib/pelago-user-error'
import { runWithFinally } from '@/lib/run-with-finally'
import { toast } from 'sonner'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type {
  ImBridgeActivePairingInfo,
  ImBridgeChannelId,
  ImBridgeSnapshot,
  ImChannelDiagnosticReport
} from '../../../../shared/im-bridge/im-bridge-schemas'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  diagnoseImBridgeChannel,
  fetchImBridgeSnapshot,
  reconnectImBridge,
  revokeImPairing,
  sendImBriefingNow,
  sendImTestMessage,
  startImPairing,
  updateFeishuImChannel,
  updateImBridgeVoice,
  updateTelegramImChannel,
  type UpdateFeishuImInput,
  type UpdateImVoiceInput,
  type UpdateTelegramImInput
} from './pelago-im-bridge-client'
import { PelagoImBridgeOverviewCard } from './PelagoImBridgeOverviewCard'
import { PelagoImFeishuCard } from './PelagoImFeishuCard'
import { PelagoImTelegramCard } from './PelagoImTelegramCard'
import { PelagoImVoiceSettingsCard } from './PelagoImVoiceSettingsCard'
import { useImBridgeDigestMode } from './use-im-bridge-digest-mode'

type PairingCodeMap = Record<ImBridgeChannelId, ImBridgeActivePairingInfo | null>
type BusyChannelMap = Record<ImBridgeChannelId, boolean>
type DiagnosticReportMap = Record<ImBridgeChannelId, ImChannelDiagnosticReport | null>

function reconcilePairingCodes(prev: PairingCodeMap, next: ImBridgeSnapshot): PairingCodeMap {
  const keep = (ch: ImBridgeChannelId): ImBridgeActivePairingInfo | null => {
    const existing = prev[ch]
    const st = next.statuses[ch]
    return existing &&
      st.enabled &&
      st.configured &&
      st.pairedOwner === null &&
      st.activePairing?.expiresAt === existing.expiresAt
      ? existing
      : null
  }
  return { feishu: keep('feishu'), telegram: keep('telegram') }
}

export function PelagoImBridgePanel(props: {
  hostId: ExecutionHostId
  target: RuntimeClientTarget
  offline?: boolean
}): React.JSX.Element {
  return <PelagoImBridgePanelContent key={props.hostId} {...props} />
}

function PelagoImBridgePanelContent({
  hostId,
  target,
  offline = false
}: {
  hostId: ExecutionHostId
  target: RuntimeClientTarget
  offline?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const bots = useHostBots(hostId)
  const [snapshot, setSnapshot] = useState<ImBridgeSnapshot | null>(null)
  const [loading, setLoading] = useState(!offline)
  const [busyChannels, setBusyChannels] = useState<BusyChannelMap>({ feishu: false, telegram: false })
  const [error, setError] = useState<string | null>(null)
  const [pairingCodes, setPairingCodes] = useState<PairingCodeMap>({ feishu: null, telegram: null })
  const [diagnosticReports, setDiagnosticReports] = useState<DiagnosticReportMap>({
    feishu: null,
    telegram: null
  })
  const [diagnosingChannels, setDiagnosingChannels] = useState<BusyChannelMap>({
    feishu: false,
    telegram: false
  })
  const [savingVoice, setSavingVoice] = useState(false)
  const { digestMode, savingDigestMode, refreshDigestMode, handleDigestModeChange } =
    useImBridgeDigestMode(target, offline)

  const mountedRef = useRef(true)
  const loadSeqRef = useRef(0)
  const diagnoseSeqRef = useRef<Record<ImBridgeChannelId, number>>({ feishu: 0, telegram: 0 })
  const busyRef = useRef<BusyChannelMap>({ feishu: false, telegram: false })

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const applySnapshot = useCallback((next: ImBridgeSnapshot) => {
    setSnapshot(next)
    setPairingCodes((prev) => reconcilePairingCodes(prev, next))
  }, [])

  const loadSnapshot = useCallback(
    async (silent = false) => {
      if (offline) {
        if (!silent) {
          setLoading(false)
        }
        return
      }
      const seq = ++loadSeqRef.current
      if (!silent) {
        setLoading(true)
      }
      await runWithFinally(
        async () => {
          try {
            const [next] = await Promise.all([fetchImBridgeSnapshot(target), refreshDigestMode()])
            if (!mountedRef.current || seq !== loadSeqRef.current) {
              return
            }
            applySnapshot(next)
            if (!silent) {
              setError(null)
            }
          } catch (err: unknown) {
            if (!mountedRef.current || seq !== loadSeqRef.current) {
              return
            }
            if (!silent) {
              setError(formatPelagoUiError(err, t))
            }
          }
        },
        () => {
          if (!silent && mountedRef.current && seq === loadSeqRef.current) {
            setLoading(false)
          }
        }
      )
    },
    [applySnapshot, offline, refreshDigestMode, t, target]
  )

  useEffect(() => {
    if (!offline) {
      void loadSnapshot(false)
    }
  }, [loadSnapshot, offline])

  useEffect(() => {
    if (offline) {
      return undefined
    }
    return onBotsChanged(() => void loadSnapshot(true), hostId, {
      kinds: ['imBridge', 'settings']
    })
  }, [hostId, loadSnapshot, offline])

  const runChannelAction = async (
    channel: ImBridgeChannelId,
    task: () => Promise<void>
  ): Promise<boolean> => {
    if (offline || busyRef.current[channel]) {
      return false
    }
    busyRef.current = { ...busyRef.current, [channel]: true }
    setBusyChannels((prev) => ({ ...prev, [channel]: true }))
    setError(null)
    let ok = false
    await runWithFinally(
      async () => {
        try {
          await task()
          ok = true
        } catch (err: unknown) {
          if (!mountedRef.current) { return }
          const msg = formatPelagoUiError(err, t)
          setError(msg)
          toast.error(msg)
        }
      },
      () => {
        busyRef.current = { ...busyRef.current, [channel]: false }
        if (mountedRef.current) { setBusyChannels((prev) => ({ ...prev, [channel]: false })) }
      }
    )
    return ok
  }

  const commitChannelUpdate = (channel: ImBridgeChannelId, next: ImBridgeSnapshot) => {
    loadSeqRef.current += 1
    if (!mountedRef.current) { return }
    applySnapshot(next)
    setDiagnosticReports((prev) => ({ ...prev, [channel]: null }))
    const chStatus = next.statuses[channel]
    if (chStatus.state === 'error' && chStatus.lastError) {
      toast.error(formatPelagoUiError(chStatus.lastError, t))
    } else if (!chStatus.configured) {
      toast.warning(t('pelago.imBridge.toast.savedMissingCredentials', 'Settings saved, but credentials are still missing — add credentials to enable this channel.'))
    } else {
      toast.success(t('pelago.imBridge.toast.saved', 'IM channel settings saved'))
    }
  }

  const handleUpdateFeishu = (patch: UpdateFeishuImInput) =>
    runChannelAction('feishu', async () => {
      commitChannelUpdate('feishu', await updateFeishuImChannel(patch, target))
    })

  const handleUpdateTelegram = (patch: UpdateTelegramImInput) =>
    runChannelAction('telegram', async () => {
      commitChannelUpdate('telegram', await updateTelegramImChannel(patch, target))
    })

  const handleStartPairing = (channel: ImBridgeChannelId) => {
    void runChannelAction(channel, async () => {
      const res = await startImPairing(channel, target)
      loadSeqRef.current += 1
      if (!mountedRef.current) { return }
      setSnapshot(res.snapshot)
      setDiagnosticReports((prev) => ({ ...prev, [channel]: null }))
      setPairingCodes((prev) => ({ ...reconcilePairingCodes(prev, res.snapshot), [channel]: res.pairing }))
    })
  }

  const handleRevokePairing = (channel: ImBridgeChannelId) => {
    void runChannelAction(channel, async () => {
      const next = await revokeImPairing(channel, target)
      loadSeqRef.current += 1
      if (!mountedRef.current) { return }
      applySnapshot(next)
      setDiagnosticReports((prev) => ({ ...prev, [channel]: null }))
      setPairingCodes((prev) => ({ ...prev, [channel]: null }))
      toast.success(t('pelago.imBridge.toast.unpaired', 'Owner DM unpaired'))
    })
  }

  const handleTestSend = (channel: ImBridgeChannelId) => {
    void runChannelAction(channel, async () => {
      await sendImTestMessage(channel, undefined, target)
      if (mountedRef.current) { toast.success(t('pelago.imBridge.toast.testSent', 'Test message delivered to your DM')) }
    })
  }

  const handleSendBriefingNow = (channel: ImBridgeChannelId) => {
    void runChannelAction(channel, async () => {
      await sendImBriefingNow(channel, target)
      if (mountedRef.current) { toast.success(t('pelago.imBridge.toast.briefingSent', 'Operating briefing delivered to your DM')) }
    })
  }

  const handleReconnect = (channel: ImBridgeChannelId) => {
    void runChannelAction(channel, async () => {
      const next = await reconnectImBridge(channel, target)
      loadSeqRef.current += 1
      if (mountedRef.current) { applySnapshot(next) }
    })
  }

  const handleDiagnose = (channel: ImBridgeChannelId) => {
    if (offline || diagnosingChannels[channel]) { return }
    const seq = ++diagnoseSeqRef.current[channel]
    setDiagnosingChannels((prev) => ({ ...prev, [channel]: true }))
    void runWithFinally(
      async () => {
        try {
          const report = await diagnoseImBridgeChannel(channel, target)
          if (!mountedRef.current || diagnoseSeqRef.current[channel] !== seq) { return }
          setDiagnosticReports((prev) => ({ ...prev, [channel]: report }))
          if (report.ok) {
            toast.success(t('pelago.imBridge.diagnostics.toastPassed', 'Diagnostics passed'))
          } else {
            toast.warning(formatPelagoUiError(report.summary, t))
          }
        } catch (err: unknown) {
          if (mountedRef.current && diagnoseSeqRef.current[channel] === seq) {
            toast.error(formatPelagoUiError(err, t))
          }
        }
      },
      () => {
        if (mountedRef.current && diagnoseSeqRef.current[channel] === seq) {
          setDiagnosingChannels((prev) => ({ ...prev, [channel]: false }))
        }
      }
    )
  }

  const handleUpdateVoice = (patch: UpdateImVoiceInput) => {
    if (offline || savingVoice) { return }
    setSavingVoice(true)
    void runWithFinally(
      async () => {
        try {
          const next = await updateImBridgeVoice(patch, target)
          loadSeqRef.current += 1
          if (mountedRef.current) {
            applySnapshot(next)
            toast.success(t('pelago.imBridge.toast.voiceSaved', 'Voice command settings saved'))
          }
        } catch (err: unknown) {
          if (mountedRef.current) { toast.error(formatPelagoUiError(err, t)) }
        }
      },
      () => { if (mountedRef.current) { setSavingVoice(false) } }
    )
  }

  if (loading && !snapshot && !offline) {
    return (
      <div className="flex items-center gap-2 py-8 text-xs text-muted-foreground">
        <LoadingSpinner className="size-4" />
        <span>{t('pelago.imBridge.loading', 'Loading IM channel configuration…')}</span>
      </div>
    )
  }

  return (
    <div data-pelago-im-bridge-panel="" className="@container flex min-w-0 flex-col gap-4">
      <PelagoImBridgeOverviewCard
        snapshot={snapshot}
        loading={loading}
        offline={offline}
        onRefresh={() => void loadSnapshot(false)}
      />

      {offline ? (
        <div className="flex items-start gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
          <WifiOff className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 max-w-[68ch] leading-relaxed break-words">
            {t(
              'pelago.imBridge.hostOffline',
              'This host is currently offline. Reconnect the host to manage IM channel settings.'
            )}
          </span>
        </div>
      ) : null}

      {error ? (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-card px-3 py-2 text-xs text-destructive">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">{error}</span>
        </div>
      ) : null}

      {snapshot ? (
        <>
          {snapshot.voiceReadiness !== undefined ? (
            <PelagoImVoiceSettingsCard
              snapshot={snapshot}
              busy={savingVoice}
              offline={offline}
              onUpdateVoice={handleUpdateVoice}
            />
          ) : null}
          <div className="grid grid-cols-1 gap-4 @[58rem]:grid-cols-2">
            <PelagoImFeishuCard
              key={`feishu-${hostId}`}
              snapshot={snapshot}
              bots={bots}
              activePairing={pairingCodes.feishu}
              busy={busyChannels.feishu || savingDigestMode}
              offline={offline}
              digestMode={digestMode}
              onDigestModeChange={handleDigestModeChange}
              onUpdate={handleUpdateFeishu}
              onStartPairing={() => handleStartPairing('feishu')}
              onRevokePairing={() => handleRevokePairing('feishu')}
              onTestSend={() => handleTestSend('feishu')}
              onSendBriefingNow={() => handleSendBriefingNow('feishu')}
              onReconnect={() => handleReconnect('feishu')}
              diagnosticReport={diagnosticReports.feishu}
              diagnosing={diagnosingChannels.feishu}
              onDiagnose={() => handleDiagnose('feishu')}
            />
            <PelagoImTelegramCard
              key={`telegram-${hostId}`}
              snapshot={snapshot}
              bots={bots}
              activePairing={pairingCodes.telegram}
              busy={busyChannels.telegram || savingDigestMode}
              offline={offline}
              digestMode={digestMode}
              onDigestModeChange={handleDigestModeChange}
              onUpdate={handleUpdateTelegram}
              onStartPairing={() => handleStartPairing('telegram')}
              onRevokePairing={() => handleRevokePairing('telegram')}
              onTestSend={() => handleTestSend('telegram')}
              onSendBriefingNow={() => handleSendBriefingNow('telegram')}
              onReconnect={() => handleReconnect('telegram')}
              diagnosticReport={diagnosticReports.telegram}
              diagnosing={diagnosingChannels.telegram}
              onDiagnose={() => handleDiagnose('telegram')}
            />
          </div>
        </>
      ) : null}
    </div>
  )
}
