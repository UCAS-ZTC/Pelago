// Focus Mode Floating Frosted-Glass Chat Capsule:
// Bottom-center collapsible frosted-glass pill rendered in Engineering Mode (code editor / Diff / Browser)
// or Zen Focus mode when the right AI pane is collapsed. Zero raw colors — Nebula Aura semantic tokens only.
import { useEffect, useRef, useState } from 'react'
import { ArrowUp, Minimize2, PanelRightOpen, Sparkles } from 'lucide-react'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { findBotByWorkspace } from '@/components/bots/bot-workspace'
import { KeptSecretsNoticeBar } from '@/components/kept-secrets/KeptSecretsNoticeBar'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useKeptSecretsInput } from '@/lib/kept-secrets/use-kept-secrets-input'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { setPelagoIdeRightAgentOpen } from '@/pelago-shell/pelago-ide-layout-store'
import { exitPelagoZenMode } from '@/app-shell/appearance/pelago-experience-mode-store'
import { useBots } from '@/lib/bot-catalog'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import { sendCapsulePromptToChief } from './focus-capsule-chief-send'
import {
  resolveFocusCapsuleVisibility,
  type FocusCapsuleVisibilityInput
} from './focus-capsule-visibility'

export type FocusChatCapsuleProps = FocusCapsuleVisibilityInput & {
  activeWorktreeId: string | null
  keepSecretsEnabled?: boolean
  isWorking?: boolean
  workingLabel?: string | null
  /** False means the message was not taken, so the text goes back into the input. */
  onSubmitPrompt?: (prompt: string) => void | Promise<boolean>
  onExpandToFullChat?: () => void
}

export function FocusChatCapsule({
  activeView,
  isEngineeringMode,
  zenMode,
  rightAgentOpen,
  hasActiveWorktree,
  showDedicatedIdeEditor,
  hasVisibleBrowserPane,
  hasOpenDiffOrEditor,
  narrowMode,
  activeWorktreeId,
  keepSecretsEnabled,
  isWorking = false,
  workingLabel = null,
  onSubmitPrompt,
  onExpandToFullChat
}: FocusChatCapsuleProps): React.JSX.Element | null {
  const t = useTranslate()
  const bots = useBots()
  const [expanded, setExpanded] = useState(false)
  const [prompt, setPrompt] = useState('')
  const inputRef = useRef<HTMLInputElement | null>(null)
  const chief = bots.find((bot) => normalizeBotOrg(bot).role === 'chief')
  const effectiveKeepSecrets =
    keepSecretsEnabled ??
    (!isWebClientLocation() &&
      (activeWorktreeId
        ? findBotByWorkspace(bots, activeWorktreeId, LOCAL_EXECUTION_HOST_ID) !== null
        : !(isEngineeringMode && hasActiveWorktree) && chief?.hostId === LOCAL_EXECUTION_HOST_ID))
  const keptSecrets = useKeptSecretsInput({
    scopeKey: `focus-capsule:${activeWorktreeId ?? 'chief'}`,
    enabled: effectiveKeepSecrets,
    value: prompt,
    setValue: setPrompt,
    inputRef,
    keepOnPaste: true,
    normalizeInsertedText: (text) => text.replace(/[\r\n]+/g, ' ')
  })

  const visibility = resolveFocusCapsuleVisibility({
    activeView,
    isEngineeringMode,
    zenMode,
    rightAgentOpen,
    hasActiveWorktree,
    showDedicatedIdeEditor,
    hasVisibleBrowserPane,
    hasOpenDiffOrEditor,
    narrowMode
  })

  useEffect(() => {
    if (!visibility.visible && expanded) {
      setExpanded(false)
    }
  }, [expanded, visibility.visible])

  useEffect(() => {
    if (expanded) {
      inputRef.current?.focus()
    }
  }, [expanded])

  if (!visibility.visible) {
    return null
  }

  const handleExpandToFullChat = (): void => {
    setExpanded(false)
    if (onExpandToFullChat) {
      onExpandToFullChat()
      return
    }
    if (zenMode) {
      exitPelagoZenMode()
    }
    setPelagoIdeRightAgentOpen(true)
  }

  const deliverPrompt = (rawText: string): void => {
    const trimmed = rawText.trim()
    if (!trimmed) {
      return
    }
    setPrompt('')
    const restoreUnlessSent = (sent: boolean): void => {
      if (!sent) {
        setPrompt((current) => current || trimmed)
        setExpanded(true)
      }
    }
    if (onSubmitPrompt) {
      const submitted = onSubmitPrompt(trimmed)
      setExpanded(false)
      void submitted?.then(restoreUnlessSent)
      return
    }
    // Expand the AI chat pane or route to Chief of Staff if no engineering worktree agent pane is mounted.
    if (isEngineeringMode && hasActiveWorktree) {
      if (zenMode) {
        exitPelagoZenMode()
      }
      setPelagoIdeRightAgentOpen(true)
      setExpanded(false)
      return
    }
    if (chief) {
      setExpanded(false)
      void sendCapsulePromptToChief(chief, trimmed).then(restoreUnlessSent)
      return
    }
    void window.api.quickChat?.open()
    setExpanded(false)
  }

  const handleSend = (): void => {
    if (!prompt.trim() && !keptSecrets.busy) {
      return
    }
    keptSecrets.guardSend(deliverPrompt)
  }

  const statusTooltip = isWorking
    ? workingLabel || t('pelago.focusCapsule.workingStatus', 'AI is working...')
    : t('pelago.focusCapsule.idleStatus', 'AI ready')

  if (!expanded) {
    return (
      <div
        data-testid="focus-chat-capsule"
        data-pelago-nodrag=""
        data-focus-capsule-reason={visibility.reason}
        className="fixed bottom-4 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-border/80 bg-popover/85 px-2 py-1.5 text-popover-foreground shadow-lg backdrop-blur-md transition-all duration-200 motion-reduce:transition-none"
      >
        <button
          type="button"
          onClick={() => setExpanded(true)}
          aria-label={t('pelago.focusCapsule.openPrompt', 'Ask AI...')}
          className="inline-flex items-center gap-2 rounded-full px-2.5 py-1 text-xs font-medium text-foreground hover:bg-accent/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="relative flex size-2 shrink-0 items-center justify-center" title={statusTooltip}>
            {isWorking ? (
              <span
                data-testid="focus-capsule-working-pulse"
                className="absolute inline-flex size-2.5 animate-ping rounded-full bg-primary/60 motion-reduce:animate-none"
              />
            ) : null}
            <span
              className={
                isWorking
                  ? 'relative inline-flex size-2 rounded-full bg-primary'
                  : 'relative inline-flex size-2 rounded-full bg-muted-foreground/50'
              }
            />
          </span>
          <Sparkles className="size-3.5 text-primary" aria-hidden />
          <span className="text-muted-foreground">
            {isWorking
              ? workingLabel || t('pelago.focusCapsule.workingStatus', 'AI is working...')
              : t('pelago.focusCapsule.askPlaceholder', 'Ask AI...')}
          </span>
        </button>

        <Button
          type="button"
          variant="ghost"
          size="icon-xs-round"
          onClick={handleExpandToFullChat}
          aria-label={t('pelago.focusCapsule.expandPane', 'Expand full AI chat pane')}
          title={t('pelago.focusCapsule.expandPane', 'Expand full AI chat pane')}
        >
          <PanelRightOpen className="size-3.5" aria-hidden />
        </Button>
      </div>
    )
  }

  return (
    <div
      data-pelago-nodrag=""
      className="fixed bottom-4 left-1/2 z-40 flex w-[min(520px,calc(100vw-32px))] -translate-x-1/2 flex-col gap-2"
    >
      <KeptSecretsNoticeBar notice={keptSecrets.notice} className="shadow-lg backdrop-blur-md" />
      <div
        data-testid="focus-chat-capsule-expanded"
        data-pelago-nodrag=""
        data-focus-capsule-reason={visibility.reason}
        className="flex w-full items-center gap-1.5 rounded-2xl border border-border/90 bg-popover/90 px-2.5 py-2 text-popover-foreground shadow-xl backdrop-blur-md transition-all duration-200 motion-reduce:transition-none"
      >
        <span className="relative ml-1 flex size-2 shrink-0 items-center justify-center" title={statusTooltip}>
          {isWorking ? (
            <span
              data-testid="focus-capsule-working-pulse"
              className="absolute inline-flex size-2.5 animate-ping rounded-full bg-primary/60 motion-reduce:animate-none"
            />
          ) : null}
          <span
            className={
              isWorking
                ? 'relative inline-flex size-2 rounded-full bg-primary'
                : 'relative inline-flex size-2 rounded-full bg-muted-foreground/50'
            }
          />
        </span>

        <input
          ref={inputRef}
          type="text"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          onPaste={keptSecrets.handlePaste}
          onKeyDown={(event) => {
            if (isImeOwnedKeyboardEvent(event)) {
              return
            }
            if (event.key === 'Escape') {
              event.preventDefault()
              setExpanded(false)
            } else if (event.key === 'Enter') {
              event.preventDefault()
              handleSend()
            }
          }}
          placeholder={t('pelago.focusCapsule.inputPlaceholder', 'Ask AI about this workspace...')}
          className="h-8 flex-1 bg-transparent px-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
        />

        <Button
          type="button"
          variant="default"
          size="icon-xs-round"
          disabled={!prompt.trim() && !keptSecrets.busy}
          onClick={handleSend}
          aria-label={t('pelago.focusCapsule.sendPrompt', 'Send prompt')}
        >
          <ArrowUp className="size-3.5" aria-hidden />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon-xs-round"
          onClick={handleExpandToFullChat}
          aria-label={t('pelago.focusCapsule.expandPane', 'Expand full AI chat pane')}
          title={t('pelago.focusCapsule.expandPane', 'Expand full AI chat pane')}
        >
          <PanelRightOpen className="size-3.5" aria-hidden />
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="icon-xs-round"
          onClick={() => setExpanded(false)}
          aria-label={t('pelago.focusCapsule.collapse', 'Collapse capsule')}
        >
          <Minimize2 className="size-3.5" aria-hidden />
        </Button>
      </div>
    </div>
  )
}
