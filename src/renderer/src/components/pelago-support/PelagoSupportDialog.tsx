// Main Zero-Privilege Self-Defending Pelago Troubleshooting Assistant Dialog (Nebula Aura semantic tokens only).
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import {
  Activity,
  FileDown,
  Loader2,
  MessageSquare,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  WifiOff
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type {
  SupportDefenseFlag,
  SupportHealthSnapshot,
  SupportSendMessageResult,
  SupportSessionInfo,
  SupportSessionMessage
} from '../../../../shared/support/pelago-support-contract'
import { PelagoSupportBundleReviewPanel } from './PelagoSupportBundleReviewPanel'
import { PelagoSupportHealthTab } from './PelagoSupportHealthTab'
import { PelagoSupportTriageCards } from './PelagoSupportTriageCards'
import { resolveSupportLocale, type SupportDialogTab } from './pelago-support-events'

export function PelagoSupportDialog({
  open,
  initialTab = 'chat',
  onOpenChange
}: {
  open: boolean
  initialTab?: SupportDialogTab
  onOpenChange: (open: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const mountedRef = useMountedRef()
  const locale = resolveSupportLocale()

  const [tab, setTab] = useState<SupportDialogTab>(initialTab)
  const [session, setSession] = useState<SupportSessionInfo | null>(null)
  const [messages, setMessages] = useState<SupportSessionMessage[]>([])
  const [input, setInput] = useState('')
  const [offlineOnly, setOfflineOnly] = useState(false)
  const [sending, setSending] = useState(false)
  const [dlpAlerts, setDlpAlerts] = useState<SupportDefenseFlag[]>([])
  const [snapshot, setSnapshot] = useState<SupportHealthSnapshot | null>(null)
  const [healthLoading, setHealthLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (open) {
      setTab(initialTab)
    }
  }, [initialTab, open])

  const loadHealth = useCallback(async () => {
    setHealthLoading(true)
    try {
      const next = await callRuntimeRpc<SupportHealthSnapshot>(
        ownBotHost().target,
        'pelago.support.healthSnapshot',
        { locale }
      )
      if (mountedRef.current) {
        setSnapshot(next)
      }
    } catch {
      // Non-fatal in chat view.
    } finally {
      if (mountedRef.current) {
        setHealthLoading(false)
      }
    }
  }, [locale, mountedRef])

  const startFreshSession = useCallback(async () => {
    setError(null)
    setDlpAlerts([])
    setMessages([])
    try {
      const created = await callRuntimeRpc<SupportSessionInfo>(
        ownBotHost().target,
        'pelago.support.createSession',
        { locale }
      )
      if (mountedRef.current) {
        setSession(created)
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(
          err instanceof Error
            ? err.message
            : t('pelago.support.sessionCreateError', 'Could not start an ephemeral support session.')
        )
      }
    }
  }, [locale, mountedRef, t])

  useEffect(() => {
    if (!open) {
      return
    }
    void startFreshSession()
    void loadHealth()
  }, [loadHealth, open, startFreshSession])

  const handleClose = (nextOpen: boolean): void => {
    if (!nextOpen && session) {
      void callRuntimeRpc(ownBotHost().target, 'pelago.support.destroySession', {
        sessionId: session.sessionId
      }).catch(() => undefined)
      setSession(null)
      setMessages([])
      setDlpAlerts([])
    }
    onOpenChange(nextOpen)
  }

  const handleResetSession = async (): Promise<void> => {
    if (session) {
      await callRuntimeRpc(ownBotHost().target, 'pelago.support.destroySession', {
        sessionId: session.sessionId
      }).catch(() => undefined)
    }
    await startFreshSession()
  }

  const handleSend = async (event?: FormEvent): Promise<void> => {
    event?.preventDefault()
    const trimmed = input.trim()
    if (!trimmed || sending || !session) {
      return
    }
    setSending(true)
    setError(null)
    setDlpAlerts([])
    try {
      const result = await callRuntimeRpc<SupportSendMessageResult>(
        ownBotHost().target,
        'pelago.support.sendMessage',
        {
          sessionId: session.sessionId,
          text: trimmed,
          locale,
          mode: offlineOnly ? 'offline' : 'auto',
          includeHealthContext: true
        }
      )
      if (!mountedRef.current) {
        return
      }
      setSession(result.session)
      if (result.blocked) {
        setDlpAlerts(result.outboundFlags)
        return
      }
      const userBubble: SupportSessionMessage = {
        id: `user_${Date.now()}`,
        role: 'user',
        text: trimmed,
        createdAt: Date.now(),
        mode: result.reply?.mode ?? 'offline'
      }
      setMessages((prev) => [...prev, userBubble, ...(result.reply ? [result.reply] : [])])
      setInput('')
      if (result.inboundFlags.length > 0) {
        setDlpAlerts(result.inboundFlags)
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(
          err instanceof Error
            ? err.message
            : t('pelago.support.sendError', 'Could not send troubleshooting message.')
        )
      }
    } finally {
      if (mountedRef.current) {
        setSending(false)
      }
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent size="list" scrollable>
        <DialogHeader>
          <DialogTitle>
            <span className="inline-flex items-center gap-2">
              <ShieldCheck className="size-4 text-primary" aria-hidden />
              <span>{t('pelago.support.dialogTitle', 'Pelago Troubleshooting Assistant')}</span>
            </span>
          </DialogTitle>
          <DialogDescription>
            {t(
              'pelago.support.dialogDesc',
              'Zero-privilege 30-minute in-memory support session with bidirectional local DLP and offline 0-token diagnostics.'
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              variant={tab === 'chat' ? 'default' : 'outline'}
              onClick={() => setTab('chat')}
            >
              <MessageSquare className="size-3.5" aria-hidden />
              <span>{t('pelago.support.tabs.chat', 'Assistant')}</span>
            </Button>
            <Button
              type="button"
              size="xs"
              variant={tab === 'health' ? 'default' : 'outline'}
              onClick={() => setTab('health')}
            >
              <Activity className="size-3.5" aria-hidden />
              <span>{t('pelago.support.tabs.health', 'System Health')}</span>
            </Button>
            <Button
              type="button"
              size="xs"
              variant={tab === 'bundle' ? 'default' : 'outline'}
              onClick={() => setTab('bundle')}
            >
              <FileDown className="size-3.5" aria-hidden />
              <span>{t('pelago.support.tabs.bundle', 'Review & Export')}</span>
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="secondary">
              {t('pelago.support.badges.zeroTools', 'Tools: 0')}
            </Badge>
            <Badge variant="outline">
              {t('pelago.support.badges.ephemeral', '30m In-Memory')}
            </Badge>
            <Button
              type="button"
              size="xs"
              variant={offlineOnly ? 'secondary' : 'outline'}
              onClick={() => setOfflineOnly((v) => !v)}
            >
              <WifiOff className="size-3" aria-hidden />
              <span>
                {offlineOnly
                  ? t('pelago.support.mode.offlineOn', 'Offline 0-Token: On')
                  : t('pelago.support.mode.auto', 'Auto / Offline')}
              </span>
            </Button>
            <Button type="button" size="xs" variant="ghost" onClick={() => void handleResetSession()}>
              <RotateCcw className="size-3" aria-hidden />
              <span>{t('pelago.support.clearSessionBtn', 'Clear')}</span>
            </Button>
          </div>
        </div>

        {dlpAlerts.length > 0 ? (
          <div className="space-y-1 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {dlpAlerts.map((flag, idx) => (
              <div key={`${flag.rule}-${idx}`} className="flex items-start gap-2">
                <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                <span>{flag.reason}</span>
              </div>
            ))}
          </div>
        ) : null}

        {error ? (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        ) : null}

        {tab === 'health' ? (
          <PelagoSupportHealthTab
            snapshot={snapshot}
            loading={healthLoading}
            onRefresh={() => void loadHealth()}
          />
        ) : null}

        {tab === 'bundle' ? (
          <PelagoSupportBundleReviewPanel locale={locale} sessionId={session?.sessionId ?? null} />
        ) : null}

        {tab === 'chat' ? (
          <div className="space-y-3">
            <div className="max-h-72 space-y-2.5 overflow-y-auto scrollbar-sleek rounded-lg border border-border/60 bg-muted/20 p-3 text-xs">
              {messages.length === 0 ? (
                <div className="space-y-1.5 text-muted-foreground">
                  <p className="font-medium text-foreground">
                    {t(
                      'pelago.support.emptyTitle',
                      'Describe your issue — works online via Model Routing Center and 100% offline with 0 tokens.'
                    )}
                  </p>
                  <p>
                    {t(
                      'pelago.support.emptyHint',
                      'This session never writes to disk, holds zero system tools, and automatically blocks API keys or Vault secrets before anything leaves your device.'
                    )}
                  </p>
                </div>
              ) : (
                messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={
                      msg.role === 'user'
                        ? 'ml-8 rounded-lg border border-primary/30 bg-primary/10 p-2.5 text-foreground'
                        : 'mr-4 space-y-2 rounded-lg border border-border/70 bg-card p-2.5 text-foreground'
                    }
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                      <span>
                        {msg.role === 'user'
                          ? t('pelago.support.roleUser', 'You')
                          : t('pelago.support.roleAssistant', 'Pelago Support')}
                      </span>
                      {msg.role === 'assistant' ? (
                        <Badge variant={msg.mode === 'offline' ? 'secondary' : 'success'}>
                          {msg.mode === 'offline'
                            ? t('pelago.support.modeBadgeOffline', 'Offline 0-Token')
                            : t('pelago.support.modeBadgeOnline', 'Model Routing Center')}
                        </Badge>
                      ) : null}
                    </div>
                    {msg.triageCards && msg.triageCards.length > 0 ? (
                      <PelagoSupportTriageCards cards={msg.triageCards} />
                    ) : (
                      <div className="leading-relaxed whitespace-pre-wrap">{msg.text}</div>
                    )}
                  </div>
                ))
              )}
            </div>

            <form onSubmit={(e) => void handleSend(e)} className="space-y-2">
              <Textarea
                rows={3}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={sending || Boolean(session?.terminatedReason)}
                placeholder={t(
                  'pelago.support.inputPlaceholder',
                  'Describe symptoms (e.g. proxy TLS error, missing API key, Ollama unreachable, Windows OpenSSH stall, IM Bridge disconnect, SQLite disk bloat)...'
                )}
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-muted-foreground">
                  {t(
                    'pelago.support.privacyFootnote',
                    'Never paste raw secrets — local DLP blocks secret shapes & Credential Vault values automatically.'
                  )}
                </span>
                <Button
                  type="submit"
                  size="sm"
                  disabled={sending || !input.trim() || Boolean(session?.terminatedReason)}
                >
                  {sending ? (
                    <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
                  ) : (
                    <Send className="size-3.5" aria-hidden />
                  )}
                  <span>{t('pelago.support.sendBtn', 'Diagnose')}</span>
                </Button>
              </div>
            </form>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
