// Superior wake routing and Fan-Out / Fan-In batch barrier notifications for Pelago delegations.
import type { Bot } from '../../../shared/bot-types'
import type {
  PelagoDelegationRecord,
  PelagoDelegationStatus
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { resolveEscalationTargetBot } from '../../../shared/ztc-bots/pelago-org-tree'
import {
  buildPelagoBatchCompletePrompt,
  buildPelagoSuperiorWakePrompt
} from './pelago-delegation-prompts'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'

export const ACTIVE_DELEGATION_STATUS_SET = new Set<PelagoDelegationStatus>([
  'assigned',
  'in_progress',
  'rejected'
])

export const RECOVERABLE_DELEGATION_STATUSES: readonly PelagoDelegationStatus[] = [
  'assigned',
  'in_progress',
  'rejected',
  'stalled'
]

/** Resolves the live superior bot AND safe target sessionId (never forwards a deleted/paused issuer's sessionId). */
export function resolveSuperiorTargetForDelegation(
  bots: readonly Bot[],
  delegation: PelagoDelegationRecord,
  departments?: readonly PelagoDepartmentRecord[]
): { bot: Bot | null; sessionId: string | null } {
  // Human Owner dispatched directly: UI & event stream notify the owner, never reroute to a subordinate bot.
  if (!delegation.issuerBotId) {
    return { bot: null, sessionId: null }
  }
  const issuer = bots.find((entry) => entry.id === delegation.issuerBotId)
  if (issuer && !issuer.paused) {
    return { bot: issuer, sessionId: delegation.issuerSessionId }
  }
  // Issuer was paused or deleted: escalate upward without passing the dead issuer's sessionId.
  const fallback =
    (issuer ? resolveEscalationTargetBot(bots, issuer.id, departments) : null) ??
    resolveEscalationTargetBot(bots, delegation.assigneeBotId, departments)
  return { bot: fallback, sessionId: null }
}

export async function wakeDelegationSuperior(
  deps: PelagoSupervisorDeps,
  delegation: PelagoDelegationRecord,
  kind: 'reported' | 'auto_captured' | 'failed' | 'stalled' | 'escalated',
  detail: string
): Promise<void> {
  const bots = deps.listBots()
  const departments = deps.listDepartments ? await deps.listDepartments() : undefined
  const target = resolveSuperiorTargetForDelegation(bots, delegation, departments)
  if (!target.bot) {
    return
  }
  const assignee = bots.find((entry) => entry.id === delegation.assigneeBotId)
  const prompt = buildPelagoSuperiorWakePrompt(
    delegation,
    assignee?.name ?? delegation.assigneeBotId,
    kind,
    detail
  )
  await deps.sendToBotSession(target.bot, target.sessionId, prompt)
}

/** Atomically checks & fires the `batch_all` barrier once all scoped siblings have settled. */
export async function notifyBatchBarrierIfComplete(
  deps: PelagoSupervisorDeps,
  delegation: PelagoDelegationRecord,
  now = Date.now()
): Promise<boolean> {
  if (delegation.notifyPolicy !== 'batch_all' || !delegation.batchId) {
    return false
  }
  const scope = {
    batchId: delegation.batchId,
    issuerBotId: delegation.issuerBotId,
    parentDelegationId: delegation.parentDelegationId
  }
  const store = deps.store()
  const siblings = await store.listBatchDelegations(scope)
  if (
    siblings.length === 0 ||
    siblings.some((item) => ACTIVE_DELEGATION_STATUS_SET.has(item.status))
  ) {
    return false
  }
  const claimed = await store.claimBatchNotification({ ...scope, now })
  if (!claimed) {
    return false
  }
  await deps.emitEvent({
    type: 'delegation.batch.completed',
    source: `batch:${delegation.batchId}`,
    subject: delegation.batchId,
    actorBotId: delegation.assigneeBotId,
    payload: {
      batchId: delegation.batchId,
      total: siblings.length,
      delegationIds: siblings.map((item) => item.delegationId)
    },
    result: {
      ok: siblings.every((item) => item.status === 'submitted' || item.status === 'accepted'),
      total: siblings.length
    }
  })
  const bots = deps.listBots()
  const departments = deps.listDepartments ? await deps.listDepartments() : undefined
  const target = resolveSuperiorTargetForDelegation(bots, delegation, departments)
  if (!target.bot) {
    return true
  }
  const botsById = new Map(bots.map((bot) => [bot.id, bot.name]))
  await deps.sendToBotSession(
    target.bot,
    target.sessionId,
    buildPelagoBatchCompletePrompt(delegation.batchId, siblings, botsById)
  )
  return true
}

export async function notifySuperiorOnDelegationSettlement(
  deps: PelagoSupervisorDeps,
  delegation: PelagoDelegationRecord,
  now = Date.now()
): Promise<void> {
  if (delegation.notifyPolicy === 'batch_all' && delegation.batchId) {
    await notifyBatchBarrierIfComplete(deps, delegation, now)
    return
  }
  await wakeDelegationSuperior(
    deps,
    delegation,
    delegation.autoCaptured ? 'auto_captured' : 'reported',
    delegation.summary ?? '(no summary)'
  )
}
