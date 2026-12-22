// Helper routines for subordinate auto-escalation retries and full delegation report persistence.
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import {
  DELEGATION_BATCH_INLINE_SUMMARY_CHARS,
  persistFullDelegationReport
} from './pelago-delegation-deliverables'
import { buildPelagoDirectivePrompt } from './pelago-delegation-prompts'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import { RECOVERABLE_DELEGATION_STATUSES } from './pelago-delegation-wake'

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
