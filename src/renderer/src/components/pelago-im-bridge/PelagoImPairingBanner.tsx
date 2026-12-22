// 6-digit P2P pairing banner with live countdown, owner DM status, test send & unpair confirmation.
import { useEffect, useState } from 'react'
import { Check, Copy, KeyRound, Send, Unlink, UserCheck } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { toast } from 'sonner'
import type {
  ImBridgeActivePairingInfo,
  ImBridgeChannelId,
  ImBridgeChannelRuntimeStatus
} from '../../../../shared/im-bridge/im-bridge-schemas'

const MAX_PAIRING_TTL_MS = 5 * 60 * 1000

function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000))
  const min = Math.floor(totalSec / 60)
  const sec = totalSec % 60
  return `${min}:${String(sec).padStart(2, '0')}`
}

export function PelagoImPairingBanner({
  channel,
  status,
  activeCode,
  busy,
  hasUnsavedChanges = false,
  onStartPairing,
  onRevokePairing,
  onTestSend
}: {
  channel: ImBridgeChannelId
  status: ImBridgeChannelRuntimeStatus
  activeCode: ImBridgeActivePairingInfo | null
  busy: boolean
  hasUnsavedChanges?: boolean
  onStartPairing: () => void
  onRevokePairing: () => void
  onTestSend: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [copied, setCopied] = useState(false)
  const [confirmUnpair, setConfirmUnpair] = useState(false)

  const canPair = status.enabled && status.configured
  const owner = status.pairedOwner
  const serverActive = status.activePairing
  const matchedActiveCode =
    activeCode && serverActive && activeCode.expiresAt === serverActive.expiresAt
      ? activeCode
      : null
  const expiresAt = canPair && !owner && serverActive ? serverActive.expiresAt : null
  const remainingMs =
    expiresAt !== null ? Math.max(0, Math.min(MAX_PAIRING_TTL_MS, expiresAt - nowMs)) : 0
  const pairingActive = expiresAt !== null && remainingMs > 0
  const showConfirmUnpair = Boolean(owner) && confirmUnpair

  useEffect(() => {
    if (expiresAt === null) {
      return undefined
    }
    let timer: number | undefined
    const syncNow = () => {
      const current = Date.now()
      setNowMs(current)
      if (current >= expiresAt && timer !== undefined) {
        window.clearInterval(timer)
        timer = undefined
      }
    }
    const immediate = window.setTimeout(syncNow, 0)
    if (Date.now() < expiresAt) {
      timer = window.setInterval(syncNow, 1000)
    }
    return () => {
      window.clearTimeout(immediate)
      if (timer !== undefined) {
        window.clearInterval(timer)
      }
    }
  }, [expiresAt])

  useEffect(() => {
    if (!copied) {
      return undefined
    }
    const timer = window.setTimeout(() => setCopied(false), 1800)
    return () => window.clearTimeout(timer)
  }, [copied])

  const pairCommand = matchedActiveCode ? `/pair ${matchedActiveCode.code}` : ''

  const handleCopy = () => {
    if (!pairCommand) {
      return
    }
    const clipboard = navigator.clipboard
    if (!clipboard?.writeText) {
      toast.error(t('pelago.imBridge.pairing.copyFailed', 'Could not copy pairing command'))
      return
    }
    void clipboard
      .writeText(pairCommand)
      .then(() => {
        setCopied(true)
      })
      .catch(() => {
        toast.error(t('pelago.imBridge.pairing.copyFailed', 'Could not copy pairing command'))
      })
  }

  return (
    <div
      data-pelago-im-pairing={channel}
      className="flex min-w-0 flex-col gap-2.5 rounded-lg border border-border bg-muted/25 p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {owner ? (
            <UserCheck className="size-3.5 shrink-0 text-status-success" aria-hidden />
          ) : (
            <KeyRound className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          )}
          <span className="text-xs font-medium text-foreground">
            {owner
              ? t('pelago.imBridge.pairing.pairedTitle', 'Owner DM paired')
              : t('pelago.imBridge.pairing.unpairedTitle', 'Pair your 1-on-1 DM')}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {owner ? (
            <>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={busy || !canPair}
                onClick={onTestSend}
              >
                <Send className="size-3" aria-hidden />
                <span>{t('pelago.imBridge.pairing.testSend', 'Send test')}</span>
              </Button>
              {showConfirmUnpair ? (
                <>
                  <Button
                    type="button"
                    size="xs"
                    variant="destructive"
                    disabled={busy}
                    onClick={() => {
                      setConfirmUnpair(false)
                      onRevokePairing()
                    }}
                  >
                    {t('pelago.imBridge.pairing.confirmUnpair', 'Confirm unpair')}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => setConfirmUnpair(false)}
                  >
                    {t('pelago.imBridge.common.cancel', 'Cancel')}
                  </Button>
                </>
              ) : (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setConfirmUnpair(true)}
                >
                  <Unlink className="size-3" aria-hidden />
                  <span>{t('pelago.imBridge.pairing.unpair', 'Unpair')}</span>
                </Button>
              )}
            </>
          ) : (
            <Button
              type="button"
              size="xs"
              variant={hasUnsavedChanges ? 'outline' : 'default'}
              disabled={busy || !canPair}
              onClick={onStartPairing}
            >
              <KeyRound className="size-3" aria-hidden />
              <span>
                {pairingActive
                  ? t('pelago.imBridge.pairing.regenerateCode', 'Regenerate code')
                  : t('pelago.imBridge.pairing.generateCode', 'Generate 6-digit code')}
              </span>
            </Button>
          )}
        </div>
      </div>

      {owner ? (
        <div className="flex min-w-0 flex-col gap-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-2xs text-muted-foreground">
            <span className="min-w-0 break-all font-medium text-foreground">
              {owner.ownerDisplayName ?? owner.ownerUserId}
            </span>
            {owner.ownerDisplayName && owner.ownerDisplayName !== owner.ownerUserId ? (
              <span className="min-w-0 break-all font-mono text-3xs">({owner.ownerUserId})</span>
            ) : null}
            <Badge variant="outline">
              {t('pelago.imBridge.pairing.p2pOnlyBadge', 'P2P DM only')}
            </Badge>
          </div>
          {(status.pendingReplyCount ?? 0) > 0 || (status.pendingPromptCount ?? 0) > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 text-3xs text-muted-foreground tabular-nums">
              {(status.pendingReplyCount ?? 0) > 0 ? (
                <Badge variant="secondary">
                  {t('pelago.imBridge.pairing.pendingReplies', '{{count}} pending replies', {
                    count: status.pendingReplyCount ?? 0
                  })}
                </Badge>
              ) : null}
              {(status.pendingPromptCount ?? 0) > 0 ? (
                <Badge variant="secondary">
                  {t('pelago.imBridge.pairing.pendingPrompts', '{{count}} awaiting answers', {
                    count: status.pendingPromptCount ?? 0
                  })}
                </Badge>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : pairingActive && matchedActiveCode ? (
        <div className="flex flex-col gap-2 rounded-md border border-border bg-card p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <code
                data-pelago-im-pairing-code={channel}
                className="font-mono text-base font-semibold tracking-widest text-foreground tabular-nums"
              >
                {matchedActiveCode.code}
              </code>
              <Badge variant="secondary">
                <span className="font-mono tabular-nums">{formatCountdown(remainingMs)}</span>
              </Badge>
            </div>
            <Button type="button" size="xs" variant="outline" onClick={handleCopy}>
              {copied ? (
                <Check className="size-3 text-status-success" aria-hidden />
              ) : (
                <Copy className="size-3" aria-hidden />
              )}
              <span>
                {copied
                  ? t('pelago.imBridge.pairing.copied', 'Copied')
                  : t('pelago.imBridge.pairing.copyCommand', 'Copy /pair')}
              </span>
            </Button>
          </div>
          <p className="text-2xs text-muted-foreground">
            {t(
              'pelago.imBridge.pairing.codeInstructions',
              'Send {{cmd}} in a 1-on-1 direct message to your bot within 5 minutes. Group chats are silently ignored.',
              { cmd: pairCommand }
            )}
          </p>
        </div>
      ) : pairingActive ? (
        <p className="text-2xs text-muted-foreground">
          {t(
            'pelago.imBridge.pairing.activeHiddenHint',
            'A pairing code is active ({{remaining}} left). Click Regenerate code if you need to view a fresh code.',
            { remaining: formatCountdown(remainingMs) }
          )}
        </p>
      ) : (
        <p className="text-2xs text-muted-foreground">
          {canPair
            ? t(
                'pelago.imBridge.pairing.readyHint',
                'Generate a one-time 6-digit code and send /pair <code> directly to your bot to bind your owner DM.'
              )
            : t(
                'pelago.imBridge.pairing.saveFirstHint',
                'Save valid credentials and enable this channel before generating a pairing code.'
              )}
        </p>
      )}
    </div>
  )
}
