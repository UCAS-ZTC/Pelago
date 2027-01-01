// Writes and reads the message that brings the result of a tool request into a chat after its call was answered.
import { nextFence, type PelagoNoticeText } from './pelago-notice-text'

/** Host-only `memorySource` of these messages. */
export const TOOL_RESULT_SOURCE = 'Tool result'

export type ToolResultOutcome = 'done' | 'failed' | 'not-done' | 'unknown'

const HEADER_RE = /^\[Pelago Tool Result \u00b7 (done|failed|not-done|unknown) \u00b7 ([a-z0-9_]+)\]$/
const REQUEST_RE = /^Request (T-[0-9a-f]+): (.*)$/

export function toolResultNoticeHeader(outcome: ToolResultOutcome, tool: string): string {
  return `[Pelago Tool Result \u00b7 ${outcome} \u00b7 ${tool}]`
}

/** For a person: what was asked and what came back, without the words for the agent. */
export function readToolResultNotice(text: string): PelagoNoticeText | null {
  const lines = text.split('\n')
  const header = HEADER_RE.exec(lines[0] ?? '')
  if (!header) {
    return null
  }
  // The label begins with the tool's own name, which says nothing to a person.
  const label = REQUEST_RE.exec(lines[1] ?? '')?.[2]?.trim() ?? ''
  const asked = label.startsWith(`${header[2]} \u00b7 `) ? label.slice(header[2]!.length + 3) : label
  const body = nextFence(lines, 2)?.text.trim() ?? lines.slice(2).join('\n').trim()
  return {
    kind: header[1] === 'done' ? 'result' : 'unfinished',
    names: [],
    text: [asked, body].filter(Boolean).join('\n\n')
  }
}
