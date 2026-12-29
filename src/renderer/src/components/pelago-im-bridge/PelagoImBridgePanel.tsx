// Main IM Channels panel hosted inside Automations -> Integrations -> IM Channels.
import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, Info, WifiOff } from 'lucide-react'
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
  ImBridgeSnapshot
} from '../../../../shared/im-bridge/im-bridge-schemas'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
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
import { PelagoImExtendedChannelsSection } from './PelagoImExtendedChannelsSection'
import { PelagoImFeishuCard } from './PelagoImFeishuCard'
import { approveImBlockedSender, dismissImBlockedSender } from './pelago-im-bridge-extended-client'
import type { BlockedSenderEntry } from '../../../../shared/im-bridge/im-bridge-extended-schemas'
import { PelagoImTelegramCard } from './PelagoImTelegramCard'
import { PelagoImVoiceSettingsCard } from './PelagoImVoiceSettingsCard'
import { useImBridgeDigestMode } from './use-im-bridge-digest-mode'
import { useImBridgePanelDiagnostics } from './use-im-bridge-panel-diagnostics'

type PairingCodeMap = Record<ImBridgeChannelId, ImBridgeActivePairingInfo | null>
type BusyChannelMap = Record<ImBridgeChannelId, boolean>

type ImChannelCardDescriptor = {
  id: ImBridgeChannelId
  render: (args: {
    key: string; snapshot: ImBridgeSnapshot; bots: ReturnType<typeof useHostBots>
    activePairing: ImBridgeActivePairingInfo | null; busy: boolean; offline: boolean
    digestMode: ReturnType<typeof useImBridgeDigestMode>['digestMode']
    onDigestModeChange: ReturnType<typeof useImBridgeDigestMode>['handleDigestModeChange']
    onUpdateFeishu: (patch: UpdateFeishuImInput) => Promise<boolean>
    onUpdateTelegram: (patch: UpdateTelegramImInput) => Promise<boolean>
    onStartPairing: () => void; onRevokePairing: () => void; onTestSend: () => void
    onSendBriefingNow: () => void; onReconnect: () => void
    diagnosticReport: ReturnType<typeof useImBridgePanelDiagnostics>['diagnosticReports'][ImBridgeChannelId]
    diagnosing: boolean; onDiagnose: () => void
    onApproveBlocked?: (entry: BlockedSenderEntry) => void; onDismissBlocked?: (entry: BlockedSenderEntry) => void
  }) => React.JSX.Element
}

const IM_CHANNEL_DESCRIPTORS: readonly ImChannelCardDescriptor[] = [
  { id: 'feishu', render: ({ key, onUpdateFeishu, onUpdateTelegram: _u, ...rest }) => <PelagoImFeishuCard key={key} {...rest} onUpdate={onUpdateFeishu} /> },
  { id: 'telegram', render: ({ key, onUpdateTelegram, onUpdateFeishu: _u, onApproveBlocked: _a, onDismissBlocked: _d, ...rest }) => <PelagoImTelegramCard key={key} {...rest} onUpdate={onUpdateTelegram} /> }
]

function isLocalDesktopOnlyError(err: unknown): boolean {
  const text = err instanceof Error ? err.message : typeof err === 'string' ? err : ''
  return /local_desktop_only/i.test(text)
}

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
  const [localDesktopOnly, setLocalDesktopOnly] = useState(false)
  const [pairingCodes, setPairingCodes] = useState<PairingCodeMap>({ feishu: null, telegram: null })
  const [savingVoice, setSavingVoice] = useState(false)
  const { digestMode, savingDigestMode, refreshDigestMode, handleDigestModeChange } =
    useImBridgeDigestMode(target, offline)
  const { diagnosticReports, diagnosingChannels, handleDiagnose, clearDiagnosticReport } =
    useImBridgePanelDiagnostics({ target, offline, snapshot })

  const mountedRef = useRef(true)
  const loadSeqRef = useRef(0)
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
              setLocalDesktopOnly(false)
            }
          } catch (err: unknown) {
            if (!mountedRef.current || seq !== loadSeqRef.current) {
              return
            }
            if (!silent) {
              if (isLocalDesktopOnlyError(err)) {
                setLocalDesktopOnly(true)
                setError(null)
              } else {
                setLocalDesktopOnly(false)
                setError(formatPelagoUiError(err, t))
              }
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
    clearDiagnosticReport(channel)
    const chStatus = next.statuses[channel]
    if (chStatus.state === 'error' && chStatus.lastError) {
      toast.error(formatPelagoUiError(chStatus.lastError, t))
    } else if (!chStatus.configured) {
      toast.warning(t('pelago.imBridge.toast.savedMissingCredentials', 'Settings saved, but credentials are still missing — add credentials to enable this channel.'))
    } else {
      toast.success(t('pelago.imBridge.toast.saved', 'IM channel settings saved'))
      // Auto-run non-intrusive live protocol & scope diagnostics right after saving configured credentials.
      handleDiagnose(channel, { silent: true })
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
      clearDiagnosticReport(channel)
      setPairingCodes((prev) => ({ ...reconcilePairingCodes(prev, res.snapshot), [channel]: res.pairing }))
    })
  }

  const handleRevokePairing = (channel: ImBridgeChannelId) => {
    void runChannelAction(channel, async () => {
      const next = await revokeImPairing(channel, target)
      loadSeqRef.current += 1
      if (!mountedRef.current) { return }
      applySnapshot(next)
      clearDiagnosticReport(channel)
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
      if (mountedRef.current) { toast.success(t('pelago.imBridge.toast.briefingSent', 'Briefing sent to your direct chat')) }
    })
  }

  const handleReconnect = (channel: ImBridgeChannelId) => {
    void runChannelAction(channel, async () => {
      const next = await reconnectImBridge(channel, target)
      loadSeqRef.current += 1
      if (mountedRef.current) { applySnapshot(next) }
    })
  }

  const handleApproveBlocked = (entry: BlockedSenderEntry) => {
    const ch: ImBridgeChannelId = entry.channel === 'telegram' ? 'telegram' : 'feishu'
    void runChannelAction(ch, async () => {
      const next = await approveImBlockedSender({ channel: ch, kind: entry.kind, id: entry.id }, target)
      loadSeqRef.current += 1
      if (mountedRef.current) { applySnapshot(next); toast.success(t('pelago.imBridge.blocked.approvedToast', 'Sender approved')) }
    })
  }
  const handleDismissBlocked = (entry: BlockedSenderEntry) => {
    const ch: ImBridgeChannelId = entry.channel === 'telegram' ? 'telegram' : 'feishu'
    void runChannelAction(ch, async () => {
      const next = await dismissImBlockedSender({ channel: ch, kind: entry.kind, id: entry.id }, target)
      loadSeqRef.current += 1
      if (mountedRef.current) { applySnapshot(next) }
    })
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
            {t('pelago.imBridge.hostOffline', 'This host is currently offline. Reconnect the host to manage IM channel settings.')}
          </span>
        </div>
      ) : null}
      {localDesktopOnly ? (
        <div role="status" data-pelago-local-desktop-only-banner="" className="flex items-start gap-2 rounded-lg border border-border bg-muted/35 px-3 py-2.5 text-xs text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 max-w-[68ch] leading-relaxed break-words">
            {t('pelago.remote.localDesktopOnlyNotice', 'This host is a full desktop instance. For security, manage its credentials, IM channels, A2A server, and Model Routing Center directly on that host desktop.')}
          </span>
        </div>
      ) : error ? (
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
            {IM_CHANNEL_DESCRIPTORS.map((descriptor) =>
              descriptor.render({
                key: `${descriptor.id}-${hostId}`,
                snapshot,
                bots,
                activePairing: pairingCodes[descriptor.id],
                busy: busyChannels[descriptor.id] || savingDigestMode,
                offline,
                digestMode,
                onDigestModeChange: handleDigestModeChange,
                onUpdateFeishu: handleUpdateFeishu,
                onUpdateTelegram: handleUpdateTelegram,
                onStartPairing: () => handleStartPairing(descriptor.id),
                onRevokePairing: () => handleRevokePairing(descriptor.id),
                onTestSend: () => handleTestSend(descriptor.id),
                onSendBriefingNow: () => handleSendBriefingNow(descriptor.id),
                onReconnect: () => handleReconnect(descriptor.id),
                diagnosticReport: diagnosticReports[descriptor.id],
                diagnosing: diagnosingChannels[descriptor.id],
                onDiagnose: () => handleDiagnose(descriptor.id),
                onApproveBlocked: handleApproveBlocked,
                onDismissBlocked: handleDismissBlocked
              })
            )}
          </div>
          <PelagoImExtendedChannelsSection
            snapshot={snapshot}
            target={target}
            offline={offline}
            onSnapshotUpdated={(next) => {
              loadSeqRef.current += 1
              applySnapshot(next)
            }}
          />
        </>
      ) : null}
    </div>
  )
}
