// What a chat's agent holds of the shared files, kept in the session's instructions receipt behind the bot's own
// keys, so that the first turn after a restart sends only what changed.
import { botMemoryKnown, botMemoryTopicsKey, botTurnFingerprint } from '../bot-turn-memory-update'
import type { BotMemoryTopics } from '../bot-turn-memory-update'
import type { DeptTurnBaseline, DeptTurnLiveSnapshot } from './ztc-department-turn-sync'

/** The baselines a chat is compared with. Null: nothing of that kind was given. */
export type SharedTurnBaseline = {
  soul: string | null
  memory: string | null
  memoryText: string | null
  topics: BotMemoryTopics | null
  dept: DeptTurnBaseline | null
  groupPurpose: string | null
  terminologyKey: string | null
}

const SEPARATOR = '|'
const PART_CHARS = 12
const UNKNOWN = '-'
const NONE = '0'
const PARTS = 8

const nameKey = (text: string | null): string | null =>
  text === null ? null : botTurnFingerprint(text)
const part = (key: string | null | undefined): string =>
  key === undefined ? UNKNOWN : (key?.slice(0, PART_CHARS) ?? NONE)

export function splitSharedReceipt(recorded: string | null): {
  own: string | null
  shared: string | null
} {
  const at = recorded?.indexOf(SEPARATOR) ?? -1
  return recorded === null || at < 0
    ? { own: recorded, shared: null }
    : { own: recorded.slice(0, at), shared: recorded.slice(at + 1) }
}

export const joinSharedReceipt = (own: string, shared: string | null): string =>
  shared === null ? own : `${own}${SEPARATOR}${shared}`

export const SHARED_RECEIPT_UNKNOWN = Array.from({ length: PARTS }, () => UNKNOWN).join(':')

/** What the agent holds; a kind its bot does not take, or one not read yet, stays unknown. */
export function sharedReceipt(
  held: Omit<SharedTurnBaseline, 'memoryText' | 'groupPurpose'> & {
    groupPurpose: string | null | undefined
  },
  takes: { useSoul: boolean; useMem: boolean }
): string {
  const { dept, terminologyKey } = held
  return [
    part(takes.useSoul ? held.soul : undefined),
    part(takes.useMem ? held.memory : undefined),
    part(takes.useMem && held.topics ? botMemoryTopicsKey(held.topics) : undefined),
    part(dept ? nameKey(dept.deptId) : undefined),
    part(dept ? dept.charterFp : undefined),
    part(dept ? dept.memoryFp : undefined),
    part(held.groupPurpose === undefined ? undefined : nameKey(held.groupPurpose)),
    part(terminologyKey === null ? undefined : nameKey(terminologyKey))
  ].join(':')
}

/** Undefined when the receipt does not say; what is there now when unchanged; else a key that differs from it. */
function heldValue(
  known: string | undefined,
  key: string | null,
  value: string | null = key
): string | null | undefined {
  if (!known || known === UNKNOWN) {
    return undefined
  }
  if (known === NONE) {
    return null
  }
  return key?.startsWith(known) ? value : known
}

/** The baselines a receipt stands for, against the files as they are now; those it does not name are left out. */
export function sharedBaselineFromReceipt(
  receipt: string,
  now: {
    soul: string | null
    memory: string | null
    memoryText: string | null
    topics: BotMemoryTopics | null
    dept: DeptTurnLiveSnapshot
    groupPurpose: string | null
    terminologyKey: string | null
  }
): Partial<SharedTurnBaseline> {
  const [soul, memory, topics, deptId, charter, deptMemory, purpose, terminology] =
    receipt.split(':')
  const heldSoul = heldValue(soul, now.soul)
  const heldMemory = heldValue(memory, now.memory)
  const topicsKey = now.topics && botMemoryTopicsKey(now.topics)
  const heldTopics = heldValue(topics, topicsKey)
  const heldDept = heldValue(deptId, nameKey(now.dept.deptId), now.dept.deptId)
  const heldPurpose = heldValue(purpose, nameKey(now.groupPurpose), now.groupPurpose)
  const heldTerminology = heldValue(terminology, nameKey(now.terminologyKey), now.terminologyKey)
  return {
    ...(heldSoul === undefined ? {} : { soul: heldSoul }),
    ...(heldMemory === undefined
      ? {}
      : {
          memory: heldMemory,
          memoryText:
            heldMemory !== null && heldMemory === now.memory
              ? botMemoryKnown(null, now.memoryText)
              : null
        }),
    // Without the old texts there are no lines to compare, so a changed folder is told file by file.
    ...(heldTopics === undefined || !now.topics
      ? {}
      : { topics: heldTopics === topicsKey ? now.topics : new Map() }),
    ...(heldDept === undefined
      ? {}
      : {
          dept: {
            deptId: heldDept,
            charterFp: heldValue(charter, now.dept.charterFp) ?? null,
            memoryFp: heldValue(deptMemory, now.dept.memoryFp) ?? null
          }
        }),
    ...(heldPurpose === undefined ? {} : { groupPurpose: heldPurpose }),
    ...(heldTerminology ? { terminologyKey: heldTerminology } : {})
  }
}

const SENT_AGAIN =
  '[Pelago: this chat was restarted and Pelago does not know which shared notes it still has, so they follow again. They may be unchanged; there is nothing to report about them.]'

/** Notes for a chat whose copy is unknown: their headings must not claim a change. */
export function sharedNotesSentAgain(parts: readonly string[]): string[] {
  return [
    SENT_AGAIN,
    ...parts.map((text) =>
      text.replace(/^\[[^\]\n]*\]/, (heading) =>
        heading
          .replace(/\b(?:was|were) updated\b/, 'sent again')
          .replace(/\bchanged since you last saw (?:it|them)\b/, 'sent again')
      )
    )
  ]
}
