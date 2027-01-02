// Anti-Silent-Stop subordinate turn completion & explicit report handlers for PelagoDelegationSupervisor.
import { isQuietBotResult } from '../../../shared/bot-quiet-result'
import {
  buildEmptyAnswerErrorText,
  hasVisibleAnswerText
} from '../../../shared/agent-session/lifecycle/empty-answer-guard'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import {
  hasTurnReadExternalContent,
  markDelegationReadExternalContent
} from '../../pelago-direct/pelago-direct-turn-external-reads'
import { scrubRecordDeep } from '../../pelago-grounding/pelago-grounding-scrub'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import {
  DELEGATION_AUTO_CAPTURE_INLINE_CHARS,
  mergeDelegationResultJson,
  parseDelegationResultObject,
  stripReservedDelegationResultFields
} from './pelago-delegation-deliverables'
import { withOpenParts, withOpenPartsJson } from './pelago-matter-open-parts'
import { assertTakesReport, handInReportAgain } from './pelago-delegation-correction'
import { mayAnswerChange } from './pelago-change-check'
import { claimsOfEndedTurn, reportKeptWhileAsked, withClaimsOfReport } from '../pelago-claims/claims-delegation'
import { chatGoesOn } from './pelago-delegation-chat-turn'
import { assertKnowsOfSendBack, filesNamedIn, turnIsNotTheResult } from './pelago-delegation-turn-goes-on'
import { answerReceipt, withSentBackAnswer } from './pelago-delegation-sent-back-answer'
import { takeAnswerBehindTurn } from './pelago-delegation-answer-behind-turn'
import { applySubtreeDeliverableRollupToResult } from './pelago-delegation-rollup'
import { prepareReportDeliverableChecks, withDeliverableChecksJson, type ReportPelagoDelegationInput } from './pelago-deliverable-checks-flow'
import {
  collectAndTrackDelegationCodeDeliveries,
  hasPendingDelegationWork,
  maybePersistFullDelegationReport
} from './pelago-delegation-turn-helpers'
import { stripServerOnlyReportResultKeys } from './pelago-delegation-report-payload'
import { maybeAcceptDelegationWithReviewSkipGrant } from './pelago-delegation-review-skip'
import { closeAndWithdrawDelegationQuestions } from './pelago-delegation-question-lifecycle'
import { collectDelegationDeliverablesSnapshot, settleFailedSubordinateTurn } from './pelago-delegation-turn-failure'
import {
  RECOVERABLE_DELEGATION_STATUSES,
  REPORTABLE_DELEGATION_STATUSES,
  notifySuperiorOnDelegationSettlement
} from './pelago-delegation-wake'

export type SubordinateTurnFinishedInput = {
  botId: string
  sessionId: string
  turnId?: string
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
  const answersChange = input.callerBot !== null && (await mayAnswerChange(store, record))
  if (!answersChange) { assertTakesReport(deps.listBots(), record, input.callerBot) }
  const vaultSecrets = (await deps.collectVaultSecrets?.().catch(() => [])) ?? []
  const safeSummary = scrubDirectToolText(input.summary, vaultSecrets)
  await assertKnowsOfSendBack(deps, record, { summary: safeSummary, files: filesNamedIn(input), sessionId: input.callerSessionId }, now)
  let resultPayload = stripServerOnlyReportResultKeys(
    input.result ? scrubRecordDeep(input.result, vaultSecrets) : undefined
  )
  const deliverySessionId = record.assigneeSessionId ?? input.callerSessionId ?? null
  if (
    (deliverySessionId && hasTurnReadExternalContent(deliverySessionId)) ||
    (input.callerSessionId && hasTurnReadExternalContent(input.callerSessionId))
  ) {
    markDelegationReadExternalContent(record.delegationId)
  }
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
  resultPayload = await withSentBackAnswer(record, resultPayload, { summary: safeSummary, note: input.correctionNote, paths: input.deliverablePaths, secrets: vaultSecrets })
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
  resultPayload = await withOpenParts(deps, record.delegationId, resultPayload)
  const isHandedIn = record.status === 'submitted' || answersChange
  const noteReported = (): void => { if (record.assigneeSessionId && input.callerSessionId === record.assigneeSessionId) { reportedMidTurnSessions.add(record.assigneeSessionId) } }
  resultPayload = await withClaimsOfReport(deps, record, resultPayload, { report: safeSummary, isByEmployee: input.callerBot !== null, hasBranch: collected.length > 0, isCorrection: isHandedIn, now }, REPORTABLE_DELEGATION_STATUSES)
  const handInAgain = async (): Promise<PelagoDelegationRecord> => {
    const again = await handInReportAgain({ deps, record, callerBot: input.callerBot, summary: safeSummary, resultPayload, answersChange, changeNote: input.correctionNote, callerSessionId: input.callerSessionId, vaultSecrets, now })
    noteReported()
    return again
  }
  // A correction is always looked at, even where the first report needed no check.
  if (isHandedIn && (answersChange || !record.autoCaptured)) { return handInAgain() }
  const persistedPath = await maybePersistFullDelegationReport(deps, record, safeSummary, vaultSecrets)
  if (persistedPath) {
    resultPayload = { ...resultPayload, fullReportPath: persistedPath }
  }
  const skipped = await maybeAcceptDelegationWithReviewSkipGrant({ deps, record, summary: safeSummary, resultPayload, autoCaptured: false, deliverySessionId, allowedStatuses: isHandedIn ? ['submitted'] : REPORTABLE_DELEGATION_STATUSES, now })
  if (skipped) {
    await closeAndWithdrawDelegationQuestions(deps, skipped.delegationId, 'closed', 'delegation_settled', now)
    noteReported()
    return skipped
  }
  if (isHandedIn) { return handInAgain() }
  const updated = await store.updateDelegation(
    record.delegationId,
    {
      status: 'submitted',
      autoCaptured: false,
      summary: safeSummary,
      resultJson: resultPayload ? JSON.stringify(resultPayload) : null,
      ...(record.status === 'failed' ? { lastError: null } : {}),
      settledAt: now,
      lastActivityAt: now,
      reviewWatchJson: null
    },
    now,
    REPORTABLE_DELEGATION_STATUSES
  )
  if (!updated) {
    throw new Error(
      `Delegation ${record.delegationId} is already in status "${record.status}" and cannot accept a new report.`
    )
  }
  await closeAndWithdrawDelegationQuestions(deps, updated.delegationId, 'closed', 'delegation_settled', now)
  noteReported()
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
    wasBatchNotifiedBefore: record.batchNotifiedAt !== null
  })
  return { ...updated, ...answerReceipt(updated.resultJson) }
}

/** Deterministic zero-token harvest on `bot.turn.completed` / `bot.turn.failed`. */
export async function handleSubordinateTurnFinished(
  deps: PelagoSupervisorDeps,
  now: number,
  reportedMidTurnSessions: Set<string>,
  input: SubordinateTurnFinishedInput
): Promise<PelagoDelegationRecord | null> {
  const answerIsNext = takeAnswerBehindTurn(input.sessionId)
  // If this turn already submitted via `report()` and was immediately rejected before ending,
  // skip auto-harvesting this finishing turn so the queued rework turn runs cleanly.
  if (reportedMidTurnSessions.delete(input.sessionId)) {
    return null
  }
  const store = deps.store()
  const record = await store.findActiveDelegationBySession(input.sessionId)
  if (!record || record.assigneeBotId !== input.botId) { return null }

  const vaultSecrets = (await deps.collectVaultSecrets?.().catch(() => [])) ?? []

  const keptReport = input.outcome === 'success' ? null : reportKeptWhileAsked(record)
  if (input.outcome !== 'success' && keptReport === null) {
    return settleFailedSubordinateTurn({
      deps,
      record,
      outcome: input.outcome,
      assistantText: input.assistantText,
      vaultSecrets,
      now
    })
  }

  // Also when the work goes on: what a later turn hands in may come from what this one read.
  if (hasTurnReadExternalContent(input.sessionId)) { markDelegationReadExternalContent(record.delegationId) }
  // Nothing to say is no report either.
  const isQuiet = isQuietBotResult(input.assistantText ?? '')
  if (isQuiet || answerIsNext || (await hasPendingDelegationWork(deps, record.delegationId, input.sessionId))) {
    await store.touchDelegationActivity(record.delegationId, now)
    return record
  }
  const rawAssistantText = scrubDirectToolText(keptReport ?? input.assistantText?.trim() ?? '', vaultSecrets)
  const ended = { sessionId: input.sessionId, turnId: input.turnId, words: rawAssistantText }
  if (input.outcome === 'success' && (await turnIsNotTheResult(deps, record, ended, now))) {
    await store.touchDelegationActivity(record.delegationId, now)
    return (await store.getDelegation(record.delegationId)) ?? record
  }
  const safeStructured = stripReservedDelegationResultFields(
    input.structuredResult ? scrubRecordDeep(input.structuredResult, vaultSecrets) : undefined
  )
  const deliv = await collectDelegationDeliverablesSnapshot({
    deps,
    record,
    sessionId: input.sessionId,
    initialResultJson: safeStructured ? JSON.stringify(safeStructured) : null,
    deliveryText: rawAssistantText,
    vaultSecrets
  })
  let nextResultJson = deliv.resultJson
  // Defense-in-depth: never auto-submit an empty subordinate turn with no deliverables.
  if (
    !hasVisibleAnswerText(rawAssistantText) &&
    !safeStructured &&
    !deliv.hasCodeDeliveries &&
    !deliv.hasWrittenFiles &&
    !deliv.hasRolledDeliverables
  ) {
    return settleFailedSubordinateTurn({
      deps,
      record,
      outcome: 'failure',
      assistantText: buildEmptyAnswerErrorText(false),
      vaultSecrets,
      now
    })
  }
  nextResultJson = await withDeliverableChecksJson({ deps, record, now, vaultSecrets }, nextResultJson)
  const claims = await claimsOfEndedTurn(deps, record, nextResultJson, { report: rawAssistantText, hasBranch: deliv.hasCodeDeliveries, now }, RECOVERABLE_DELEGATION_STATUSES)
  if (claims.wasSentBack) { return (await store.getDelegation(record.delegationId)) ?? record }
  nextResultJson = claims.resultJson
  const harvestedSummary =
    rawAssistantText.slice(0, DELEGATION_AUTO_CAPTURE_INLINE_CHARS) ||
    '(Subordinate submitted structured or code deliverables.)'
  const persistedPath = await maybePersistFullDelegationReport(deps, record, rawAssistantText, vaultSecrets)
  if (persistedPath) {
    nextResultJson = mergeDelegationResultJson(nextResultJson, { fullReportPath: persistedPath })
  }
  nextResultJson = await withOpenPartsJson(deps, record.delegationId, nextResultJson)
  // Something may have come in while the files were looked at.
  if (input.outcome === 'success' && (await chatGoesOn(deps, input.sessionId, input.turnId))) { return record }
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
  await closeAndWithdrawDelegationQuestions(deps, captured.delegationId, 'closed', 'delegation_settled', now)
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
