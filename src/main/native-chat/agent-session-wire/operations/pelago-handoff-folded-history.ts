// A chat that goes on with another program starts there with its earlier matters as overviews that can be opened, not
// with whatever of the long past still fits. Who folds is registered from outside, since only employees can open them.
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionJournalReads } from '../../agent-session-journal/journal-reads'

/** `throughSequence`: everything up to this row is told in `text`. */
export type PelagoFoldedHistory = { text: string; throughSequence: number }

export type PelagoHistoryFolder = (args: {
  record: AgentSessionRecord
  reads: Pick<AgentSessionJournalReads, 'contextFloor' | 'visitItems' | 'cursor'>
  currentItemId: string
}) => Promise<PelagoFoldedHistory | null>

let folder: PelagoHistoryFolder | null = null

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
