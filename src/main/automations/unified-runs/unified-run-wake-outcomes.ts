// How each `wake_bot` dispatch ended, read from the one turn its own message opened. A chat's latest turn answers for
// nothing but itself: judged by it, every earlier trigger of a chat changed its result together.
import type { UnifiedRunOutcome } from '../../../shared/automations/unified-run-history'
import { isQuietBotResult } from '../../../shared/bot-quiet-result'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import { forEachWithConcurrency } from '../../../shared/concurrency/map-with-concurrency'
import { structuredAgentSessionSendTurn } from '../../../shared/structured-agent-session-send-turn'
import type { ZtcEventDispatchRecord } from '../../../shared/ztc-events/ztc-event-types'
import type {
  ZtcEventDispatchesKeysetFilter,
  ZtcEventDispatchWithContext
} from '../../bots/ztc-events/ztc-events-dispatch-keyset'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { chatAutomationRunObservation } from '../observation/automation-chat-run-observation'

type WakeDispatch = Pick<ZtcEventDispatchRecord, 'dispatchId' | 'actionKind' | 'status' | 'metadata'>
type SessionHost = NonNullable<ReturnType<typeof getStructuredAgentSessionHost>>

const READS_AT_ONCE = 8
/** A turn that ended keeps its result, so each is read once. */
const ended = new BoundedMap<string, UnifiedRunOutcome>({ maxEntries: 2_000 })
const FINAL: ReadonlySet<UnifiedRunOutcome> = new Set(['done', 'nothing_to_do', 'failed', 'stopped'])

function text(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null
}

/** The message a dispatch sent, by which its own turn is found; older versions did not note it. */
export function wakeMessageOf(
  dispatch: Pick<ZtcEventDispatchRecord, 'metadata'>
): { sessionId: string; messageId: string } | null {
  const sessionId = text(dispatch.metadata?.sessionId)
  const messageId = text(dispatch.metadata?.messageId)
  return sessionId && messageId ? { sessionId, messageId } : null
}

function liveOutcome(host: SessionHost, sessionId: string): UnifiedRunOutcome {
  const live = host.readStatusSummary?.(sessionId)?.status
  return live === 'attention' ? 'needs_owner' : live === 'working' ? 'running' : 'unspecified'
}

async function readOutcome(
  host: SessionHost,
  { sessionId, messageId }: { sessionId: string; messageId: string }
): Promise<UnifiedRunOutcome> {
  const reads = await host.journalReads(sessionId)
  const { snapshot } = await reads.operationWindow({
    operationIds: [messageId],
    withoutToolOutput: true,
    throughAnchoredTurns: true
  })
  const sent =
    snapshot.submissions.find((entry) => entry.clientMessageId === messageId) ??
    snapshot.submissions.findLast((entry) => entry.queuedMessageId === messageId)
  if (!sent) {
    return liveOutcome(host, sessionId)
  }
  const placed = structuredAgentSessionSendTurn(snapshot, {
    clientMessageId: messageId,
    fingerprint: sent.payloadFingerprint
  })
  if (placed.kind === 'refused') {
    return 'failed'
  }
  if (placed.kind === 'none') {
    return 'stopped'
  }
  if (placed.kind !== 'turn') {
    return placed.kind === 'pending' ? liveOutcome(host, sessionId) : 'unspecified'
  }
  const end = chatAutomationRunObservation(snapshot, sent.clientMessageId, '')
  if (!end) {
    return liveOutcome(host, sessionId) === 'needs_owner' ? 'needs_owner' : 'running'
  }
  if (end.status === 'completed') {
    return isQuietBotResult(end.outputSnapshot?.content ?? '') ? 'nothing_to_do' : 'done'
  }
  return end.errorCode === 'stopped' ? 'stopped' : 'failed'
}

/** Outcomes by dispatch id. A dispatch whose own turn is not known is left out. */
export async function readWakeOutcomes(
  dispatches: readonly WakeDispatch[]
): Promise<ReadonlyMap<string, UnifiedRunOutcome>> {
  const outcomes = new Map<string, UnifiedRunOutcome>()
  const host = getStructuredAgentSessionHost()
  const open: { dispatchId: string; message: { sessionId: string; messageId: string } }[] = []
  for (const dispatch of dispatches) {
    const message =
      dispatch.actionKind === 'wake_bot' && dispatch.status === 'ok' ? wakeMessageOf(dispatch) : null
    if (!message) {
      continue
    }
    const known = ended.get(message.messageId)
    if (known) {
      outcomes.set(dispatch.dispatchId, known)
    } else {
      open.push({ dispatchId: dispatch.dispatchId, message })
    }
  }
  if (!host) {
    return outcomes
  }
  await forEachWithConcurrency(open, READS_AT_ONCE, async ({ dispatchId, message }) => {
    // A chat that was deleted or cannot be read says nothing about this trigger.
    const outcome = await readOutcome(host, message).catch(() => 'unspecified' as const)
    outcomes.set(dispatchId, outcome)
    if (FINAL.has(outcome)) {
      ended.set(message.messageId, outcome)
    }
  })
  return outcomes
}

/** Lists dispatches and notes the outcome of each wake among them, for a history that is read piece by piece. */
export function createWakeDispatchReader(
  events: Pick<OrcaRuntimeService['ztcEvents'], 'listDispatchesKeyset'>
): {
  outcomes: ReadonlyMap<string, UnifiedRunOutcome>
  list: (filter: ZtcEventDispatchesKeysetFilter) => Promise<ZtcEventDispatchWithContext[]>
} {
  const outcomes = new Map<string, UnifiedRunOutcome>()
  return {
    outcomes,
    list: async (filter) => {
      const rows = await events.listDispatchesKeyset(filter)
      for (const [dispatchId, outcome] of await readWakeOutcomes(rows)) {
        outcomes.set(dispatchId, outcome)
      }
      return rows
    }
  }
}
