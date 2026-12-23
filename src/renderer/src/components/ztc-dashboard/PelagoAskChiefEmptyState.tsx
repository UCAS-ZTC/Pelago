// Empty-state hero card & quick-prompt/paused subparts for PelagoAskChiefBar.
import { AlertTriangle, ClipboardList, Crown, Loader2, MessageSquare, Play, Search, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { AskChiefDraftMode } from './pelago-dashboard-session-storage'

export function PelagoAskChiefPausedBanner({
  chiefName,
  resuming,
  onResume
}: {
  chiefName: string
  resuming: boolean
  onResume: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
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
            { name: chiefName }
          )}
        </span>
      </span>
      <Button type="button" size="xs" variant="outline" disabled={resuming} onClick={onResume}>
        {resuming ? <Loader2 className="size-3 animate-spin" aria-hidden /> : <Play className="size-3" aria-hidden />}
        <span>{t('pelago.home.askChief.resumeBtn', 'Resume')}</span>
      </Button>
    </div>
  )
}

export function PelagoAskChiefQuickChips({
  disabled,
  onSelect
}: {
  disabled: boolean
  onSelect: (mode: AskChiefDraftMode, prompt: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const quickPrompts: readonly { id: string; mode: AskChiefDraftMode; label: string; prompt: string }[] = [
    {
      id: 'code-task',
      mode: 'dispatch',
      label: t('pelago.home.askChief.chipCodeTaskShort', 'Assign code & test task'),
      prompt: t(
        'pelago.home.askChief.chipCodeTask',
        'Assign engineering to implement the requested fix on an isolated branch, run tests, and report the diff for review.'
      )
    },
    {
      id: 'summary',
      mode: 'dispatch',
      label: t('pelago.home.askChief.chipSummaryShort', 'Daily summary & blockers'),
      prompt: t(
        'ztc.home.askChief.chipSummary',
        'Summarize today’s progress across employees and highlight active blockers.'
      )
    },
    {
      id: 'event-rule',
      mode: 'dispatch',
      label: t('pelago.home.askChief.chipEventRuleShort', 'Failure alert rule'),
      prompt: t(
        'ztc.home.askChief.chipEventRule',
        'Create an event rule that notifies you whenever any subordinate task fails.'
      )
    },
    {
      id: 'quick-chat',
      mode: 'chat',
      label: t('pelago.home.askChief.chipQuickChatShort', 'Quick Q&A: team status'),
      prompt: t(
        'pelago.home.askChief.chipQuickChat',
        'Briefly tell me what each employee is currently responsible for and whether anyone is idle.'
      )
    }
  ]

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {quickPrompts.map((chip) => (
        <button
          key={chip.id}
          type="button"
          disabled={disabled}
          title={chip.prompt}
          onClick={() => onSelect(chip.mode, chip.prompt)}
          className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-border/75 bg-muted/40 px-2.5 py-1 text-2xs font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/10 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none"
        >
          {chip.mode === 'dispatch' ? (
            <ClipboardList className="size-2.5 shrink-0 text-primary/75" aria-hidden />
          ) : (
            <MessageSquare className="size-2.5 shrink-0 text-muted-foreground" aria-hidden />
          )}
          <span className="truncate">{chip.label}</span>
        </button>
      ))}
    </div>
  )
}

export function PelagoAskChiefEmptyState({
  chiefLabel,
  topBarMounted,
  onNavigateSection,
  onOpenModal
}: {
  chiefLabel: string
  topBarMounted: boolean
  onNavigateSection: (section: ZtcDashboardSection) => void
  onOpenModal: (modal: 'bot-templates' | 'worktree-palette') => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="pelago-hero-card flex h-full flex-col justify-between gap-4 rounded-xl border border-primary/20 bg-card p-4 shadow-xs sm:p-5">
      <div className="flex min-w-0 items-start gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
          <Crown className="size-4" aria-hidden />
        </div>
        <div className="min-w-0 space-y-1">
          <div className="text-sm font-semibold text-foreground">
            {t('ztc.home.askChief.noChiefTitle', 'No {{label}} assigned yet', {
              label: chiefLabel
            })}
          </div>
          <div className="max-w-2xl text-xs leading-relaxed text-muted-foreground">
            {t(
              'ztc.home.askChief.noChiefDesc',
              'Assign a {{label}} to orchestrate bots, update shared configs, and supervise tasks in natural language.',
              { label: chiefLabel }
            )}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => onNavigateSection('org')}>
          <Crown className="size-3.5" aria-hidden />
          <span>
            {t('ztc.home.askChief.assignChiefBtn', 'Assign {{label}}', {
              label: chiefLabel
            })}
          </span>
        </Button>
        <Button size="sm" variant="outline" onClick={() => onOpenModal('bot-templates')}>
          <Sparkles className="size-3.5" aria-hidden />
          <span>{t('ztc.home.askChief.browseTemplates', 'Bot Templates')}</span>
        </Button>
        {!topBarMounted ? (
          <Button size="sm" variant="ghost" onClick={() => onOpenModal('worktree-palette')}>
            <Search className="size-3.5" aria-hidden />
            <span>{t('ztc.home.askChief.quickJump', 'Quick Jump')}</span>
          </Button>
        ) : null}
      </div>
    </div>
  )
}
