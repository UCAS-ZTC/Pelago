// Anti-Silent-Stop subordinate turn completion & explicit report handlers for PelagoDelegationSupervisor.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { scrubRecordDeep } from '../../pelago-grounding/pelago-grounding-scrub'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import {
  DELEGATION_AUTO_CAPTURE_INLINE_CHARS,
  mergeDelegationResultJson,
  parseDelegationResultObject,
  stripReservedDelegationResultFields
} from './pelago-delegation-deliverables'
import { applySubtreeDeliverableRollupToResult } from './pelago-delegation-rollup'
import {
  prepareReportDeliverableChecks,
  type ReportPelagoDelegationInput
} from './pelago-deliverable-checks-flow'
import {
  collectAndTrackDelegationCodeDeliveries,
  hasPendingDelegationWork,
  maybePersistFullDelegationReport,
  retryFailedSubordinateTurn,
  stripServerOnlyReportResultKeys
} from './pelago-delegation-turn-helpers'
import {
  RECOVERABLE_DELEGATION_STATUSES,
  REPORTABLE_DELEGATION_STATUSES,
  abortBatchSiblingsOnFailFast,
  notifyBatchBarrierIfComplete,
  notifySuperiorOnDelegationSettlement,
  wakeDelegationSuperior
} from './pelago-delegation-wake'

export type SubordinateTurnFinishedInput = {
  botId: string
  sessionId: string
  outcome: string
  assistantText?: string
  structuredResult?: Record<string, unknown> | null
}

export async function reportPelagoDelegationLocked(
  deps: PelagoSupervisorDeps,
  now: number,
  reportedMidTurnSessions: Set<string>,
  delegationId: string,
  input: ReportPelagoDelegationInput
): Promise<PelagoDelegationRecord> {
  const store = deps.store()
  const record = await store.getDelegation(delegationId)
  if (!record) {
    throw new Error('No active delegation found for this report.')
  }
  if (input.callerBot && record.assigneeBotId !== input.callerBot.id) {
    throw new Error(`Delegation ${record.delegationId} is assigned to another bot.`)
  }
  const replacedAutoCaptured = record.status === 'submitted' && record.autoCaptured
  const allowedStatuses = replacedAutoCaptured
    ? [...REPORTABLE_DELEGATION_STATUSES, 'submitted' as const]
    : REPORTABLE_DELEGATION_STATUSES
  if (!allowedStatuses.includes(record.status)) {
    throw new Error(
      `Delegation ${record.delegationId} is already in status "${record.status}" and cannot accept a new report.`
    )
  }
  const vaultSecrets = deps.collectVaultSecrets
    ? await deps.collectVaultSecrets().catch(() => [])
    : []
  const safeSummary = scrubDirectToolText(input.summary, vaultSecrets)
  let resultPayload = stripServerOnlyReportResultKeys(
    input.result ? scrubRecordDeep(input.result, vaultSecrets) : undefined
  )
  const deliverySessionId = record.assigneeSessionId ?? input.callerSessionId ?? null
  const revisionEpoch =
    record.revisionCount > 0 ? (record.revisionStartedAt ?? record.updatedAt) : null
  const deliverySinceAt = revisionEpoch ?? record.createdAt
  const collected = await collectAndTrackDelegationCodeDeliveries(deps, {
    sessionId: deliverySessionId,
    vaultSecrets,
    sinceAt: deliverySinceAt,
    deliveryText: safeSummary,
    botId: record.assigneeBotId
  })
  if (collected.length > 0) {
    resultPayload = { ...resultPayload, codeDelivery: collected[0], codeDeliveries: collected }
  }
  resultPayload = await applySubtreeDeliverableRollupToResult({
    store,
    delegationId: record.delegationId,
    ownResult: resultPayload,
    revisionStartedAt: revisionEpoch,
    getArtifactSummaries: deps.getArtifactSummaries
  })
  resultPayload = await prepareReportDeliverableChecks({
    deps, record, callerBot: input.callerBot, now, vaultSecrets, resultPayload,
    explicitDeliverablePaths: input.deliverablePaths, explicitChecks: input.checks, revisionEpoch
  })
  const persistedPath = await maybePersistFullDelegationReport(deps, record, safeSummary, vaultSecrets)
  if (persistedPath) {
    resultPayload = { ...resultPayload, fullReportPath: persistedPath }
  }
  const resetInterim =
    replacedAutoCaptured && record.notifyPolicy === 'batch_all' && record.batchNotifiedAt === null
  const updated = await store.updateDelegation(
    record.delegationId,
    {
      status: 'submitted',
      autoCaptured: false,
      summary: safeSummary,
      resultJson: resultPayload ? JSON.stringify(resultPayload) : null,
      ...(record.status === 'failed' ? { lastError: null } : {}),
      ...(resetInterim ? { interimNotifiedRevision: null } : {}),
      settledAt: now,
      lastActivityAt: now,
      reviewWatchJson: null
    },
    now,
    // What the host wrote down when a turn ended is a note, not the employee's report: the report takes its place
    // until the superior has answered.
    allowedStatuses
  )
  if (!updated) {
    throw new Error(
      `Delegation ${record.delegationId} is already in status "${record.status}" and cannot accept a new report.`
    )
  }
  if (record.assigneeSessionId && input.callerSessionId === record.assigneeSessionId) {
    reportedMidTurnSessions.add(record.assigneeSessionId)
  }
  if (updated.parentDelegationId) {
    await store.touchDelegationActivity(updated.parentDelegationId, now)
  }
  deps.notifyChanged()
  await deps.syncDelegationBriefingCard?.(updated).catch(() => undefined)
  await deps.emitEvent({
    type: 'delegation.reported',
    source: `bot:${record.assigneeBotId}`,
    subject: record.delegationId,
    actorBotId: record.assigneeBotId,
    payload: {
      delegationId: record.delegationId,
      batchId: record.batchId,
      issuerBotId: record.issuerBotId,
      autoCaptured: false
    },
    result: { ...resultPayload, status: 'submitted', summary: safeSummary }
  })
  await notifySuperiorOnDelegationSettlement(deps, updated, now, {
    previousStatus: record.status,
    replacedAutoCaptured,
    wasBatchNotifiedBefore: record.batchNotifiedAt !== null
  })
  return updated
}

/** Deterministic zero-token harvest on `bot.turn.completed` / `bot.turn.failed`. */
export async function handleSubordinateTurnFinished(
  deps: PelagoSupervisorDeps,
  now: number,
  reportedMidTurnSessions: Set<string>,
  input: SubordinateTurnFinishedInput
): Promise<PelagoDelegationRecord | null> {
  // If this turn already submitted via `report()` and was immediately rejected before ending,
  // skip auto-harvesting this finishing turn so the queued rework turn runs cleanly.
  if (reportedMidTurnSessions.delete(input.sessionId)) {
    return null
  }
  const store = deps.store()
  const record = await store.findActiveDelegationBySession(input.sessionId)
  if (!record || record.assigneeBotId !== input.botId) {
    return null
  }

  const vaultSecrets = deps.collectVaultSecrets
    ? await deps.collectVaultSecrets().catch(() => [])
    : []

  if (input.outcome !== 'success') {
    const errorText =
      scrubDirectToolText(input.assistantText?.trim() ?? '', vaultSecrets).slice(0, 600) ||
      `Subordinate turn ended with outcome "${input.outcome}".`
    const retried = await retryFailedSubordinateTurn(deps, record, errorText, now)
    if (retried.handled) {
      return retried.record
    }
    const failed = await store.updateDelegation(
      record.delegationId,
      { status: 'failed', lastError: errorText, settledAt: now, lastActivityAt: now },
      now,
      RECOVERABLE_DELEGATION_STATUSES
    )
    if (!failed) {
      return null
    }
    if (failed.parentDelegationId) {
      await store.touchDelegationActivity(failed.parentDelegationId, now)
    }
    deps.notifyChanged()
    await deps.syncDelegationBriefingCard?.(failed).catch(() => undefined)
    await deps.emitEvent({
      type: 'delegation.failed',
      source: `bot:${record.assigneeBotId}`,
      subject: record.delegationId,
      actorBotId: record.assigneeBotId,
      payload: {
        delegationId: record.delegationId,
        batchId: record.batchId,
        issuerBotId: record.issuerBotId,
        outcome: input.outcome
      },
      result: { ok: false, status: 'failed', error: errorText }
    })
    await abortBatchSiblingsOnFailFast(deps, failed, errorText, now)
    const barrierStatus = await notifyBatchBarrierIfComplete(deps, failed, now)
    if (
      barrierStatus !== 'fired' &&
      barrierStatus !== 'deferred' &&
      !(barrierStatus === 'already_notified' && failed.revisionCount === 0)
    ) {
      await wakeDelegationSuperior(deps, failed, 'failed', errorText)
    }
    return failed
  }

  if (await hasPendingDelegationWork(deps, record.delegationId, input.sessionId)) {
    await store.touchDelegationActivity(record.delegationId, now)
    return record
  }

  const rawAssistantText = scrubDirectToolText(input.assistantText?.trim() ?? '', vaultSecrets)
  const harvestedSummary =
    rawAssistantText.slice(0, DELEGATION_AUTO_CAPTURE_INLINE_CHARS) ||
    '(Subordinate finished its turn without producing text output.)'
  const safeStructured = stripReservedDelegationResultFields(
    input.structuredResult ? scrubRecordDeep(input.structuredResult, vaultSecrets) : undefined
  )
  let nextResultJson = safeStructured ? JSON.stringify(safeStructured) : null
  const revisionEpoch =
    record.revisionCount > 0 ? (record.revisionStartedAt ?? record.updatedAt) : null
  const deliverySinceAt = revisionEpoch ?? record.createdAt
  const collected = await collectAndTrackDelegationCodeDeliveries(deps, {
    sessionId: input.sessionId,
    vaultSecrets,
    sinceAt: deliverySinceAt,
    deliveryText: rawAssistantText,
    botId: record.assigneeBotId
  })
  if (collected.length > 0) {
    nextResultJson = mergeDelegationResultJson(nextResultJson, {
      codeDelivery: collected[0],
      codeDeliveries: collected
    })
  }
  const rolledAuto = await applySubtreeDeliverableRollupToResult({
    store,
    delegationId: record.delegationId,
    ownResult: nextResultJson ? parseDelegationResultObject(nextResultJson) : undefined,
    revisionStartedAt: revisionEpoch,
    getArtifactSummaries: deps.getArtifactSummaries
  })
  if (rolledAuto) {
    nextResultJson = JSON.stringify(rolledAuto)
  }
  const persistedPath = await maybePersistFullDelegationReport(deps, record, rawAssistantText, vaultSecrets)
  if (persistedPath) {
    nextResultJson = mergeDelegationResultJson(nextResultJson, { fullReportPath: persistedPath })
  }
  const captured = await store.updateDelegation(
    record.delegationId,
    {
      status: 'submitted',
      autoCaptured: true,
      summary: harvestedSummary,
      resultJson: nextResultJson,
      settledAt: now,
      lastActivityAt: now,
      reviewWatchJson: null
    },
    now,
    RECOVERABLE_DELEGATION_STATUSES
  )
  if (!captured) {
    return null
  }
  if (captured.parentDelegationId) {
    await store.touchDelegationActivity(captured.parentDelegationId, now)
  }
  deps.notifyChanged()
  await deps.syncDelegationBriefingCard?.(captured).catch(() => undefined)
  await deps.emitEvent({
    type: 'delegation.reported',
    source: `bot:${record.assigneeBotId}`,
    subject: record.delegationId,
    actorBotId: record.assigneeBotId,
    payload: {
      delegationId: record.delegationId,
      batchId: record.batchId,
      issuerBotId: record.issuerBotId,
      autoCaptured: true
    },
    result: {
      ...parseDelegationResultObject(nextResultJson),
      ok: true,
      status: 'submitted',
      autoCaptured: true,
      summary: harvestedSummary
    }
  })
  await notifySuperiorOnDelegationSettlement(deps, captured, now, {
    previousStatus: record.status,
    wasBatchNotifiedBefore: record.batchNotifiedAt !== null
  })
  return captured
}
