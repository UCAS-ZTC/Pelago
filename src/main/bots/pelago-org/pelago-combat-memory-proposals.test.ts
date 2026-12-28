// One review of the work makes one approval sheet per memory, not one request per note.
import { describe, expect, it } from 'vitest'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import {
  memoryNotesFields,
  memoryNotesOfProposal,
  withKeptMemoryNotes
} from '../../../shared/ztc-bots/pelago-memory-notes'
import { buildConsolidationPrompts, type CombatMemoryCandidate } from './pelago-combat-memory-dedup'
import {
  notesNotToRepeat,
  persistDedupedCombatMemoryProposals,
  REFUSED_NOTE_COOLDOWN_MS
} from './pelago-combat-memory-proposals'
import { PelagoOrgStore } from './pelago-org-store'

const DAY_MS = 24 * 60 * 60 * 1000
const NOW = 100 * DAY_MS
// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the id and name are read.
const departments = [{ deptId: 'web', name: 'Web' }] as unknown as PelagoDepartmentRecord[]

const candidate = (text: string, deptId: string | null = 'web'): CombatMemoryCandidate =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: as the review returns it.
  ({
    scope: deptId ? 'department' : 'company',
    ...(deptId ? { deptId } : {}),
    text,
    reason: 'came up twice'
  }) as CombatMemoryCandidate

async function review(
  candidates: CombatMemoryCandidate[],
  earlierProposals: PelagoGovernanceProposalRecord[] = []
) {
  const created: Record<string, unknown>[] = []
  const result = await persistDedupedCombatMemoryProposals({
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only this member is used.
    runtime: {
      pelagoOrg: {
        createProposal: async (input: Record<string, unknown>) => {
          created.push(input)
          return input
        }
      }
    } as never,
    now: NOW,
    mode: 'manual',
    authorBot: null,
    candidates,
    sharedMemoryText: '',
    deptMemoryPreviews: new Map(),
    departments,
    earlierProposals,
    secrets: []
  })
  return { ...result, created: created as unknown as PelagoGovernanceProposalRecord[] }
}

describe('suggestions from one review', () => {
  it('puts the notes for one department on one sheet', async () => {
    const { created, noteCount } = await review([
      candidate('Publish pages on Monday morning'),
      candidate('Logo files live in the brand folder'),
      candidate('Photos need a signed release form')
    ])
    expect(noteCount).toBe(3)
    expect(created).toHaveLength(1)
    expect(created[0]).toMatchObject({ action: 'department.memory.set', targetId: 'web' })
    expect(memoryNotesOfProposal(created[0]!).map((note) => note.text)).toEqual([
      'Publish pages on Monday morning',
      'Logo files live in the brand folder',
      'Photos need a signed release form'
    ])
  })

  it('keeps company notes apart, because the owner answers those', async () => {
    const { created } = await review([
      candidate('Publish pages on Monday morning'),
      candidate('Invoices go to the accountant', null)
    ])
    expect(created.map((entry) => entry.action)).toEqual(['department.memory.set', 'shared_memory.edit'])
  })

  it('does not suggest a note again within 30 days after it was taken off a sheet', async () => {
    const note = (text: string) => ({ text, sourceLabel: null, reason: null })
    const payloadJson = withKeptMemoryNotes(
      JSON.stringify(
        memoryNotesFields([
          note('Publish pages on Monday morning'),
          note('Logo files live in the brand folder')
        ])
      ),
      [0]
    )
    const sheet = (decidedAt: number) =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the fields the review reads.
      ({
        action: 'department.memory.set',
        targetId: 'web',
        payloadJson,
        status: 'approved',
        createdAt: decidedAt,
        decidedAt
      }) as PelagoGovernanceProposalRecord
    const again = [candidate('Logo files live in the brand folder')]
    expect((await review(again, [sheet(NOW - DAY_MS)])).created).toHaveLength(0)
    expect((await review(again, [sheet(NOW - 31 * DAY_MS)])).created).toHaveLength(1)
  })

  it('still knows a refused note after many other requests, and forgets it after 30 days', async () => {
    const store = PelagoOrgStore.open(':memory:')
    try {
      const answered = (action: 'exec.shell' | 'department.memory.set', payload: object, at: number) => {
        const { proposalId } = store.createProposal(
          {
            actorBotId: 'writer',
            actorBotName: 'Writer',
            action,
            targetId: 'web',
            summary: 'Asked',
            payloadJson: JSON.stringify(payload)
          },
          at
        )
        store.decideProposal(proposalId, action === 'exec.shell' ? 'approved' : 'rejected', null, at)
      }
      const text = 'Logo files live in the brand folder'
      answered(
        'department.memory.set',
        memoryNotesFields([{ text, sourceLabel: null, reason: null }]),
        NOW - 20 * DAY_MS
      )
      for (let index = 0; index < 250; index += 1) {
        answered('exec.shell', { command: `npm run ${index}` }, NOW - 10 * DAY_MS + index)
      }
      const earlier = (now: number) => store.listMemoryProposals(now - REFUSED_NOTE_COOLDOWN_MS)
      expect(earlier(NOW)).toHaveLength(1)
      expect((await review([candidate(text)], earlier(NOW))).created).toHaveLength(0)
      // Reworded it would pass that check, so the model is told what was turned down.
      const asked = notesNotToRepeat(earlier(NOW), NOW)
      expect(asked).toEqual([{ place: 'web', texts: [text] }])
      const { userPrompt } = buildConsolidationPrompts({
        corpus: {
          snippets: [],
          departments: [],
          secrets: [],
          counts: { imOwner: 0, desktopOwner: 0, delegations: 0, pipelines: 0, warRooms: 0 }
        },
        existingSharedMemory: '',
        deptMemoryPreviews: new Map(),
        askedNotes: asked.flatMap(({ texts }) => texts),
        locale: 'en'
      })
      expect(userPrompt).toContain(`- ${text}`)
      expect(earlier(NOW + 11 * DAY_MS)).toHaveLength(0)
    } finally {
      store.dispose()
    }
  })
})
