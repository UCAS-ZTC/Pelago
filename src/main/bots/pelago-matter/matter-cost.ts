// What a matter cost, as the Model Routing Center counted it chat by chat. An engine on its own login names no price:
// its part is called unknown, never nothing.
import type { PelagoMatterCost } from '../../../shared/ztc-bots/pelago-matter-contract'
import { getHostModelLedgerRemote } from '../pelago-model-routing/pelago-model-ledger-store'
import { descendantSessionsOf } from '../pelago-model-routing/pelago-model-subrun-slots'
import type { MatterRecords } from './matter-records'

/** A call is counted a moment after it ended; longer than this, and the next order of the chat would be counted too. */
const COUNTED_WITHIN_MS = 2_000

/** Times of one chat that overlap are one: two tasks of it must not count what was used twice. Times apart stay apart,
 *  for what lies between them belongs to something else. */
export function spansToCount(chats: MatterRecords['chats'], now: number): MatterRecords['chats'] {
  const spans: { sessionId: string; from: number; until: number }[] = []
  for (const chat of chats.toSorted((a, b) => a.sessionId.localeCompare(b.sessionId) || a.from - b.from)) {
    const until = Math.min(chat.until, now)
    const last = spans.at(-1)
    if (last?.sessionId === chat.sessionId && chat.from <= last.until) {
      last.until = Math.max(last.until, until)
    } else {
      spans.push({ sessionId: chat.sessionId, from: chat.from, until })
    }
  }
  return spans
}

export async function readMatterCost(records: MatterRecords, now: number): Promise<PelagoMatterCost> {
  const ledger = getHostModelLedgerRemote()
  let usd = 0
  let isKnown = false
  let isPartUnknown = false
  const add = (cost: number): void => {
    usd += cost
    isKnown = true
  }
  const ofChats = await Promise.all(
    spansToCount(records.chats, now).map(({ sessionId, from, until }) =>
      ledger.readSessionsUsage(descendantSessionsOf(sessionId), from, until + COUNTED_WITHIN_MS)
    )
  )
  for (const used of ofChats) {
    if (used && (used.countedCalls ?? 0) > 0) {
      add(used.costUsd)
    }
    // Calls without a price, or a chat of which nobody counted anything.
    isPartUnknown ||= !used || used.calls === 0 || used.calls > (used.countedCalls ?? 0)
  }
  // Steps without a chat of their own are counted with their workflow.
  for (const { steps } of records.workflows) {
    for (const step of steps.filter((entry) => entry.nodeKind === 'agent_step' && !entry.sessionId)) {
      if (step.costUsd > 0) {
        add(step.costUsd)
      } else if (step.status === 'completed') {
        isPartUnknown = true
      }
    }
  }
  return { usd: isKnown ? Math.round(usd * 10_000) / 10_000 : null, isPartUnknown }
}
