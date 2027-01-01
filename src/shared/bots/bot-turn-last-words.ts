// What an employee said last in a turn. Whoever takes a turn for a result takes these words: what was said between
// the steps ("now I write the file...") is talk about the work and no part of its result.
import type { AgentJournalRenderItem } from '../agent-session/journal/agent-session-journal-types'

/** Steps of every engine: Codex and Antigravity record a changed file as a diff and not as a call. */
const STEPS: ReadonlySet<string> = new Set(['tool-call', 'diff', 'approval', 'question'])

/** All the employee wrote after its last step, whole, however many messages and parts it has; null when it wrote
 *  nothing after it. What a sub-agent did or wrote in the same turn is neither a step nor a word of the employee. */
export function botTurnLastWords(items: readonly AgentJournalRenderItem[]): string | null {
  let words: string[] = []
  for (const { agentId, body } of items) {
    if (agentId) {
      continue
    }
    if (STEPS.has(body.kind)) {
      words = []
    } else if (body.kind === 'message' && body.role === 'assistant') {
      for (const block of body.blocks) {
        if (block.type === 'tool-call') {
          words = []
        } else if (block.type === 'text') {
          words.push(block.text)
        }
      }
    }
  }
  return words.join('\n').trim() || null
}
