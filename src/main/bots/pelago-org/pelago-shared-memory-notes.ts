// Writes the notes of one approved sheet to the company's shared memory.
import type { PelagoMemoryNote } from '../../../shared/ztc-bots/pelago-memory-notes'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { addZtcSharedMemoryFact, readZtcSharedSnapshot } from '../ztc-shared/ztc-shared-bot-store'
import { MAX_ZTC_SHARED_MEMORY_BYTES } from '../ztc-shared/ztc-shared-safe-fs'
import { boundedBeforeMemoryJson } from './pelago-shared-memory-provenance-snap'
import { assertNoSecretsInStagedWrite } from './pelago-subordinate-fs-safe'

const MAX_NOTE_LENGTH = 2_000
const MAX_SOURCE_LENGTH = 64

/** Run under the shared memory lock. All notes are checked before the first is written. */
export async function addNotesToSharedMemory(
  runtime: OrcaRuntimeService,
  memoryBefore: string,
  notes: readonly PelagoMemoryNote[]
): Promise<{ beforeJson: string | null; afterJson: string; auditTargetId: string }> {
  for (const { text, sourceLabel } of notes) {
    if (text.length > MAX_NOTE_LENGTH) {
      throw new InvalidArgumentError('Invalid shared memory add proposal: a note is too long.')
    }
    await assertNoSecretsInStagedWrite(`${text}\n${sourceLabel ?? ''}`, '_shared/MEMORY.md')
  }
  for (const { text, sourceLabel } of notes) {
    await addZtcSharedMemoryFact(runtime.bots.memory, {
      text,
      ...(sourceLabel ? { sourceLabel: sourceLabel.slice(0, MAX_SOURCE_LENGTH) } : {}),
      by: { kind: 'owner' }
    })
  }
  const { memory } = await readZtcSharedSnapshot()
  runtime.notifyBotsChanged?.({ kinds: ['settings'] })
  return {
    beforeJson: boundedBeforeMemoryJson(memoryBefore),
    afterJson: JSON.stringify({
      text: notes.map((note) => note.text).join('\n'),
      ...(memory.length <= MAX_ZTC_SHARED_MEMORY_BYTES ? { memory } : {})
    }),
    auditTargetId: '_shared/MEMORY.md'
  }
}
