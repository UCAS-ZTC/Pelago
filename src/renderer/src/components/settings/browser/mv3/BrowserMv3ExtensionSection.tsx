// Settings > Browser status panel for Pelago Chrome/Edge MV3 Extension ("Your Tabs Stay Yours").
// Strictly uses Nebula Aura semantic tokens and shadcn primitives (zero raw colors / restyles).
import { useCallback, useEffect, useState } from 'react'
import { Copy, Eye, EyeOff, RefreshCw, RotateCcw, ShieldAlert, Square } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type {
  Mv3BridgeStatus,
  Mv3TakeoverDecision
} from '../../../../../../shared/browser/mv3-extension/mv3-bridge-contracts'
import { SearchableSetting } from '../../section-layout/SearchableSetting'
import { getBrowserMv3SearchEntry } from './browser-mv3-search'

export function BrowserMv3ExtensionSection(): React.JSX.Element {
  const t = useTranslate()
  const entry = getBrowserMv3SearchEntry()
  const [status, setStatus] = useState<Mv3BridgeStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [tokenVisible, setTokenVisible] = useState(false)
  const [extensionIdDraft, setExtensionIdDraft] = useState('')

  const refresh = useCallback(async (includeToken = false) => {
    setLoading(true)
    try {
      const next = await callRuntimeRpc<Mv3BridgeStatus>(
        ownBotHost().target,
        'browser.mv3.status',
        includeToken ? { includeToken: true } : {}
      )
      setStatus(next)
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : t('pelago.browserMv3.loadFailed', 'Could not load Pelago Browser extension status.')
      )
    } finally {
      setLoading(false)
    }
  }, [t])

  useEffect(() => {
    void refresh(false)
  }, [refresh])

  const handleToggleToken = async (): Promise<void> => {
    const nextVisible = !tokenVisible
    setTokenVisible(nextVisible)
    await refresh(nextVisible)
  }

  const handleCopyToken = async (): Promise<void> => {
    setBusy(true)
    try {
      const latest =
        status?.pairingToken
          ? status
          : await callRuntimeRpc<Mv3BridgeStatus>(ownBotHost().target, 'browser.mv3.status', {
              includeToken: true
            })
      if (latest?.pairingToken && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(latest.pairingToken)
        toast.success(t('pelago.browserMv3.tokenCopied', 'Pairing token copied to clipboard.'))
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('pelago.browserMv3.actionFailed', 'Action failed.'))
    } finally {
      setBusy(false)
    }
  }

  const handleRotateToken = async (): Promise<void> => {
    setBusy(true)
    try {
      const res = await callRuntimeRpc<{ ok: boolean; status: Mv3BridgeStatus }>(
        ownBotHost().target,
        'browser.mv3.rotateToken',
        {}
      )
      setStatus(res.status)
      setTokenVisible(true)
      toast.success(t('pelago.browserMv3.tokenRotated', 'Pairing token rotated. Update the extension popup to reconnect.'))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('pelago.browserMv3.actionFailed', 'Action failed.'))
    } finally {
      setBusy(false)
    }
  }

  const handleAllowExtension = async (): Promise<void> => {
    const candidate = extensionIdDraft.trim().toLowerCase()
    if (!candidate) {
      return
    }
    setBusy(true)
    try {
      await callRuntimeRpc(ownBotHost().target, 'browser.mv3.allowExtension', {
        extensionId: candidate,
        action: 'allow'
      })
      setExtensionIdDraft('')
      toast.success(t('pelago.browserMv3.extensionAllowed', 'Chrome/Edge extension ID added to allowlist.'))
      await refresh(tokenVisible)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('pelago.browserMv3.actionFailed', 'Action failed.'))
    } finally {
      setBusy(false)
    }
  }

  const handleStop = async (): Promise<void> => {
    setBusy(true)
    try {
      await callRuntimeRpc(ownBotHost().target, 'browser.mv3.stop', {})
      toast.success(t('pelago.browserMv3.stoppedToast', 'Stopped Pelago Browser automation and detached debuggers.'))
      await refresh(tokenVisible)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('pelago.browserMv3.actionFailed', 'Action failed.'))
    } finally {
      setBusy(false)
    }
  }

  const handleResolveTakeover = async (
    takeoverId: string,
    decision: Mv3TakeoverDecision
  ): Promise<void> => {
    setBusy(true)
    try {
      await callRuntimeRpc(ownBotHost().target, 'browser.mv3.resolveTakeover', {
        takeoverId,
        decision
      })
      await refresh(tokenVisible)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('pelago.browserMv3.actionFailed', 'Action failed.'))
    } finally {
      setBusy(false)
    }
  }

  const badgeLabel = status?.stoppedByUser
    ? t('pelago.browserMv3.badgeStopped', 'Stopped by user')
    : status?.connected
      ? t('pelago.browserMv3.badgeConnected', 'Connected')
      : t('pelago.browserMv3.badgeWaiting', 'Waiting for extension')

  const badgeVariant = status?.stoppedByUser
    ? 'destructive'
    : status?.connected
      ? 'default'
      : 'secondary'

  return (
    <SearchableSetting
      id="browser-mv3-extension"
      title={entry.title}
      description={entry.description}
      keywords={entry.keywords}
      className="space-y-3 py-3"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2">
            <Label>{entry.title}</Label>
            <Badge variant={badgeVariant}>{badgeLabel}</Badge>
          </div>
          <p className="text-xs text-muted-foreground">{entry.description}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            variant="outline"
            size="xs"
            disabled={loading || busy}
            onClick={() => void refresh(tokenVisible)}
          >
            <RefreshCw className="size-3" />
            {t('pelago.browserMv3.refresh', 'Refresh')}
          </Button>
          <Button variant="destructive" size="xs" disabled={busy} onClick={() => void handleStop()}>
            <Square className="size-3" />
            {t('pelago.browserMv3.stopButton', 'Stop automation')}
          </Button>
        </div>
      </div>

      <div className="space-y-2.5 rounded-md border border-border bg-card p-3 text-xs">
        <div className="space-y-1">
          <div className="font-medium text-foreground">
            {t('pelago.browserMv3.installHeading', 'Install in Chrome or Edge (MV3)')}
          </div>
          <p className="text-muted-foreground">
            {t(
              'pelago.browserMv3.installSteps',
              'Open chrome://extensions (or edge://extensions), turn on Developer Mode, click Load Unpacked, and select {{path}}. Copy the extension ID below to allowlist it.',
              { path: status?.extensionInstallPath ?? 'extensions/pelago-browser-mv3' }
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
          <div className="space-y-0.5">
            <div className="text-muted-foreground">
              {t('pelago.browserMv3.bridgeEndpoint', 'Local Bridge: 127.0.0.1:{{port}}', {
                port: status?.port ?? '—'
              })}
            </div>
            <div className="font-mono text-foreground">
              {t('pelago.browserMv3.tokenLabel', 'Pairing token: {{token}}', {
                token: tokenVisible
                  ? (status?.pairingToken ?? status?.pairingTokenPreview ?? '—')
                  : (status?.pairingTokenPreview ?? '—')
              })}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <Button variant="outline" size="xs" disabled={busy} onClick={() => void handleToggleToken()}>
              {tokenVisible ? <EyeOff className="size-3" /> : <Eye className="size-3" />}
              {tokenVisible
                ? t('pelago.browserMv3.hideToken', 'Hide')
                : t('pelago.browserMv3.revealToken', 'Reveal')}
            </Button>
            <Button variant="outline" size="xs" disabled={busy} onClick={() => void handleCopyToken()}>
              <Copy className="size-3" />
              {t('pelago.browserMv3.copyToken', 'Copy')}
            </Button>
            <Button variant="outline" size="xs" disabled={busy} onClick={() => void handleRotateToken()}>
              <RotateCcw className="size-3" />
              {t('pelago.browserMv3.rotateToken', 'Rotate')}
            </Button>
          </div>
        </div>

        <div className="flex items-center gap-2 border-t border-border pt-2">
          <Input
            value={extensionIdDraft}
            onChange={(e) => setExtensionIdDraft(e.target.value)}
            placeholder={t(
              'pelago.browserMv3.extensionIdPlaceholder',
              '32-char Chrome/Edge extension ID (a-p)'
            )}
            aria-label={t('pelago.browserMv3.extensionIdAria', 'Chrome/Edge extension ID')}
          />
          <Button
            variant="secondary"
            size="xs"
            disabled={busy || extensionIdDraft.trim().length === 0}
            onClick={() => void handleAllowExtension()}
          >
            {t('pelago.browserMv3.pairButton', 'Allow ID')}
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 text-muted-foreground">
          <span>
            {status && status.pelagoGroups.length > 0
              ? t('pelago.browserMv3.activeGroups', 'Active Pelago Tab Groups: {{groups}}', {
                  groups: status.pelagoGroups.map((g) => `${g.title} (${g.tabCount})`).join(', ')
                })
              : t(
                  'pelago.browserMv3.noActiveGroups',
                  'No active Pelago Tab Group yet. Your own tabs are never touched.'
                )}
          </span>
          <span>
            {t('pelago.browserMv3.attachedCount', 'Attached tabs: {{count}} (20s idle auto-detach)', {
              count: status?.attachedTabs.length ?? 0
            })}
          </span>
        </div>

        {status && status.pendingTakeovers.length > 0 ? (
          <div className="space-y-2 border-t border-border pt-2">
            <div className="flex items-center gap-1.5 font-medium text-destructive">
              <ShieldAlert className="size-3.5" />
              {t('pelago.browserMv3.takeoverHeading', 'Human takeover required')}
            </div>
            {status.pendingTakeovers.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted p-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-foreground">{item.reason}</div>
                  <div className="truncate text-muted-foreground">{item.url}</div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={busy}
                    onClick={() => void handleResolveTakeover(item.id, 'human_completed')}
                  >
                    {t('pelago.browserMv3.takeoverDone', 'I completed it')}
                  </Button>
                  {item.category !== 'captcha' ? (
                    <Button
                      variant="secondary"
                      size="xs"
                      disabled={busy}
                      onClick={() => void handleResolveTakeover(item.id, 'approved_once')}
                    >
                      {t('pelago.browserMv3.takeoverApproveOnce', 'Approve once')}
                    </Button>
                  ) : null}
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={busy}
                    onClick={() => void handleResolveTakeover(item.id, 'denied')}
                  >
                    {t('pelago.browserMv3.takeoverDeny', 'Deny')}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </SearchableSetting>
  )
}
