// A turn, or a message before its turn, failed because its account has no quota left: the next model the owner allows
// takes over in the same chat and the work goes on, once, whoever asks first. Nobody settles a task, a run or a step
// before this has answered.
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { journalTurnAnsweredMessages } from '../../../shared/agent-session/journal/journal-turn-answered-messages'
import {
  readAgentSessionFailureFact,
  type AgentSessionFailureFact
} from '../../../shared/agent-session/failures/agent-session-failure'
import type { AgentSessionRecord } from '../../../shared/agent-session/lifecycle/agent-session-record'
import { readAgentJournalTurn } from '../../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import {
  structuredAgentSessionRefusalLine,
  structuredAgentSessionTurnErrorLine,
  structuredAgentSessionTurnFailure,
  structuredAgentSessionTurnFailureLine
} from '../../../shared/agent-session/requests/structured-agent-session-turn-failure'
import { isBotAgent, type Bot, type BotAgent } from '../../../shared/bot-types'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import { structuredAgentSessionSendTurn } from '../../../shared/structured-agent-session-send-turn'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { pelagoQuotaEndText, type PelagoQuotaEnd } from '../../../shared/ztc-bots/pelago-system-note'
import { readJournalTurnOpenerRows } from '../../native-chat/agent-session-journal/journal-turn-opener-rows'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { readRememberedTurnRouting } from '../../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { BotRunSend } from '../bot-run-turn-watch'
import { requireStructuredHost } from '../bot-structured-host'
import { resolveBotForZtcEventSession } from '../ztc-events/ztc-event-producers'
import { enqueueSessionFailoverHook, isBotHardBudgetLocked, resolveTurnActsForOwner } from './pelago-model-runtime-hook-helpers'
import { isTrackedModelSubrunSession } from './pelago-model-usage-recorder'
import { readQuotaCarryOn, readRefusedCarryOn, type QuotaCarryOn } from './pelago-quota-carry-on'
import { attemptBotQuotaFailover, type QuotaFailoverResult, resolveFailedModelFabricTarget } from './pelago-quota-failover'
import { appendQuotaEndNotice, quotaAccountName } from './pelago-quota-failover-retry'
import { noteNextModelOnTask } from './pelago-quota-model-on-record'
import { extractTurnUsageStats, isEmptyAccountText, isRateLimitFailureText, isRoutableTier } from './pelago-turn-usage-stats'

export type QuotaAfterTurn = {
  /** The work goes on: the end of this turn is not its end. */
  failoverAutoRetried: boolean
  carriedAs?: BotRunSend
  /** Why no other model went on, as it is stored (see `pelago-system-note.ts`). */
  failureText?: string
}

const GOES_NOWHERE: QuotaAfterTurn = { failoverAutoRetried: false }
const answers = new BoundedMap<string, QuotaAfterTurn>({ maxEntries: 2_048 })

export function resetQuotaAfterTurnForTest(): void {
  answers.clear()
}

/** A message, a turn by the program's own name for it, or by its row. */
export type EndedWork = { clientMessageId: string } | { turnId: string } | { turnItemId: string }

type Failed = {
  key: string
  fact: AgentSessionFailureFact | undefined
  line: string | undefined
  agent: string | undefined
  tier?: PelagoRoutableTier
  carry: QuotaCarryOn | null
}

async function readFailedTurn(
  host: StructuredAgentSessionHost,
  sessionId: string,
  work: EndedWork,
  provider: string | undefined
): Promise<Failed | null> {
  const reads = await host.journalReads(sessionId)
  const { snapshot } = await reads.operationWindow({
    ...('clientMessageId' in work ? { operationIds: [work.clientMessageId] } : {}),
    ...('turnId' in work ? { turnIds: [work.turnId] } : {}),
    ...('turnItemId' in work ? { itemIds: [work.turnItemId] } : {}),
    withoutTurnAhead: true
  })
  const { items, submissions } = snapshot
  let row: AgentJournalRenderItem | undefined
  if ('clientMessageId' in work) {
    const sent = submissions.find((entry) => entry.clientMessageId === work.clientMessageId)
    const placed = sent
      ? structuredAgentSessionSendTurn(snapshot, {
          clientMessageId: work.clientMessageId,
          fingerprint: sent.payloadFingerprint
        })
      : null
    if (placed?.kind === 'refused' && sent && !sent.keptAsQueuedMessageId && !sent.queuedMessageId) {
      const fact = readAgentSessionFailureFact(sent.rejection)
      const body = items.find((item) => item.itemId === agentJournalSubmissionKey(sent.clientMessageId))?.body
      return {
        key: `send:${sent.clientMessageId}`,
        fact,
        line: structuredAgentSessionRefusalLine(sent.rejection, undefined),
        agent: provider,
        carry: body?.kind === 'message' ? readRefusedCarryOn(body) : null
      }
    }
    const itemId =
      placed?.kind === 'turn' ? placed.itemId : placed?.kind === 'shared' ? placed.turn?.itemId : undefined
    row = items.find((item) => item.itemId === itemId)
  } else {
    row = items.find((item) =>
      'turnId' in work
        ? readAgentJournalTurn(item.body)?.turnId === work.turnId
        : item.itemId === work.turnItemId
    )
  }
  const turn = readAgentJournalTurn(row?.body)
  if (!row || !turn || turn.state === 'running') {
    return null
  }
  const turnItemId = row.itemId
  const turnItems = items.filter(
    (item) => item.turnScope?.kind === 'turn' && item.turnScope.turnItemId === turnItemId
  )
  const openers = await readJournalTurnOpenerRows(reads, items)
  const openerId = turn.userItemId ? (openers.openerIds.get(turn.userItemId) ?? turn.userItemId) : null
  const answered = journalTurnAnsweredMessages(
    snapshot,
    items.find((item) => item.itemId === openerId),
    turnItemId
  )
  const stats = extractTurnUsageStats(turnItems, answered)
  const agent = stats.provider ?? provider
  return {
    key: `turn:${turnItemId}`,
    fact: structuredAgentSessionTurnFailure(items, turnItemId),
    // Pelago Direct writes what its service answered as a plain error row.
    line:
      agent === 'pelago-direct'
        ? structuredAgentSessionTurnErrorLine(items, turnItemId)
        : structuredAgentSessionTurnFailureLine(items, turnItemId),
    agent,
    tier: stats.tier,
    carry: readQuotaCarryOn({ turnItemId, turnItems, openerMessages: answered, allItems: items })
  }
}

const END_OF: Readonly<Record<string, PelagoQuotaEnd>> = {
  failover_disabled: 'fixed',
  model_of_step_fixed: 'step',
  budget_hard_locked: 'budget',
  no_alternate_provider: 'noOther',
  failover_limit_reached: 'noOther'
}

async function goOn(
  runtime: OrcaRuntimeService,
  host: StructuredAgentSessionHost,
  input: { bot: Bot; sessionId: string; record: AgentSessionRecord | null | undefined; failed: Failed; agent: BotAgent }
): Promise<QuotaAfterTurn> {
  const { bot, sessionId, record, failed, agent } = input
  const target = resolveFailedModelFabricTarget({ bot, failedAgent: agent, record, failedModel: record?.options?.model })
  const remembered = readRememberedTurnRouting(sessionId, record?.lease.runtimeFence ?? 0, agent)?.tier
  const outcome: QuotaFailoverResult = (await isBotHardBudgetLocked(runtime, bot))
    ? { switched: false, reason: 'budget_hard_locked' }
    : await attemptBotQuotaFailover(runtime, bot, sessionId, agent, {
        failedModel: target.bareModel ?? record?.options?.model,
        failedProviderId: target.providerId,
        ...(record ? { expectedFence: record.lease.runtimeFence } : {}),
        tier: failed.tier ?? (isRoutableTier(remembered) ? remembered : undefined),
        actsForOwner:
          failed.carry && !failed.carry.isPelagosWork
            ? true
            : await resolveTurnActsForOwner(runtime, sessionId),
        carry: failed.carry,
        reason: `Auto-failover from ${agent} after rate/usage limit`
      })
  if (outcome.switched) {
    if (!outcome.carriedAs) {
      return GOES_NOWHERE
    }
    await noteNextModelOnTask(runtime, sessionId, outcome.decision).catch((error: unknown) =>
      console.warn('[pelago-org] the model that took over could not be recorded', error)
    )
    return { failoverAutoRetried: true, carriedAs: outcome.carriedAs }
  }
  const end = END_OF[outcome.reason]
  const isEmpty = failed.fact?.kind === 'usageLimitReached' || isEmptyAccountText(failed.line)
  if (!end || !isEmpty) {
    return GOES_NOWHERE
  }
  const resetsAt = failed.fact?.kind === 'usageLimitReached' ? failed.fact.usageLimit?.resetsAt : undefined
  const failureText = pelagoQuotaEndText(quotaAccountName(agent, target.providerId), end, resetsAt)
  await appendQuotaEndNotice(host, sessionId, failureText)
  return { failoverAutoRetried: false, failureText }
}

/** Answers once the work goes on or is known not to; `known` is what the caller read before the chat could change, and
 *  why the program ended when the chat itself does not say. */
export async function quotaAfterTurnInQueue(
  runtime: OrcaRuntimeService,
  sessionId: string,
  work: EndedWork,
  known: {
    bot?: Bot | null
    record?: AgentSessionRecord | null
    fact?: AgentSessionFailureFact
    tier?: PelagoRoutableTier
  } = {}
): Promise<QuotaAfterTurn> {
  const bot = known.bot ?? resolveBotForZtcEventSession(runtime, sessionId, undefined)
  if (!bot || isTrackedModelSubrunSession(sessionId)) {
    return GOES_NOWHERE
  }
  const host = await requireStructuredHost(runtime)
  const record = known.record ?? host.deps.store.getRecord(sessionId)
  const read = await readFailedTurn(host, sessionId, work, record?.provider)
  if (!read) {
    return GOES_NOWHERE
  }
  const failed: Failed = { ...read, fact: read.fact ?? known.fact, tier: read.tier ?? known.tier }
  const key = `${sessionId}:${failed.key}`
  const answered = answers.get(key)
  if (answered) {
    return answered
  }
  const isQuota =
    failed.fact?.kind === 'usageLimitReached' ||
    (failed.agent === 'pelago-direct' ? isEmptyAccountText(failed.line) : isRateLimitFailureText(failed.line))
  if (!isQuota || !failed.agent || !isBotAgent(failed.agent)) {
    return GOES_NOWHERE
  }
  const answer = await goOn(runtime, host, { bot, sessionId, record, failed, agent: failed.agent })
  answers.set(key, answer)
  return answer
}

export const quotaAfterTurn = (
  runtime: OrcaRuntimeService,
  sessionId: string,
  work: EndedWork
): Promise<QuotaAfterTurn> =>
  enqueueSessionFailoverHook(sessionId, () => quotaAfterTurnInQueue(runtime, sessionId, work), GOES_NOWHERE)
