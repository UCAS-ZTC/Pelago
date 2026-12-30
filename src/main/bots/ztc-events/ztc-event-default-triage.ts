// Brings the ready-made rules saved by an older version up to date, as long as their owner never touched them.
import type { Bot } from '../../../shared/bot-types'
import { pickTriageBot } from '../../../shared/ztc-bots/pelago-triage-bot'
import {
  failureTriageRule,
  FAILURE_TRIAGE_COOLDOWN_MS,
  FAILURE_TRIAGE_RULE_ID,
  type FailureTriageRuleInput,
  type FailureTriageWording
} from '../../../shared/ztc-events/pelago-failure-triage'
import { withCurrentShippedWords } from '../../../shared/ztc-events/pelago-shipped-rule-words'
import type { ZtcEventRoute, ZtcEventRule } from '../../../shared/ztc-events/ztc-event-types'
import type { ZtcEventEngine } from './ztc-event-engine'

type Era = {
  /** Every wording the older versions shipped in this language. */
  old: { name: string; descriptions: string[]; routeNames: string[]; prompt: string }
  /** The wording of today's catalog; v0.1.39 had the same name and description. */
  now: FailureTriageWording
}

export const FAILURE_TRIAGE_WORDINGS: Record<'en' | 'zh' | 'zh-Hant', Era> = {
  en: {
    old: {
      name: 'Routine & Worker Failure Triage',
      descriptions: [
        'Automatically wake your bot when any routine or worker fails.',
        'When any schedule or background worker fails, wake the selected employee to analyze root cause.'
      ],
      routeNames: ['Wake triage bot', 'Wake triage employee on failure'],
      prompt:
        'Routine/worker failed ({{event.type}}), result: {{result}}. Please analyze and suggest a fix.'
    },
    now: {
      name: 'Ask an employee to look when something fails',
      description:
        'When a scheduled task, a background task or an employee reply fails, the chosen employee looks for the cause.',
      routeName: 'Ask an employee to look',
      prompt:
        'Something failed. Find out why and suggest a fix.'
    }
  },
  zh: {
    old: {
      name: '例程与 Worker 故障自动排查',
      descriptions: [
        '当任意例程或后台 Worker 失败时，自动唤醒指定 Bot 分析根因。',
        '当任意例程或后台 Worker 失败时，自动唤醒指定员工分析根因。'
      ],
      routeNames: ['失败后立即唤醒排查 Bot', '失败后立即唤醒排查员工'],
      prompt:
        '例程或后台 Worker 执行失败（{{event.type}}），返回值：{{result}}。请快速定位原因并给出修复建议。'
    },
    now: {
      name: '出错时叫员工来查',
      description: '定时任务、后台任务或员工回复出错时，叫指定的员工来查原因。',
      routeName: '叫员工来查',
      prompt: '有件事出错了。请查明原因，并提出修复建议。'
    }
  },
  'zh-Hant': {
    old: {
      name: '例程與 Worker 故障自動排查',
      descriptions: [
        '當任意例程或背景 Worker 失敗時，自動喚醒指定 Bot 分析根因。',
        '當任意例行任務或背景 Worker 失敗時，自動喚醒指定員工分析根因。'
      ],
      routeNames: ['失敗後立即喚醒排查 Bot', '失敗後立即喚醒排查員工'],
      prompt:
        '例程或背景 Worker 執行失敗（{{event.type}}），回傳值：{{result}}。請快速定位原因並提供修復建議。'
    },
    now: {
      name: '出錯時叫員工來查',
      description: '定時任務、背景任務或員工回覆出錯時，叫指定的員工來查原因。',
      routeName: '叫員工來查',
      prompt: '有件事出錯了。請查明原因，並提出修復建議。'
    }
  }
}

const OLD_COOLDOWN_MS = 10_000
const TRANSIENT_HANDLED_CLAUSE = { path: 'payload.transientHandled', op: '!exists' } as const
const OUTCOME_FILTER_CLAUSE = {
  path: 'payload.outcome',
  op: 'not_in',
  value: ['needs_owner', 'nothing_to_do']
} as const

const sameSet = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && b.every((item) => a.includes(item))

/** Matches the exact 3- or 4-clause `when` shipped before transient/outcome filtering was added. */
function readPreviousShippedTriageWhen(when: ZtcEventRoute['when']): { botId: string } | null {
  if (!when || !('all' in when) || !Array.isArray(when.all)) {
    return null
  }
  const items = when.all
  if (items.length === 3) {
    const [c0, c1, c2] = items
    if (
      !c0 || !('path' in c0) || c0.path !== 'payload.delegationHandled' || c0.op !== '!exists' ||
      !c1 || !('path' in c1) || c1.path !== 'payload.automationHandled' || c1.op !== '!exists' ||
      !c2 || !('path' in c2) || c2.path !== 'payload.botId' || c2.op !== '!=' || typeof c2.value !== 'string'
    ) {
      return null
    }
    return { botId: c2.value }
  }
  if (items.length === 4) {
    const [c0, c1, c2, c3] = items
    if (
      !c0 || !('path' in c0) || c0.path !== 'payload.delegationHandled' || c0.op !== '!exists' ||
      !c1 || !('path' in c1) || c1.path !== 'payload.automationHandled' || c1.op !== '!exists' ||
      !c2 || !('path' in c2) || c2.path !== 'payload.transientHandled' || c2.op !== '!exists' ||
      !c3 || !('path' in c3) || c3.path !== 'payload.botId' || c3.op !== '!=' || typeof c3.value !== 'string'
    ) {
      return null
    }
    return { botId: c3.value }
  }
  return null
}

/** The target and language of a rule still exactly as versions before v0.1.39 wrote it; null once edited. */
function readOldDefault(rule: ZtcEventRule): { botId: string; now: FailureTriageWording } | null {
  const [route, ...others] = rule.routes
  if (
    rule.matchMode !== 'first' ||
    rule.maxDepth !== 4 ||
    rule.cooldownMs !== OLD_COOLDOWN_MS ||
    !sameSet(rule.eventTypes, ['automation.failed', 'worker.failed']) ||
    !route ||
    others.length > 0 ||
    route.when ||
    route.action.kind !== 'wake_bot' ||
    route.action.target
  ) {
    return null
  }
  const { action } = route
  const era = Object.values(FAILURE_TRIAGE_WORDINGS).find(
    ({ old }) =>
      old.name === rule.name &&
      old.descriptions.includes(rule.description ?? '') &&
      old.routeNames.includes(route.name) &&
      old.prompt === action.promptTemplate
  )
  return era ? { botId: action.botId, now: era.now } : null
}

/**
 * The rule as it should be now, or null to leave it alone. Older versions named whoever was hired first; any other
 * name was picked by the owner and stays.
 */
export function refreshedFailureTriageRule(
  rule: ZtcEventRule,
  bots: readonly Bot[]
): (FailureTriageRuleInput & { enabled: boolean }) | null {
  const old = readOldDefault(rule)
  if (old) {
    const untouched = rule.createdAt === rule.updatedAt || old.botId === bots[0]?.id
    const triage = pickTriageBot(bots)
    return untouched && triage
      ? { ...failureTriageRule(triage.id, old.now), enabled: rule.enabled }
      : null
  }
  const [route, ...others] = rule.routes
  const action = route?.action
  if (
    !route ||
    others.length > 0 ||
    route.id !== 'triage-failure' ||
    action?.kind !== 'wake_bot' ||
    action.target ||
    rule.matchMode !== 'first' ||
    rule.maxDepth !== 4 ||
    (rule.cooldownMs !== OLD_COOLDOWN_MS && rule.cooldownMs !== FAILURE_TRIAGE_COOLDOWN_MS)
  ) {
    return null
  }
  const wording = Object.values(FAILURE_TRIAGE_WORDINGS).find(
    ({ now }) =>
      now.name === rule.name &&
      now.description === (rule.description ?? '') &&
      now.routeName === route.name &&
      now.prompt === action.promptTemplate
  )
  if (!wording || !sameSet(rule.eventTypes, failureTriageRule(action.botId, wording.now).eventTypes)) {
    return null
  }
  const needsCooldownUpgrade = rule.cooldownMs === OLD_COOLDOWN_MS
  const prevWhen = readPreviousShippedTriageWhen(route.when)
  if ((!needsCooldownUpgrade && !prevWhen) || (rule.circuitBroken && !needsCooldownUpgrade)) {
    return null
  }
  const nextRoutes = prevWhen
    ? [
        {
          ...route,
          when: {
            all: [
              { path: 'payload.delegationHandled', op: '!exists' as const },
              { path: 'payload.automationHandled', op: '!exists' as const },
              TRANSIENT_HANDLED_CLAUSE,
              OUTCOME_FILTER_CLAUSE,
              { path: 'payload.botId', op: '!=' as const, value: prevWhen.botId }
            ]
          }
        }
      ]
    : rule.routes
  return { ...savedRuleInput(rule), cooldownMs: FAILURE_TRIAGE_COOLDOWN_MS, routes: nextRoutes }
}

/** The rule as saved, for writing it again with changes. */
function savedRuleInput(rule: ZtcEventRule): FailureTriageRuleInput & { enabled: boolean } {
  const { id, name, description, eventTypes, matchMode, maxDepth, cooldownMs, routes, enabled } = rule
  return { id, name, description, eventTypes, matchMode, maxDepth, cooldownMs, routes, enabled }
}

/**
 * Runs once at startup: refreshes the failure rule, then gives every ready-made rule today's words. A refreshed rule
 * no longer looks old, so later starts leave it alone. Writing a rule also restarts one that stopped itself after
 * failures, so new words alone wait until its owner turns it on again.
 */
export async function refreshShippedRulesOnStartup(
  engine: Pick<ZtcEventEngine, 'listRules' | 'upsertRule'>,
  hasActiveStore: () => Promise<boolean>,
  listBots: () => readonly Bot[]
): Promise<void> {
  try {
    if (!(await hasActiveStore())) {
      return
    }
    for (const rule of await engine.listRules()) {
      const refreshed =
        rule.id === FAILURE_TRIAGE_RULE_ID ? refreshedFailureTriageRule(rule, listBots()) : null
      if (rule.circuitBroken && !refreshed) {
        continue
      }
      const saved = refreshed ?? savedRuleInput(rule)
      const next = withCurrentShippedWords(saved) ?? refreshed
      if (next) {
        await engine.upsertRule(next)
      }
    }
  } catch (error: unknown) {
    console.warn('[ztc-events] could not refresh the ready-made rules', error)
  }
}
