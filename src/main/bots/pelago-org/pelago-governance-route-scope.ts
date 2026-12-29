import type { Bot } from '../../../shared/bot-types'
import { englishTranslate } from '../../../shared/i18n/english-translate'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { validateEventRuleWakeTargets } from '../../../shared/ztc-events/ztc-event-rule-targets'
import type { ZtcEventRoute } from '../../../shared/ztc-events/ztc-event-types'
import { getRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'
import { InvalidArgumentError } from '../../runtime/rpc/core'

export function routesContainShellCommand(routes: readonly ZtcEventRoute[] | undefined): boolean {
  return Boolean(routes?.some((route) => route.action.kind === 'run_command'))
}

/** Verifies every event route stays strictly inside `allowedBotIds` with no host-wide actions. */
export function routesStayWithinBotIds(
  routes: readonly ZtcEventRoute[] | undefined,
  allowedBotIds: ReadonlySet<string>,
  allBots: readonly Bot[]
): boolean {
  if (!routes || routes.length === 0) {
    return true
  }
  const byName = new Map(allBots.map((bot) => [bot.name.trim().toLowerCase(), bot.id]))
  for (const route of routes) {
    const { action } = route
    if (
      action.kind === 'run_command' ||
      action.kind === 'run_automation' ||
      action.kind === 'run_pipeline' ||
      action.kind === 'emit_event' ||
      action.kind === 'notify_im'
    ) {
      return false
    }
    if (action.kind === 'wake_bot') {
      const raw = action.botId.trim().toLowerCase()
      if (raw === '$manager' || raw === '$dept_head') {
        continue
      }
      if (raw === '$chief') {
        return false
      }
      const resolved = allowedBotIds.has(action.botId) ? action.botId : byName.get(raw)
      if (!resolved || !allowedBotIds.has(resolved)) {
        return false
      }
    }
    if (action.kind === 'upsert_card' || action.kind === 'patch_card') {
      if (action.shared || !action.ownerBotId || !allowedBotIds.has(action.ownerBotId)) {
        return false
      }
    }
  }
  return true
}

/** A rule may be written with an employee's name; it is kept with their id, so that a new name does not break it. */
export function routesWithEmployeeIds(
  routes: readonly ZtcEventRoute[],
  allBots: readonly Pick<Bot, 'id' | 'name'>[]
): ZtcEventRoute[] {
  return routes.map((route) => {
    const { action } = route
    if (action.kind !== 'wake_bot' || allBots.some((bot) => bot.id === action.botId)) {
      return route
    }
    const name = action.botId.trim().toLowerCase()
    const named = allBots.filter((bot) => bot.name.trim().toLowerCase() === name)
    return named.length === 1 ? { ...route, action: { ...action, botId: named[0]!.id } } : route
  })
}

/** Validates wake_bot targets for event_rule.upsert consistently across RPC and post-approval apply. */
export async function assertValidEventRuleWakeTargets(
  runtime: {
    bots?: { list?: () => readonly Bot[] }
    pelagoOrg?: { listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]> }
  },
  routes: readonly ZtcEventRoute[]
): Promise<string[]> {
  const bots = runtime.bots?.list?.() ?? []
  const departments = (await runtime.pelagoOrg?.listDepartments?.().catch(() => [])) ?? []
  const translate = getRuntimeDesktopSurface().translateNotification ?? englishTranslate
  const check = validateEventRuleWakeTargets(routes, bots, departments, translate)
  if (!check.ok) {
    throw new InvalidArgumentError(check.error)
  }
  return check.warnings
}
