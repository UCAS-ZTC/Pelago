// Anti-Silent-Stop subordinate turn completion & fail-fast harvest handler for PelagoDelegationSupervisor.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import {
  RECOVERABLE_DELEGATION_STATUSES,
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

  if (input.outcome !== 'success') {
    const errorText =
      input.assistantText?.trim().slice(0, 600) ||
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
    await wakeDelegationSuperior(deps, failed, 'failed', errorText)
    await notifyBatchBarrierIfComplete(deps, failed, now)
    return failed
  }

  if (
    (await store.hasOpenChildDelegations(record.delegationId)) ||
    deps.hasActiveWorkersForSession(input.sessionId)
  ) {
    await store.touchDelegationActivity(record.delegationId, now)
    return record
  }

  const harvestedSummary =
    input.assistantText?.trim().slice(0, 4_000) ||
    '(Subordinate finished its turn without producing text output.)'
  const captured = await store.updateDelegation(
    record.delegationId,
    {
      status: 'submitted',
      autoCaptured: true,
      summary: harvestedSummary,
      resultJson: input.structuredResult ? JSON.stringify(input.structuredResult) : null,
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
      ok: true,
      status: 'submitted',
      autoCaptured: true,
      summary: harvestedSummary,
      ...input.structuredResult
    }
  })
  await notifySuperiorOnDelegationSettlement(deps, captured, now)
  return captured
}
