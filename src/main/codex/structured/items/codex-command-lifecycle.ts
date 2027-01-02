import type { CodexThreadItem } from './codex-thread-item-identity'

/** Persistent exec has its own process-exit notification, independent of a turn. */
export function codexCommandOutlivesTurn(item: CodexThreadItem): boolean {
  return item.type === 'commandExecution' && item.source === 'unifiedExecStartup'
}

const MAX_APPROVED = 512
/** Commands that were let run on request. */
const approved = new Set<string>()
const keyOf = (threadId: string, itemId: string): string => `${threadId} ${itemId}`

/** Codex tells of a command that needs a yes before it has one: with no process and as if it were an ordinary command.
 *  It says nothing more until the command ends, also when that is long after the turn. */
export function noteCodexCommandApproved(threadId: string, itemId: string): void {
  approved.add(keyOf(threadId, itemId))
  if (approved.size > MAX_APPROVED) {
    approved.delete(approved.values().next().value!)
  }
}

/** Whether this command, which has not ended, goes on after a turn that came to its own end. One that Codex waited for
 *  would have ended within it. */
export function codexCommandRunsOn(threadId: string, item: CodexThreadItem): boolean {
  return codexCommandOutlivesTurn(item) || (item.type === 'commandExecution' && approved.has(keyOf(threadId, item.id)))
}
