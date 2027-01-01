// Schedule finish-state & pipeline node traversal helpers for restart-check reference validation.
import type { Automation } from '../../../shared/automations/automation-definition'
import { parseSchedule } from '../../../shared/automations/scheduling/automation-schedule-parsing'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { resolveDepartmentBySelector } from '../../../shared/ztc-bots/pelago-department-tree'
import { findChiefBot, normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import type { PelagoPipelineNode } from '../../../shared/ztc-bots/pelago-pipeline-contract'

const RRULE_UNTIL_RE = /(?:^|;)UNTIL=(\d{8}(?:T\d{6}Z?)?)(?:;|$)/i
const RRULE_COUNT_RE = /(?:^|;)COUNT=(\d+)(?:;|$)/i

function parseRruleUntilMs(raw: string): number | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/i.exec(raw)
  if (!m) {
    return null
  }
  const year = Number(m[1])
  const month = Number(m[2]) - 1
  const day = Number(m[3])
  const hour = m[4] ? Number(m[4]) : 23
  const min = m[5] ? Number(m[5]) : 59
  const sec = m[6] ? Number(m[6]) : 59
  return Date.UTC(year, month, day, hour, min, sec)
}

/** True when a recurring automation has already completed its final scheduled occurrence. */
export function isFinishedRecurringAutomation(
  automation: Pick<Automation, 'rrule' | 'lastRunAt' | 'nextRunAt'>,
  now: number
): boolean {
  const untilMatch = RRULE_UNTIL_RE.exec(automation.rrule)
  if (untilMatch) {
    const untilMs = parseRruleUntilMs(untilMatch[1]!)
    if (untilMs !== null && untilMs <= now) {
      return true
    }
  }
  const noFutureNext =
    !Number.isFinite(automation.nextRunAt) ||
    automation.nextRunAt <= 0 ||
    automation.nextRunAt === Number.MAX_SAFE_INTEGER
  const hasRanBefore = typeof automation.lastRunAt === 'number' && automation.lastRunAt > 0
  if (hasRanBefore && noFutureNext) {
    if (RRULE_COUNT_RE.test(automation.rrule)) {
      return true
    }
    try {
      parseSchedule(automation.rrule)
      return true
    } catch {
      return false
    }
  }
  return false
}

export function walkPipelineNodes(
  node: PelagoPipelineNode,
  visit: (current: PelagoPipelineNode) => void
): void {
  visit(node)
  if (node.kind === 'sequence') {
    for (const step of node.steps) {
      walkPipelineNodes(step, visit)
    }
  } else if (node.kind === 'parallel') {
    for (const branch of node.branches) {
      walkPipelineNodes(branch, visit)
    }
  } else if (node.kind === 'loop') {
    for (const step of node.body) {
      walkPipelineNodes(step, visit)
    }
  } else if (node.kind === 'branch') {
    for (const step of node.thenSteps) {
      walkPipelineNodes(step, visit)
    }
    for (const step of node.elseSteps ?? []) {
      walkPipelineNodes(step, visit)
    }
  }
}

export function resolveConcreteBot(
  rawTarget: string,
  bots: readonly Bot[],
  botsById: ReadonlyMap<string, Bot>
): Bot | null {
  const trimmed = rawTarget.trim()
  if (!trimmed) {
    return null
  }
  const lower = trimmed.toLowerCase()
  if (lower === '$manager' || lower === '$dept_head' || lower.startsWith('dept:')) {
    return null
  }
  if (lower === '$chief') {
    return findChiefBot(bots)
  }
  return (
    botsById.get(trimmed) ??
    bots.find((b) => b.name.trim().toLowerCase() === lower) ??
    null
  )
}

export function resolvePausedTargets(
  rawTarget: string,
  bots: readonly Bot[],
  botsById: ReadonlyMap<string, Bot>,
  departments: readonly PelagoDepartmentRecord[] | null
): Bot[] {
  const trimmed = rawTarget.trim()
  const lower = trimmed.toLowerCase()
  if (lower.startsWith('dept:') && departments) {
    const dept = resolveDepartmentBySelector(departments, trimmed.slice(5).trim())
    if (!dept) {
      return []
    }
    const members = bots.filter((b) => normalizeBotOrg(b).departmentId === dept.deptId)
    return members.length > 0 && members.every((m) => m.paused) ? members : []
  }
  const bot = resolveConcreteBot(trimmed, bots, botsById)
  return bot && bot.paused ? [bot] : []
}
