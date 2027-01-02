// A chat that goes on with another program starts there with its earlier matters as overviews that can be opened, not
// with whatever of the long past still fits. Who folds is registered from outside, since only employees can open them.
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionJournalReads } from '../../agent-session-journal/journal-reads'

/** `throughSequence`: everything up to this row is told in `text`. */
export type PelagoFoldedHistory = { text: string; throughSequence: number }

export type PelagoHistoryFolder = (args: {
  record: AgentSessionRecord
  reads: Pick<AgentSessionJournalReads, 'contextFloor' | 'visitItems' | 'cursor' | 'newestTurn'>
  currentItemId: string
}) => Promise<PelagoFoldedHistory | null>

let folder: PelagoHistoryFolder | null = null

/** Whether a chat should go on in a fresh conversation of its own program now: a matter is finished, nothing is open,
 *  and what would be left behind is worth it. Asked at the start of a turn, when the host found nothing running. */
export type PelagoFreshStartJudge = (
  args: Parameters<PelagoHistoryFolder>[0]
) => Promise<boolean>

let judge: PelagoFreshStartJudge | null = null

export function registerPelagoFreshStartJudge(next: PelagoFreshStartJudge | null): void {
  judge = next
}

export const shouldStartAfresh: PelagoFreshStartJudge = async (args) => (judge ? judge(args) : false)

const FRESH_CONVERSATION_PREAMBLE =
  '[Pelago: this chat goes on here in a fresh conversation, so that its long past need not be carried along. Nothing else changed: everything agreed still holds. What was said and done until now follows; none of it is a new request.]'

export const handoffPreamble = (mode: string | undefined, ofAnotherProgram: string): string =>
  mode === 'folded' ? FRESH_CONVERSATION_PREAMBLE : ofAnotherProgram

export function registerPelagoHistoryFolder(next: PelagoHistoryFolder | null): void {
  folder = next
}

/** The rows that still go along as they are, and the folded past ahead of them; no text where nothing is worth folding
 *  or nobody could open it. */
export async function foldHandoffItems<T extends { sequence: number; itemId: string }>(
  items: readonly T[],
  isDelta: boolean,
  args: Omit<Parameters<PelagoHistoryFolder>[0], 'record'> & { record: AgentSessionRecord | undefined }
): Promise<{ items: readonly T[]; text: string; tells: (itemId: string) => boolean }> {
  const { record } = args
  const past = folder && record && !isDelta ? await folder({ ...args, record }).catch(() => null) : null
  if (!past) {
    return { items, text: '', tells: () => false }
  }
  const told = new Set(items.filter(({ sequence }) => sequence <= past.throughSequence).map(({ itemId }) => itemId))
  return {
    items: items.filter(({ itemId }) => !told.has(itemId)),
    text: `${past.text}\n\n`,
    tells: (itemId) => told.has(itemId)
  }
}
