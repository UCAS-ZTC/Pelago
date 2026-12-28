// A memory sheet approved from a chat app is approved whole, so its card has to show every note.
import { expect, it } from 'vitest'
import type { PelagoGovernanceProposalRecord } from '../../shared/ztc-bots/pelago-governance-contract'
import { memoryNotesFields } from '../../shared/ztc-bots/pelago-memory-notes'
import { buildGovernanceProposalCard } from './im-bridge-prompt-cards'

it('lists all notes on the card, also long ones', () => {
  const texts = ['a', 'b', 'c'].map((letter) => `${letter.repeat(400)}-end`)
  const card = buildGovernanceProposalCard({
    proposal: {
      proposalId: 'P-notes-1',
      actorBotId: 'chief',
      actorBotName: 'Chief',
      authorizedByBotId: null,
      delegationId: null,
      action: 'department.memory.set',
      targetId: 'dept-1',
      summary: 'Suggest department memory for Web: a (+2)',
      reason: null,
      payloadJson: JSON.stringify({
        op: 'append',
        name: 'Web',
        ...memoryNotesFields(texts.map((text) => ({ text, sourceLabel: null, reason: null })))
      }),
      status: 'pending',
      decisionNote: null,
      createdAt: 1,
      decidedAt: null
    } satisfies PelagoGovernanceProposalRecord,
    secrets: [],
    actions: []
  })
  texts.forEach((text, index) => expect(card.markdown).toContain(`${index + 1}. ${text}`))
  expect(card.markdown).not.toContain('TRUNCATED')
})
