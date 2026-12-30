// Delegation escalation action (warning vs blocker transitions, fail-fast batch abort, superior wake).
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { resolveEscalationTargetBot } from '../../../shared/ztc-bots/pelago-org-tree'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { buildPelagoEscalationPrompt } from './pelago-delegation-prompts'
import { targetReportsToSuperiorBot } from './pelago-delegation-batch-interim-prompt'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import {
  RECOVERABLE_DELEGATION_STATUSES,
  abortBatchSiblingsOnFailFast,
  notifyBatchBarrierIfComplete,
  resolveSuperiorTargetForDelegation
} from './pelago-delegation-wake'

export async function escalatePelagoDelegation(
  deps: PelagoSupervisorDeps,
  now: number,
  input: {
    callerBot: Bot
    callerSessionId?: string
    delegationId?: string
    reason: string
    severity?: 'warn' | 'blocker'
  }
): Promise<{ targetBot: Bot | null; delegation: PelagoDelegationRecord | null }> {
  const store = deps.store()
  const record = input.delegationId
    ? await store.getDelegation(input.delegationId)
    : input.callerSessionId
      ? await store.findActiveDelegationBySession(input.callerSessionId)
      : null
  if (input.delegationId && !record) {
    throw new Error(`Delegation not found: ${input.delegationId}`)
  }
  if (record && record.assigneeBotId !== input.callerBot.id) {
    throw new Error(`Delegation ${record.delegationId} is assigned to another bot.`)
  }
  const vaultSecrets = deps.collectVaultSecrets
    ? await deps.collectVaultSecrets().catch(() => [])
    : []
  const safeReason = scrubDirectToolText(input.reason, vaultSecrets)
  const severity = input.severity ?? 'blocker'
  let updated: PelagoDelegationRecord | null = record
  if (record) {
    if (severity === 'warn') {
      // Warning escalations notify the superior while keeping the delegation active for final harvest.
      updated =
        (await store.updateDelegation(
          record.delegationId,
          { lastError: safeReason, lastActivityAt: now },
          now,
          RECOVERABLE_DELEGATION_STATUSES
        )) ?? record
    } else {
      const transitioned = await store.updateDelegation(
        record.delegationId,
        { status: 'escalated', lastError: safeReason, settledAt: now, lastActivityAt: now },
        now,
        RECOVERABLE_DELEGATION_STATUSES
      )
      if (!transitioned) {
        throw new Error(
          `Delegation ${record.delegationId} is already in status "${record.status}" and cannot be escalated.`
        )
      }
      updated = transitioned
    }
    if (updated.parentDelegationId) {
      await store.touchDelegationActivity(updated.parentDelegationId, now)
    }
  }

  const bots = deps.listBots()
  const departments = deps.listDepartments ? await deps.listDepartments() : undefined
  const target = updated
    ? resolveSuperiorTargetForDelegation(bots, updated, departments)
    : { bot: resolveEscalationTargetBot(bots, input.callerBot.id, departments), sessionId: null }

  deps.notifyChanged()
  if (updated) {
    await deps.syncDelegationBriefingCard?.(updated).catch(() => undefined)
  }
  await deps.emitEvent({
    type: 'delegation.escalated',
    source: `bot:${input.callerBot.id}`,
    subject: updated?.delegationId ?? input.callerBot.id,
    actorBotId: input.callerBot.id,
    payload: {
      delegationId: updated?.delegationId ?? null,
      targetBotId: target.bot?.id ?? null,
      severity
    },
    result: { ok: false, status: severity === 'warn' ? 'warn' : 'escalated', reason: safeReason }
  })

  let suppressDirectWake = false
  if (updated && severity === 'blocker') {
    await abortBatchSiblingsOnFailFast(deps, updated, safeReason, now)
    const barrierStatus = await notifyBatchBarrierIfComplete(deps, updated, now)
    suppressDirectWake =
      barrierStatus === 'fired' ||
      (barrierStatus === 'already_notified' && updated.revisionCount === 0)
  }
  if (target.bot && !suppressDirectWake) {
    const parentDel = updated?.parentDelegationId
      ? await store.getDelegation(updated.parentDelegationId).catch(() => null)
      : null
    const prompt = buildPelagoEscalationPrompt(
      input.callerBot.name,
      severity,
      safeReason,
      updated?.delegationId ?? null,
      { hasSuperior: targetReportsToSuperiorBot(bots, target.bot, departments, parentDel) }
    )
    await deps.sendToBotSession(target.bot, target.sessionId, prompt)
  }
  return { targetBot: target.bot, delegation: updated }
}
