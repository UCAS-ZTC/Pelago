import type { Bot } from '../../../shared/bot-types'
import type { ZtcEventRoute } from '../../../shared/ztc-events/ztc-event-types'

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
