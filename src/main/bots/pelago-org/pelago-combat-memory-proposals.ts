// Turns what one review of the work suggests into approval requests: one sheet per memory it would change.
import { parseBotMemoryFacts } from '../../../shared/bot-memory-lines'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import {
  droppedMemoryNotes,
  memoryNotesFields,
  memoryNotesOfProposal,
  type PelagoMemoryNote
} from '../../../shared/ztc-bots/pelago-memory-notes'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { sanitizeUntrustedSubrunText } from '../pelago-model-routing/pelago-model-subrun-io'
import {
  COMBAT_MEMORY_BIDI_RE,
  containsCombatMemorySecret,
  extractProposalMemoryText,
  isDuplicateMemoryFact,
  type CombatMemoryCandidate
} from './pelago-combat-memory-dedup'

const MAX_SUGGESTIONS_PER_RUN = 3
const REJECTED_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000

type ConsolidationInput = {
  runtime: OrcaRuntimeService
  now: number
  mode: 'manual' | 'nightly' | 'daytime_catchup'
  authorBot: Bot | null
  candidates: readonly CombatMemoryCandidate[]
  sharedMemoryText: string
  deptMemoryPreviews: ReadonlyMap<string, string>
  departments: readonly PelagoDepartmentRecord[]
  pendingProposals: readonly PelagoGovernanceProposalRecord[]
  rejectedProposals: readonly PelagoGovernanceProposalRecord[]
  /** Approved sheets: the notes taken out of them count as refused. */
  approvedProposals: readonly PelagoGovernanceProposalRecord[]
  secrets: readonly string[]
}

/** Texts a new note must not repeat, per department and for the company (`null`). */
function blockedTexts(input: ConsolidationInput): Map<string | null, string[]> {
  const blocked = new Map<string | null, string[]>([
    [null, parseBotMemoryFacts(input.sharedMemoryText).map((fact) => fact.text)]
  ])
  for (const [deptId, text] of input.deptMemoryPreviews.entries()) {
    blocked.set(
      deptId,
      text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => Boolean(line) && !/^#{1,6}\s/.test(line))
    )
  }
  const block = (proposal: PelagoGovernanceProposalRecord, texts: readonly string[]): void => {
    const place =
      proposal.action === 'shared_memory.edit'
        ? null
        : proposal.action === 'department.memory.set'
          ? proposal.targetId
          : undefined
    if (place !== undefined) {
      blocked.set(place, [...(blocked.get(place) ?? []), ...texts])
    }
  }
  const textsOf = (proposal: PelagoGovernanceProposalRecord): string[] => {
    const notes = memoryNotesOfProposal(proposal)
    const single = extractProposalMemoryText(proposal)
    return notes.length > 0 ? notes.map((note) => note.text) : single ? [single] : []
  }
  const isRecent = (proposal: PelagoGovernanceProposalRecord): boolean =>
    (proposal.decidedAt ?? proposal.createdAt) >= input.now - REJECTED_COOLDOWN_MS
  for (const proposal of input.pendingProposals) {
    block(proposal, textsOf(proposal))
  }
  for (const proposal of input.rejectedProposals.filter(isRecent)) {
    block(proposal, textsOf(proposal))
  }
  for (const proposal of input.approvedProposals.filter(isRecent)) {
    block(
      proposal,
      droppedMemoryNotes(proposal).map((note) => note.text)
    )
  }
  return blocked
}

/** A candidate as a note to show; null when it holds a secret or says nothing. */
function cleanNote(
  candidate: CombatMemoryCandidate,
  secrets: readonly string[]
): PelagoMemoryNote | null {
  if (
    [candidate.text, candidate.reason, candidate.evidenceSource ?? ''].some((text) =>
      containsCombatMemorySecret(text, secrets)
    )
  ) {
    return null
  }
  const clean = (text: string): string =>
    scrubDirectToolText(sanitizeUntrustedSubrunText(text), secrets)
      .replace(COMBAT_MEMORY_BIDI_RE, '')
      .replace(/\s+/g, ' ')
      .trim()
  const text = clean(candidate.text)
  return text.length < 8
    ? null
    : {
        text,
        reason: clean(candidate.reason).slice(0, 260) || null,
        sourceLabel: candidate.evidenceSource
          ? clean(candidate.evidenceSource).slice(0, 80)
          : 'Combat Memory'
      }
}

export async function persistDedupedCombatMemoryProposals(input: ConsolidationInput): Promise<{
  createdProposals: PelagoGovernanceProposalRecord[]
  /** Notes on all the sheets together. */
  noteCount: number
  deduplicatedCount: number
}> {
  const deptById = new Map(input.departments.map((dept) => [dept.deptId, dept]))
  const blocked = blockedTexts(input)
  const sheets = new Map<string | null, PelagoMemoryNote[]>()
  let noteCount = 0
  let deduplicatedCount = 0
  for (const candidate of input.candidates) {
    if (noteCount >= MAX_SUGGESTIONS_PER_RUN) {
      break
    }
    const note = cleanNote(candidate, input.secrets)
    const place = candidate.scope === 'department' ? (candidate.deptId ?? '') : null
    if (!note || (place !== null && !deptById.has(place))) {
      continue
    }
    const known = blocked.get(place) ?? []
    if (isDuplicateMemoryFact(note.text, known)) {
      deduplicatedCount += 1
      continue
    }
    blocked.set(place, [...known, note.text])
    sheets.set(place, [...(sheets.get(place) ?? []), note])
    noteCount += 1
  }

  const createdProposals: PelagoGovernanceProposalRecord[] = []
  for (const [place, notes] of sheets) {
    const dept = place === null ? null : deptById.get(place)!
    const first = notes[0]!.text.slice(0, 100)
    const more = notes.length > 1 ? ` (+${notes.length - 1})` : ''
    createdProposals.push(
      await input.runtime.pelagoOrg.createProposal(
        {
          actorBotId: input.authorBot?.id ?? '__pelago_memory__',
          actorBotName: input.authorBot?.name ?? 'Pelago Memory',
          action: dept ? 'department.memory.set' : 'shared_memory.edit',
          targetId: dept ? dept.deptId : '_shared/MEMORY.md',
          summary: dept
            ? `Suggest department memory for ${dept.name}: ${first}${more}`
            : `Suggest shared memory fact: ${first}${more}`,
          reason: notes.length === 1 ? notes[0]!.reason : null,
          payloadJson: JSON.stringify({
            ...(dept ? { deptId: dept.deptId, name: dept.name, op: 'append' } : { op: 'add' }),
            ...memoryNotesFields(notes)
          })
        },
        { silentImPush: input.mode !== 'manual' }
      )
    )
  }
  return { createdProposals, noteCount, deduplicatedCount }
}
