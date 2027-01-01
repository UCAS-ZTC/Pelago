import { describe, expect, it } from 'vitest'
import {
  buildReportDeliverableChecksLedger,
  type PelagoDeliverableChecksLedger
} from './pelago-deliverable-checks-ledger'
import { formatDeliverableChecksPromptLines } from './pelago-deliverable-checks-prompt'

function makeLedger(checks: readonly string[]): PelagoDeliverableChecksLedger {
  const ledger = buildReportDeliverableChecksLedger({
    delegationId: 'D-check',
    actorBotId: 'sys',
    actorName: 'System Control',
    recordedAt: 1_700_000_010_000,
    fileFacts: [
      {
        path: '/shared/report.txt',
        name: 'report.txt',
        kind: 'other',
        readable: true,
        sizeBytes: 128,
        sha256: 'a'.repeat(64),
        mtimeMs: 1_700_000_000_000
      }
    ],
    checks
  })
  if (!ledger) {
    throw new Error('Expected non-null deliverable checks ledger')
  }
  return ledger
}

describe('formatDeliverableChecksPromptLines heading when subordinate gave checks', () => {
  it('uses "Still to be judged by you" with original criteria note when subordinate provided current checks', () => {
    const ledger = makeLedger([
      'Verified all 7 tools respond',
      'Confirmed permission boundary holds'
    ])
    const prompt = formatDeliverableChecksPromptLines({
      delegation: {
        delegationId: 'D-check-1',
        acceptanceCriteria:
          'Ensure React Bits can be added to company tools and system control can use it cleanly',
        resultJson: JSON.stringify({ deliverableChecks: ledger })
      }
    }).join('\n')

    expect(prompt).toContain('Still to be judged by you')
    expect(prompt).toMatch(/original acceptance criteria/i)
    expect(prompt).not.toContain('Not checked by anybody yet:')
    expect(prompt).toContain('System Control checked: Verified all 7 tools respond')
    expect(prompt).toContain('Ensure React Bits can be added to company tools')
  })

  it('keeps "Not checked by anybody yet:" when subordinate provided no check records', () => {
    const ledger = makeLedger([])
    const prompt = formatDeliverableChecksPromptLines({
      delegation: {
        delegationId: 'D-check-2',
        acceptanceCriteria: 'Tone warm and numbers accurate',
        resultJson: JSON.stringify({ deliverableChecks: ledger })
      }
    }).join('\n')

    expect(prompt).toContain('Not checked by anybody yet:')
    expect(prompt).not.toContain('Still to be judged by you')
  })

  it('keeps "Not checked by anybody yet:" when file changed after subordinate checked', () => {
    const ledger = makeLedger(['Verified old file version'])
    const prompt = formatDeliverableChecksPromptLines({
      delegation: {
        delegationId: 'D-check-3',
        acceptanceCriteria: 'Numbers match source',
        resultJson: JSON.stringify({ deliverableChecks: ledger })
      },
      liveHashes: new Map([
        [
          '/shared/report.txt',
          { ok: true, sha256: 'b'.repeat(64), sizeBytes: 120, mtimeMs: 1_700_000_000_000 }
        ]
      ])
    }).join('\n')

    expect(prompt).toContain('Not checked by anybody yet:')
    expect(prompt).not.toContain('Still to be judged by you')
    expect(prompt).toContain('Re-check changed file(s): report.txt')
  })
})
