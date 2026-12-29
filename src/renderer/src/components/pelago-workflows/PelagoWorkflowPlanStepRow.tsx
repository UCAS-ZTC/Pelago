// One step of a workflow plan: who does what, with which tools, who checks it, and whether it waits for the owner.
import { AlertTriangle, Hand, ShieldCheck, User } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import type { Bot } from '../../../../shared/bot-types'
import type {
  PelagoWorkflowPlanStep,
  PelagoWorkflowTool
} from '../../../../shared/ztc-bots/pelago-workflow-plan'
import { PelagoFoldedText } from './PelagoFoldedText'
import { PelagoWorkflowOwnToolList } from './PelagoWorkflowOwnToolList'
import { OWN_TOOL_ICONS, ownToolsOfStep } from './pelago-workflow-own-tools'
import type { WorkflowStepChange } from './pelago-workflow-plan-changes'
import { workflowToolIcon, workflowToolWords } from './pelago-workflow-plan-words'

function nameNow(botId: string, planned: string, bots: readonly Bot[], t: Translate): string {
  const bot = bots.find((entry) => entry.id === botId)
  return bot?.paused
    ? t('pelago.workflows.plan.pausedEmployee', '{{name}} (paused)', { name: bot.name })
    : (bot?.name ?? planned)
}

function ToolList({ tools }: { tools: readonly PelagoWorkflowTool[] }): React.JSX.Element {
  const t = useTranslate()
  // "Writing only" beside a tool would contradict it.
  const used = tools.filter((tool) => tool !== 'none')
  const shown = used.length > 0 ? used : tools
  return (
    <>
      {shown.map((tool) => {
        const Icon = workflowToolIcon(tool)
        return (
          <span key={tool} className="inline-flex items-center gap-1">
            <Icon className="size-3 shrink-0" aria-hidden />
            {workflowToolWords(tool, t)}
          </span>
        )
      })}
    </>
  )
}

function Line({
  icon: Icon,
  children
}: {
  icon: typeof ShieldCheck
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="flex min-w-0 items-start gap-1.5 text-xs text-foreground">
      <Icon className="mt-0.5 size-3 shrink-0 text-primary" aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

function ReviewLine({
  review,
  bots
}: {
  review: NonNullable<PelagoWorkflowPlanStep['review']>
  bots: readonly Bot[]
}): React.JSX.Element {
  const t = useTranslate()
  const name = nameNow(review.employeeBotId, review.employeeName, bots, t)
  return (
    <Line icon={ShieldCheck}>
      <PelagoFoldedText
        text={t('pelago.workflows.plan.checkedBy', '{{name}} checks: {{criteria}}', {
          name,
          criteria: review.criteria
        })}
      />
      <p className="text-2xs text-muted-foreground">
        {review.ifStillFailing === 'use_last'
          ? t(
              'pelago.workflows.plan.roundsThenLast',
              'At most {{count}} tries. If it still fails, the last version is used.',
              { count: review.maxRounds }
            )
          : t(
              'pelago.workflows.plan.roundsThenAsk',
              'At most {{count}} tries. If it still fails, it stops and asks you.',
              { count: review.maxRounds }
            )}
      </p>
      {review.ownTools?.length ? (
        <div className="mt-1.5">
          <PelagoWorkflowOwnToolList tools={review.ownTools} />
        </div>
      ) : null}
    </Line>
  )
}

export function PelagoWorkflowPlanStepRow({
  step,
  number,
  bots,
  change = 'same',
  brief
}: {
  step: PelagoWorkflowPlanStep
  number: number
  bots: readonly Bot[]
  change?: WorkflowStepChange
  /** One or two lines: the name of the step, who does it and with what. */
  brief: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const ownTools = ownToolsOfStep(step)
  return (
    <li className="flex min-w-0 gap-2.5" data-workflow-step-change={change}>
      <span
        aria-hidden
        className="mt-px flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-2xs font-semibold text-primary tabular-nums"
      >
        {number}
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
          <span className="min-w-0 text-xs font-semibold text-foreground [overflow-wrap:anywhere]">
            {step.title}
          </span>
          {change === 'same' ? null : (
            <Badge variant="warning">
              {change === 'new'
                ? t('pelago.workflows.change.new', 'New')
                : t('pelago.workflows.change.changed', 'Changed')}
            </Badge>
          )}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 text-2xs text-muted-foreground">
          <span className="inline-flex min-w-0 items-center gap-1 text-foreground">
            <User className="size-3 shrink-0 text-muted-foreground" aria-hidden />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {nameNow(step.employeeBotId, step.employeeName, bots, t)}
            </span>
          </span>
          <ToolList tools={step.tools} />
          {brief
            ? ownTools.map((tool) => {
                const Icon = OWN_TOOL_ICONS[tool.kind]
                return (
                  <span
                    key={`${tool.kind}:${tool.name}`}
                    className="inline-flex items-center gap-1"
                  >
                    <Icon className="size-3 shrink-0" aria-hidden />
                    {tool.name}
                  </span>
                )
              })
            : null}
          {brief && step.review ? (
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className="size-3 shrink-0" aria-hidden />
              {t('pelago.workflows.plan.isChecked', '{{name}} checks it', {
                name: nameNow(step.review.employeeBotId, step.review.employeeName, bots, t)
              })}
            </span>
          ) : null}
          {brief && step.askOwnerAfter ? (
            <span className="inline-flex items-center gap-1">
              <Hand className="size-3 shrink-0" aria-hidden />
              {t('pelago.workflows.plan.waitsForYou', 'Waits for your OK')}
            </span>
          ) : null}
        </div>
        {brief ? null : (
          <>
            {step.task ? (
              <PelagoFoldedText
                text={step.task}
                className="text-xs leading-relaxed text-foreground"
              />
            ) : null}
            {step.how ? (
              <PelagoFoldedText
                text={t('pelago.workflows.plan.how', 'How: {{how}}', { how: step.how })}
                className="text-xs leading-relaxed text-muted-foreground"
              />
            ) : null}
            {ownTools.length > 0 ? <PelagoWorkflowOwnToolList tools={ownTools} /> : null}
            {step.cautions.map((caution) => (
              <Line key={caution} icon={AlertTriangle}>
                <p className="[overflow-wrap:anywhere]">{caution}</p>
              </Line>
            ))}
            {step.review ? <ReviewLine review={step.review} bots={bots} /> : null}
            {step.askOwnerAfter ? (
              <Line icon={Hand}>
                <p>
                  {t(
                    'pelago.workflows.plan.askOwnerAfter',
                    'Then it stops and shows you the result. It goes on once you agree.'
                  )}
                </p>
              </Line>
            ) : null}
          </>
        )}
      </div>
    </li>
  )
}
