// 16 KB runaway repetitive-argument circuit breaker for streaming tool-call deltas (W1-02).
import type { ModelFabricStreamEvent } from './model-fabric-stream-ir-types'

/** Sliding window size (16 KB) over which repeating/degenerate tool arguments trip the circuit breaker. */
export const RUNAWAY_TOOL_ARGS_WINDOW_CHARS = 16 * 1024
/** Maximum repeating unit period checked within the 16 KB runaway window. */
export const RUNAWAY_TOOL_ARGS_MAX_PERIOD = 256
export const RUNAWAY_TOOL_ARGS_ERROR_CODE = 'runaway_tool_args'

const RUNAWAY_CHECK_EVERY_CHARS = 1024

/**
 * Returns the repeating pattern unit if the last 16 KB of `text` consists strictly of one unit
 * (period 1..256) repeated continuously, or >= 98% degenerate whitespace/control flooding; else `null`.
 */
export function detectRunawayToolArgsUnit(text: string): string | null {
  if (text.length < RUNAWAY_TOOL_ARGS_WINDOW_CHARS) {
    return null
  }
  const windowText =
    text.length === RUNAWAY_TOOL_ARGS_WINDOW_CHARS
      ? text
      : text.slice(-RUNAWAY_TOOL_ARGS_WINDOW_CHARS)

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

type RunawayEntry = { name: string; buffer: string; unchecked: number }

export class RunawayToolArgsBreaker {
  private readonly entries = new Map<string, RunawayEntry>()

  register(blockKey: string, name: string): void {
    this.entries.set(blockKey, { name: name.trim() || 'tool_call', buffer: '', unchecked: 0 })
  }

  observe(blockKey: string, delta: string): { toolName: string; unit: string } | null {
    if (!delta) {
      return null
    }
    let entry = this.entries.get(blockKey)
    if (!entry) {
      entry = { name: 'tool_call', buffer: '', unchecked: 0 }
      this.entries.set(blockKey, entry)
    }
    entry.buffer += delta
    if (entry.buffer.length > 2 * RUNAWAY_TOOL_ARGS_WINDOW_CHARS) {
      entry.buffer = entry.buffer.slice(-RUNAWAY_TOOL_ARGS_WINDOW_CHARS)
    }
    entry.unchecked += delta.length
    if (
      entry.unchecked >= RUNAWAY_CHECK_EVERY_CHARS ||
      entry.buffer.length >= RUNAWAY_TOOL_ARGS_WINDOW_CHARS
    ) {
      entry.unchecked = 0
      const unit = detectRunawayToolArgsUnit(entry.buffer)
      if (unit) {
        return { toolName: entry.name, unit }
      }
    }
    return null
  }

  finish(blockKey: string): void {
    this.entries.delete(blockKey)
  }
}
