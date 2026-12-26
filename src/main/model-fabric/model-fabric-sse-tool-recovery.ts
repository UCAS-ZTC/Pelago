// Stream-level DSML/Qwen tool-call leak recovery & 16 KB runaway circuit breaker transform (W1-02).
import {
  buildRunawayToolArgsErrorEvent,
  detectRunawayToolArgsUnit,
  formatReadableRunawayUnit,
  RUNAWAY_TOOL_ARGS_ERROR_CODE,
  RUNAWAY_TOOL_ARGS_MAX_PERIOD,
  RUNAWAY_TOOL_ARGS_WINDOW_CHARS,
  RunawayToolArgsBreaker
} from './model-fabric-sse-runaway-breaker'
import {
  parseLeakedToolCallBlock,
  type RecoveredLeakedToolCall
} from './model-fabric-sse-tool-parsers'
import {
  findLeakedBlockCloseEnd,
  matchOrphanToolCallClose,
  scanLeakedToolOpener,
  type LeakedBlockKind
} from './model-fabric-sse-tool-scanners'
import type { ModelFabricStreamEvent } from './model-fabric-stream-ir-types'

export {
  buildRunawayToolArgsErrorEvent,
  detectRunawayToolArgsUnit,
  formatReadableRunawayUnit,
  RUNAWAY_TOOL_ARGS_ERROR_CODE,
  RUNAWAY_TOOL_ARGS_MAX_PERIOD,
  RUNAWAY_TOOL_ARGS_WINDOW_CHARS,
  RunawayToolArgsBreaker,
  type LeakedBlockKind,
  type RecoveredLeakedToolCall
}

const MAX_LEAKED_BLOCK_BUFFER_CHARS = 256 * 1024

type TextBlockBuffer = {
  pending: string
  block: string
  kind: LeakedBlockKind | null
  calls: RecoveredLeakedToolCall[]
}

function isBrokenLeakedMarkup(kind: LeakedBlockKind, block: string): boolean {
  if (kind === 'dsml') {
    return block.split('DSML').length - 1 >= 2
  }
  if (kind === 'ds-calls' || kind === 'ds-call') {
    return block.split('\uFF5C').length - 1 >= 4 || block.split('|').length - 1 >= 4
  }
  return false
}

/**
 * Wraps a `ModelFabricStreamEvent` stream with:
 * 1. Streaming DeepSeek DSML / DeepSeek raw-token / Qwen `<tool_call>` leak recovery -> structured `tool_call` blocks.
 * 2. 16 KB runaway repetitive-argument circuit breaker -> structured `stream_error` (`code: 'runaway_tool_args'`) & early abort.
 */
export async function* applyOpenAiChatSseToolRecovery(
  source: AsyncIterable<ModelFabricStreamEvent>,
  options: { allowedToolNames?: ReadonlySet<string> } = {}
): AsyncGenerator<ModelFabricStreamEvent> {
  const breaker = new RunawayToolArgsBreaker()
  const textStates = new Map<string, TextBlockBuffer>()
  const allowLeakRecovery = options.allowedToolNames === undefined || options.allowedToolNames.size > 0
  let recoveredSeq = 0
  let recoveredCount = 0

  const freshState = (): TextBlockBuffer => ({ pending: '', block: '', kind: null, calls: [] })
  const emitTextDelta = (out: ModelFabricStreamEvent[], blockKey: string, text: string): void => {
    if (text) {
      out.push({ kind: 'block_delta', blockKey, deltaType: 'text', text })
    }
  }

  const feedText = (
    out: ModelFabricStreamEvent[],
    blockKey: string,
    st: TextBlockBuffer,
    chunk: string,
    final: boolean
  ): { runawayUnit?: string } => {
    if (st.kind) {
      st.block += chunk
      const runawayUnit = detectRunawayToolArgsUnit(st.block)
      if (runawayUnit) {
        return { runawayUnit }
      }
      const closeEnd = findLeakedBlockCloseEnd(st.kind, st.block)
      if (closeEnd < 0 && !final && st.block.length < MAX_LEAKED_BLOCK_BUFFER_CHARS) {
        return {}
      }
      const end = closeEnd >= 0 ? closeEnd : st.block.length
      const kind = st.kind
      const block = st.block.slice(0, end)
      const rest = st.block.slice(end)
      st.block = ''
      st.kind = null
      const parsedCalls = parseLeakedToolCallBlock(kind, block, options.allowedToolNames)
      if (parsedCalls.length > 0) {
        st.calls.push(...parsedCalls)
      } else if (!(closeEnd < 0 && isBrokenLeakedMarkup(kind, block))) {
        emitTextDelta(out, blockKey, block)
      }
      return rest ? feedText(out, blockKey, st, rest, final) : {}
    }

    let buf = `${st.pending}${chunk}`
    st.pending = ''
    while (st.calls.length > 0) {
      const orphan = matchOrphanToolCallClose(buf)
      if (orphan.n > 0) {
        buf = buf.slice(orphan.n)
        continue
      }
      if (orphan.partial && !final) {
        st.pending = buf
        return {}
      }
      break
    }

    const scanned = scanLeakedToolOpener(buf)
    if (scanned.start < 0) {
      if (st.calls.length > 0 && buf.trim() === '') {
        st.pending = buf
      } else {
        emitTextDelta(out, blockKey, buf)
      }
      return {}
    }
    if (scanned.full && scanned.kind) {
      const prefix = buf.slice(0, scanned.start)
      if (st.calls.length === 0 || prefix.trim() !== '') {
        emitTextDelta(out, blockKey, prefix)
      }
      st.kind = scanned.kind
      return feedText(out, blockKey, st, buf.slice(scanned.start), final)
    }
    if (final) {
      emitTextDelta(out, blockKey, buf)
      return {}
    }
    const prefix = buf.slice(0, scanned.start)
    if (st.calls.length === 0 || prefix.trim() !== '') {
      emitTextDelta(out, blockKey, prefix)
    }
    st.pending = buf.slice(scanned.start)
    return {}
  }

  const flushRecoveredCalls = (out: ModelFabricStreamEvent[], st: TextBlockBuffer): void => {
    for (const call of st.calls) {
      recoveredSeq += 1
      recoveredCount += 1
      const blockKey = `chat:rec:${recoveredSeq}`
      out.push({
        kind: 'block_start',
        blockKey,
        blockKind: 'tool_call',
        callId: `call_recovered_${recoveredSeq}`,
        name: call.name,
        callKind: 'function'
      })
      out.push({ kind: 'block_delta', blockKey, deltaType: 'tool_args', text: call.argsJson })
      out.push({ kind: 'block_stop', blockKey })
    }
    st.calls = []
  }

  for await (const ev of source) {
    if (ev.kind === 'block_start') {
      if (ev.blockKind === 'tool_call') {
        breaker.register(ev.blockKey, ev.name ?? 'tool_call')
      } else if (ev.blockKind === 'text' && allowLeakRecovery) {
        textStates.set(ev.blockKey, freshState())
      }
      yield ev
      continue
    }

    if (ev.kind === 'block_delta') {
      if (ev.deltaType === 'tool_args') {
        const tripped = breaker.observe(ev.blockKey, ev.text)
        if (tripped) {
          yield buildRunawayToolArgsErrorEvent(tripped.toolName, tripped.unit)
          return
        }
        yield ev
        continue
      }
      if (ev.deltaType === 'text' && allowLeakRecovery) {
        let st = textStates.get(ev.blockKey)
        if (!st) {
          st = freshState()
          textStates.set(ev.blockKey, st)
        }
        const out: ModelFabricStreamEvent[] = []
        const res = feedText(out, ev.blockKey, st, ev.text, false)
        if (res.runawayUnit) {
          yield buildRunawayToolArgsErrorEvent('leaked_tool_call', res.runawayUnit)
          return
        }
        yield* out
        continue
      }
      yield ev
      continue
    }

    if (ev.kind === 'block_stop') {
      breaker.finish(ev.blockKey)
      const st = textStates.get(ev.blockKey)
      if (st) {
        textStates.delete(ev.blockKey)
        const out: ModelFabricStreamEvent[] = []
        const res = feedText(out, ev.blockKey, st, '', true)
        if (res.runawayUnit) {
          yield buildRunawayToolArgsErrorEvent('leaked_tool_call', res.runawayUnit)
          return
        }
        if (st.calls.length === 0 && st.pending.trim() !== '') {
          emitTextDelta(out, ev.blockKey, st.pending)
        }
        st.pending = ''
        yield* out
        yield ev
        const recovered: ModelFabricStreamEvent[] = []
        flushRecoveredCalls(recovered, st)
        yield* recovered
        continue
      }
      yield ev
      continue
    }

    if (ev.kind === 'stream_end') {
      for (const [blockKey, st] of textStates) {
        const out: ModelFabricStreamEvent[] = []
        feedText(out, blockKey, st, '', true)
        if (st.calls.length === 0 && st.pending.trim() !== '') {
          emitTextDelta(out, blockKey, st.pending)
        }
        yield* out
        const recovered: ModelFabricStreamEvent[] = []
        flushRecoveredCalls(recovered, st)
        yield* recovered
      }
      textStates.clear()
      yield recoveredCount > 0 && ev.stopReason === 'end_turn'
        ? { ...ev, stopReason: 'tool_use' }
        : ev
      continue
    }

    yield ev
  }
}
