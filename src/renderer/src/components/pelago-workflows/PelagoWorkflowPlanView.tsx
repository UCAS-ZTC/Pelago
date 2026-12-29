// A workflow in plain words: what for, when, who does what, what to mind, and what the employee decided alone.
import { Clock, Coins, House, ListChecks, MessageSquare } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { formatPipelineCostCapUsd } from '@/components/pelago-pipelines/pelago-pipeline-status-styles'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoWorkflowPlan } from '../../../../shared/ztc-bots/pelago-workflow-plan'
import { PelagoFoldedText } from './PelagoFoldedText'
import { PelagoWorkflowPlanStepRow } from './PelagoWorkflowPlanStepRow'
import type { WorkflowChanges } from './pelago-workflow-plan-changes'
import { workflowWhenWords } from './pelago-workflow-plan-words'

/** The names of the steps; one used twice also carries which time it is. */
function keysOfSteps(steps: PelagoWorkflowPlan['steps']): string[] {
  const seen = new Map<string, number>()
  return steps.map(({ title }) => {
    const times = (seen.get(title) ?? 0) + 1
    seen.set(title, times)
    return `${title}#${times}`
  })
}

function PlanFact({
  icon: Icon,
  children
}: {
  icon: typeof Clock
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="flex min-w-0 items-start gap-2 text-xs text-foreground">
      <Icon className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">{children}</div>
    </div>
  )
}

function PlanList({
  title,
  lines
}: {
  title: string
  lines: readonly string[]
}): React.JSX.Element {
  return (
    <section aria-label={title} className="min-w-0 space-y-1">
      <h4 className="text-xs font-semibold text-foreground">{title}</h4>
      <ul className="list-disc space-y-0.5 pl-4 text-xs leading-relaxed text-foreground marker:text-muted-foreground">
        {lines.map((line) => (
          <li key={line} className="[overflow-wrap:anywhere]">
            {line}
          </li>
        ))}
      </ul>
    </section>
  )
}

export function PelagoWorkflowPlanView({
  plan,
  bots,
  complete = true,
  brief = false,
  changes = null
}: {
  plan: PelagoWorkflowPlan
  bots: readonly Bot[]
  /** False when the workflow has more to it than these steps can say. */
  complete?: boolean
  /** Only when it runs and the names of its steps. */
  brief?: boolean
  /** What is different from the version in use now. */
  changes?: WorkflowChanges | null
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const words = { t, intlLocale }
  const stepKeys = keysOfSteps(plan.steps)
  const stepsTitle = t('pelago.workflows.plan.steps', 'Steps')
  return (
    <div className="flex min-w-0 flex-col gap-3" data-workflow-plan={brief ? 'brief' : 'full'}>
      {plan.goal ? (
        <PelagoFoldedText text={plan.goal} className="text-sm leading-relaxed text-foreground" />
      ) : null}

      <div className="flex min-w-0 flex-col gap-1.5">
        <PlanFact icon={Clock}>
          <span className="inline-flex max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span>{workflowWhenWords(plan.schedule, words)}</span>
            {changes?.before ? (
              <Badge variant="warning">{t('pelago.workflows.change.changed', 'Changed')}</Badge>
            ) : null}
          </span>
          {changes?.before ? (
            <p className="text-2xs text-muted-foreground">
              {t('pelago.workflows.change.whenBefore', 'Now: {{when}}', {
                when: workflowWhenWords(changes.before.schedule, words)
              })}
            </p>
          ) : null}
        </PlanFact>
        {!brief && plan.showOnHome ? (
          <PlanFact icon={House}>
            {t('pelago.workflows.plan.onHome', 'The result appears on Home')}
          </PlanFact>
        ) : null}
        {!brief && plan.reportInChat ? (
          <PlanFact icon={MessageSquare}>
            {t(
              'pelago.workflows.plan.reportInChat',
              'After each run you get a short report in the chat'
            )}
          </PlanFact>
        ) : null}
        {!brief && plan.maxTotalCostUsd !== null ? (
          <PlanFact icon={Coins}>
            {t(
              'pelago.workflows.plan.costCap',
              'Spends at most ${{usd}} each time, then it stops',
              {
                usd: formatPipelineCostCapUsd(plan.maxTotalCostUsd)
              }
            )}
          </PlanFact>
        ) : null}
        {brief && plan.questions.length > 0 ? (
          <PlanFact icon={ListChecks}>
            {t('pelago.workflows.plan.youFillIn', 'You fill in before each run: {{what}}', {
              what: new Intl.ListFormat(intlLocale, { type: 'conjunction' }).format(plan.questions)
            })}
          </PlanFact>
        ) : null}
      </div>

      <section aria-label={stepsTitle} className="min-w-0 space-y-1.5">
        {brief ? null : <h4 className="text-xs font-semibold text-foreground">{stepsTitle}</h4>}
        <ol className={brief ? 'flex flex-col gap-2' : 'flex flex-col gap-3'}>
          {plan.steps.map((step, index) => (
            <PelagoWorkflowPlanStepRow
              key={stepKeys[index]}
              step={step}
              number={index + 1}
              bots={bots}
              brief={brief}
              change={changes?.steps[index]}
            />
          ))}
        </ol>
        {changes && changes.removed.length > 0 ? (
          <p className="text-xs text-muted-foreground">
            {t('pelago.workflows.change.removed', 'No longer done: {{steps}}', {
              steps: new Intl.ListFormat(intlLocale, { type: 'conjunction' }).format(
                changes.removed
              )
            })}
          </p>
        ) : null}
        {complete ? null : (
          <p className="text-2xs leading-relaxed text-muted-foreground">
            {t(
              'pelago.workflows.plan.notComplete',
              'This workflow has special rules, so only its main steps are listed here. “Edit it myself” shows everything.'
            )}
          </p>
        )}
      </section>

      {brief ? null : (
        <>
          {plan.cautions.length > 0 ? (
            <PlanList
              title={t('pelago.workflows.plan.cautions', 'What everybody has to mind')}
              lines={plan.cautions}
            />
          ) : null}
          {plan.questions.length > 0 ? (
            <PlanList
              title={t('pelago.workflows.plan.questions', 'What you fill in before each run')}
              lines={plan.questions}
            />
          ) : null}
          {plan.assumptions.length > 0 ? (
            <div
              data-workflow-assumptions=""
              className="min-w-0 space-y-1 rounded-lg border border-status-warning-border bg-status-warning-background px-3 py-2.5"
            >
              <PlanList
                title={t('pelago.workflows.plan.assumptions', 'Decided by the employee for you')}
                lines={plan.assumptions}
              />
              <p className="text-2xs text-muted-foreground">
                {t(
                  'pelago.workflows.plan.assumptionsHint',
                  'You did not say these. Please check them; “Ask for changes” if one is wrong.'
                )}
              </p>
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}
