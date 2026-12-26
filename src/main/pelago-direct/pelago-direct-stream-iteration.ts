// Single streaming IR iteration collector using `StructuredAgentSessionLiveTextRows` with guaranteed finalize.
import { randomUUID } from 'node:crypto'
import type { AgentJournalTurnScope } from '../../shared/agent-session/journal/agent-session-journal-turn-scope'
import type { BotAgent } from '../../shared/bot-types'
import type { ModelFabricInProcessStreamResult } from '../model-fabric/model-fabric-inprocess-dispatch'
import type {
  ModelFabricIrPart,
  ModelFabricIrStopReason
} from '../model-fabric/model-fabric-ir-types'
import type { StructuredAgentSessionEventSink } from '../native-chat/agent-session-wire/journal-ingress/structured-agent-session-event-sink'
import { StructuredAgentSessionLiveTextRows } from '../native-chat/agent-session-wire/journal-ingress/structured-agent-session-live-text-rows'
import { allocateUniqueCallId, buildDirectJournalIdentity } from './pelago-direct-journal-input'
import type {
  DirectStreamWatchdog,
  DirectStreamWatchdogOptions
} from './pelago-direct-stream-watchdog'
import {
  iterateStreamEventsWithWatchdog,
  resolveStreamWatchdog
} from './pelago-direct-stream-watchdog-runner'

const LIVE_PUBLISH_INTERVAL_MS = 60

export type PelagoDirectEventSink = Pick<
  StructuredAgentSessionEventSink,
  'appendItem' | 'publish' | 'bindLiveText' | 'publishLiveText'
> &
  Partial<
    Pick<StructuredAgentSessionEventSink, 'tryAppendItem' | 'setContextUsage' | 'setActivity'>
  >

export type PendingDirectToolCall = {
  callId: string
  name: string
  argsJson: string
  thoughtSignature?: string
}

export type DirectStreamIterationResult = {
  text: string
  thinking: string
  thinkingParts: Extract<ModelFabricIrPart, { kind: 'thinking' }>[]
  textParts: Extract<ModelFabricIrPart, { kind: 'text' }>[]
  toolCalls: PendingDirectToolCall[]
  stopReason?: ModelFabricIrStopReason
  streamError?: string
  streamErrorCode?: string
  modelLabel: string
}

type OpenThinking = { text: string; signature: string }
type OpenText = { text: string }

/** Streams one Model Fabric IR response into live assistant/reasoning rows; always finalizes rows in `finally`. */
export async function streamDirectIteration(params: {
  agent: BotAgent
  sessionId: string
  turnScope: AgentJournalTurnScope
  sink: PelagoDirectEventSink
  signal: AbortSignal
  stream: ModelFabricInProcessStreamResult
  iteration: number
  seenCallIds?: Set<string>
  watchdog?: DirectStreamWatchdog | DirectStreamWatchdogOptions
}): Promise<DirectStreamIterationResult> {
  const { agent, sessionId, turnScope, sink, signal, stream, iteration } = params
  const seenCallIds = params.seenCallIds ?? new Set<string>()
  const modelLabel = `${stream.providerId}/${stream.modelId}`
  const msgIdentity = buildDirectJournalIdentity(agent, sessionId, `pd-msg:${randomUUID()}:${iteration}`)
  const thinkIdentity = buildDirectJournalIdentity(agent, sessionId, `pd-think:${randomUUID()}:${iteration}`)
  const { watchdog, owned: ownedWatchdog } = resolveStreamWatchdog(params.watchdog)
  let text = ''
  let thinking = ''
  let streamError: string | undefined
  let streamErrorCode: string | undefined
  let stopReason: ModelFabricIrStopReason | undefined
  let msgSeeded = false
  let thinkSeeded = false
  let firstTokenCleared = false
  const clearPreTokenActivity = (): void => {
    if (!firstTokenCleared) {
      firstTokenCleared = true
      sink.setActivity?.(null)
    }
  }
  let lastPublishAt = 0
  let trailingTimer: ReturnType<typeof setTimeout> | null = null
  const openCalls = new Map<string, PendingDirectToolCall>()
  const openThinking = new Map<string, OpenThinking>()
  const openTexts = new Map<string, OpenText>()
  const finishedCalls: PendingDirectToolCall[] = []
  const thinkingParts: Extract<ModelFabricIrPart, { kind: 'thinking' }>[] = []
  const textParts: Extract<ModelFabricIrPart, { kind: 'text' }>[] = []

  const makeMsgBody = (value: string, state: 'running' | 'completed', completedAt?: number) => ({
    kind: 'message' as const,
    role: 'assistant' as const,
    blocks: [{ type: 'text' as const, text: value }],
    model: modelLabel,
    state,
    ...(completedAt !== undefined ? { completedAt } : {})
  })
  const makeThinkBody = (value: string, state: 'running' | 'completed', completedAt?: number) => ({
    kind: 'message' as const,
    role: 'reasoning' as const,
    blocks: [{ type: 'text' as const, text: value }],
    state,
    ...(completedAt !== undefined ? { completedAt } : {})
  })

  const liveRows = new StructuredAgentSessionLiveTextRows(
    sink,
    (key, maxLen) => {
      const value = key === 'msg' ? text : key === 'think' ? thinking : ''
      return value.length > 0 && value.length <= maxLen ? value : undefined
    },
    (key, value) =>
      key === 'msg'
        ? makeMsgBody(value, 'running')
        : key === 'think'
          ? makeThinkBody(value, 'running')
          : null
  )

  const scheduleLivePublish = (): void => {
    const now = Date.now()
    const elapsed = now - lastPublishAt
    if (elapsed >= LIVE_PUBLISH_INTERVAL_MS) {
      if (trailingTimer !== null) {
        clearTimeout(trailingTimer)
        trailingTimer = null
      }
      lastPublishAt = now
      liveRows.publish()
      return
    }
    if (trailingTimer === null) {
      trailingTimer = setTimeout(() => {
        trailingTimer = null
        lastPublishAt = Date.now()
        liveRows.publish()
      }, LIVE_PUBLISH_INTERVAL_MS - elapsed)
    }
  }

  let streamInterruptedByThrow = false
  try {
    for await (const ev of iterateStreamEventsWithWatchdog({
      events: stream.events,
      signal,
      watchdog,
      ownedWatchdog,
      subscribeKeepalive: stream.subscribeKeepalive,
      onAbortStream: stream.abort
    })) {
      if (signal.aborted) {
        break
      }
      if (ev.kind === 'block_start') {
        if (ev.blockKind === 'tool_call') {
          clearPreTokenActivity()
          openCalls.set(ev.blockKey, {
            callId: allocateUniqueCallId(ev.callId, seenCallIds),
            name: ev.name?.trim() || 'unknown',
            argsJson: ''
          })
        } else if (ev.blockKind === 'thinking') {
          openThinking.set(ev.blockKey, { text: '', signature: '' })
        } else if (ev.blockKind === 'text') {
          openTexts.set(ev.blockKey, { text: '' })
        }
      } else if (ev.kind === 'block_delta') {
        if (ev.deltaType === 'text' && ev.text) {
          text += ev.text
          const cur = openTexts.get(ev.blockKey)
          if (cur) {
            cur.text += ev.text
          } else {
            openTexts.set(ev.blockKey, { text: ev.text })
          }
          if (!msgSeeded) {
            clearPreTokenActivity()
            msgSeeded = true
            sink.appendItem(
              msgIdentity,
              makeMsgBody(text, 'running'),
              { turnScope },
              liveRows.committed('msg')
            )
            sink.publish()
            lastPublishAt = Date.now()
          } else {
            scheduleLivePublish()
          }
        } else if (ev.deltaType === 'thinking' && ev.text) {
          thinking += ev.text
          const cur = openThinking.get(ev.blockKey)
          if (cur) {
            cur.text += ev.text
          } else {
            openThinking.set(ev.blockKey, { text: ev.text, signature: '' })
          }
          if (!thinkSeeded) {
            clearPreTokenActivity()
            thinkSeeded = true
            sink.appendItem(
              thinkIdentity,
              makeThinkBody(thinking, 'running'),
              { turnScope },
              liveRows.committed('think')
            )
            sink.publish()
            lastPublishAt = Date.now()
          } else {
            scheduleLivePublish()
          }
        } else if (ev.deltaType === 'thinking_signature' && ev.text) {
          const cur = openThinking.get(ev.blockKey)
          if (cur) {
            cur.signature += ev.text
          }
        } else if (ev.deltaType === 'tool_args' && ev.text) {
          const call = openCalls.get(ev.blockKey)
          if (call) {
            call.argsJson += ev.text
          }
        }
      } else if (ev.kind === 'block_stop') {
        const call = openCalls.get(ev.blockKey)
        if (call) {
          if (ev.argsJson !== undefined && ev.argsJson.length > 0) {
            call.argsJson = ev.argsJson
          }
          if (ev.thoughtSignature) {
            call.thoughtSignature = ev.thoughtSignature
          }
          openCalls.delete(ev.blockKey)
          finishedCalls.push(call)
          continue
        }
        const th = openThinking.get(ev.blockKey)
        if (th || ev.signature || ev.sealed) {
          openThinking.delete(ev.blockKey)
          const sig = ev.signature || th?.signature || undefined
          thinkingParts.push({
            kind: 'thinking',
            text: th?.text ?? '',
            ...(sig ? { signature: sig } : {}),
            ...(ev.signedBy ? { signedBy: ev.signedBy } : {}),
            ...(ev.sealed ? { sealed: ev.sealed } : {}),
            ...(ev.sealedBy ? { sealedBy: ev.sealedBy } : {})
          })
          continue
        }
        const tx = openTexts.get(ev.blockKey)
        if (tx || ev.thoughtSignature) {
          openTexts.delete(ev.blockKey)
          textParts.push({
            kind: 'text',
            text: tx?.text ?? '',
            ...(ev.thoughtSignature ? { thoughtSignature: ev.thoughtSignature } : {})
          })
        }
      } else if (ev.kind === 'stream_end') {
        stopReason = ev.stopReason
      } else if (ev.kind === 'stream_error') {
        streamError = ev.message.trim() || 'Upstream stream error.'
        streamErrorCode = ev.code?.trim() || undefined
      }
    }
  } catch (err) {
    streamInterruptedByThrow = true
    throw err
  } finally {
    if (trailingTimer !== null) {
      clearTimeout(trailingTimer)
      trailingTimer = null
    }
    const now = Date.now()
    if (thinkSeeded) {
      sink.appendItem(thinkIdentity, makeThinkBody(thinking, 'completed', now), { turnScope })
    }
    if (msgSeeded || (text.length > 0 && !streamError)) {
      const finalText =
        streamError || streamInterruptedByThrow
          ? `${text.trimEnd()}\n\n[Stream interrupted before completion]`
          : text
      sink.appendItem(msgIdentity, makeMsgBody(finalText, 'completed', now), { turnScope })
    }
    liveRows.dispose()
    if (thinkSeeded || msgSeeded || text.length > 0) {
      sink.publish()
    }
  }

  for (const tx of openTexts.values()) {
    if (tx.text) {
      textParts.push({ kind: 'text', text: tx.text })
    }
  }
  return {
    text,
    thinking,
    thinkingParts,
    textParts,
    toolCalls: finishedCalls,
    stopReason,
    streamError,
    ...(streamErrorCode ? { streamErrorCode } : {}),
    modelLabel
  }
}
