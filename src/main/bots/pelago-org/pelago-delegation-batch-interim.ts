// Interim review trigger & busy-superior coalesced flusher for `batch_all` delegations.
import type { Bot } from '../../../shared/bot-types'
import { runKeyedSerializedOperation } from '../../../shared/concurrency/keyed-serialized-operations'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { delegationReportVersion } from '../../../shared/ztc-bots/pelago-delegation-correction'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { callsPelagoTools } from '../ztc-shared/pelago-calls-tools'
import {
  batchInterimScopeKey,
  buildBatchInterimWakeMessageId,
  buildPelagoBatchInterimReviewPrompt,
  resolveHasSuperiorForDelegation
} from './pelago-delegation-batch-interim-prompt'
import {
  DELEGATION_BATCH_INLINE_SUMMARY_CHARS,
  mergeDelegationResultJson,
  parseDelegationDeliverables,
  persistFullDelegationReport
} from './pelago-delegation-deliverables'
import { partsAsked } from './pelago-change-message'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import {
  ACTIVE_DELEGATION_STATUS_SET,
  notifyBatchBarrierIfCompleteUnlocked,
  resolveSuperiorTargetForDelegation
} from './pelago-delegation-wake'
import { resolveLiveHashesForBatchWake } from './pelago-deliverable-checks-flow'
import { sendDelegationWakeWithExternalTaint } from './pelago-delegation-wake-guard'

export {
  buildBatchInterimWakeMessageId,
  buildPelagoBatchInterimReviewPrompt,
  resolveHasSuperiorForDelegation,
  targetReportsToSuperiorBot,
  withdrawQueuedBatchInterimWakesForBot
} from './pelago-delegation-batch-interim-prompt'

const batchInterimLocks = new Map<string, Promise<void>>()

/** Serializes all interim-review and batch-barrier operations for a single batch scope. */
export function runBatchScopeLocked<T>(
  scope: { batchId: string; issuerBotId: string | null; parentDelegationId: string | null },
  fn: () => Promise<T>
): Promise<T> {
  return runKeyedSerializedOperation(batchInterimLocks, batchInterimScopeKey(scope), fn)
}

export async function persistOverflowSummaries(
  deps: PelagoSupervisorDeps,
  items: readonly PelagoDelegationRecord[],
  bots: readonly Bot[],
  departments: readonly PelagoDepartmentRecord[] | undefined,
  now: number
): Promise<PelagoDelegationRecord[]> {
  const botById = new Map(bots.map((bot) => [bot.id, bot]))
  const vaultSecrets = deps.collectVaultSecrets
    ? await deps.collectVaultSecrets().catch(() => [])
    : []
  const store = deps.store()
  return Promise.all(
    items.map(async (item) => {
      const text = item.summary?.trim() ?? ''
      if (
        text.length <= DELEGATION_BATCH_INLINE_SUMMARY_CHARS ||
        parseDelegationDeliverables(item.resultJson).fullReportPath
      ) {
        return item
      }
      const persistedPath = await persistFullDelegationReport({
        delegation: item,
        assigneeBot: botById.get(item.assigneeBotId) ?? null,
        issuerBot: item.issuerBotId ? (botById.get(item.issuerBotId) ?? null) : null,
        departments,
        fullText: text,
        version: delegationReportVersion(item),
        botsRoot: deps.botsRoot,
        vaultSecrets
      })
      if (!persistedPath) {
        return item
      }
      const nextResultJson = mergeDelegationResultJson(item.resultJson, {
        fullReportPath: persistedPath
      })
      await Promise.resolve(
        store.updateDelegation(item.delegationId, { resultJson: nextResultJson }, now, undefined, delegationReportVersion(item))
      ).catch(() => null)
      return { ...item, resultJson: nextResultJson }
    })
  )
}

async function flushBatchScopeInterimReviewLocked(
  deps: PelagoSupervisorDeps,
  scope: { batchId: string; issuerBotId: string | null; parentDelegationId: string | null },
  now: number,
  options?: { filterBotId?: string; correctedIds?: ReadonlySet<string> }
): Promise<boolean> {
  const store = deps.store()
  const siblings = await store.listBatchDelegations(scope)
  if (siblings.length === 0 || siblings.some((item) => item.batchNotifiedAt !== null)) {
    return false
  }
  const expectedCount = siblings.reduce(
    (max, item) =>
      typeof item.expectedCount === 'number' && item.expectedCount > max ? item.expectedCount : max,
    0
  )
  const stillIncomplete =
    (expectedCount > 0 && siblings.length < expectedCount) ||
    siblings.some((item) => ACTIVE_DELEGATION_STATUS_SET.has(item.status))
  if (!stillIncomplete) {
    if (options?.filterBotId) {
      const bots = deps.listBots()
      const departments = deps.listDepartments ? await deps.listDepartments() : undefined
      const target = resolveSuperiorTargetForDelegation(bots, siblings[0]!, departments)
      if (target.bot?.id !== options.filterBotId) {
        return false
      }
    }
    const status = await notifyBatchBarrierIfCompleteUnlocked(deps, siblings[0]!, now)
    return status === 'fired'
  }
  // What a colleague already goes on with is judged by them, and with the rest at the end.
  const isHandedOn = await Promise.all(
    siblings.map(async ({ delegationId }) => (await store.listTasksAfter(delegationId)).length > 0)
  )
  // Something changed, and its maker looks at it again: nobody judges the version before.
  const asked = await partsAsked(store)
  const pending = siblings.filter(
    (item, index) =>
      !asked.has(item.delegationId) &&
      item.status === 'submitted' &&
      item.notifyPolicy === 'batch_all' &&
      item.interimNotifiedRevision !== item.revisionCount &&
      !isHandedOn[index]
  )
  if (pending.length === 0) {
    return false
  }
  // Parts of one matter mostly come in close together. Whoever judges them is not woken for each: the first one waits a
  // little for the rest, and only when those take longer is it looked at before.
  const gatherMs = deps.interimGatherMs ?? 0
  const hasWaited = pending.some((item) => now - (item.settledAt ?? item.updatedAt) >= gatherMs)
  if (!hasWaited && !options?.correctedIds) {
    deps.armWatchdog?.()
    return false
  }
  const bots = deps.listBots()
  const departments = deps.listDepartments ? await deps.listDepartments() : undefined
  const target = resolveSuperiorTargetForDelegation(bots, pending[0]!, departments)
  if (options?.filterBotId && target.bot?.id !== options.filterBotId) {
    return false
  }
  const claimInput = pending.map((item) => ({
    delegationId: item.delegationId,
    revisionCount: item.revisionCount,
    previousInterimRevision: item.interimNotifiedRevision ?? null
  }))
  if (!target.bot) {
    await Promise.resolve(store.claimBatchInterimNotifications(claimInput)).catch(() => [])
    return false
  }
  const busy = Boolean(
    await deps.isSuperiorBusyWithDelegation?.(target.bot, target.sessionId, pending[0]!)
  )
  if (busy) {
    deps.armWatchdog?.()
    return false
  }
  const claimedIds = await store.claimBatchInterimNotifications(claimInput)
  if (claimedIds.length === 0) {
    return false
  }
  const claimedSet = new Set(claimedIds)
  const claimedItems = pending.filter((item) => claimedSet.has(item.delegationId))
  const claimedInput = claimInput.filter((item) => claimedSet.has(item.delegationId))
  const enriched = await persistOverflowSummaries(deps, claimedItems, bots, departments, now)
  const botsById = new Map(bots.map((bot) => [bot.id, bot.name]))
  const hasSuperior = await resolveHasSuperiorForDelegation(
    deps,
    bots,
    target.bot,
    departments,
    scope.parentDelegationId
  )
  const prompt = buildPelagoBatchInterimReviewPrompt({
    batchId: scope.batchId,
    pendingItems: enriched,
    allSiblings: siblings,
    expectedCount: expectedCount > 0 ? expectedCount : null,
    botsById,
    useNativeCollabTools: callsPelagoTools(target.bot.agent, target.sessionId ?? target.bot.chatSessionId),
    hasSuperior,
    correctedIds: options?.correctedIds,
    liveHashesByDelegationId: await resolveLiveHashesForBatchWake(enriched)
  })
  const messageId = buildBatchInterimWakeMessageId(scope, enriched, now)
  try {
    await sendDelegationWakeWithExternalTaint(
      deps,
      target.bot,
      target.sessionId,
      prompt,
      { messageId },
      enriched
    )
  } catch (error) {
    await Promise.resolve(store.unclaimBatchInterimNotifications(claimedInput)).catch(() => 0)
    throw error
  }
  await deps
    .emitEvent({
      type: 'delegation.batch.interim_review',
      source: `batch:${scope.batchId}`,
      subject: scope.batchId,
      actorBotId: target.bot.id,
      payload: {
        batchId: scope.batchId,
        delegationIds: claimedIds,
        total: Math.max(siblings.length, expectedCount)
      },
      result: { ok: true, count: claimedIds.length }
    })
    .catch(() => undefined)
  return true
}

/** Triggers immediate interim review when idle, or defers & coalesces in SQLite when superior is busy. */
export async function notifyOrQueueBatchInterimReview(
  deps: PelagoSupervisorDeps,
  delegation: PelagoDelegationRecord,
  now: number,
  options?: { correctedIds?: ReadonlySet<string> }
): Promise<boolean> {
  if (
    delegation.notifyPolicy !== 'batch_all' ||
    !delegation.batchId ||
    delegation.status !== 'submitted' ||
    delegation.issuerBotId === null ||
    delegation.interimNotifiedRevision === delegation.revisionCount
  ) {
    return false
  }
  const scope = {
    batchId: delegation.batchId,
    issuerBotId: delegation.issuerBotId,
    parentDelegationId: delegation.parentDelegationId
  }
  return runBatchScopeLocked(scope, () =>
    flushBatchScopeInterimReviewLocked(deps, scope, now, { correctedIds: options?.correctedIds })
  )
}

/** Flushes deferred/coalesced `batch_all` interim reviews AND deferred `Batch Complete` wakes once idle. */
export async function flushPendingBatchInterimReviews(
  deps: PelagoSupervisorDeps,
  now: number,
  options?: { botId?: string }
): Promise<number> {
  const store = deps.store()
  const [candidates, pendingScopes] = await Promise.all([
    Promise.resolve(store.listPendingBatchInterimCandidates()).catch(() => []),
    Promise.resolve(store.listPendingBatchScopes(now)).catch(() => [])
  ])
  const scopes = new Map<
    string,
    { batchId: string; issuerBotId: string | null; parentDelegationId: string | null }
  >()
  for (const scope of pendingScopes) {
    scopes.set(batchInterimScopeKey(scope), scope)
  }
  for (const item of candidates) {
    if (!item.batchId) {
      continue
    }
    const scope = {
      batchId: item.batchId,
      issuerBotId: item.issuerBotId,
      parentDelegationId: item.parentDelegationId
    }
    scopes.set(batchInterimScopeKey(scope), scope)
  }
  let flushed = 0
  for (const scope of scopes.values()) {
    const sent = await runBatchScopeLocked(scope, () =>
      flushBatchScopeInterimReviewLocked(deps, scope, now, { filterBotId: options?.botId })
    ).catch(() => false)
    if (sent) {
      flushed += 1
    }
  }
  return flushed
}
