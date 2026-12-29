// One approval sheet for the work experience of one review: the notes it suggests, and which were kept.
import { parsePelagoApprovalPayload } from './pelago-approval-request-kind'
import type { PelagoGovernanceProposalRecord } from './pelago-governance-contract'

/** `payload.source` of a sheet; requests written before sheets existed carry one `text` and no `notes`. */
export const MEMORY_NOTES_SOURCE = 'combat_memory_consolidation'
export const MEMORY_NOTES_MAX = 20

export type PelagoMemoryNote = {
  text: string
  sourceLabel: string | null
  reason: string | null
}

type SheetInput = Pick<PelagoGovernanceProposalRecord, 'payloadJson'>

const textOf = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null

/** Every note on the sheet, in its order; empty for all other requests. */
export function memoryNotesOf(payload: Record<string, unknown> | null): PelagoMemoryNote[] {
  if (payload?.source !== MEMORY_NOTES_SOURCE) {
    return []
  }
  const listed = Array.isArray(payload.notes) ? payload.notes : [payload]
  return listed.slice(0, MEMORY_NOTES_MAX).flatMap((entry: unknown) => {
    if (!entry || typeof entry !== 'object') {
      return []
    }
    const { text, sourceLabel, reason } = entry as Record<string, unknown>
    const words = textOf(text)
    return words ? [{ text: words, sourceLabel: textOf(sourceLabel), reason: textOf(reason) }] : []
  })
}

export function memoryNotesOfProposal(proposal: SheetInput): PelagoMemoryNote[] {
  return memoryNotesOf(parsePelagoApprovalPayload(proposal.payloadJson))
}

/** The fields a new sheet stores. `text` repeats the notes for readers that know one text only. */
export function memoryNotesFields(notes: readonly PelagoMemoryNote[]): {
  source: string
  notes: readonly PelagoMemoryNote[]
  text: string
} {
  return {
    source: MEMORY_NOTES_SOURCE,
    notes,
    text: notes.map((note) => note.text).join('\n')
  }
}

function keptIndexes(payload: Record<string, unknown> | null): ReadonlySet<number> | null {
  const kept = payload?.kept
  return Array.isArray(kept)
    ? new Set(kept.filter((index): index is number => Number.isInteger(index)))
    : null
}

/** The notes an approval writes: all of them, unless whoever approved took some out. */
export function keptMemoryNotes(payload: Record<string, unknown> | null): PelagoMemoryNote[] {
  const kept = keptIndexes(payload)
  return memoryNotesOf(payload).filter((_note, index) => kept === null || kept.has(index))
}

/** The notes taken out of an approved sheet; they count as refused. */
export function droppedMemoryNotes(proposal: SheetInput): PelagoMemoryNote[] {
  const payload = parsePelagoApprovalPayload(proposal.payloadJson)
  const kept = keptIndexes(payload)
  return kept === null
    ? []
    : memoryNotesOf(payload).filter((_note, index) => !kept.has(index))
}

/** Records on the sheet which notes stay. Null when `keep` does not name at least one of its notes. */
export function withKeptMemoryNotes(payloadJson: string, keep: readonly number[]): string | null {
  const payload = parsePelagoApprovalPayload(payloadJson)
  const count = memoryNotesOf(payload).length
  const kept = [...new Set(keep)].sort((a, b) => a - b)
  if (kept.length === 0 || kept.some((index) => !Number.isInteger(index) || index < 0 || index >= count)) {
    return null
  }
  return JSON.stringify({ ...payload, kept })
}
