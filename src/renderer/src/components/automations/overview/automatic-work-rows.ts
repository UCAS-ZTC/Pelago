// Work that runs by itself but is not a scheduled task, as rows for the Automations page: workflows,
// event rules and briefings. Scheduled tasks keep their own rows; upkeep has its own section.
import type { Translate } from '@/i18n/use-translate'
import { getUiWeekdayNames } from '@/i18n/weekday-names'
import { pelagoTaskStateLabel } from '@/components/pelago-pipelines/pelago-pipeline-status-styles'
import { translateEventTriggerLabel } from '@/components/ztc-events/ZtcEventRulePresets'
import type { Bot } from '../../../../../shared/bot-types'
import type { AutomationLastRunTone } from '../../../../../shared/automation-last-run'
import { describeAutomationSchedule } from '../../../../../shared/automations/scheduling/automation-schedules'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineNode,
  PelagoPipelineRun
} from '../../../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  computeNextPipelineCronRun,
  expandPipelineCron
} from '../../../../../shared/ztc-bots/pelago-pipeline-cron'
import { resolveDynamicOrgBotTarget } from '../../../../../shared/ztc-bots/pelago-org-tree'
import type { ZtcEventRoute, ZtcEventRule, ZtcEventRuleLastRuns } from '../../../../../shared/ztc-events/ztc-event-types'
import {
  formatUiAutomationScheduleDescriptor,
  formatUiScheduleTime
} from '../details/automation-schedule-label'
import type { AutomationLastRunSnapshot } from '../listing/automation-list-last-run'

export type AutomaticWorkKind = 'workflow' | 'rule' | 'briefing'

export type AutomaticWorkRow = {
  id: string
  kind: AutomaticWorkKind
  name: string
  /** When it runs, in words. */
  when: string
  /** Who does it, or where the result goes. */
  who: string
  on: boolean
  nextAt: number | null
  last: AutomationLastRunSnapshot | null
  /** Why it does not run although nobody turned it off. */
  problem: string | null
}

export type AutomaticWorkWords = { t: Translate; intlLocale: string }

const RUN_TONES: Record<PelagoPipelineRun['status'], AutomationLastRunTone> = {
  submitted: 'running',
  working: 'running',
  'input-required': 'running',
  completed: 'succeeded',
  failed: 'failed',
  canceled: 'skipped'
}

const NEVER_RAN: AutomationLastRunSnapshot = { at: null, tone: 'never', statusLabel: '' }

function joined(names: readonly string[], intlLocale: string, type: 'conjunction' | 'disjunction'): string {
  return new Intl.ListFormat(intlLocale, { type }).format(names)
}

function pipelineBotTargets(node: PelagoPipelineNode): string[] {
  switch (node.kind) {
    case 'agent_step':
      return [node.botTarget]
    case 'sequence':
      return node.steps.flatMap(pipelineBotTargets)
    case 'parallel':
      return node.branches.flatMap(pipelineBotTargets)
    case 'loop':
      return node.body.flatMap(pipelineBotTargets)
    default:
      return []
  }
}

/** "Ada and Ben", "Ada, Ben and 2 more"; empty when no step names an employee that is here. */
function workflowPeople(
  pipeline: PelagoPipelineDefinition,
  bots: readonly Bot[],
  { t, intlLocale }: AutomaticWorkWords
): string {
  const names = [
    ...new Set(
      pipelineBotTargets(pipeline.rootNode).flatMap((target) => {
        const bot = resolveDynamicOrgBotTarget(bots, target)
        return bot ? [bot.name] : []
      })
    )
  ]
  return names.length > 3
    ? t('pelago.automatic.namesAndMore', '{{names}} and {{count}} more', {
        names: names.slice(0, 2).join(', '),
        count: names.length - 2
      })
    : joined(names, intlLocale, 'conjunction')
}

export function cronInWords(cron: string, { t, intlLocale }: AutomaticWorkWords): string {
  const descriptor = describeAutomationSchedule(expandPipelineCron(cron))
  return descriptor.kind === 'custom' || descriptor.kind === 'invalid'
    ? t('pelago.automatic.customTimes', 'At times you set')
    : formatUiAutomationScheduleDescriptor(descriptor, t, intlLocale)
}

function workflowLastRun(run: PelagoPipelineRun | undefined, t: Translate): AutomationLastRunSnapshot {
  return run
    ? {
        at: run.settledAt ?? run.startedAt ?? run.createdAt,
        tone: RUN_TONES[run.status],
        statusLabel: pelagoTaskStateLabel(t, run.status, run.pausedReason)
      }
    : NEVER_RAN
}

export function workflowRows(
  input: {
    pipelines: readonly PelagoPipelineDefinition[]
    /** Newest first. */
    runs: readonly PelagoPipelineRun[]
    rules: readonly ZtcEventRule[]
    bots: readonly Bot[]
    now: number
  },
  words: AutomaticWorkWords
): AutomaticWorkRow[] {
  const { t } = words
  const startedByRule = new Map<string, string>()
  for (const rule of input.rules) {
    for (const { action } of rule.routes) {
      if (rule.enabled && action.kind === 'run_pipeline' && !startedByRule.has(action.pipelineId)) {
        startedByRule.set(action.pipelineId, rule.name)
      }
    }
  }
  return input.pipelines.map((pipeline) => {
    const schedule = pipeline.schedule?.enabled ? pipeline.schedule : null
    const rule = startedByRule.get(pipeline.pipelineId)
    let nextAt: number | null = null
    if (schedule && pipeline.enabled) {
      try {
        nextAt = computeNextPipelineCronRun(schedule.cron, input.now, schedule.timezone)
      } catch {
        // A time saved by another version that this one cannot read: the row still says it is set.
      }
    }
    return {
      id: pipeline.pipelineId,
      kind: 'workflow',
      name: pipeline.name,
      when: schedule
        ? cronInWords(schedule.cron, words)
        : rule
          ? t('pelago.automatic.byRule', 'When the rule “{{name}}” applies', { name: rule })
          : t('pelago.automatic.byHand', 'When you start it'),
      who: workflowPeople(pipeline, input.bots, words),
      on: pipeline.enabled,
      nextAt,
      last: workflowLastRun(
        input.runs.find((run) => run.pipelineId === pipeline.pipelineId),
        t
      ),
      problem: null
    }
  })
}

function routeInWords(route: ZtcEventRoute, bots: readonly Bot[], t: Translate): string {
  const { action } = route
  switch (action.kind) {
    case 'wake_bot': {
      const bot = resolveDynamicOrgBotTarget(bots, action.botId)
      return bot
        ? t('pelago.events.flow.wakeBot', 'Ask {{name}}', { name: bot.name })
        : t('pelago.automatic.employeeGone', 'An employee who is no longer here')
    }
    case 'patch_card':
    case 'upsert_card':
      return t('pelago.automatic.updatesCard', 'Updates a card on Home')
    case 'run_automation':
      return t('pelago.automatic.runsTask', 'Runs a scheduled task')
    case 'run_pipeline':
      return t('pelago.automatic.runsWorkflow', 'Starts a workflow')
    case 'run_command':
      return t('pelago.automatic.runsCommand', 'Runs a command on this computer')
    case 'notify_im':
      return t('pelago.automatic.messagesYou', 'Sends you a message')
    case 'emit_event':
      return t('pelago.automatic.startsRule', 'Starts another rule')
  }
}

/** Null when the host is too old to say, which is not the same as never. */
function ruleLastRun(
  ruleId: string,
  lastRuns: ZtcEventRuleLastRuns | undefined,
  t: Translate
): AutomationLastRunSnapshot | null {
  const last = lastRuns?.[ruleId]
  if (!last) {
    return lastRuns ? NEVER_RAN : null
  }
  return last.ok
    ? { at: last.at, tone: 'succeeded', statusLabel: t('pelago.automatic.ruleDone', 'Done') }
    : { at: last.at, tone: 'failed', statusLabel: t('pelago.automatic.ruleFailed', 'Failed') }
}

export function ruleRows(
  input: { rules: readonly ZtcEventRule[]; bots: readonly Bot[]; lastRuns?: ZtcEventRuleLastRuns },
  { t, intlLocale }: AutomaticWorkWords
): AutomaticWorkRow[] {
  return input.rules.map((rule) => {
    const events = [...new Set(rule.eventTypes.map((type) => translateEventTriggerLabel(t, type)))]
    const actions = [...new Set(rule.routes.map((route) => routeInWords(route, input.bots, t)))]
    return {
      id: rule.id,
      kind: 'rule',
      name: rule.name,
      when:
        events.length > 2
          ? t('pelago.automatic.whenAnyOf', 'When one of {{count}} things happens, such as: {{event}}', {
              count: events.length,
              event: events[0] ?? ''
            })
          : t('pelago.automatic.whenEvent', 'When: {{events}}', {
              events: joined(events, intlLocale, 'disjunction')
            }),
      who: actions.join(' · '),
      on: rule.enabled && !rule.circuitBroken,
      nextAt: null,
      last: ruleLastRun(rule.id, input.lastRuns, t),
      problem: rule.circuitBroken
        ? t('pelago.automatic.ruleStopped', 'Stopped after failing {{count}} times in a row', {
            count: rule.failureCount
          })
        : null
    }
  })
}

export type BriefingOverview = {
  daily: { on: boolean; time: string; lastAt: number; lastFailed: boolean }
  weekly: { on: boolean; day: number; time: string; lastAt: number; lastFailed: boolean }
  /** Chat apps that are connected and get the daily briefing. */
  channels: readonly { name: string; time: string }[]
}

function clock(time: string): { hour: number; minute: number } {
  const [hour, minute] = time.split(':').map(Number)
  return { hour: hour ?? 0, minute: minute ?? 0 }
}

/** The next local `HH:MM`, on `weekday` when one is given. */
export function nextBriefingAt(now: number, time: string, weekday?: number): number {
  const { hour, minute } = clock(time)
  const today = new Date(now)
  const at = (days: number): Date =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() + days, hour, minute)
  for (let days = 0; days <= 7; days += 1) {
    const slot = at(days)
    if (slot.getTime() > now && (weekday === undefined || slot.getDay() === weekday)) {
      return slot.getTime()
    }
  }
  return at(7).getTime()
}

export function briefingRows(
  overview: BriefingOverview,
  now: number,
  { t, intlLocale }: AutomaticWorkWords
): AutomaticWorkRow[] {
  const { daily, weekly, channels } = overview
  const home = t('pelago.automatic.onHome', 'Home')
  const timeText = (time: string): string => {
    const { hour, minute } = clock(time)
    return formatUiScheduleTime(hour, minute, intlLocale)
  }
  const last = (lastAt: number, failed: boolean): AutomationLastRunSnapshot =>
    lastAt > 0 || failed
      ? {
          at: lastAt > 0 ? lastAt : null,
          tone: failed ? 'failed' : 'succeeded',
          statusLabel: failed
            ? t('pelago.automatic.briefingFailed', 'Not made')
            : t('pelago.automatic.briefingDone', 'Made')
        }
      : NEVER_RAN
  // With the briefing on Home off, each chat app still gets its own at its own time.
  const dailyTime = daily.on ? daily.time : (channels[0]?.time ?? daily.time)
  const dailyOn = daily.on || channels.length > 0
  const names = channels.map((channel) => channel.name)
  return [
    {
      id: 'daily',
      kind: 'briefing',
      name: t('pelago.digest.schedule.dailyLabel', 'Daily briefing'),
      when: t('auto.components.automations.automation.schedule.label.280ccd2701', 'Daily at {{time}}', {
        time: timeText(dailyTime)
      }),
      who: joined(daily.on || !dailyOn ? [home, ...names] : names, intlLocale, 'conjunction'),
      on: dailyOn,
      nextAt: dailyOn ? nextBriefingAt(now, dailyTime) : null,
      last: last(daily.lastAt, daily.lastFailed),
      problem: null
    },
    {
      id: 'weekly',
      kind: 'briefing',
      name: t('pelago.digest.schedule.weeklyLabel', 'Weekly briefing'),
      when: t('auto.components.automations.automation.schedule.label.cc71e252ba', '{{day}}s at {{time}}', {
        day: getUiWeekdayNames(intlLocale)[weekly.day],
        time: timeText(weekly.time)
      }),
      who: joined([home, ...names], intlLocale, 'conjunction'),
      on: weekly.on,
      nextAt: weekly.on ? nextBriefingAt(now, weekly.time, weekly.day) : null,
      last: last(weekly.lastAt, weekly.lastFailed),
      problem: null
    }
  ]
}
