// 16 KB runaway repetitive-argument circuit breaker for streaming tool-call deltas (W1-02).
import type { ModelFabricStreamEvent } from './model-fabric-stream-ir-types'

/** Sliding window size (16 KB) over which repeating/degenerate tool arguments trip the circuit breaker. */
export const RUNAWAY_TOOL_ARGS_WINDOW_CHARS = 16 * 1024
/** Maximum repeating unit period checked within the 16 KB runaway window. */
export const RUNAWAY_TOOL_ARGS_MAX_PERIOD = 256
export const RUNAWAY_TOOL_ARGS_ERROR_CODE = 'runaway_tool_args'

const RUNAWAY_CHECK_EVERY_CHARS = 1024
const TRAILING_JSON_CLOSE_RE = /[\s"'}\]),:;]{1,64}$/

function detectRunawayWindowUnit(windowText: string): string | null {
  outer: for (let p = 1; p <= RUNAWAY_TOOL_ARGS_MAX_PERIOD; p += 1) {
    for (let i = p; i < windowText.length; i += 1) {
      if (windowText.charCodeAt(i) !== windowText.charCodeAt(i - p)) {
        continue outer
      }
    }
    return windowText.slice(-p)
  }

  let wsCount = 0
  for (let i = 0; i < windowText.length; i += 1) {
    if (windowText.charCodeAt(i) <= 0x20) {
      wsCount += 1
    }
  }
  return wsCount / windowText.length >= 0.98 ? 'whitespace' : null
}

/**
 * Returns the repeating pattern unit if the last 16 KB of `text` (or the 16 KB immediately before
 * a short trailing JSON closing delimiter such as `"}`) consists strictly of one unit
 * (period 1..256) repeated continuously, or >= 98% degenerate whitespace/control flooding; else `null`.
 */
export function detectRunawayToolArgsUnit(text: string): string | null {
  if (text.length < RUNAWAY_TOOL_ARGS_WINDOW_CHARS) {
    return null
  }
  const directWindow =
    text.length === RUNAWAY_TOOL_ARGS_WINDOW_CHARS
      ? text
      : text.slice(-RUNAWAY_TOOL_ARGS_WINDOW_CHARS)
  const direct = detectRunawayWindowUnit(directWindow)
  if (direct) {
    return direct
  }
  const stripped = text.replace(TRAILING_JSON_CLOSE_RE, '')
  if (stripped.length !== text.length && stripped.length >= RUNAWAY_TOOL_ARGS_WINDOW_CHARS) {
    return detectRunawayWindowUnit(stripped.slice(-RUNAWAY_TOOL_ARGS_WINDOW_CHARS))
  }
  return null
}

/** Rotates a detected repeating unit so it begins at a clean word/punctuation boundary. */
export function formatReadableRunawayUnit(unit: string): string {
  const predicates = [
    (c: string) => /\s/.test(c),
    (c: string) => /[\s.,;:!?()[\]{}"'`]/.test(c)
  ]
  for (const isBreak of predicates) {
    for (let k = 0; k < unit.length; k += 1) {
      const rotated = `${unit.slice(k)}${unit.slice(0, k)}`
      if (!isBreak(rotated[0]!) && isBreak(rotated.at(-1)!)) {
        return rotated
      }
    }
  }
  return unit
}

function quoteRunawayUnit(unit: string): string {
  const shown = unit.length > 40 ? `${unit.slice(0, 40)}...` : unit
  return JSON.stringify(shown)
}

export function buildRunawayToolArgsErrorEvent(
  toolName: string,
  rawUnit: string
): Extract<ModelFabricStreamEvent, { kind: 'stream_error' }> {
  const readable = formatReadableRunawayUnit(rawUnit)
  const label = toolName.trim() || 'tool_call'
  return {
    kind: 'stream_error',
    code: RUNAWAY_TOOL_ARGS_ERROR_CODE,
    message:
      `${RUNAWAY_TOOL_ARGS_ERROR_CODE}: Tool call "${label}" arguments degenerated into ` +
      `${quoteRunawayUnit(readable)} repeated across ${RUNAWAY_TOOL_ARGS_WINDOW_CHARS} characters; ` +
      'stream aborted by runaway circuit breaker. Retry with concise valid arguments.'
  }
}

type RunawayEntry = { name: string; buffer: string; unchecked: number; reachedWindow: boolean }

export class RunawayToolArgsBreaker {
  private readonly entries = new Map<string, RunawayEntry>()

  register(blockKey: string, name: string): void {
    this.entries.set(blockKey, {
      name: name.trim() || 'tool_call',
      buffer: '',
      unchecked: 0,
      reachedWindow: false
    })
  }

  observe(blockKey: string, delta: string): { toolName: string; unit: string } | null {
    if (!delta) {
      return null
    }
    let entry = this.entries.get(blockKey)
    if (!entry) {
      entry = { name: 'tool_call', buffer: '', unchecked: 0, reachedWindow: false }
      this.entries.set(blockKey, entry)
    }
    entry.buffer += delta
    if (entry.buffer.length > 2 * RUNAWAY_TOOL_ARGS_WINDOW_CHARS) {
      entry.buffer = entry.buffer.slice(-(RUNAWAY_TOOL_ARGS_WINDOW_CHARS + 64))
    }
    if (entry.buffer.length < RUNAWAY_TOOL_ARGS_WINDOW_CHARS) {
      return null
    }
    if (!entry.reachedWindow) {
      entry.reachedWindow = true
      entry.unchecked = 0
    } else {
      entry.unchecked += delta.length
      if (entry.unchecked < RUNAWAY_CHECK_EVERY_CHARS) {
        return null
      }
      entry.unchecked = 0
    }
    const unit = detectRunawayToolArgsUnit(entry.buffer)
    return unit ? { toolName: entry.name, unit } : null
  }

  checkFinal(blockKey: string): { toolName: string; unit: string } | null {
    const entry = this.entries.get(blockKey)
    if (!entry || !entry.reachedWindow || entry.unchecked === 0) {
      return null
    }
    entry.unchecked = 0
    const unit = detectRunawayToolArgsUnit(entry.buffer)
    return unit ? { toolName: entry.name, unit } : null
  }

  finish(blockKey: string): void {
    this.entries.delete(blockKey)
  }
}

/** Wraps any canonical `ModelFabricStreamEvent` generator with the 16 KB runaway tool-args breaker. */
export async function* applySseRunawayToolArgsBreaker(
  source: AsyncIterable<ModelFabricStreamEvent>
): AsyncGenerator<ModelFabricStreamEvent> {
  const breaker = new RunawayToolArgsBreaker()
  for await (const ev of source) {
    if (ev.kind === 'block_start' && ev.blockKind === 'tool_call') {
      breaker.register(ev.blockKey, ev.name ?? 'tool_call')
      yield ev
      continue
    }
    if (ev.kind === 'block_delta' && ev.deltaType === 'tool_args') {
      const tripped = breaker.observe(ev.blockKey, ev.text)
      if (tripped) {
        yield buildRunawayToolArgsErrorEvent(tripped.toolName, tripped.unit)
        return
      }
      yield ev
      continue
    }
    if (ev.kind === 'block_stop') {
      const tripped = breaker.checkFinal(ev.blockKey)
      breaker.finish(ev.blockKey)
      if (tripped) {
        yield buildRunawayToolArgsErrorEvent(tripped.toolName, tripped.unit)
        return
      }
      yield ev
      continue
    }
    yield ev
  }
}
