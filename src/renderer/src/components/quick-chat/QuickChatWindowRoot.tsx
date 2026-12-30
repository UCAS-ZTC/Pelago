// Borderless, always-on-top Global Floating Quick Chat ("Ask Chief") window root.
// Uses strictly minimal least-privilege window.api.quickChat.* channels and Nebula Aura semantic tokens.
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AppWindow,
  ArrowUp,
  Crown,
  Eye,
  EyeOff,
  Maximize2,
  Sparkles,
  X
} from 'lucide-react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { KeptSecretsNoticeBar } from '@/components/kept-secrets/KeptSecretsNoticeBar'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useKeptSecretsInput } from '@/lib/kept-secrets/use-kept-secrets-input'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { QuickChatStateSnapshot } from '../../../../shared/window-surfaces/quick-chat-types'
import { applyWindowSurfaceAppearance } from './apply-surface-appearance'
import { quickChatKeptSecretsClient } from './quick-chat-kept-secrets-client'

export function QuickChatWindowRoot(): React.JSX.Element {
  const t = useTranslate()
  const [snapshot, setSnapshot] = useState<QuickChatStateSnapshot | null>(null)
  // The state read on opening may arrive after a click or a change already brought a newer one.
  const hasStateRef = useRef(false)
  const showState = useCallback((next: QuickChatStateSnapshot): void => {
    hasStateRef.current = true
    setSnapshot(next)
    applyWindowSurfaceAppearance(next.appearance)
  }, [])
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const listEndRef = useRef<HTMLDivElement | null>(null)
  const target = snapshot?.target
  const keptSecrets = useKeptSecretsInput({
    scopeKey: 'quick-chat',
    enabled:
      !isWebClientLocation() &&
      target?.kind === 'chief' &&
      target.hostId === LOCAL_EXECUTION_HOST_ID,
    value: draft,
    setValue: setDraft,
    inputRef,
    keepOnPaste: true,
    client: quickChatKeptSecretsClient
  })

  useEffect(() => {
    const api = window.api.quickChat
    if (!api) {
      return
    }
    let disposed = false
    const off = api.onStateChanged((next) => {
      if (!disposed) {
        showState(next)
      }
    })
    void api
      .getState()
      .then((first) => {
        if (!disposed && !hasStateRef.current) {
          showState(first)
        }
      })
      .catch(() => undefined)
    return () => {
      disposed = true
      off()
    }
  }, [showState])

  useEffect(() => {
    if (snapshot?.visible) {
      inputRef.current?.focus()
    }
  }, [snapshot?.visible])

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [snapshot?.messages.length])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        void window.api.quickChat?.close()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const sendSafeText = async (rawText: string): Promise<void> => {
    const trimmed = rawText.trim()
    if (!trimmed || sending || !window.api.quickChat) {
      return
    }
    setSending(true)
    setDraft('')
    try {
      const next = await window.api.quickChat.send({
        text: trimmed,
        includeContext: snapshot?.foregroundContextEnabled === true,
        context: snapshot?.activeContext ?? null
      })
      showState(next)
    } finally {
      setSending(false)
      inputRef.current?.focus()
    }
  }

  const handleSend = (): void => {
    if ((!draft.trim() && !keptSecrets.busy) || sending || !window.api.quickChat) {
      return
    }
    keptSecrets.guardSend((safeText) => {
      void sendSafeText(safeText)
    })
  }

  const handleToggleContextOptIn = async (): Promise<void> => {
    if (!window.api.quickChat) {
      return
    }
    const next = await window.api.quickChat.setContextOptIn(
      snapshot?.foregroundContextEnabled !== true
    )
    showState(next)
  }

  const handleDismissContext = async (): Promise<void> => {
    if (!window.api.quickChat) {
      return
    }
    const next = await window.api.quickChat.dismissContext()
    showState(next)
  }

  const handleExpand = (): void => {
    void window.api.quickChat?.expand(draft)
  }

  const isChief = target?.kind === 'chief'
  const contextEnabled = snapshot?.foregroundContextEnabled === true
  const activeContext = contextEnabled ? snapshot?.activeContext ?? null : null
  const messages = snapshot?.messages ?? []

  return (
    <div
      data-testid="quick-chat-window"
      className="flex h-screen w-screen flex-col overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-lg"
    >
      {/* Draggable header */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border/80 bg-popover/90 px-3 py-2 [-webkit-app-region:drag]">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex size-6 shrink-0 items-center justify-center rounded-md bg-primary/15 text-primary">
            {isChief ? <Crown className="size-3.5" aria-hidden /> : <Sparkles className="size-3.5" aria-hidden />}
          </div>
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-foreground">
              {t('pelago.quickChat.title', 'Ask Chief')}
            </div>
            <div className="truncate text-[11px] text-muted-foreground">
              {isChief
                ? target.name
                : t(
                    'pelago.quickChat.directFallbackHint',
                    'No Chief of Staff yet, so Pelago Direct answers (appoint one in Organization)'
                  )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]">
          <Button
            type="button"
            variant={contextEnabled ? 'secondary' : 'ghost'}
            size="icon-xs"
            onClick={() => void handleToggleContextOptIn()}
            aria-label={t(
              'pelago.quickChat.toggleForegroundContext',
              'Toggle active window context chip'
            )}
            aria-pressed={contextEnabled}
            title={
              contextEnabled
                ? t(
                    'pelago.quickChat.foregroundContextOn',
                    'The name of the window you are using is added (click to turn off)'
                  )
                : t(
                    'pelago.quickChat.foregroundContextOff',
                    'The name of the window you are using is not added (click to turn on)'
                  )
            }
          >
            {contextEnabled ? <Eye className="size-3.5" aria-hidden /> : <EyeOff className="size-3.5" aria-hidden />}
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={handleExpand}
            aria-label={t('pelago.quickChat.expandToMain', 'Expand to main Pelago window')}
            title={t('pelago.quickChat.expandToMain', 'Expand to main Pelago window')}
          >
            <Maximize2 className="size-3.5" aria-hidden />
          </Button>

          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            onClick={() => void window.api.quickChat?.close()}
            aria-label={t('pelago.quickChat.close', 'Hide Quick Chat')}
          >
            <X className="size-3.5" aria-hidden />
          </Button>
        </div>
      </header>

      {/* Live conversation stream */}
      <div
        data-testid="quick-chat-stream"
        className="flex flex-1 flex-col gap-2.5 overflow-y-auto scrollbar-sleek px-3 py-3"
      >
        {messages.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1.5 text-center scrollbar-sleek">
            <p className="text-xs font-medium text-foreground">
              {t('pelago.quickChat.emptyTitle', 'Ask your Chief of Staff')}
            </p>
            <p className="max-w-xs text-[11px] text-muted-foreground">
              {t(
                'pelago.quickChat.emptyHint',
                'Write a question or a task and send it. Expand to continue in the main Pelago window.'
              )}
            </p>
          </div>
        ) : (
          <>
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={
                  msg.role === 'user'
                    ? 'ml-8 flex flex-col items-end gap-1'
                    : 'mr-8 flex flex-col items-start gap-1'
                }
              >
                {msg.contextChip ? (
                  <span className="inline-flex max-w-full items-center gap-1 rounded-full border border-border bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                    <AppWindow className="size-2.5 shrink-0" aria-hidden />
                    <span className="truncate">
                      {msg.contextChip.appName}
                      {msg.contextChip.windowTitle && msg.contextChip.windowTitle !== msg.contextChip.appName
                        ? ` · ${msg.contextChip.windowTitle}`
                        : ''}
                    </span>
                  </span>
                ) : null}
                <div
                  className={
                    msg.role === 'user'
                      ? 'max-w-full whitespace-pre-wrap break-words rounded-xl bg-primary px-3 py-2 text-xs text-primary-foreground'
                      : 'max-w-full whitespace-pre-wrap break-words rounded-xl border border-border bg-muted/60 px-3 py-2 text-xs text-foreground'
                  }
                >
                  {msg.text}
                </div>
              </div>
            ))}
            <div ref={listEndRef} />
          </>
        )}
      </div>

      {/* Opt-in removable foreground context chip + composer */}
      <div className="shrink-0 border-t border-border/80 bg-popover/90 p-2.5">
        {activeContext ? (
          <div
            data-testid="quick-chat-context-chip"
            className="mb-2 inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-accent px-2.5 py-1 text-[11px] text-accent-foreground"
          >
            <AppWindow className="size-3 shrink-0" aria-hidden />
            <span className="truncate">
              {activeContext.appName}
              {activeContext.windowTitle && activeContext.windowTitle !== activeContext.appName
                ? ` · ${activeContext.windowTitle}`
                : ''}
            </span>
            <button
              type="button"
              onClick={() => void handleDismissContext()}
              className="ml-0.5 rounded-full p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label={t('pelago.quickChat.removeContextChip', 'Remove active window context')}
            >
              <X className="size-3" aria-hidden />
            </button>
          </div>
        ) : null}

        <KeptSecretsNoticeBar notice={keptSecrets.notice} className="mb-2" />

        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            value={draft}
            rows={2}
            onChange={(event) => setDraft(event.target.value)}
            onPaste={keptSecrets.handlePaste}
            onKeyDown={(event) => {
              if (isImeOwnedKeyboardEvent(event)) {
                return
              }
              if (event.key === 'Enter' && !event.shiftKey) {
                event.preventDefault()
                handleSend()
              }
            }}
            placeholder={t(
              'pelago.quickChat.inputPlaceholder',
              'Ask Chief anything... (Enter to send, Esc to hide)'
            )}
            className="min-h-10 max-h-24 flex-1 resize-none overflow-y-auto scrollbar-sleek rounded-lg border border-input bg-background px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
          <Button
            type="button"
            size="icon-sm"
            variant="default"
            disabled={(!draft.trim() && !keptSecrets.busy) || sending}
            onClick={handleSend}
            aria-label={t('pelago.quickChat.send', 'Send message')}
          >
            <ArrowUp className="size-4" aria-hidden />
          </Button>
        </div>
      </div>
    </div>
  )
}
