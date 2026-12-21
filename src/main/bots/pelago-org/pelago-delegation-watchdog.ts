// Stall watchdog sweep and unavailable-subordinate fail-fast escalation handlers.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import {
  ACTIVE_DELEGATION_STATUS_SET,
  abortBatchSiblingsOnFailFast,
  notifyBatchBarrierIfComplete,
  wakeDelegationSuperior
} from './pelago-delegation-wake'

export async function sweepStalledPelagoDelegations(
  deps: PelagoSupervisorDeps,
  now: number
): Promise<PelagoDelegationRecord[]> {
  const store = deps.store()
  const candidates = await store.listStallCandidates(now)
  const updated: PelagoDelegationRecord[] = []
  for (const candidate of candidates) {
    // Never stall a Lead or subordinate waiting on active child delegations or orchestration workers.
    const hasOpenChildren = await store.hasOpenChildDelegations(candidate.delegationId)
    const hasActiveWorkers = Boolean(
      candidate.assigneeSessionId && deps.hasActiveWorkersForSession(candidate.assigneeSessionId)
    )
    if (hasOpenChildren || hasActiveWorkers) {
      await store.touchDelegationActivity(candidate.delegationId, now)
      continue
    }
    const elapsedMin = Math.max(1, Math.round((now - candidate.lastActivityAt) / 60_000))
    const stalled = await store.updateDelegation(
      candidate.delegationId,
      {
        status: 'stalled',
        stallNotifiedAt: now,
        lastError: `No progress for ${elapsedMin} minutes (timeout ${Math.round(candidate.timeoutMs / 60_000)}m).`
      },
      now,
      ['assigned', 'in_progress', 'rejected']
    )
    if (!stalled) {
      continue
    }
    updated.push(stalled)
    await deps.syncDelegationBriefingCard?.(stalled).catch(() => undefined)
    await deps.emitEvent({
      type: 'delegation.stalled',
      source: `bot:${candidate.assigneeBotId}`,
      subject: candidate.delegationId,
      actorBotId: candidate.assigneeBotId,
      payload: {
        delegationId: candidate.delegationId,
        elapsedMinutes: elapsedMin,
        reason: stalled.lastError ?? 'Timed out'
      },
      result: {
        ok: false,
        status: 'stalled',
        elapsedMinutes: elapsedMin,
        reason: stalled.lastError ?? 'Timed out'
      }
    })
    const stallReason = stalled.lastError ?? 'Timed out'
    await abortBatchSiblingsOnFailFast(deps, stalled, stallReason, now)
    const barrierStatus = await notifyBatchBarrierIfComplete(deps, stalled, now)
    if (
      barrierStatus !== 'fired' &&
      !(barrierStatus === 'already_notified' && stalled.revisionCount === 0)
    ) {
      await wakeDelegationSuperior(deps, stalled, 'stalled', stallReason)
    }
  }
  if (updated.length > 0) {
    deps.notifyChanged()
  }
  return updated
}

export async function handleUnavailableSubordinate(
  deps: PelagoSupervisorDeps,
  now: number,
  botId: string,
  reason: string
): Promise<void> {
  const store = deps.store()
  const vaultSecrets = deps.collectVaultSecrets
    ? await deps.collectVaultSecrets().catch(() => [])
    : []
  const safeReason = scrubDirectToolText(reason, vaultSecrets)
  const open = (await store.listDelegations({ botId, activeOnly: true })).filter(
    (item) => item.assigneeBotId === botId && ACTIVE_DELEGATION_STATUS_SET.has(item.status)
  )
  let changed = 0
  for (const item of open) {
    const escalated = await store.updateDelegation(
      item.delegationId,
      { status: 'escalated', lastError: safeReason, settledAt: now, lastActivityAt: now },
      now,
      ['assigned', 'in_progress', 'rejected']
    )
    if (!escalated) {
      continue
    }
    changed += 1
    if (escalated.parentDelegationId) {
      await store.touchDelegationActivity(escalated.parentDelegationId, now)
    }
    await deps.syncDelegationBriefingCard?.(escalated).catch(() => undefined)
    await deps.emitEvent({
      type: 'delegation.escalated',
      source: `bot:${botId}`,
      subject: item.delegationId,
      actorBotId: botId,
      payload: { delegationId: item.delegationId, reason: safeReason },
      result: { ok: false, status: 'escalated', reason: safeReason }
    })
    await abortBatchSiblingsOnFailFast(deps, escalated, safeReason, now)
    const barrierStatus = await notifyBatchBarrierIfComplete(deps, escalated, now)
    if (
      barrierStatus !== 'fired' &&
      !(barrierStatus === 'already_notified' && escalated.revisionCount === 0)
    ) {
      await wakeDelegationSuperior(deps, escalated, 'escalated', safeReason)
    }
  }
  if (changed > 0) {
    deps.notifyChanged()
  }
}
