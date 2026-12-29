// Natural-language Ask Chief command bar & global quick jump entry at the top of Pelago Home.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ClipboardList, Crown, Loader2, MessageSquare, Search, Send } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab, updateBot } from '@/lib/bot-catalog'
import { runWithFinally } from '@/lib/run-with-finally'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { usePelagoTopBarMounted } from '@/pelago-shell/pelago-topbar-context'
import { useAppStore } from '@/store/index'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../../shared/bot-types'
import { stopSendWithoutModel, toastBotSendFailure } from '../bots/bot-send-failure'
import { dispatchPelagoDelegation, type PelagoOrgRpcTarget } from '../pelago-org/pelago-org-client'
import { usePelagoOrgTerminology } from '../pelago-org/pelago-org-display'
import { askChiefStartersInEveryLanguage } from './pelago-ask-chief-starters'
import { deriveAskChiefDirectiveTitle } from './pelago-ask-chief-title'
import {
  getAskChiefDraftSnapshot,
  getServerAskChiefDraftSnapshot,
  readAskChiefDraft,
  subscribeAskChiefDraft,
  writeAskChiefDraft,
  type AskChiefDraftMode
} from './pelago-dashboard-session-storage'
import {
  PelagoAskChiefEmptyState,
  PelagoAskChiefPausedBanner,
  PelagoAskChiefQuickChips
} from './PelagoAskChiefEmptyState'

type AskMode = AskChiefDraftMode

export function PelagoAskChiefBar({
  hostId,
  chiefBot,
  target,
  onNavigateSection,
  onDispatched
}: {
  hostId?: string
  chiefBot: Bot | null
  target: PelagoOrgRpcTarget
  onNavigateSection: (section: ZtcDashboardSection) => void
  onDispatched: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const topBarMounted = usePelagoTopBarMounted()
  const terms = usePelagoOrgTerminology(undefined, hostId)
  const openModal = useAppStore((s) => s.openModal)
  const draftHostKey = hostId ?? 'default'
  const subscribeDraft = useCallback(
    (listener: () => void) => subscribeAskChiefDraft(draftHostKey, listener),
    [draftHostKey]
  )
  const getDraftSnapshot = useCallback(() => getAskChiefDraftSnapshot(draftHostKey), [draftHostKey])
  const { prompt, mode } = useSyncExternalStore(
    subscribeDraft,
    getDraftSnapshot,
    getServerAskChiefDraftSnapshot
  )
  const setPrompt = useCallback(
    (next: string) => writeAskChiefDraft(draftHostKey, next, readAskChiefDraft(draftHostKey).mode),
    [draftHostKey]
  )
  const setMode = useCallback(
    (next: AskMode) => writeAskChiefDraft(draftHostKey, readAskChiefDraft(draftHostKey).prompt, next),
    [draftHostKey]
  )
  const [submitting, setSubmitting] = useState(false)
  const [resuming, setResuming] = useState(false)
  const submittingRef = useRef(false)
  const resumingRef = useRef(false)
  const mountedRef = useRef(true)
  const chiefPaused = Boolean(chiefBot?.paused)
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const handleResumeChief = async () => {
    if (!chiefBot || resuming || resumingRef.current) { return }
    resumingRef.current = true
    setResuming(true)
    await runWithFinally(
      async () => {
        let resumed = false
        try {
          await updateBot(chiefBot, { paused: false })
          resumed = true
        } catch (err) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('pelago.home.askChief.resumeFailed', 'Failed to resume {{name}}.', { name: chiefBot.name })
          )
        }
        if (resumed) {
          toast.success(t('pelago.home.askChief.resumedToast', 'Resumed {{name}}.', { name: chiefBot.name }))
          if (mountedRef.current) { await onDispatched().catch(() => undefined) }
        }
      },
      () => {
        resumingRef.current = false
        if (mountedRef.current) { setResuming(false) }
      }
    )
  }

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    const trimmed = prompt.trim()
    if (!trimmed || !chiefBot || submitting || submittingRef.current) {
      return
    }
    if (chiefBot.paused) {
      toast.warning(
        t(
          'pelago.home.askChief.pausedToast',
          '{{name}} is currently paused. Resume first to send directives.',
          { name: chiefBot.name }
        )
      )
      return
    }
    // A suggestion such as "Please write a document for me about:" still needs its topic.
    if (/[:\uFF1A]$/u.test(trimmed) && !trimmed.includes('\n')) {
      toast.warning(t('pelago.home.askChief.finishSentence', 'Finish the sentence first, then send it.'))
      return
    }
    submittingRef.current = true
    setSubmitting(true)
    const submittedText = trimmed
    const submittedMode = mode
    const restoreDraft = () => {
      if (submittedMode === 'dispatch' && readAskChiefDraft(draftHostKey).prompt.trim().length === 0) {
        writeAskChiefDraft(draftHostKey, submittedText, submittedMode)
      }
    }
    await runWithFinally(
      async () => {
        try {
          if (submittedMode === 'dispatch') {
            // Optimistically clear before RPC so an Idle -> Active remount never reads the stale draft back.
            writeAskChiefDraft(draftHostKey, '', submittedMode)
          }
          if (await stopSendWithoutModel(chiefBot, target)) {
            restoreDraft()
            return
          }
          if (submittedMode === 'dispatch') {
            const title = deriveAskChiefDirectiveTitle(
              submittedText,
              askChiefStartersInEveryLanguage(t)
            )
            await dispatchPelagoDelegation(
              {
                toBot: chiefBot.id,
                title: title || t('ztc.home.askChief.defaultTaskTitle', 'Founder directive'),
                body: submittedText
              },
              target
            )
            if (mountedRef.current) {
              await onDispatched()
            }
            toast.success(
              t(
                'ztc.home.askChief.dispatchSuccess',
                '{{name}} has the task. You will be told when it is done.',
                { name: chiefBot.name, label: terms.chiefLabel }
              )
            )
          } else {
            let sentConfirmed = false
            const clearDraftOnSent = () => {
              sentConfirmed = true
              writeAskChiefDraft(draftHostKey, '', submittedMode)
            }
            const opened = await openBotHomeTab(chiefBot, {
              send: submittedText,
              onSent: clearDraftOnSent
            })
            if (opened) {
              if (!sentConfirmed) {
                clearDraftOnSent()
              }
            } else if (sentConfirmed) {
              toast.warning(
                t(
                  'pelago.home.askChief.sentButOpenFailed',
                  'Sent to {{name}}, but could not open its chat right now.',
                  { name: chiefBot.name }
                )
              )
            } else {
              toast.error(
                t('ztc.home.askChief.openChatFailed', 'Could not open {{name}}’s chat right now.', {
                  name: chiefBot.name
                })
              )
            }
          }
        } catch (err) {
          restoreDraft()
          toastBotSendFailure(err, chiefBot)
        }
      },
      () => {
        submittingRef.current = false
        if (mountedRef.current) {
          setSubmitting(false)
        }
      }
    )
  }

  if (!chiefBot) {
    return (
      <PelagoAskChiefEmptyState
        chiefLabel={terms.chiefLabel}
        topBarMounted={topBarMounted}
        onNavigateSection={onNavigateSection}
        onOpenModal={(modal) => openModal(modal)}
      />
    )
  }

  const modeTabClass = (active: boolean) =>
    active
      ? 'inline-flex items-center gap-1 rounded-md bg-card px-2 py-0.5 text-2xs font-medium text-foreground shadow-2xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none dark:bg-secondary dark:ring-1 dark:ring-border/80'
      : 'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-2xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'

  const looksLikeTaskInChat =
    mode === 'chat' && (prompt.includes('\n') || prompt.trim().length >= 50)
  const headingDuplicatesLabel =
    chiefBot.name.trim().toLowerCase() === terms.chiefLabel.trim().toLowerCase()
  const submitDisabledReason = chiefPaused
    ? t('pelago.home.askChief.pausedToast', '{{name}} is currently paused. Resume first to send directives.', { name: chiefBot.name })
    : prompt.trim().length === 0
      ? t('pelago.home.askChief.disabledNoMessageTooltip', 'Enter a task instruction before dispatching.')
      : undefined
  const submitButton = (
    <Button type="submit" size="sm" disabled={submitting || chiefPaused || prompt.trim().length === 0} title={!submitting ? submitDisabledReason : undefined}>
      {submitting ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> : <Send className="size-3.5" aria-hidden />}
      <span>{mode === 'dispatch' ? t('pelago.home.askChief.sendAssignTask', 'Dispatch Task') : t('ztc.home.askChief.sendChat', 'Send to {{label}}', { label: terms.chiefLabel })}</span>
    </Button>
  )

  return (
    <div className="pelago-hero-card flex flex-col gap-3 rounded-xl border border-primary/20 bg-card p-4 shadow-xs sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-foreground">
          <span
            className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary"
            aria-hidden
          >
            <Crown className="size-3.5" />
          </span>
          <span className="truncate">
            {headingDuplicatesLabel
              ? t('ztc.home.askChief.headingShort', 'Direct {{name}}', {
                  name: chiefBot.name
                })
              : t('ztc.home.askChief.heading', 'Direct {{label}} · {{name}}', {
                  label: terms.chiefLabel,
                  name: chiefBot.name
                })}
          </span>
          {chiefPaused ? (
            <Badge variant="warning">
              <span className="text-3xs">{t('pelago.home.askChief.pausedBadge', 'Paused')}</span>
            </Badge>
          ) : null}
        </div>
        <div className="flex items-center gap-1.5">
          <div
            role="group"
            aria-label={t('pelago.home.askChief.modeToggleAria', 'Command delivery mode')}
            className="inline-flex items-center gap-0.5 rounded-lg border border-border/65 bg-muted/45 p-0.5"
          >
            <button
              type="button"
              data-pelago-ask-mode="dispatch"
              aria-pressed={mode === 'dispatch'}
              onClick={() => setMode('dispatch')}
              className={modeTabClass(mode === 'dispatch')}
            >
              <ClipboardList className="size-3 shrink-0" aria-hidden />
              <span>{t('pelago.home.askChief.modeAssignTask', 'Assign Task')}</span>
            </button>
            <button
              type="button"
              data-pelago-ask-mode="chat"
              aria-pressed={mode === 'chat'}
              onClick={() => setMode('chat')}
              className={modeTabClass(mode === 'chat')}
            >
              <MessageSquare className="size-3 shrink-0" aria-hidden />
              <span>{t('pelago.home.askChief.modeDirectChat', 'Direct Chat')}</span>
            </button>
          </div>
          {!topBarMounted ? (
            <Button size="xs" variant="ghost" onClick={() => openModal('worktree-palette')}>
              <Search className="size-3" aria-hidden />
              <span>{t('ztc.home.askChief.quickJump', 'Quick Jump')}</span>
            </Button>
          ) : null}
        </div>
      </div>

      <div
        data-pelago-ask-mode-hint={mode}
        className="flex flex-wrap items-center justify-between gap-2 text-2xs text-muted-foreground"
      >
        <span>
          {mode === 'dispatch'
            ? t(
                'pelago.home.askChief.modeDispatchHint',
                'Progress and results appear on this page. You can accept them there or ask for changes.'
              )
            : t(
                'pelago.home.askChief.modeChatHint',
                'Opens {{name}}’s chat window directly for quick Q&A (does not create a Home Briefing task card).',
                { name: chiefBot.name }
              )}
        </span>
        {looksLikeTaskInChat ? (
          <button
            type="button"
            onClick={() => setMode('dispatch')}
            className="shrink-0 font-medium text-primary underline-offset-2 hover:underline"
          >
            {t('pelago.home.askChief.switchToDispatchHint', 'Switch to Assign Task')}
          </button>
        ) : null}
      </div>

      {chiefPaused ? (
        <PelagoAskChiefPausedBanner
          chiefName={chiefBot.name}
          resuming={resuming}
          onResume={() => void handleResumeChief()}
        />
      ) : null}

      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-wrap items-end gap-2">
        <Textarea
          rows={2}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !isImeOwnedKeyboardEvent(e)) {
              e.preventDefault()
              e.currentTarget.form?.requestSubmit()
            }
          }}
          disabled={submitting}
          placeholder={
            mode === 'dispatch'
              ? t(
                  'ztc.home.askChief.dispatchPlaceholder',
                  'Describe a task for {{name}}. You get a report when it is done…',
                  { name: chiefBot.name }
                )
              : t(
                  'ztc.home.askChief.chatPlaceholder',
                  'Ask "{{name}}" to coordinate employees, tune event rules, or update Shared Brain…',
                  { name: chiefBot.name }
                )
          }
          aria-label={t('ztc.home.askChief.inputAria', 'Directive for {{label}}', {
            label: terms.chiefLabel
          })}
          className="min-h-14 min-w-44 flex-1 resize-y"
        />
        {!submitting && submitDisabledReason ? (
          <TooltipProvider delayDuration={150}>
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex cursor-not-allowed" title={submitDisabledReason}>{submitButton}</span>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>{submitDisabledReason}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        ) : submitButton}
      </form>

      <PelagoAskChiefQuickChips
        disabled={submitting}
        onSelect={(nextMode, nextPrompt) => {
          writeAskChiefDraft(draftHostKey, nextPrompt, nextMode)
        }}
      />
    </div>
  )
}
