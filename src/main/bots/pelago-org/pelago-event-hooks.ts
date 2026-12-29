// Hierarchy actor metadata enrichment and failed-worker delegation escalation hooks for ZtcEventEngine.
import type { ZtcEventEmitInput } from '../ztc-events/ztc-event-engine'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { ancestorBotsOf, normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { botOfSession } from '../bot-session-tabs'
import type { PelagoOrgRemote } from './pelago-org-ops'

export function enrichPelagoEventActor(
  runtime: OrcaRuntimeService,
  input: ZtcEventEmitInput
): ZtcEventEmitInput {
  if (!input.actorBotId) {
    return input
  }
  const bots = runtime.bots.list()
  const bot = bots.find((entry) => entry.id === input.actorBotId)
  if (!bot) {
    return input
  }
  const org = normalizeBotOrg(bot)
  const manager = ancestorBotsOf(bots, bot.id)[0] ?? null
  return {
    ...input,
    payload: {
      ...input.payload,
      actor: {
        id: bot.id,
        name: bot.name,
        role: org.role,
        title: org.title,
        department: org.department,
        managerBotId: manager?.id ?? null,
        managerName: manager?.name ?? null
      }
    }
  }
}

/** Gives a delegated task's event the task's title, so people read what it is about instead of its number. */
export async function nameDelegationEventTask(
  store: Pick<PelagoOrgRemote, 'getDelegation'>,
  input: ZtcEventEmitInput
): Promise<ZtcEventEmitInput> {
  const { payload } = input
  const delegationId = payload?.delegationId
  if (typeof delegationId !== 'string' || typeof payload?.title === 'string') {
    return input
  }
  const title = (await store.getDelegation(delegationId).catch(() => null))?.title
  return title ? { ...input, payload: { ...payload, title } } : input
}

/** Resolves the bot that created an orchestration worker dispatch so `worker.*` events carry `actorBotId`. */
export function resolveWorkerCreatorActorBotId(
  runtime: OrcaRuntimeService,
  dispatchId: string | null | undefined
): string | undefined {
  if (!dispatchId) {
    return undefined
  }
  try {
    const db = runtime.getExistingOrchestrationDb?.()
    const creatorSessionId = db?.getDispatchContextById(dispatchId)?.creator_orca_session_id
    if (!creatorSessionId) {
      return undefined
    }
    return botOfSession(runtime.bots, creatorSessionId)?.id
  } catch {
    return undefined
  }
}

/** If a background worker fails inside a subordinate's delegation session with no sibling workers left, fail-fast wake the superior. */
export function notifyPelagoWorkerFailure(
  runtime: OrcaRuntimeService,
  input: {
    dispatchId?: string | null
    status: 'completed' | 'failed'
    reason?: string
    body?: string | null
  }
): void {
  if (input.status !== 'failed' || !input.dispatchId) {
    return
  }
  try {
    const db = runtime.getExistingOrchestrationDb?.()
    const row = db?.getDispatchContextById(input.dispatchId)
    const creatorSessionId = row?.creator_orca_session_id
    if (!creatorSessionId || !db) {
      return
    }
    // Suppress premature delegation kill when sibling workers are still actively running for the Lead.
    const remaining = db.listDispatchesCreatedByAny(
      { orcaSessionIds: [creatorSessionId], paneKeys: [] },
      0
    )
    if (remaining.some((item) => item.id !== input.dispatchId)) {
      return
    }
    void runtime.pelagoOrg
      .findActiveDelegationForSession(creatorSessionId)
      .then((delegation) =>
        delegation
          ? runtime.pelagoOrg.onBotTurnFinished({
              botId: delegation.assigneeBotId,
              sessionId: creatorSessionId,
              outcome: 'worker_failed',
              assistantText:
                input.body?.trim().slice(0, 600) ||
                `Background worker ${input.dispatchId} failed (${input.reason ?? 'failed'}).`
            })
          : undefined
      )
      .catch(() => {})
  } catch {
    // Non-fatal: orchestration DB may not be open.
  }
}
