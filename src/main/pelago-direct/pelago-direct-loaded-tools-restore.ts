// A chat keeps the tools it loaded when it goes on after a restart. Its history says that they are there, and a
// model that then finds them missing does not ask for them again: it runs something useless in their place.
import { isRootAgentJournalItem } from '../../shared/agent-session/journal/agent-session-journal-producer'
import type { AgentSessionJournalReads } from '../native-chat/agent-session-journal/journal-reads'
import { ENABLE_TOOLS_TOOL_NAME, toolsNamedAsLoaded, withItsCompanions } from './pelago-direct-compact-tools'

type Reads = Pick<AgentSessionJournalReads, 'contextFloor' | 'visitItems' | 'cursor'>

const restored = new WeakSet<ReadonlySet<string>>()

/** Fills `loaded` from the chat once, oldest first, so the list of tools stays in the order the model knows. Names
 *  that are not allowed any more do no harm: only allowed tools are ever shown. */
export async function restoreLoadedTools(
  loaded: Set<string> | undefined,
  reads: Reads,
  signal?: AbortSignal
): Promise<void> {
  if (!loaded || restored.has(loaded)) {
    return
  }
  const epoch = (await reads.cursor())?.epoch
  const cleared = await reads.contextFloor()
  // What was cleared away is out of the model's sight; a mark of an older record counts for nothing.
  const floor = cleared && (!epoch || cleared.epoch === epoch) ? cleared.sequence : 0
  const found: { sequence: number; index: number; names: string[] }[] = []
  await reads.visitItems(
    { kinds: ['tool-call'], ...(signal ? { signal } : {}) },
    (_itemId, sequence, body, _attribution, item) => {
      if (sequence <= floor || body.kind !== 'tool-call' || !isRootAgentJournalItem(item)) {
        return
      }
      const names =
        body.name === ENABLE_TOOLS_TOOL_NAME ? toolsNamedAsLoaded(body.output?.head ?? '') : withItsCompanions(body.name)
      found.push({ sequence, index: item.sequenceIndex ?? 0, names })
    }
  )
  found.sort((a, b) => a.sequence - b.sequence || a.index - b.index)
  for (const name of found.flatMap(({ names }) => names)) {
    loaded.add(name)
  }
  restored.add(loaded)
}
