// Who has to act when something happens, read from the company's own records: no rule has to be written for it.
import type { Bot } from '../../../shared/bot-types'
import { findChiefBot, resolveEscalationTargetBot } from '../../../shared/ztc-bots/pelago-org-tree'
import { mayContactOwner } from '../../../shared/ztc-bots/pelago-org-authority'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { DutyRole } from '../../../shared/ztc-events/pelago-duty-message'
import type { ZtcEventDispatchRecord, ZtcEventEnvelope } from '../../../shared/ztc-events/ztc-event-types'

export type DutyOrg = {
  bots: readonly Bot[]
  departments?: readonly PelagoDepartmentRecord[]
}

export type DutyCall = { bot: Bot; role: DutyRole }

const DUTY_EVENT_TYPES: ReadonlySet<string> = new Set([
  'automation.missed',
  'automation.failed',
  'automation.completed',
  'bot.turn.failed'
])
/** Nothing went wrong: the run told the owner what it needs, or had nothing to do. */
const SETTLED_OUTCOMES: ReadonlySet<unknown> = new Set(['needs_owner', 'nothing_to_do'])

/** Whether the company's records can name somebody for this kind of event, before looking who. */
export const mayBeSomebodysDuty = (event: Pick<ZtcEventEnvelope, 'type' | 'source'>): boolean =>
  DUTY_EVENT_TYPES.has(event.type) || event.source === 'local.webhook'

/** The next one up who can work now; null at the top of the company and in a company without managers. */
export function managerOnDuty(botId: string, { bots, departments }: DutyOrg): Bot | null {
  return resolveEscalationTargetBot(bots, botId, departments)
}

export type DutyEvent = Pick<ZtcEventEnvelope, 'type' | 'source' | 'actorBotId' | 'payload'>

export function dutyCallFor(event: DutyEvent, org: DutyOrg): DutyCall | null {
  const { payload, type, actorBotId } = event
  if (event.source === 'local.webhook') {
    const chief = findChiefBot(org.bots, { activeOnly: true })
    return chief ? { bot: chief, role: 'unclaimed' } : null
  }
  if (!DUTY_EVENT_TYPES.has(type) || !actorBotId) {
    return null
  }
  if (type === 'automation.missed' && payload.missed === 'off') {
    const doer = org.bots.find((bot) => bot.id === actorBotId)
    if (doer && !doer.paused) {
      return { bot: doer, role: 'own' }
    }
  }
  if (type === 'automation.completed') {
    // They asked for the owner: those who may not go to the owner themselves get their manager.
    const doer = org.bots.find((bot) => bot.id === actorBotId)
    return payload.outcome === 'needs_owner' && doer && !mayContactOwner(doer, org.bots, org.departments)
      ? managerCall(actorBotId, org)
      : null
  }
  if (type === 'automation.failed' && SETTLED_OUTCOMES.has(payload.outcome)) {
    return null
  }
  // A failed task or schedule speaks for itself, and the owner saw what broke off while they were talking.
  if (
    type === 'bot.turn.failed' &&
    (payload.workTurn !== true || payload.delegationHandled === true || payload.automationHandled === true)
  ) {
    return null
  }
  return managerCall(actorBotId, org)
}

function managerCall(botId: string, org: DutyOrg): DutyCall | null {
  const manager = managerOnDuty(botId, org)
  return manager ? { bot: manager, role: 'people' } : null
}

/** Whether what stopped one employee's model is likely gone now that the other's answered. */
export function sameModelService(a: Bot | undefined, b: Bot | undefined): boolean {
  return (
    a !== undefined &&
    b !== undefined &&
    (a.id === b.id ||
      (a.agent === b.agent && a.modelFabric?.providerId === b.modelFabric?.providerId))
  )
}

/** A rule of the owner's that calls somebody, starts work or held itself back has taken the event. A rule that only
 *  draws a figure on a card has not. */
export function takenByRule(
  event: Pick<ZtcEventEnvelope, 'source'>,
  dispatches: readonly Pick<ZtcEventDispatchRecord, 'actionKind'>[]
): boolean {
  return dispatches.some(
    ({ actionKind }) =>
      event.source === 'local.webhook' ||
      (actionKind !== 'patch_card' && actionKind !== 'upsert_card' && actionKind !== 'emit_event')
  )
}
