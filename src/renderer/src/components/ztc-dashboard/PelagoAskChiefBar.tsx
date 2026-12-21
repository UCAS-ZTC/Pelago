// Natural-language Ask Chief command bar & global quick jump entry at the top of Pelago Home.
import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Crown, Loader2, Play, Search, Send, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab, updateBot } from '@/lib/bot-catalog'
import { runWithFinally } from '@/lib/run-with-finally'
import { usePelagoTopBarMounted } from '@/pelago-shell/pelago-topbar-context'
import { useAppStore } from '@/store/index'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../../shared/bot-types'
import { dispatchPelagoDelegation, type PelagoOrgRpcTarget } from '../pelago-org/pelago-org-client'
import { usePelagoOrgTerminology } from '../pelago-org/pelago-org-display'
import {
  deriveAskChiefDirectiveTitle,
  readAskChiefDraft,
  writeAskChiefDraft,
  type AskChiefDraftMode
} from './pelago-dashboard-session-storage'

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
  const [initialDraft] = useState(() => readAskChiefDraft(draftHostKey))
  const [prompt, setPrompt] = useState(initialDraft.prompt)
  const [mode, setMode] = useState<AskMode>(initialDraft.mode)
  const [submitting, setSubmitting] = useState(false)
  const [resuming, setResuming] = useState(false)
  const submittingRef = useRef(false)
  const resumingRef = useRef(false)
  const mountedRef = useRef(true)
  const chiefPaused = Boolean(chiefBot?.paused)

  useEffect(() => {
    writeAskChiefDraft(draftHostKey, prompt, mode)
  }, [draftHostKey, mode, prompt])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const quickPrompts = [
    {
      id: 'summary',
      label: t('pelago.home.askChief.chipSummaryShort', 'Daily summary & blockers'),
      prompt: t('ztc.home.askChief.chipSummary', 'Summarize today’s progress across employees and highlight active blockers.')
    },
    {
      id: 'event-rule',
      label: t('pelago.home.askChief.chipEventRuleShort', 'Failure alert rule'),
      prompt: t('ztc.home.askChief.chipEventRule', 'Create an event rule that notifies you whenever any subordinate task fails.')
    },
    {
      id: 'shared-soul',
      label: t('pelago.home.askChief.chipSharedSoulShort', 'Audit shared instructions'),
      prompt: t('ztc.home.askChief.chipSharedSoul', 'Review our team shared instructions and suggest improvements for consistency.')
    }
  ]

  const handleResumeChief = async () => {
    if (!chiefBot || resuming || resumingRef.current) {
      return
    }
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
              : t('pelago.home.askChief.resumeFailed', 'Failed to resume {{name}}.', {
                  name: chiefBot.name
                })
          )
        }
        if (resumed) {
          toast.success(
            t('pelago.home.askChief.resumedToast', 'Resumed {{name}}.', { name: chiefBot.name })
          )
          if (mountedRef.current) {
            await onDispatched().catch(() => undefined)
          }
        }
      },
      () => {
        resumingRef.current = false
        if (mountedRef.current) {
          setResuming(false)
        }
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
          '{{name}} is currently paused. Resume {{name}} first to send directives.',
          { name: chiefBot.name }
        )
      )
      return
    }
    submittingRef.current = true
    setSubmitting(true)
    await runWithFinally(
      async () => {
        try {
          if (mode === 'dispatch') {
            const title = deriveAskChiefDirectiveTitle(trimmed)
            await dispatchPelagoDelegation(
              {
                toBot: chiefBot.id,
                title: title || t('ztc.home.askChief.defaultTaskTitle', 'Owner directive'),
                body: trimmed
              },
              target
            )
            // Always clear persisted draft synchronously so an immediate unmount cannot resurrect it.
            writeAskChiefDraft(draftHostKey, '', mode)
            if (mountedRef.current) {
              setPrompt('')
              await onDispatched()
            }
            toast.success(
              t(
                'ztc.home.askChief.dispatchSuccess',
                'Dispatched to {{name}} with zero-token event supervision.',
                { name: chiefBot.name, label: terms.chiefLabel }
              )
            )
          } else {
            let sentConfirmed = false
            const clearDraftOnSent = () => {
              sentConfirmed = true
              writeAskChiefDraft(draftHostKey, '', mode)
              if (mountedRef.current) {
                setPrompt('')
              }
            }
            const opened = await openBotHomeTab(chiefBot, {
              send: trimmed,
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
          toast.error(
            err instanceof Error
              ? err.message
              : t('ztc.home.askChief.submitFailed', 'Failed to send directive to {{label}}.', {
                  label: terms.chiefLabel
                })
          )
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
      <div className="pelago-hero-card flex h-full flex-col justify-between gap-4 rounded-xl border border-primary/20 bg-card p-4 shadow-xs sm:p-5">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Crown className="size-4" aria-hidden />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="text-sm font-semibold text-foreground">
              {t('ztc.home.askChief.noChiefTitle', 'No {{label}} assigned yet', {
                label: terms.chiefLabel
              })}
            </div>
            <div className="max-w-2xl text-xs leading-relaxed text-muted-foreground">
              {t(
                'ztc.home.askChief.noChiefDesc',
                'Assign a {{label}} to orchestrate bots, update shared configs, and supervise tasks in natural language.',
                { label: terms.chiefLabel }
              )}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => onNavigateSection('org')}>
            <Crown className="size-3.5" aria-hidden />
            <span>
              {t('ztc.home.askChief.assignChiefBtn', 'Assign {{label}}', {
                label: terms.chiefLabel
              })}
            </span>
          </Button>
          <Button size="sm" variant="outline" onClick={() => openModal('bot-templates')}>
            <Sparkles className="size-3.5" aria-hidden />
            <span>{t('ztc.home.askChief.browseTemplates', 'Bot Templates')}</span>
          </Button>
          {!topBarMounted ? (
            <Button size="sm" variant="ghost" onClick={() => openModal('worktree-palette')}>
              <Search className="size-3.5" aria-hidden />
              <span>{t('ztc.home.askChief.quickJump', 'Quick Jump')}</span>
            </Button>
          ) : null}
        </div>
      </div>
    )
  }

  const modeTabClass = (active: boolean) =>
    active
      ? 'rounded-md bg-card px-2 py-0.5 text-2xs font-medium text-foreground shadow-2xs transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none dark:bg-secondary dark:ring-1 dark:ring-border/80'
      : 'rounded-md px-2 py-0.5 text-2xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none'

  return (
    <div className="pelago-hero-card flex flex-col gap-3.5 rounded-xl border border-primary/20 bg-card p-4 shadow-xs sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-foreground">
          <span
            className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-primary/12 text-primary"
            aria-hidden
          >
            <Crown className="size-3.5" />
          </span>
          <span className="truncate">
            {t('ztc.home.askChief.heading', 'Direct {{label}} · {{name}}', {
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
          <div className="inline-flex items-center gap-0.5 rounded-lg border border-border/65 bg-muted/45 p-0.5">
            <button
              type="button"
              aria-pressed={mode === 'chat'}
              onClick={() => setMode('chat')}
              className={modeTabClass(mode === 'chat')}
            >
              {t('ztc.home.askChief.modeChat', 'Chat')}
            </button>
            <button
              type="button"
              aria-pressed={mode === 'dispatch'}
              onClick={() => setMode('dispatch')}
              className={modeTabClass(mode === 'dispatch')}
            >
              {t('ztc.home.askChief.modeDispatch', 'Supervised Dispatch')}
            </button>
          </div>
          {!topBarMounted ? (
            <Button size="xs" variant="ghost" onClick={() => openModal('worktree-palette')}>
              <Search className="size-3" />
              <span>{t('ztc.home.askChief.quickJump', 'Quick Jump')}</span>
            </Button>
          ) : null}
        </div>
      </div>

      {chiefPaused ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-status-warning-border bg-status-warning-background px-3 py-2 text-xs text-foreground"
        >
          <span className="inline-flex items-center gap-1.5">
            <AlertTriangle className="size-3.5 shrink-0 text-status-warning" aria-hidden />
            <span>
              {t(
                'pelago.home.askChief.pausedBanner',
                '{{name}} is paused. Resume before dispatching supervised objectives or starting a new turn.',
                { name: chiefBot.name }
              )}
            </span>
          </span>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={resuming}
            onClick={() => void handleResumeChief()}
          >
            {resuming ? (
              <Loader2 className="size-3 animate-spin" aria-hidden />
            ) : (
              <Play className="size-3" aria-hidden />
            )}
            <span>{t('pelago.home.askChief.resumeBtn', 'Resume')}</span>
          </Button>
        </div>
      ) : null}

      <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-wrap items-center gap-2">
        <Input
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          disabled={submitting}
          placeholder={
            mode === 'dispatch'
              ? t(
                  'ztc.home.askChief.dispatchPlaceholder',
                  'Dispatch a supervised objective to {{name}} (auto-harvest & fail-fast)…',
                  { name: chiefBot.name }
                )
              : t(
                  'ztc.home.askChief.chatPlaceholder',
                  'Ask {{name}} to coordinate bots, update rules, or configure team defaults…',
                  { name: chiefBot.name }
                )
          }
          aria-label={t('ztc.home.askChief.inputAria', 'Directive for {{label}}', {
            label: terms.chiefLabel
          })}
          className="min-w-44 flex-1"
        />
        <Button
          type="submit"
          size="sm"
          disabled={submitting || chiefPaused || prompt.trim().length === 0}
        >
          {submitting ? (
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
          ) : (
            <Send className="size-3.5" aria-hidden />
          )}
          <span>
            {mode === 'dispatch'
              ? t('ztc.home.askChief.sendDispatch', 'Dispatch')
              : t('ztc.home.askChief.sendChat', 'Send to {{label}}', {
                  label: terms.chiefLabel
                })}
          </span>
        </Button>
      </form>

      <div className="flex flex-wrap items-center gap-1.5">
        {quickPrompts.map((chip) => (
          <button
            key={chip.id}
            type="button"
            disabled={submitting}
            title={chip.prompt}
            onClick={() => setPrompt(chip.prompt)}
            className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-border/75 bg-muted/40 px-2.5 py-1 text-2xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none"
          >
            <Sparkles className="size-2.5 shrink-0 text-primary/75" aria-hidden />
            <span className="truncate">{chip.label}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
