// Writes the notes of one approved sheet to the company's shared memory.
import {
  applyBotMemoryChange,
  botMemoryChange,
  botMemoryDate
} from '../../../shared/bot-memory-lines'
import { quickAddBotMemoryChange } from '../../../shared/bot-memory-quick-add'
import type { PelagoMemoryNote } from '../../../shared/ztc-bots/pelago-memory-notes'
import { ZTC_SHARED_MEMORY_BOT_ID } from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import type { BotMemoryRecord } from '../bot-memory-record'
import {
  ensureZtcSharedBotFolder,
  readZtcSharedSnapshot,
  taggedFactText
} from '../ztc-shared/ztc-shared-bot-store'
import { MAX_ZTC_SHARED_MEMORY_BYTES } from '../ztc-shared/ztc-shared-safe-fs'
import { boundedBeforeMemoryJson } from './pelago-shared-memory-provenance-snap'
import { assertNoSecretsInStagedWrite } from './pelago-subordinate-fs-safe'

const MAX_NOTE_LENGTH = 2_000
const MAX_SOURCE_LENGTH = 64

/** Saves the notes in one write, so either all of them are in the memory or none. */
export async function writeNotesToSharedMemory(
  memory: Pick<BotMemoryRecord, 'change'>,
  notes: readonly Pick<PelagoMemoryNote, 'text' | 'sourceLabel'>[],
  botsRoot?: string
): Promise<void> {
  const folder = await ensureZtcSharedBotFolder(undefined, botsRoot)
  const date = botMemoryDate(new Date())
  await memory.change(ZTC_SHARED_MEMORY_BOT_ID, folder, { kind: 'owner' }, (file) =>
    botMemoryChange(
      file,
      notes.reduce((text, note) => {
        const sourceLabel = note.sourceLabel?.slice(0, MAX_SOURCE_LENGTH)
        const fact = taggedFactText({ text: note.text, ...(sourceLabel ? { sourceLabel } : {}) })
        return applyBotMemoryChange(text, quickAddBotMemoryChange(text, fact, date).change)
      }, file)
    )
  )
}

/** Run under the shared memory lock. All notes are checked first and then saved in one write. */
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
  await writeNotesToSharedMemory(runtime.bots.memory, notes)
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
