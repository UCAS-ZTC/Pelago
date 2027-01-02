// Per-turn ordered mid-step steering queue and safe step-boundary IR folding for Pelago Direct.
import { randomUUID } from 'node:crypto'
import type { AgentJournalItemIdentity } from '../../shared/agent-session/journal/agent-session-journal-identity'
import { agentJournalItemKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalTurnScope } from '../../shared/agent-session/journal/agent-session-journal-turn-scope'
import type { AgentJournalMessageItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { BotAgent } from '../../shared/bot-types'
import type { NativeChatBlock } from '../../shared/native-chat/native-chat-types'
import type { ModelFabricIrMessage, ModelFabricIrPart } from '../model-fabric/model-fabric-ir-types'
import type { AgentSessionDispatchOutcome } from '../native-chat/agent-session-wire/providers/structured-agent-session-adapter'
import { buildDirectJournalIdentity } from './pelago-direct-journal-input'
import { buildDirectJournalPayload } from './pelago-direct-output-sanitizer'
import type {
  PelagoDirectEventSink,
  PendingDirectToolCall
} from './pelago-direct-stream-iteration'
import {
  makeDirectToolResult,
  type DirectToolDispatchOutcome
} from './pelago-direct-tool-dispatch-helpers'

/** Synthetic non-error tool_result when a queued steer skips launching remaining tools in a batch. */
export const STEER_SKIPPED_TOOL_OUTPUT =
  "Tool execution was skipped because the user sent a new steering message. Read the user's message first before deciding whether to run this tool. It was not done: if it is still needed, call it again before you end your turn."

/** Bounded extra iteration allowance so steering near the end of a turn still completes cleanly. */
export const MAX_STEERING_EXTRA_ITERATIONS = 8

export type QueuedDirectSteerMessage = {
  readonly clientMessageId: string
  readonly userItemId: string
  readonly text: string
  readonly blocks: readonly NativeChatBlock[]
  readonly requestedAt: number
  readonly queuedAt: number
  readonly resolvedParts?: readonly ModelFabricIrPart[]
}

export type DirectSteerEnqueueResult = 'accepted' | 'duplicate' | 'sealed'

export type DirectSteerResolution = {
  readonly parts: readonly ModelFabricIrPart[]
  readonly warnings?: readonly string[]
}

export type DirectSteerResolver = (
  steer: QueuedDirectSteerMessage
) => Promise<DirectSteerResolution>

/**
 * Ordered FIFO steering buffer bound to one active Pelago Direct turn.
 * Atomic `trySealIfEmpty()` prevents drop/race windows right before turn settlement.
 */
export class PelagoDirectSteeringQueue {
  private readonly queue: QueuedDirectSteerMessage[] = []
  private readonly seenClientIds = new Set<string>()
  private readonly trackedItemIds = new Set<string>()
  private readonly listeners = new Set<(steer: QueuedDirectSteerMessage) => void>()
  private sealed = false
  private cancelledReason: string | null = null

  constructor(
    readonly sessionId: string,
    initialUserItemId?: string
  ) {
    if (initialUserItemId) {
      this.trackedItemIds.add(initialUserItemId)
    }
  }

  /** Live set of opening + steered user item IDs so journal replay never duplicates them. */
  get trackedUserItemIds(): ReadonlySet<string> {
    return this.trackedItemIds
  }

  isSealed(): boolean {
    return this.sealed
  }

  get cancelReason(): string | null {
    return this.cancelledReason
  }

  hasPending(): boolean {
    return this.queue.length > 0
  }

  pendingCount(): number {
    return this.queue.length
  }

  onQueued(listener: (steer: QueuedDirectSteerMessage) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  enqueue(msg: QueuedDirectSteerMessage): DirectSteerEnqueueResult {
    if (this.sealed) {
      return 'sealed'
    }
    if (this.seenClientIds.has(msg.clientMessageId)) {
      return 'duplicate'
    }
    this.seenClientIds.add(msg.clientMessageId)
    this.trackedItemIds.add(msg.userItemId)
    this.queue.push(msg)
    for (const listener of Array.from(this.listeners)) {
      try {
        listener(msg)
      } catch {
        // Isolate listener failures so steering admission never drops user input.
      }
    }
    return 'accepted'
  }

  drain(): QueuedDirectSteerMessage[] {
    if (this.queue.length === 0) {
      return []
    }
    return this.queue.splice(0)
  }

  /** Atomically seals the queue only when empty; returns false if steering work still waits. */
  trySealIfEmpty(): boolean {
    if (this.queue.length > 0) {
      return false
    }
    this.sealed = true
    return true
  }

  seal(): void {
    this.sealed = true
  }

  /** Seals the queue and drops any unconsumed buffered steers on turn stop or session close. */
  cancelAll(reason = 'cancelled'): QueuedDirectSteerMessage[] {
    this.sealed = true
    this.cancelledReason = reason
    this.listeners.clear()
    return this.queue.splice(0)
  }
}

/**
 * Admits a steering message into an active turn queue, preserving `clientMessageId` and appending
 * cleanly to `AgentJournal` without duplicating the host's optimistic submission row.
 */
export function acceptDirectSteerDispatch(input: {
  steering: PelagoDirectSteeringQueue
  sink: Pick<PelagoDirectEventSink, 'appendItem' | 'publish'>
  turnIdentity: AgentJournalItemIdentity
  turnScope: AgentJournalTurnScope
  clientMessageId: string
  text: string
  body: AgentJournalMessageItem
  requestedAt: number
  ranOptions: Readonly<Record<string, string>>
}): { kind: 'accepted'; outcome: AgentSessionDispatchOutcome } | { kind: 'sealed' } {
  const userIdentity = { provider: 'orca' as const, clientMessageId: input.clientMessageId }
  const userItemId = agentJournalItemKey(userIdentity)
  const status = input.steering.enqueue({
    clientMessageId: input.clientMessageId,
    userItemId,
    text: input.text,
    blocks: input.body.blocks,
    requestedAt: input.requestedAt,
    queuedAt: Date.now()
  })
  if (status === 'sealed') {
    return { kind: 'sealed' }
  }
  if (status === 'accepted') {
    input.sink.appendItem(
      userIdentity,
      {
        ...input.body,
        kind: 'message',
        role: 'user',
        state: 'completed',
        blocks: input.body.blocks
      },
      { turnScope: input.turnScope }
    )
    input.sink.publish()
  }
  return {
    kind: 'accepted',
    outcome: {
      state: 'accepted',
      providerIdentity: userIdentity,
      answeredInTurn: { turn: input.turnIdentity, via: 'steer' },
      ranOptions: input.ranOptions
    }
  }
}

/**
 * Appends user content parts onto the IR transcript while keeping `tool_result` parts strictly
 * ahead of trailing user text/images (compliant across OpenAI, Anthropic, and Gemini dialects).
 */
export function appendUserPartsToIrMessages(
  messages: ModelFabricIrMessage[],
  parts: readonly ModelFabricIrPart[]
): number {
  if (parts.length === 0) {
    return Math.max(0, messages.length - 1)
  }
  const last = messages.at(-1)
  if (last && last.role === 'user') {
    last.parts = [...last.parts, ...parts]
    return messages.length - 1
  }
  messages.push({ role: 'user', parts: [...parts] })
  return messages.length - 1
}

/** Drains queued steers in FIFO order and folds their resolved parts at a safe step boundary. */
export async function foldSteeringMessagesIntoIr(input: {
  steering: PelagoDirectSteeringQueue
  messages: ModelFabricIrMessage[]
  resolveSteerParts?: DirectSteerResolver
  emitNotice?: (text: string, presentation?: 'turn-notice' | 'compaction') => void
}): Promise<{ count: number; appendedIndex: number | null }> {
  const drained = input.steering.drain()
  if (drained.length === 0) {
    return { count: 0, appendedIndex: null }
  }
  const combinedParts: ModelFabricIrPart[] = []
  for (const steer of drained) {
    let parts: readonly ModelFabricIrPart[]
    if (input.resolveSteerParts) {
      const resolved = await input.resolveSteerParts(steer)
      if (resolved.warnings && resolved.warnings.length > 0) {
        input.emitNotice?.(resolved.warnings.join(' '))
      }
      parts = resolved.parts
    } else if (steer.resolvedParts && steer.resolvedParts.length > 0) {
      parts = steer.resolvedParts
    } else if (steer.text.trim()) {
      parts = [{ kind: 'text', text: steer.text }]
    } else {
      parts = []
    }
    combinedParts.push(...parts)
  }
  if (combinedParts.length === 0) {
    return { count: drained.length, appendedIndex: null }
  }
  const appendedIndex = appendUserPartsToIrMessages(input.messages, combinedParts)
  return { count: drained.length, appendedIndex }
}

/** Records and returns a non-error synthetic `tool_result` for an unstarted tool skipped by steer. */
export function emitSteerSkippedToolCall(input: {
  agent: BotAgent
  sessionId: string
  turnScope: AgentJournalTurnScope
  sink: PelagoDirectEventSink
  call: PendingDirectToolCall
  secrets: readonly string[]
  maxToolResultBytes?: number
}): DirectToolDispatchOutcome {
  const toolIdentity = buildDirectJournalIdentity(
    input.agent,
    input.sessionId,
    `pd-tool:${randomUUID()}`
  )
  input.sink.appendItem(
    toolIdentity,
    {
      kind: 'tool-call',
      name: input.call.name,
      callId: input.call.callId,
      input: buildDirectJournalPayload(input.call.argsJson, input.secrets).head,
      state: 'completed',
      output: buildDirectJournalPayload(STEER_SKIPPED_TOOL_OUTPUT, input.secrets)
    },
    { turnScope: input.turnScope }
  )
  input.sink.publish()
  return makeDirectToolResult(
    input.call,
    STEER_SKIPPED_TOOL_OUTPUT,
    false,
    input.secrets,
    undefined,
    input.maxToolResultBytes
  )
}
