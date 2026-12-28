// Helper routines for subordinate auto-escalation retries and full delegation report persistence.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoCodeDeliverySummary } from '../../../shared/ztc-bots/pelago-code-delivery-contract'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { BOT_ORCA_CLI } from '../bot-preamble'
import {
  DELEGATION_BATCH_INLINE_SUMMARY_CHARS,
  persistFullDelegationReport
} from './pelago-delegation-deliverables'
import {
  buildPelagoDirectivePrompt,
  buildPelagoReworkPrompt,
  delegationOriginTag
} from './pelago-delegation-prompts'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import {
  abortBatchSiblingsOnFailFast,
  notifyBatchBarrierIfComplete,
  RECOVERABLE_DELEGATION_STATUSES
} from './pelago-delegation-wake'

export async function collectAndTrackDelegationCodeDeliveries(
  deps: PelagoSupervisorDeps,
  input: {
    sessionId: string | null
    vaultSecrets: readonly string[]
    sinceAt: number
    deliveryText?: string
    botId?: string
  }
): Promise<PelagoCodeDeliverySummary[]> {
  let collected: PelagoCodeDeliverySummary[] = []
  if (input.sessionId && (deps.collectCodeDeliveries || deps.collectCodeDelivery)) {
    collected = deps.collectCodeDeliveries
      ? await deps
          .collectCodeDeliveries(input.sessionId, input.vaultSecrets, { sinceAt: input.sinceAt })
          .catch(() => [])
      : await deps
          .collectCodeDelivery!(input.sessionId, input.vaultSecrets, { sinceAt: input.sinceAt })
          .then((one) => (one ? [one] : []))
          .catch(() => [])
  }
  if (!deps.trackDeliveryPullRequests || (!collected.length && !input.deliveryText)) {
    return collected
  }
  return deps
    .trackDeliveryPullRequests({
      text: input.deliveryText,
      deliveries: collected,
      botId: input.botId,
      sessionId: input.sessionId ?? undefined
    })
    .catch(() => collected)
}

export async function maybePersistFullDelegationReport(
  deps: PelagoSupervisorDeps,
  record: PelagoDelegationRecord,
  fullText: string,
  vaultSecrets: readonly string[]
): Promise<string | null> {
  if (fullText.length <= DELEGATION_BATCH_INLINE_SUMMARY_CHARS) {
    return null
  }
  const bots = deps.listBots()
  const assigneeBot = bots.find((b) => b.id === record.assigneeBotId) ?? null
  const issuerBot = record.issuerBotId
    ? (bots.find((b) => b.id === record.issuerBotId) ?? null)
    : null
  const departments = deps.listDepartments ? await deps.listDepartments().catch(() => []) : []
  return persistFullDelegationReport({
    delegation: record,
    assigneeBot,
    issuerBot,
    departments,
    fullText,
    botsRoot: deps.botsRoot,
    vaultSecrets
  })
}

export async function tryEscalateFailedSubordinateTurn(
  deps: PelagoSupervisorDeps,
  record: PelagoDelegationRecord,
  errorText: string,
  now: number
): Promise<{ handled: boolean; record: PelagoDelegationRecord | null }> {
  const assignee = deps.listBots().find((b) => b.id === record.assigneeBotId) ?? null
  if (!assignee || assignee.paused || !deps.resolveDelegationEscalation) {
    return { handled: false, record: null }
  }
  const escalatedRoute = await deps
    .resolveDelegationEscalation(assignee, record, errorText)
    .catch(() => null)
  if (!escalatedRoute) {
    return { handled: false, record: null }
  }
  const store = deps.store()
  const claimed = await store.updateDelegation(
    record.delegationId,
    { routingJson: JSON.stringify(escalatedRoute.meta), lastActivityAt: now },
    now,
    RECOVERABLE_DELEGATION_STATUSES
  )
  if (!claimed) {
    return { handled: true, record: null }
  }
  const issuer = record.issuerBotId
    ? (deps.listBots().find((b) => b.id === record.issuerBotId) ?? null)
    : null
  const retryPrompt = `${buildPelagoDirectivePrompt(record, issuer, {
    useNativeCollabTools: escalatedRoute.bot.agent === 'pelago-direct'
  })}\n\n[Pelago auto-escalation retry (${escalatedRoute.meta.escalatedFromTier ?? 'previous'} -> ${escalatedRoute.meta.tier})]\nPrevious attempt failed: ${errorText}\nPlease resolve the issue directly and submit your completed report.`
  try {
    const retrySessionId = await deps.startSubordinateSession(assignee, retryPrompt, escalatedRoute)
    const retried = await store.updateDelegation(
      record.delegationId,
      {
        assigneeSessionId: retrySessionId,
        status: 'in_progress',
        stallNotifiedAt: null,
        lastError: null,
        routingJson: JSON.stringify(escalatedRoute.meta),
        lastActivityAt: now
      },
      now,
      RECOVERABLE_DELEGATION_STATUSES
    )
    if (retried) {
      deps.notifyChanged()
      await deps.syncDelegationBriefingCard?.(retried).catch(() => undefined)
      await deps.emitEvent({
        type: 'delegation.escalated_tier',
        source: `bot:${record.assigneeBotId}`,
        subject: record.delegationId,
        actorBotId: record.assigneeBotId,
        payload: {
          delegationId: record.delegationId,
          fromTier: escalatedRoute.meta.escalatedFromTier,
          toTier: escalatedRoute.meta.tier,
          model: escalatedRoute.meta.model ?? null
        },
        result: { ok: true, status: 'in_progress', tier: escalatedRoute.meta.tier }
      })
      return { handled: true, record: retried }
    }
    await deps.cancelSessionTurn?.(retrySessionId).catch(() => undefined)
  } catch {
    // Fall through to standard failed settlement if retry session cannot start.
  }
  return { handled: false, record: null }
}

/** Delivers a rejected delegation rework turn with optional 1-step escalation, full task context, and cancel/barrier safety. */
export async function deliverPelagoReworkTurn(args: {
  deps: PelagoSupervisorDeps
  assignee: Bot
  record: PelagoDelegationRecord
  rejected: PelagoDelegationRecord
  callerBot: Bot | null
  feedback?: string
  nextRevision: number
  now: number
}): Promise<{ rejected: PelagoDelegationRecord; deliveryError: unknown }> {
  const { deps, assignee, record, callerBot, feedback, nextRevision, now } = args
  const store = deps.store()
  let rejected = args.rejected
  let deliveryError: unknown = null
  // The owner hears of the end when they asked for the rework, or when no bot issued the task and
  // so none is woken by it.
  const origin = record.issuerBotId ? callerBot : null
  const reworkHintFor = (agent: Bot['agent']): string =>
    agent === 'pelago-direct'
      ? 'Please revise and resubmit via the native `delegation_report` tool.'
      : `Please revise and resubmit via \`${BOT_ORCA_CLI} bot report\`.`
  try {
    const escalated =
      deps.resolveDelegationEscalation && (record.routing?.escalationCount ?? 0) < 1
        ? await deps
            .resolveDelegationEscalation(assignee, rejected, 'Rework requested.', 'rework_rejected')
            .catch(() => null)
        : null
    if (escalated) {
      const currentAgent = record.routing?.agent ?? assignee.agent
      const canContinueInPlace =
        Boolean(record.assigneeSessionId) && escalated.bot.agent === currentAgent
      const reworkSection = buildPelagoReworkPrompt(
        record.delegationId,
        nextRevision,
        record.maxRevisions,
        feedback ?? reworkHintFor(escalated.bot.agent),
        origin
      )
      const escalationNote = `[Pelago auto-escalation on rework (${record.routing?.tier ?? 'balanced'} -> ${escalated.meta.tier}) \u00b7 ${delegationOriginTag(origin)}]`
      let nextSessionId: string
      if (canContinueInPlace) {
        const deliveredId = await deps.sendToBotSession(
          assignee,
          record.assigneeSessionId,
          `${escalationNote}\n${reworkSection}`,
          {
            taskKind: escalated.meta.taskKind,
            tier: escalated.meta.tier,
            ...(escalated.turnModelId ? { turnModelId: escalated.turnModelId } : {}),
            ...(escalated.routingHint ? { routingHint: escalated.routingHint } : {})
          }
        )
        nextSessionId = deliveredId || record.assigneeSessionId!
      } else {
        const bots = deps.listBots()
        const issuer = origin ? (bots.find((b) => b.id === record.issuerBotId) ?? null) : null
        const baseDirective = buildPelagoDirectivePrompt(rejected, issuer, {
          useNativeCollabTools: escalated.bot.agent === 'pelago-direct'
        })
        const fullEscalatedPrompt = `${baseDirective}\n\n${escalationNote}\n${reworkSection}`
        nextSessionId = await deps.startSubordinateSession(assignee, fullEscalatedPrompt, escalated)
      }
      const updated = await store.updateDelegation(
        rejected.delegationId,
        {
          assigneeSessionId: nextSessionId,
          routingJson: JSON.stringify(escalated.meta),
          lastActivityAt: now
        },
        now,
        RECOVERABLE_DELEGATION_STATUSES
      )
      if (!updated) {
        await deps.cancelSessionTurn?.(nextSessionId, rejected.delegationId).catch(() => undefined)
        const latest = (await store.getDelegation(rejected.delegationId)) ?? rejected
        return { rejected: latest, deliveryError: null }
      }
      rejected = updated
      await deps.emitEvent({
        type: 'delegation.escalated_tier',
        source: callerBot ? `bot:${callerBot.id}` : 'owner',
        subject: rejected.delegationId,
        actorBotId: assignee.id,
        payload: {
          delegationId: rejected.delegationId,
          fromTier: record.routing?.tier ?? 'balanced',
          toTier: escalated.meta.tier,
          reason: 'rework_rejected',
          reusedSession: canContinueInPlace
        }
      })
    } else {
      const prompt = buildPelagoReworkPrompt(
        record.delegationId,
        nextRevision,
        record.maxRevisions,
        feedback ?? reworkHintFor(assignee.agent),
        origin
      )
      const deliveredSessionId = await deps.sendToBotSession(
        assignee,
        record.assigneeSessionId,
        prompt,
        {
          taskKind: record.routing?.taskKind ?? 'delegation_general',
          ...(record.routing?.tier ? { tier: record.routing.tier } : {})
        }
      )
      if (deliveredSessionId && deliveredSessionId !== rejected.assigneeSessionId) {
        const updated = await store.updateDelegation(
          rejected.delegationId,
          { assigneeSessionId: deliveredSessionId, lastActivityAt: now },
          now,
          RECOVERABLE_DELEGATION_STATUSES
        )
        if (!updated) {
          await deps.cancelSessionTurn?.(deliveredSessionId, rejected.delegationId).catch(() => undefined)
          rejected = (await store.getDelegation(rejected.delegationId)) ?? rejected
        } else {
          rejected = updated
        }
      }
    }
  } catch (error) {
    deliveryError = error
    const errText = error instanceof Error ? error.message.slice(0, 600) : String(error).slice(0, 600)
    const failed = await store.updateDelegation(
      rejected.delegationId,
      {
        status: 'failed',
        lastError: `Failed to deliver rework prompt: ${errText}`,
        settledAt: now,
        lastActivityAt: now
      },
      now,
      RECOVERABLE_DELEGATION_STATUSES
    )
    if (failed) {
      rejected = failed
      await abortBatchSiblingsOnFailFast(deps, failed, errText, now)
      await notifyBatchBarrierIfComplete(deps, failed, now)
    } else {
      rejected = (await store.getDelegation(rejected.delegationId)) ?? rejected
    }
  }
  return { rejected, deliveryError }
}
