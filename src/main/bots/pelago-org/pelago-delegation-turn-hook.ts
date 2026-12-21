// Anti-Silent-Stop subordinate turn completion & explicit report handlers for PelagoDelegationSupervisor.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { scrubRecordDeep } from '../../pelago-grounding/pelago-grounding-scrub'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import {
  DELEGATION_AUTO_CAPTURE_INLINE_CHARS,
  DELEGATION_BATCH_INLINE_SUMMARY_CHARS,
  mergeDelegationResultJson,
  parseDelegationResultObject,
  persistFullDelegationReport,
  stripReservedDelegationResultFields
} from './pelago-delegation-deliverables'
import {
  RECOVERABLE_DELEGATION_STATUSES,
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
  input: {
    callerBot: Bot | null
    callerSessionId?: string
    summary: string
    result?: Record<string, unknown>
  }
): Promise<PelagoDelegationRecord> {
  const store = deps.store()
  const record = await store.getDelegation(delegationId)
  if (!record) {
    throw new Error('No active delegation found for this report.')
  }
  if (input.callerBot && record.assigneeBotId !== input.callerBot.id) {
    throw new Error(`Delegation ${record.delegationId} is assigned to another bot.`)
  }
  const vaultSecrets = deps.collectVaultSecrets
    ? await deps.collectVaultSecrets().catch(() => [])
    : []
  const safeSummary = scrubDirectToolText(input.summary, vaultSecrets)
  let resultPayload = input.result
    ? scrubRecordDeep(input.result, vaultSecrets)
    : undefined
  if (resultPayload && ('fullReportPath' in resultPayload || 'codeDelivery' in resultPayload)) {
    // Only the server may set `fullReportPath` and `codeDelivery`.
    const { fullReportPath: _dropReport, codeDelivery: _dropCode, ...rest } = resultPayload
    void _dropReport
    void _dropCode
    resultPayload = Object.keys(rest).length > 0 ? rest : undefined
  }
  const deliverySessionId = record.assigneeSessionId ?? input.callerSessionId ?? null
  const deliverySinceAt = record.revisionCount > 0 ? record.updatedAt : record.createdAt
  if (deliverySessionId && deps.collectCodeDelivery) {
    const codeDelivery = await deps
      .collectCodeDelivery(deliverySessionId, vaultSecrets, { sinceAt: deliverySinceAt })
      .catch(() => null)
    if (codeDelivery) {
      resultPayload = { ...resultPayload, codeDelivery }
    }
  }
  if (safeSummary.length > DELEGATION_BATCH_INLINE_SUMMARY_CHARS) {
    const bots = deps.listBots()
    const assigneeBot = bots.find((b) => b.id === record.assigneeBotId) ?? null
    const issuerBot = record.issuerBotId
      ? (bots.find((b) => b.id === record.issuerBotId) ?? null)
      : null
    const departments = deps.listDepartments ? await deps.listDepartments().catch(() => []) : []
    const persistedPath = await persistFullDelegationReport({
      delegation: record,
      assigneeBot,
      issuerBot,
      departments,
      fullText: safeSummary,
      botsRoot: deps.botsRoot,
      vaultSecrets
    })
    if (persistedPath) {
      resultPayload = { ...resultPayload, fullReportPath: persistedPath }
    }
  }
  const updated = await store.updateDelegation(
    record.delegationId,
    {
      status: 'submitted',
      autoCaptured: false,
      summary: safeSummary,
      resultJson: resultPayload ? JSON.stringify(resultPayload) : null,
      settledAt: now,
      lastActivityAt: now
    },
    now,
    RECOVERABLE_DELEGATION_STATUSES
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
  await notifySuperiorOnDelegationSettlement(deps, updated, now, { previousStatus: record.status })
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
      !(barrierStatus === 'already_notified' && failed.revisionCount === 0)
    ) {
      await wakeDelegationSuperior(deps, failed, 'failed', errorText)
    }
    return failed
  }

  if (
    (await store.hasOpenChildDelegations(record.delegationId)) ||
    deps.hasActiveWorkersForSession(input.sessionId)
  ) {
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
  if (deps.collectCodeDelivery) {
    const deliverySinceAt = record.revisionCount > 0 ? record.updatedAt : record.createdAt
    const codeDelivery = await deps
      .collectCodeDelivery(input.sessionId, vaultSecrets, { sinceAt: deliverySinceAt })
      .catch(() => null)
    if (codeDelivery) {
      nextResultJson = mergeDelegationResultJson(nextResultJson, { codeDelivery })
    }
  }
  if (rawAssistantText.length > DELEGATION_BATCH_INLINE_SUMMARY_CHARS) {
    const bots = deps.listBots()
    const assigneeBot = bots.find((b) => b.id === record.assigneeBotId) ?? null
    const issuerBot = record.issuerBotId
      ? (bots.find((b) => b.id === record.issuerBotId) ?? null)
      : null
    const departments = deps.listDepartments ? await deps.listDepartments().catch(() => []) : []
    const persistedPath = await persistFullDelegationReport({
      delegation: record,
      assigneeBot,
      issuerBot,
      departments,
      fullText: rawAssistantText,
      botsRoot: deps.botsRoot,
      vaultSecrets
    })
    if (persistedPath) {
      nextResultJson = mergeDelegationResultJson(nextResultJson, { fullReportPath: persistedPath })
    }
  }
  const captured = await store.updateDelegation(
    record.delegationId,
    {
      status: 'submitted',
      autoCaptured: true,
      summary: harvestedSummary,
      resultJson: nextResultJson,
      settledAt: now,
      lastActivityAt: now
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
  await notifySuperiorOnDelegationSettlement(deps, captured, now, { previousStatus: record.status })
  return captured
}
