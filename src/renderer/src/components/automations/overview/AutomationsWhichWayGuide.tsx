// Short top-of-page guide explaining when to use a scheduled task, event rule, workflow, or chat.
import { useId } from 'react'
import {
  ArrowRight,
  CalendarClock,
  ChevronRight,
  Compass,
  MessageSquare,
  Workflow,
  Zap,
  type LucideIcon
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  setPelagoAutomationsGuide,
  usePelagoOnboardingPreferences
} from '@/components/ztc-dashboard/pelago-onboarding-preferences'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab, useBots } from '@/lib/bot-catalog'
import { cn } from '@/lib/class-names'
import { findChiefBot } from '../../../../../shared/ztc-bots/pelago-org-tree'
import { openEventRule, openWorkflow } from './automatic-work-requests'

type GuideRow = {
  id: 'task' | 'rule' | 'workflow'
  icon: LucideIcon
  when: string
  kind: string
  actionLabel: string
  onSelect: () => void
  disabled?: boolean
}

export type AutomationsWhichWayGuideProps = {
  hasAutomaticWork: boolean
  canCreateTask: boolean
  onCreateTask: () => void
  onCreateRule?: () => void
  onCreateWorkflow?: () => void
}

const openNewEventRule = (): void => openEventRule(null)
const openNewWorkflow = (): void => openWorkflow(null)

export function AutomationsWhichWayGuide({
  hasAutomaticWork,
  canCreateTask,
  onCreateTask,
  onCreateRule = openNewEventRule,
  onCreateWorkflow = openNewWorkflow
}: AutomationsWhichWayGuideProps): React.JSX.Element {
  const t = useTranslate()
  const headingId = useId()
  const bots = useBots()
  const chief = findChiefBot(bots, { activeOnly: true })
  const { automationsGuide } = usePelagoOnboardingPreferences()
  const open = automationsGuide === 'auto' ? !hasAutomaticWork : automationsGuide === 'open'

  const rows: GuideRow[] = [
    {
      id: 'task',
      icon: CalendarClock,
      when: t('pelago.automatic.newTaskHint', 'At a set time (like a daily report at 9 AM)'),
      kind: t('pelago.automatic.newTask', 'Scheduled task'),
      actionLabel: t('pelago.automatic.whichWayNewTask', 'New scheduled task'),
      onSelect: onCreateTask,
      disabled: !canCreateTask
    },
    {
      id: 'rule',
      icon: Zap,
      when: t(
        'pelago.automatic.newRuleHint',
        'As soon as something happens (a task failed, another program sends a notice)'
      ),
      kind: t('pelago.automatic.newRule', 'Event rule'),
      actionLabel: t('pelago.automatic.whichWayNewRule', 'New event rule'),
      onSelect: onCreateRule
    },
    {
      id: 'workflow',
      icon: Workflow,
      when: t(
        'pelago.automatic.newWorkflowHint',
        'Several steps in order, with someone checking in between'
      ),
      kind: t('pelago.automatic.newWorkflow', 'Workflow'),
      actionLabel: t('pelago.automatic.whichWayNewWorkflow', 'New workflow'),
      onSelect: onCreateWorkflow
    }
  ]

  return (
    <section
      aria-labelledby={headingId}
      data-automations-which-way=""
      className="my-2 min-w-0 rounded-lg border border-border/70 bg-card/60 text-foreground"
    >
      <Collapsible
        open={open}
        onOpenChange={(nextOpen) => setPelagoAutomationsGuide(nextOpen ? 'open' : 'closed')}
      >
        <CollapsibleTrigger variant="summary">
          <span className="flex min-w-0 items-center gap-2 text-xs">
            <Compass className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span id={headingId} className="truncate font-medium text-foreground">
              {t('pelago.automatic.whichWayTitle', 'Which one to use when')}
            </span>
          </span>
          <ChevronRight
            className={cn(
              'size-3.5 shrink-0 text-muted-foreground transition-transform',
              open && 'rotate-90'
            )}
            aria-hidden="true"
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="border-t border-border/50 px-3 py-2.5">
            <ul className="divide-y divide-border/50">
              {rows.map(({ id, icon: Icon, when, kind, actionLabel, onSelect, disabled }) => (
                <li
                  key={id}
                  data-which-way-row={id}
                  className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2 first:pt-0 last:pb-0"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-2 text-xs leading-relaxed">
                    <Icon
                      className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 break-words">
                      <span className="text-muted-foreground">{when}</span>
                      <ArrowRight
                        className="mx-1.5 inline size-3 align-[-1px] text-muted-foreground/70"
                        aria-hidden="true"
                      />
                      <span className="font-medium text-foreground">{kind}</span>
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    disabled={disabled}
                    onClick={onSelect}
                    data-which-way-action={id}
                    className="shrink-0"
                  >
                    {actionLabel}
                  </Button>
                </li>
              ))}
            </ul>
            <div className="mt-2 space-y-1.5 border-t border-border/50 pt-2 text-xs text-muted-foreground">
              <p className="leading-relaxed">
                {t(
                  'pelago.automatic.whichWayOneOff',
                  'For a one-time job, just ask an employee directly in chat.'
                )}
              </p>
              {chief ? (
                <div
                  data-which-way-chief=""
                  className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5"
                >
                  <p className="min-w-0 flex-1 leading-relaxed text-foreground/90">
                    {t(
                      'pelago.automatic.whichWayAskChief',
                      'You can also tell {{name}} in one sentence, and they will fill it in for you to confirm.',
                      { name: chief.name }
                    )}
                  </p>
                  <Button
                    type="button"
                    variant="secondary"
                    size="xs"
                    onClick={() => void openBotHomeTab(chief)}
                    data-which-way-action="chief"
                    className="shrink-0"
                  >
                    <MessageSquare className="size-3.5" aria-hidden="true" />
                    {t('pelago.automatic.whichWayOpenChief', 'Open chat')}
                  </Button>
                </div>
              ) : null}
            </div>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </section>
  )
}
