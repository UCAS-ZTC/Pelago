// Handles failed subordinate turn settlement, preserving written deliverables, humanizing
// empty-answer errors, fail-fast sibling cancellation, and superior wake.
import { humanizeEmptyAnswerError } from '../../../shared/agent-session/lifecycle/empty-answer-guard'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { collectHandoffModifiedFiles } from '../../native-chat/agent-session-wire/operations/pelago-provider-handoff-enrichment'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import {
  hasTurnReadExternalContent,
  markDelegationReadExternalContent
} from '../../pelago-direct/pelago-direct-turn-external-reads'
import {
  mergeDelegationResultJson,
  parseDelegationDeliverables,
  parseDelegationResultObject
} from './pelago-delegation-deliverables'
import { applySubtreeDeliverableRollupToResult } from './pelago-delegation-rollup'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import {
  collectAndTrackDelegationCodeDeliveries,
  retryFailedSubordinateTurn
} from './pelago-delegation-turn-helpers'
import {
  abortBatchSiblingsOnFailFast,
  notifyBatchBarrierIfComplete,
  RECOVERABLE_DELEGATION_STATUSES,
  wakeDelegationSuperior
} from './pelago-delegation-wake'
import { revokeMatterRequestGrantsForDelegation } from './pelago-matter-request-grants'
import { closeAndWithdrawDelegationQuestions } from './pelago-delegation-question-lifecycle'

/** Reads file paths modified in the subordinate's own structured session journal. */
export async function collectDelegationSessionWrittenFiles(sessionId: string): Promise<string[]> {
  if (!sessionId.trim()) {
    return []
  }
  const host = getStructuredAgentSessionHost()
  if (!host) {
    return []
  }
  const conv = await host.conversation(sessionId).catch(() => null)
  const snap = conv ? await conv.journal.reads.continuationContext().catch(() => null) : null
  return snap ? collectHandoffModifiedFiles(snap.items) : []
}

export async function collectDelegationDeliverablesSnapshot(args: {
  deps: PelagoSupervisorDeps
  record: PelagoDelegationRecord
  sessionId: string | null
  initialResultJson: string | null
  deliveryText?: string
  vaultSecrets: readonly string[]
}): Promise<{
  resultJson: string | null
  hasCodeDeliveries: boolean
  hasWrittenFiles: boolean
  hasRolledDeliverables: boolean
}> {
  const { deps, record, sessionId, deliveryText, vaultSecrets } = args
  const revisionEpoch =
    record.revisionCount > 0 ? (record.revisionStartedAt ?? record.updatedAt) : null
  const deliverySinceAt = revisionEpoch ?? record.createdAt
  let nextResultJson = args.initialResultJson
  const collected = await collectAndTrackDelegationCodeDeliveries(deps, {
    sessionId,
    vaultSecrets,
    sinceAt: deliverySinceAt,
    deliveryText,
    botId: record.assigneeBotId
  })
  if (collected.length > 0) {
    nextResultJson = mergeDelegationResultJson(nextResultJson, {
      codeDelivery: collected[0],
      codeDeliveries: collected
    })
  }
  const writtenRaw =
    sessionId && deps.collectSessionWrittenFiles
      ? await deps.collectSessionWrittenFiles(sessionId).catch(() => [])
      : []
  const writtenPaths = [
    ...new Set(
      writtenRaw
        .map((p) => scrubDirectToolText(p.trim(), vaultSecrets))
        .filter((p) => p.length > 0)
    )
  ]
  if (writtenPaths.length > 0) {
    const existing = parseDelegationDeliverables(nextResultJson).deliverablePaths
    nextResultJson = mergeDelegationResultJson(nextResultJson, {
      deliverablePaths: [...new Set([...existing, ...writtenPaths])]
    })
  }
  const rolled = await applySubtreeDeliverableRollupToResult({
    store: deps.store(),
    delegationId: record.delegationId,
    ownResult: nextResultJson ? parseDelegationResultObject(nextResultJson) : undefined,
    revisionStartedAt: revisionEpoch,
    getArtifactSummaries: deps.getArtifactSummaries
  })
  if (rolled) {
    nextResultJson = JSON.stringify(rolled)
  }
  return {
    resultJson: nextResultJson,
    hasCodeDeliveries: collected.length > 0,
    hasWrittenFiles: writtenPaths.length > 0,
    hasRolledDeliverables: Boolean(rolled)
  }
}

export async function settleFailedSubordinateTurn(args: {
  deps: PelagoSupervisorDeps
  record: PelagoDelegationRecord
  outcome: string
  assistantText?: string
  vaultSecrets: readonly string[]
  now: number
}): Promise<PelagoDelegationRecord | null> {
  const { deps, record, outcome, assistantText, vaultSecrets, now } = args
  const store = deps.store()
  const scrubbed = scrubDirectToolText(assistantText?.trim() ?? '', vaultSecrets).slice(0, 600)
  const errorText =
    (scrubbed ? humanizeEmptyAnswerError(scrubbed) : '') ||
    `Subordinate turn ended with outcome "${outcome}".`
  if (record.assigneeSessionId && hasTurnReadExternalContent(record.assigneeSessionId)) {
    markDelegationReadExternalContent(record.delegationId)
  }
  const retried = await retryFailedSubordinateTurn(deps, record, errorText, now)
  if (retried.handled) {
    return retried.record
  }
  const { resultJson: preservedResultJson } = await collectDelegationDeliverablesSnapshot({
    deps,
    record,
    sessionId: record.assigneeSessionId,
    initialResultJson: record.resultJson ?? null,
    deliveryText: assistantText,
    vaultSecrets
  })
  const failed = await store.updateDelegation(
    record.delegationId,
    {
      status: 'failed',
      lastError: errorText,
      ...(preservedResultJson !== null && preservedResultJson !== record.resultJson
        ? { resultJson: preservedResultJson }
        : {}),
      settledAt: now,
      lastActivityAt: now
    },
    now,
    RECOVERABLE_DELEGATION_STATUSES
  )
  if (!failed) {
    return null
  }
  revokeMatterRequestGrantsForDelegation(failed.delegationId)
  await closeAndWithdrawDelegationQuestions(deps, failed.delegationId, 'closed', 'delegation_failed', now)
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
      outcome
    },
    result: {
      ...parseDelegationResultObject(failed.resultJson),
      ok: false,
      status: 'failed',
      error: errorText
    }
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
