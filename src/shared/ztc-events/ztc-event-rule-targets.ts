// Shared wake_bot target validation for event rules across UI forms, CLI/RPC upsert, and post-approval apply.
import { englishTranslate } from '../i18n/english-translate'
import type { PelagoDepartmentRecord } from '../ztc-bots/pelago-department-schema'
import {
  resolveDepartmentHeadBot,
  resolveDepartmentTargetBot
} from '../ztc-bots/pelago-department-manager-resolution'
import {
  findChiefBot,
  resolveEscalationTargetBot,
  type OrgBotLike
} from '../ztc-bots/pelago-org-tree'
import type { ZtcEventRoute } from './ztc-event-types'

export type EventRuleTargetTranslate = (
  key: string,
  fallback: string,
  params?: Record<string, string | number>
) => string

export type EventRuleWakeTargetValidation =
  | { ok: true; warnings: string[] }
  | { ok: false; error: string }

/** True for dynamic wake_bot selectors ($manager, $chief, $dept_head, dept:<name|id>). */
export function isDynamicEventBotTarget(selector: string): boolean {
  const trimmed = selector.trim()
  const lower = trimmed.toLowerCase()
  if (lower === '$manager' || lower === '$chief' || lower === '$dept_head') {
    return true
  }
  return lower.startsWith('dept:') && trimmed.slice(5).trim().length > 0
}

/** Validates every wake_bot route target: rejects missing/deleted employees, warns on paused or unresolved dynamic targets. */
export function validateEventRuleWakeTargets(
  routes: readonly ZtcEventRoute[],
  bots: readonly OrgBotLike[],
  departments: readonly PelagoDepartmentRecord[] = [],
  t: EventRuleTargetTranslate = englishTranslate
): EventRuleWakeTargetValidation {
  const warnings: string[] = []
  const addWarning = (message: string) => {
    if (!warnings.includes(message)) {
      warnings.push(message)
    }
  }

  for (const route of routes) {
    if (route.action.kind !== 'wake_bot') {
      continue
    }
    const raw = route.action.botId.trim()
    if (!raw) {
      return { ok: false, error: t('ztc.events.target.required', 'Choose the employee who handles this.') }
    }
    const lower = raw.toLowerCase()
    if (lower === '$chief') {
      const chief = findChiefBot(bots)
      if (!chief) {
        addWarning(
          t(
            'ztc.events.target.noChiefNotice',
            'There is no Chief of Staff yet, so this rule will not wake anyone until one is appointed.'
          )
        )
      } else if (chief.paused) {
        addWarning(
          t(
            'ztc.events.target.pausedChiefNotice',
            'Chief of Staff "{{name}}" is paused, so this rule will not run while paused.',
            { name: chief.name }
          )
        )
      }
      continue
    }
    if (lower === '$manager') {
      const hasAnyActiveManager = bots.some(
        (bot) => resolveEscalationTargetBot(bots, bot.id, departments) !== null
      )
      if (!hasAnyActiveManager) {
        addWarning(
          t(
            'ztc.events.target.noManagerNotice',
            'No direct manager is set up yet, so this rule will not wake anyone until a manager or Chief of Staff is assigned.'
          )
        )
      }
      continue
    }
    if (lower === '$dept_head') {
      const hasAnyActiveDeptHead = bots.some(
        (bot) => resolveDepartmentHeadBot(bots, departments, bot.id) !== null
      )
      if (!hasAnyActiveDeptHead) {
        addWarning(
          t(
            'ztc.events.target.noDeptHeadNotice',
            'No active department head is set up yet, so this rule will not wake anyone until one is assigned.'
          )
        )
      }
      continue
    }
    if (lower.startsWith('dept:') && raw.slice(5).trim().length > 0) {
      const resolved = resolveDepartmentTargetBot(bots, departments, raw.slice(5).trim())
      if (!resolved) {
        addWarning(
          t(
            'ztc.events.target.deptUnresolvedNotice',
            'Department "{{target}}" has nobody who could handle this right now, so this rule will wait until somebody is there.',
            { target: raw }
          )
        )
      } else if (resolved.paused) {
        addWarning(
          t(
            'ztc.events.target.deptPausedNotice',
            'Department "{{target}}" currently wakes "{{name}}", who is paused, so this rule will not run while paused.',
            { target: raw, name: resolved.name }
          )
        )
      }
      continue
    }

    const byId = bots.find((bot) => bot.id === raw)
    if (byId) {
      if (byId.paused) {
        addWarning(
          t(
            'ztc.events.target.pausedNotice',
            '"{{name}}" is paused, so this rule will not run while paused.',
            { name: byId.name }
          )
        )
      }
      continue
    }
    const byName = bots.filter((bot) => bot.name.trim().toLowerCase() === lower)
    if (byName.length === 1) {
      const matched = byName[0]!
      if (matched.paused) {
        addWarning(
          t(
            'ztc.events.target.pausedNotice',
            '"{{name}}" is paused, so this rule will not run while paused.',
            { name: matched.name }
          )
        )
      }
      continue
    }
    if (byName.length > 1) {
      const available = byName.map((bot) => `${bot.name} (${bot.id})`).join(', ')
      return {
        ok: false,
        error: t(
          'ztc.events.target.ambiguous',
          'More than one employee is named "{{target}}". Choose one by ID: {{available}}.',
          { target: raw, available }
        )
      }
    }
    if (bots.length === 0) {
      return {
        ok: false,
        error: t(
          'ztc.events.target.missingNoneAvailable',
          'Employee "{{target}}" was not found. There are no employees yet.',
          { target: raw }
        )
      }
    }
    const available = bots.map((bot) => bot.name).join(', ')
    return {
      ok: false,
      error: t(
        'ztc.events.target.missingWithAvailable',
        'Employee "{{target}}" was not found (it may have been deleted). Available employees: {{available}}.',
        { target: raw, available }
      )
    }
  }

  return { ok: true, warnings }
}
