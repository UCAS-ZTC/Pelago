// The folded past of a chat for a program that starts afresh in it (Codex, Antigravity).
import type { AgentSessionJournalReads } from '../../native-chat/agent-session-journal/journal-reads'
import { foldReplayedItems } from './chat-fold-replay'
import { opensChatTurn, type ChatRecordItem } from './chat-turns'

/** Employees whose program does not have Pelago's tools call them as commands. */
const inCommandForm = (text: string): string =>
  text.replace(/read_file\(path="([^"\n]+)"\)/g, '`pelago bot doc read --file "$1"`')

export async function foldedPast(input: {
  reads: Pick<AgentSessionJournalReads, 'contextFloor' | 'visitItems' | 'cursor'>
  currentItemId: string
  hasPelagoTools: boolean
  now: number
}): Promise<{ text: string; throughSequence: number } | null> {
  const { reads } = input
  const epoch = (await reads.cursor()).epoch
  const floor = await reads.contextFloor()
  const cleared = floor && floor.epoch === epoch ? floor.sequence : 0
  const items: ChatRecordItem[] = []
  let turnsBefore = 0
  await reads.visitItems({ kinds: ['message', 'tool-call', 'status'] }, (itemId, sequence, _body, _from, item) => {
    if (sequence <= cleared) {
      turnsBefore += opensChatTurn(item) ? 1 : 0
    } else if (itemId !== input.currentItemId) {
      items.push(item)
    }
  })
  const fold = foldReplayedItems(items, { turnsBefore, now: input.now, startsAfresh: true })
  if (fold.text === null) {
    return null
  }
  const inFull = new Set(fold.items)
  return {
    text: input.hasPelagoTools ? fold.text : inCommandForm(fold.text),
    throughSequence: items.reduce((last, item) => (inFull.has(item) ? last : Math.max(last, item.sequence)), 0)
  }
}
