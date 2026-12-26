// Unit tests for W2-03 non-intrusive threadBrief clerk: economy tier + 0-token fallback, evidence-signature dedup, cross-thread clustering, and inline founder revise.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PelagoThreadBriefClerk } from './pelago-thread-brief-clerk'

const tempDirs: string[] = []
const clerks: PelagoThreadBriefClerk[] = []

function makeClerk(options: Parameters<typeof PelagoThreadBriefClerk.openInDir>[1] = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-thread-brief-'))
  tempDirs.push(dir)
  const clerk = PelagoThreadBriefClerk.openInDir(dir, options)
  clerks.push(clerk)
  return clerk
}

afterEach(() => {
  while (clerks.length > 0) {
    clerks.pop()!.dispose()
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('W2-03: PelagoThreadBriefClerk economy tier, 0-token fallback, anti-spam & inline revise', () => {
  it('dedups via evidenceSignature & minNewChars so unchanged or tiny turns cause zero LLM churn', async () => {
    const economyRunner = vi.fn(async () => ({
      text: JSON.stringify({
        topic: 'Pelago Billing Migration',
        goal: 'Migrate invoices to Stripe',
        objects: ['PelagoBilling', 'Stripe'],
        decisions: [
          {
            text: 'Confirmed Stripe webhook cutover',
            quote: 'We decided to switch PelagoBilling to Stripe webhooks.'
          },
          {
            text: 'Hallucinated decision',
            quote: 'This quote never existed in the conversation'
          }
        ],
        openItems: [
          {
            text: 'Follow up on tax compliance',
            quote: 'Need to follow up on EU VAT receipts next week.'
          }
        ]
      }),
      modelUsed: 'economy/deepseek-chat'
    }))

    const clerk = makeClerk({
      economyRunner,
      config: { minUserTurns: 2, minNewChars: 120 }
    })

    const baseMsgs = [
      { role: 'user' as const, text: 'We decided to switch PelagoBilling to Stripe webhooks.' },
      { role: 'assistant' as const, text: 'Understood, mapping the webhook handlers.' },
      { role: 'user' as const, text: 'Need to follow up on EU VAT receipts next week.' }
    ]

    const first = await clerk.updateBrief({ threadId: 't-1', messages: baseMsgs, now: 1_700_000_000_000 })
    expect(first.reused).toBe(false)
    expect(first.brief).not.toBeNull()
    expect(first.brief!.mode).toBe('llm')
    expect(first.brief!.modelUsed).toBe('economy/deepseek-chat')
    // Verbatim quote check dropped the hallucinated decision!
    expect(first.brief!.decisions).toHaveLength(1)
    expect(first.brief!.openItems).toHaveLength(1)
    expect(economyRunner).toHaveBeenCalledTimes(1)

    // Exact same evidence -> reused, zero LLM call.
    const same = await clerk.updateBrief({ threadId: 't-1', messages: baseMsgs, now: 1_700_000_010_000 })
    expect(same.reused).toBe(true)
    expect(economyRunner).toHaveBeenCalledTimes(1)

    // Tiny non-substantive growth (< minNewChars) -> reused, zero LLM call.
    const tinyGrowth = await clerk.updateBrief({
      threadId: 't-1',
      messages: [...baseMsgs, { role: 'user', text: 'ok thanks' }],
      now: 1_700_000_020_000
    })
    expect(tinyGrowth.reused).toBe(true)
    expect(economyRunner).toHaveBeenCalledTimes(1)

    // Substantive growth (>= minNewChars) -> updates brief.
    const bigGrowth = await clerk.updateBrief({
      threadId: 't-1',
      messages: [
        ...baseMsgs,
        {
          role: 'user',
          text: `Additional architecture specification for PelagoBilling reconciliation: ${'verify idempotency keys and retry ledger entries '.repeat(4)}`
        }
      ],
      now: 1_700_000_030_000
    })
    expect(bigGrowth.reused).toBe(false)
    expect(economyRunner).toHaveBeenCalledTimes(2)
  })

  it('degrades cleanly to 0-token deterministic fallback when offline or budget hard-locked', async () => {
    const economyRunner = vi.fn(async () => ({ text: '{}', modelUsed: 'economy/test' }))
    const clerk = makeClerk({
      economyRunner,
      checkBudgetHardLocked: () => 'Monthly economy budget cap reached',
      config: { minUserTurns: 1 }
    })

    const res = await clerk.updateBrief({
      threadId: 't-offline',
      messages: [
        {
          role: 'user',
          text: 'We decided to harden PelagoVault credentials.\nTODO: rotate staging keys before release.'
        }
      ]
    })
    expect(economyRunner).not.toHaveBeenCalled()
    expect(res.reused).toBe(false)
    expect(res.brief!.mode).toBe('deterministic')
    expect(res.brief!.modelUsed).toBeNull()
    expect(res.brief!.objects).toContain('PelagoVault')
    expect(res.brief!.decisions.length).toBeGreaterThanOrEqual(1)
    expect(res.brief!.openItems.length).toBeGreaterThanOrEqual(1)
  })

  it('clusters cross-thread topic proposals across distinct days, dedups dismissed signatures, and supports inline founder revise', async () => {
    const clerk = makeClerk({
      economyRunner: null,
      config: { minUserTurns: 1, clusterThreads: 3, clusterSpreadDays: 2 }
    })

    const day1 = Date.parse('2026-04-01T10:00:00Z')
    const day2 = Date.parse('2026-04-03T10:00:00Z')
    const day3 = Date.parse('2026-04-05T10:00:00Z')

    const r1 = await clerk.updateBrief({
      threadId: 't-a',
      messages: [{ role: 'user', text: 'Discussing NebulaRenderer token parity and layout rules.' }],
      now: day1
    })
    expect(r1.proposal).toBeNull()

    const r2 = await clerk.updateBrief({
      threadId: 't-b',
      messages: [{ role: 'user', text: 'Decided NebulaRenderer violet contrast ratios for chips.' }],
      now: day2
    })
    expect(r2.proposal).toBeNull()

    const r3 = await clerk.updateBrief({
      threadId: 't-c',
      messages: [{ role: 'user', text: 'Next step for NebulaRenderer: verify mobile responsiveness.' }],
      now: day3
    })
    expect(r3.proposal).not.toBeNull()
    expect(r3.proposal!.status).toBe('open')
    expect(r3.proposal!.threadIds).toEqual(['t-a', 't-b', 't-c'])

    // Inline one-sentence founder revise on the brief preserves evidenceSignature & records revision trail.
    const origSig = r3.brief!.evidenceSignature
    const revisedBrief = await clerk.reviseBrief(
      't-c',
      'Focus solely on desktop Nebula Aura Light & Violet tokens',
      day3 + 5_000
    )
    expect(revisedBrief!.goal).toBe('Focus solely on desktop Nebula Aura Light & Violet tokens')
    expect(revisedBrief!.evidenceSignature).toBe(origSig)
    expect(revisedBrief!.revisions).toHaveLength(1)

    // Inline one-sentence founder revise on the proposal amends focus, then dismisses cleanly.
    const revisedProp = await clerk.reviseProposal(
      r3.proposal!.proposalId,
      'Track desktop theme audit only',
      day3 + 10_000
    )
    expect(revisedProp!.focus).toBe('Track desktop theme audit only')
    expect(revisedProp!.status).toBe('open')
    expect(revisedProp!.revisions).toHaveLength(1)

    const dismissedProp = await clerk.reviseProposal(
      r3.proposal!.proposalId,
      '\u5ffd\u7565\u8fd9\u4e2a\u5efa\u8bae',
      day3 + 20_000
    )
    expect(dismissedProp!.status).toBe('dismissed')

    // Re-evaluating the same evidence signature MUST NOT spam a duplicate proposal!
    const repeat = await clerk.updateBrief({
      threadId: 't-c',
      manual: true,
      messages: [
        {
          role: 'user',
          text: 'Next step for NebulaRenderer: verify mobile responsiveness and extra notes.'
        }
      ],
      now: day3 + 30_000
    })
    expect(repeat.proposal).toBeNull()
    expect(clerk.listProposals({ status: 'open' })).toHaveLength(0)
  })
})
