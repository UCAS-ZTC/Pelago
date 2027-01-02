// Delegation escalation action (warning vs blocker transitions, fail-fast batch abort, superior wake).
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { resolveEscalationTargetBot } from '../../../shared/ztc-bots/pelago-org-tree'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import {
  hasTurnReadExternalContent,
  markDelegationReadExternalContent
} from '../../pelago-direct/pelago-direct-turn-external-reads'
import { BOT_ORCA_CLI } from '../bot-cli-command'
import { callsPelagoTools } from '../ztc-shared/pelago-calls-tools'
import { buildPelagoEscalationPrompt } from './pelago-delegation-prompts'
import { closeAndWithdrawDelegationQuestions } from './pelago-delegation-question-lifecycle'
import { targetReportsToSuperiorBot } from './pelago-delegation-batch-interim-prompt'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import {
  buildDelegationWakeMessageId,
  sendDelegationWakeWithExternalTaint
} from './pelago-delegation-wake-guard'
import {
  RECOVERABLE_DELEGATION_STATUSES,
  abortBatchSiblingsOnFailFast,
  notifyBatchBarrierIfComplete,
  resolveSuperiorTargetForDelegation,
  wakeDelegationSuperior,
  type PelagoBatchBarrierStatus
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
): Promise<{
  targetBot: Bot | null
  delegation: PelagoDelegationRecord | null
  redirectedToNeedsOwner?: boolean
  message?: string
}> {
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
  // Scheduled automation without a real delegation has no delegator: avoid waking Chief twice alongside run-result needs-owner.
  if (!record && input.callerSessionId && deps.isScheduledAutomationSession?.(input.callerSessionId)) {
    const how =
      callsPelagoTools(input.callerBot.agent, input.callerSessionId)
        ? 'call `run_result` with `result: "needs-owner"` and a short `summary`'
        : `run \`${BOT_ORCA_CLI} bot run-result --result needs-owner --summary "<what needs the owner>"\``
    return {
      targetBot: null,
      delegation: null,
      redirectedToNeedsOwner: true,
      message: `Scheduled tasks have no delegator to escalate to (avoid notifying both Chief and the owner). Use the scheduled owner hand-off instead: ${how}.`
    }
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
      await closeAndWithdrawDelegationQuestions(
        deps,
        updated.delegationId,
        'closed',
        'delegation_escalated',
        now
      )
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

  if (
    updated &&
    ((updated.assigneeSessionId && hasTurnReadExternalContent(updated.assigneeSessionId)) ||
      (input.callerSessionId && hasTurnReadExternalContent(input.callerSessionId)))
  ) {
    markDelegationReadExternalContent(updated.delegationId)
  }

  let suppressDirectWake = false
  if (updated && severity === 'blocker') {
    await abortBatchSiblingsOnFailFast(deps, updated, safeReason, now)
    const barrierStatus = await notifyBatchBarrierIfComplete(deps, updated, now)
    suppressDirectWake =
      barrierStatus === 'fired' ||
      barrierStatus === 'deferred' ||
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
    await sendDelegationWakeWithExternalTaint(
      deps,
      target.bot,
      target.sessionId,
      prompt,
      undefined,
      [updated],
      input.callerSessionId
    )
  }
  return { targetBot: target.bot, delegation: updated }
}

/**
 * Notifies the next active superior upward when a reject hits `maxRevisions`.
 * Never self-wakes the rejecting bot (`callerBot`); routes upward to `callerBot`'s superior instead.
 */
export async function notifyMaxRevisionsEscalation(args: {
  deps: PelagoSupervisorDeps
  escalated: PelagoDelegationRecord
  callerBot: Bot | null
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[] | undefined
  reason: string
  feedback?: string
  barrierStatus: PelagoBatchBarrierStatus
  now: number
}): Promise<void> {
  const { deps, escalated, callerBot, bots, departments, reason, feedback, barrierStatus, now } = args
  if (callerBot) {
    // Rejecting manager already knows it hit max revisions; escalate to ITS superior instead of self-waking.
    const upward = resolveEscalationTargetBot(bots, callerBot.id, departments)
    if (!upward || upward.id === callerBot.id) {
      return
    }
    const assigneeName =
      bots.find((entry) => entry.id === escalated.assigneeBotId)?.name ?? escalated.assigneeBotId
    const detail = `${assigneeName}'s task "${escalated.title}" (${escalated.delegationId}) ${reason.toLowerCase()}${feedback ? `\nLatest feedback: ${feedback}` : ''}`
    const parentDel = escalated.parentDelegationId
      ? await Promise.resolve(deps.store().getDelegation(escalated.parentDelegationId)).catch(
          () => null
        )
      : null
    const prompt = buildPelagoEscalationPrompt(
      callerBot.name,
      'blocker',
      detail,
      escalated.delegationId,
      { hasSuperior: targetReportsToSuperiorBot(bots, upward, departments, parentDel) }
    )
    const messageId = buildDelegationWakeMessageId(escalated, 'escalated', now, upward.id)
    await sendDelegationWakeWithExternalTaint(
      deps,
      upward,
      null,
      prompt,
      { messageId },
      [escalated]
    )
    return
  }
  if (
    barrierStatus !== 'fired' &&
    barrierStatus !== 'deferred' &&
    !(barrierStatus === 'already_notified' && escalated.revisionCount === 0)
  ) {
    await wakeDelegationSuperior(deps, escalated, 'escalated', reason)
  }
}
