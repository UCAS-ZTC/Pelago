// Main IM Channels panel hosted inside Automations -> Integrations -> IM Channels.
import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertTriangle, RefreshCw, ShieldCheck, Terminal, WifiOff } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import { useHostBots } from '@/lib/bot-catalog'
import { onBotsChanged } from '@/lib/bots-changed-window-event'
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
  updateTelegramImChannel,
  type UpdateFeishuImInput,
  type UpdateTelegramImInput
} from './pelago-im-bridge-client'
import { PelagoImFeishuCard } from './PelagoImFeishuCard'
import { PelagoImTelegramCard } from './PelagoImTelegramCard'
import { useImBridgeDigestMode } from './use-im-bridge-digest-mode'

const SLASH_COMMAND_PILLS = [
  '/status', '/briefing', '/approvals', '/pipeline', '/to <bot>', '/stop', '/model', '/help'
] as const

type PairingCodeMap = Record<ImBridgeChannelId, ImBridgeActivePairingInfo | null>
type BusyChannelMap = Record<ImBridgeChannelId, boolean>

function reconcilePairingCodes(prev: PairingCodeMap, next: ImBridgeSnapshot): PairingCodeMap {
  const reconcileOne = (channel: ImBridgeChannelId): ImBridgeActivePairingInfo | null => {
    const existing = prev[channel]
    if (!existing) {
      return null
    }
    const status = next.statuses[channel]
    if (
      !status.enabled ||
      !status.configured ||
      status.pairedOwner !== null ||
      !status.activePairing ||
      status.activePairing.expiresAt !== existing.expiresAt
    ) {
      return null
    }
    return existing
  }
  return {
    feishu: reconcileOne('feishu'),
    telegram: reconcileOne('telegram')
  }
}

export function PelagoImBridgePanel({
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
  const { digestMode, savingDigestMode, refreshDigestMode, handleDigestModeChange } =
    useImBridgeDigestMode(target, offline)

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
            }
          } catch (err: unknown) {
            if (!mountedRef.current || seq !== loadSeqRef.current) {
              return
            }
            if (!silent) {
              setError(err instanceof Error ? err.message : String(err))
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
    [applySnapshot, offline, refreshDigestMode, target]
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
          if (!mountedRef.current) {
            return
          }
          const msg = err instanceof Error ? err.message : String(err)
          setError(msg)
          toast.error(msg)
        }
      },
      () => {
        busyRef.current = { ...busyRef.current, [channel]: false }
        if (mountedRef.current) {
          setBusyChannels((prev) => ({ ...prev, [channel]: false }))
        }
      }
    )
    return ok
  }

  const commitChannelUpdate = (channel: ImBridgeChannelId, next: ImBridgeSnapshot) => {
    loadSeqRef.current += 1
    if (!mountedRef.current) {
      return
    }
    applySnapshot(next)
    const chStatus = next.statuses[channel]
    if (chStatus.state === 'error' && chStatus.lastError) {
      toast.error(chStatus.lastError)
    } else if (!chStatus.configured) {
      toast.warning(
        t(
          'pelago.imBridge.toast.savedMissingCredentials',
          'Settings saved, but credentials are still missing — add credentials to enable this channel.'
        )
      )
    } else {
      toast.success(t('pelago.imBridge.toast.saved', 'IM channel settings saved'))
    }
  }

  const handleUpdateFeishu = (patch: UpdateFeishuImInput) =>
    runChannelAction('feishu', async () => {
      const next = await updateFeishuImChannel(patch, target)
      commitChannelUpdate('feishu', next)
    })

  const handleUpdateTelegram = (patch: UpdateTelegramImInput) =>
    runChannelAction('telegram', async () => {
      const next = await updateTelegramImChannel(patch, target)
      commitChannelUpdate('telegram', next)
    })

  const handleStartPairing = (channel: ImBridgeChannelId) => {
    void runChannelAction(channel, async () => {
      const res = await startImPairing(channel, target)
      loadSeqRef.current += 1
      if (!mountedRef.current) {
        return
      }
      setSnapshot(res.snapshot)
      setPairingCodes((prev) => ({
        ...reconcilePairingCodes(prev, res.snapshot),
        [channel]: res.pairing
      }))
    })
  }

  const handleRevokePairing = (channel: ImBridgeChannelId) => {
    void runChannelAction(channel, async () => {
      const next = await revokeImPairing(channel, target)
      loadSeqRef.current += 1
      if (!mountedRef.current) {
        return
      }
      applySnapshot(next)
      setPairingCodes((prev) => ({ ...prev, [channel]: null }))
      toast.success(t('pelago.imBridge.toast.unpaired', 'Owner DM unpaired'))
    })
  }

  const handleTestSend = (channel: ImBridgeChannelId) => {
    void runChannelAction(channel, async () => {
      await sendImTestMessage(channel, undefined, target)
      if (mountedRef.current) {
        toast.success(t('pelago.imBridge.toast.testSent', 'Test message delivered to your DM'))
      }
    })
  }

  const handleSendBriefingNow = (channel: ImBridgeChannelId) => {
    void runChannelAction(channel, async () => {
      await sendImBriefingNow(channel, target)
      if (mountedRef.current) {
        toast.success(
          t('pelago.imBridge.toast.briefingSent', 'Operating briefing delivered to your DM')
        )
      }
    })
  }

  const handleReconnect = (channel: ImBridgeChannelId) => {
    void runChannelAction(channel, async () => {
      const next = await reconnectImBridge(channel, target)
      loadSeqRef.current += 1
      if (mountedRef.current) {
        applySnapshot(next)
      }
    })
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
      <div className="pelago-surface-card flex flex-col gap-2.5 rounded-xl border border-border bg-card p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <ShieldCheck className="size-4 shrink-0 text-status-success" aria-hidden />
            <span className="text-xs font-semibold text-foreground">
              {t('pelago.imBridge.overview.title', 'Official IM Remote Control')}
            </span>
            {snapshot ? (
              <Badge variant={snapshot.vaultProtected ? 'outline' : 'destructive'}>
                {snapshot.vaultProtected
                  ? t('pelago.imBridge.overview.vaultSealed', 'OS Keyring Vault')
                  : t('pelago.imBridge.overview.vaultPlaintext', 'Vault unsealed on host')}
              </Badge>
            ) : null}
          </div>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={loading || offline}
            onClick={() => void loadSnapshot(false)}
          >
            <RefreshCw className="size-3.5" aria-hidden />
            <span>{t('pelago.imBridge.common.refresh', 'Refresh')}</span>
          </Button>
        </div>

        <p className="max-w-[68ch] text-2xs leading-relaxed text-muted-foreground">
          {t(
            'pelago.imBridge.overview.desc',
            'Control your Pelago company directly from Feishu or Telegram 1-on-1 DMs using official outbound connections — no public IP, reverse proxy, or cloud relay needed.'
          )}
        </p>

        <div className="flex flex-wrap items-center gap-1.5">
          <Terminal className="size-3 shrink-0 text-muted-foreground" aria-hidden />
          <span className="text-3xs text-muted-foreground">
            {t('pelago.imBridge.overview.commandsLabel', 'Remote commands:')}
          </span>
          {SLASH_COMMAND_PILLS.map((cmd) => (
            <code
              key={cmd}
              className="rounded-md border border-border/80 bg-muted/40 px-1.5 py-0.5 font-mono text-3xs text-foreground"
            >
              {cmd}
            </code>
          ))}
        </div>
      </div>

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
          />
        </div>
      ) : null}
    </div>
  )
}
