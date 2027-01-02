// When a program that keeps its own thread (Codex, Antigravity) is better off with a fresh one that starts from
// overviews: after a rest, with the last matter finished and nothing of the chat open, and only where it pays.
import type { AgentSessionJournalReads } from '../../native-chat/agent-session-journal/journal-reads'
import { estimateTextTokens } from '../pelago-direct-context-budget'
import { buildReplayUnitsFromJournalItems } from '../pelago-direct-journal-replay-units'
import { foldReplayedItems } from './chat-fold-replay'
import { chatLedger } from './chat-ledger'
import { chatMatterFacts } from './chat-matter-facts'
import { chatMatters } from './chat-matters'
import { chatTurns, opensChatTurn, type ChatRecordItem } from './chat-turns'

const REST_MS = 5 * 60_000
/** So many tokens less in every call. A new start costs the time of starting the program, and a look into the record
 *  now and then (about 3,000); a turn has four calls. What a single order leaves in a thread, 4,000 to 20,000 measured
 *  on Codex, is mostly below this; the second or third order passes it. */
const WORTH_A_FRESH_START = 12_000
/** The program got these whole, not cut as in a replay. */
const CAPS = { msgCap: 64 * 1024, toolCap: 24 * 1024, toolArgsCap: 8 * 1024 }

export type FreshStartReading = { rested: boolean; finished: boolean; saved: number }

const NOT_RESTED: FreshStartReading = { rested: false, finished: false, saved: 0 }

export async function readFreshStart(input: {
  reads: Pick<AgentSessionJournalReads, 'contextFloor' | 'visitItems' | 'cursor' | 'newestTurn'>
  currentItemId: string
  /** Rows up to here are not in the thread as they were: an earlier fresh start folded them. */
  threadBeganAfter: { epoch: string; sequence: number } | undefined
  now: number
}): Promise<FreshStartReading> {
  const { reads, now } = input
  // Most messages come while the chat is at work; these need not read all of it.
  const newest = await reads.newestTurn()
  if (newest?.completedAt !== undefined && now - newest.completedAt < REST_MS) {
    return NOT_RESTED
  }
  const epoch = (await reads.cursor()).epoch
  const floor = await reads.contextFloor()
  const cleared = floor && floor.epoch === epoch ? floor.sequence : 0
  const began = input.threadBeganAfter?.epoch === epoch ? input.threadBeganAfter.sequence : 0
  const items: ChatRecordItem[] = []
  let turnsBefore = 0
  await reads.visitItems({ kinds: ['message', 'tool-call', 'status'] }, (itemId, sequence, _body, _from, item) => {
    if (sequence <= cleared) {
      turnsBefore += opensChatTurn(item) ? 1 : 0
    } else if (itemId !== input.currentItemId) {
      items.push(item)
    }
  })
  const turns = chatTurns(items, turnsBefore)
  const last = turns.at(-1)
  const matter = chatMatters(turns).find(({ turns: own }) => own.includes(last!))
  if (!last || !matter || now - last.endedAt < REST_MS) {
    return NOT_RESTED
  }
  const finished = chatMatterFacts(matter, chatLedger(turns)).open.length === 0 && last.replies.length > 0
  const fold = foldReplayedItems(items, { turnsBefore, now, startsAfresh: true })
  const inFull = new Set(fold.items)
  const left = items.filter((item) => !inFull.has(item))
  const inThread = left.filter(({ sequence }) => sequence > began)
  const carried = buildReplayUnitsFromJournalItems(inThread, CAPS).units.reduce((sum, { tokens }) => sum + tokens, 0)
  // The thread carries the overviews of what was folded before; only what came since is told anew.
  const told = left.length === 0 ? 0 : (estimateTextTokens(fold.text ?? '') * inThread.length) / left.length
  return { rested: true, finished, saved: Math.round(carried - told) }
}

export const isWorthAFreshStart = ({ rested, finished, saved }: FreshStartReading): boolean =>
  rested && finished && saved >= WORTH_A_FRESH_START
