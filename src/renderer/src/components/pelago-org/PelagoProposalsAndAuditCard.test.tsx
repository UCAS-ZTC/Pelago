// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'sonner'
import { RuntimeRpcCallError } from '@/runtime/rpc/calls/runtime-rpc-result'
import { computeScreenAskIdForProposal } from '../../../../shared/approvals/screen-ask-id'
import type { PelagoGovernanceAuditRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'

const rollbackMock = vi.fn()
const decideProposalMock = vi.fn()

vi.mock('sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() }
}))
vi.mock('./pelago-org-client', () => ({
  decidePelagoProposal: (...args: unknown[]) => decideProposalMock(...args),
  rollbackPelagoAudit: (...args: unknown[]) => rollbackMock(...args)
}))

import { canRollbackAuditEntry, PelagoProposalsAndAuditCard } from './PelagoProposalsAndAuditCard'

function makeAudit(
  overrides: Partial<PelagoGovernanceAuditRecord> = {}
): PelagoGovernanceAuditRecord {
  return {
    auditId: 'A-1',
    actorKind: 'bot',
    actorBotId: 'chief-1',
    actorBotName: 'Chief',
    authorizedByBotId: null,
    delegationId: null,
    action: 'bot.create',
    targetId: 'bot-new-1',
    summary: 'Created subordinate bot',
    reason: null,
    beforeJson: null,
    afterJson: JSON.stringify({ botId: 'bot-new-1', name: 'Worker' }),
    rolledBackAt: null,
    createdAt: 1_700_000_000_000,
    ...overrides
  }
}

beforeEach(() => {
  rollbackMock.mockReset()
  decideProposalMock.mockReset()
  vi.mocked(toast.error).mockReset()
  vi.mocked(toast.success).mockReset()
  rollbackMock.mockResolvedValue({ audit: makeAudit({ rolledBackAt: Date.now() }) })
})

afterEach(() => {
  cleanup()
})

describe('PelagoProposalsAndAuditCard bot.create rollback visibility', () => {
  it('enables rollback for bot.create audits even when beforeJson is null and disables after rollback', () => {
    expect(canRollbackAuditEntry(makeAudit({ beforeJson: null }))).toBe(true)
    expect(canRollbackAuditEntry(makeAudit({ beforeJson: null, rolledBackAt: 1234 }))).toBe(false)
    expect(canRollbackAuditEntry(makeAudit({ action: 'bot.configure', beforeJson: null }))).toBe(
      false
    )
    expect(
      canRollbackAuditEntry(
        makeAudit({ action: 'bot.configure', beforeJson: '{"agent":"claude"}' })
      )
    ).toBe(true)
  })

  it('renders and invokes the Rollback button for a bot.create audit entry with null beforeJson', async () => {
    const onChanged = vi.fn(async () => {})
    render(
      <PelagoProposalsAndAuditCard
        target={{ kind: 'local' }}
        proposals={[]}
        audits={[makeAudit({ beforeJson: null })]}
        onChanged={onChanged}
      />
    )
    const btn = screen.getByRole('button', { name: /Rollback/i })
    fireEvent.click(btn)
    expect(rollbackMock).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Undo this change/i }))
    expect(rollbackMock).toHaveBeenCalledWith('A-1', { kind: 'local' })
  })

  it('names the manager who approved a change, and nobody for one the owner approved', () => {
    const audit = { summary: '[Approved P-2] Update shared defaults', beforeJson: '{}' }
    const { container } = render(
      <PelagoProposalsAndAuditCard
        target={{ kind: 'local' }}
        proposals={[]}
        audits={[
          makeAudit({ ...audit, auditId: 'A-1', authorizedByBotId: 'lead' }),
          makeAudit({ ...audit, auditId: 'A-2', authorizedByBotId: null })
        ]}
        botNameById={new Map([['lead', 'Site Lead']])}
        sections="audit"
        onChanged={vi.fn(async () => {})}
      />
    )
    expect((container.textContent ?? '').split('Approved by Site Lead')).toHaveLength(2)
    expect(container.textContent).not.toContain('Approved by {{')
  })

  it('formats distinct localized proposal/audit summaries and wraps JSON snapshot diff blocks (G-05 & G-06)', () => {
    const { container } = render(
      <PelagoProposalsAndAuditCard
        target={{ kind: 'local' }}
        proposals={[
          {
            proposalId: 'P-1',
            actorBotId: 'chief-1',
            actorBotName: 'Chief',
            authorizedByBotId: null,
            delegationId: null,
            action: 'shared_soul.set',
            targetId: 'global',
            summary: 'Update shared global bot instructions (SOUL.md)',
            reason: null,
            payloadJson: JSON.stringify({ text: '# Tone Rules\nRespond concisely' }),
            status: 'pending',
            decisionNote: null,
            decidedAt: null,
            createdAt: 1_700_000_000_000
          },
          {
            proposalId: 'P-2',
            actorBotId: 'chief-1',
            actorBotName: 'Chief',
            authorizedByBotId: null,
            delegationId: null,
            action: 'shared_defaults.set',
            targetId: 'global',
            summary: 'Update shared global bot defaults',
            reason: null,
            payloadJson: JSON.stringify({ defaults: { chiefGroupTriage: true } }),
            status: 'pending',
            decisionNote: null,
            decidedAt: null,
            createdAt: 1_700_000_000_001
          }
        ]}
        audits={[
          makeAudit({
            auditId: 'A-2',
            action: 'shared_defaults.set',
            summary: '[Approved P-2] Update shared global bot defaults',
            beforeJson: JSON.stringify({ defaults: { chiefGroupTriage: false } }),
            afterJson: JSON.stringify({ defaults: { chiefGroupTriage: true } })
          }),
          makeAudit({
            auditId: 'A-3',
            action: 'department.memory.set',
            targetId: 'dept-86fb9eb2',
            summary: '[Approved P-3] Suggest department memory for Web: Ship on Mondays (+1)',
            beforeJson: null,
            afterJson: null
          })
        ]}
        onChanged={vi.fn(async () => {})}
      />
    )

    expect(
      screen.getByText('Approved · Update Department Memory · Web · Ship on Mondays (+1)')
    ).toBeTruthy()
    expect(screen.getByText('Update Shared SOUL · Tone Rules')).toBeTruthy()
    expect(screen.getByText('Update Shared Defaults · chiefGroupTriage')).toBeTruthy()
    expect(screen.getByText('Approved · Update Shared Defaults · chiefGroupTriage')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Snapshot/i }))
    const preBlocks = container.querySelectorAll('pre')
    expect(preBlocks.length).toBeGreaterThanOrEqual(2)
    for (const pre of preBlocks) {
      expect(pre.className).toContain('whitespace-pre-wrap')
      expect(pre.className).toContain('break-words')
    }
  })

  it('renders a compact 1-line strip when sections="proposals" and proposals is empty, and hides audit log (V22-04)', () => {
    const { container } = render(
      <PelagoProposalsAndAuditCard
        target={{ kind: 'local' }}
        proposals={[]}
        audits={[makeAudit()]}
        sections="proposals"
        onChanged={vi.fn(async () => {})}
      />
    )
    const strip = container.querySelector('[data-pelago-proposals-empty-strip]')
    expect(strip).not.toBeNull()
    expect(strip?.textContent).toContain('Nothing is waiting for your approval')
    expect(strip?.textContent).toContain('0')
    expect(screen.queryByText('What employees changed (you can undo it)')).toBeNull()
    expect(screen.queryByText('Waiting for your approval')).toBeNull()
  })

  it('renders full proposals card without audit log when sections="proposals" has items, and audit-only when sections="audit" (V22-04)', () => {
    const proposal = {
      proposalId: 'P-99',
      actorBotId: 'chief-1',
      actorBotName: 'Chief',
      authorizedByBotId: null,
      delegationId: null,
      action: 'shared_soul.set' as const,
      targetId: 'global',
      summary: 'Update shared global bot instructions (SOUL.md)',
      reason: null,
      payloadJson: JSON.stringify({ text: '# Rules' }),
      status: 'pending' as const,
      decisionNote: null,
      decidedAt: null,
      createdAt: 1_700_000_000_000
    }
    const { rerender } = render(
      <PelagoProposalsAndAuditCard
        target={{ kind: 'local' }}
        proposals={[proposal]}
        audits={[makeAudit()]}
        sections="proposals"
        onChanged={vi.fn(async () => {})}
      />
    )
    expect(screen.getByText('Waiting for your approval')).toBeTruthy()
    expect(screen.queryByText('What employees changed (you can undo it)')).toBeNull()

    rerender(
      <PelagoProposalsAndAuditCard
        target={{ kind: 'local' }}
        proposals={[proposal]}
        audits={[makeAudit()]}
        sections="audit"
        onChanged={vi.fn(async () => {})}
      />
    )
    expect(screen.getByText('What employees changed (you can undo it)')).toBeTruthy()
    expect(screen.queryByText('Waiting for your approval')).toBeNull()
  })

  it('forwards expectedScreenAskId on Approve and refreshes with staleConflictToast on 409 screen_ask_conflict (P1-17)', async () => {
    const proposal = {
      proposalId: 'P-409-1',
      actorBotId: 'chief-1',
      actorBotName: 'Chief',
      authorizedByBotId: null,
      delegationId: null,
      action: 'exec.shell' as const,
      targetId: 'bot-1',
      summary: 'Run deploy script',
      reason: null,
      payloadJson: JSON.stringify({ command: 'npm run deploy' }),
      status: 'pending' as const,
      decisionNote: null,
      decidedAt: null,
      createdAt: 1_700_000_000_000
    }
    const expectedHash = computeScreenAskIdForProposal(proposal)
    decideProposalMock.mockRejectedValueOnce(
      new RuntimeRpcCallError({
        id: 'rpc-409',
        ok: false,
        error: { code: 'screen_ask_conflict', message: 'Conflict', data: { statusCode: 409 } }
      })
    )
    const onChanged = vi.fn(async () => {})
    vi.useFakeTimers()
    try {
      render(
        <PelagoProposalsAndAuditCard
          target={{ kind: 'local' }}
          proposals={[proposal]}
          audits={[]}
          sections="proposals"
          onChanged={onChanged}
        />
      )
      await act(async () => {
        vi.advanceTimersByTime(1_050)
      })
    } finally {
      vi.useRealTimers()
    }
    fireEvent.click(screen.getByRole('button', { name: /^Approve$/i }))
    await waitFor(() => {
      expect(decideProposalMock).toHaveBeenCalledWith(
        {
          proposalId: 'P-409-1',
          decision: 'approved',
          expectedScreenAskId: expectedHash
        },
        { kind: 'local' }
      )
      expect(onChanged).toHaveBeenCalledTimes(1)
      expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/409 conflict/i))
    })
  })

  it('renders collapsible staged before/after diff preview and Approve & Activate CTA for subordinate staged writes', () => {
    const stagedProposal = {
      proposalId: 'P-staged-1',
      actorBotId: 'lead-1',
      actorBotName: 'EngLead',
      authorizedByBotId: null,
      delegationId: null,
      action: 'bot.private_skill.write' as const,
      targetId: 'fe-1',
      summary: 'Write Frontend skills/perf-audit/SKILL.md',
      reason: 'Add performance checklist',
      payloadJson: JSON.stringify({
        kind: 'subordinate_staged_write',
        artifactKind: 'private_skill',
        targetBotId: 'fe-1',
        targetBotName: 'Frontend',
        targetLabel: 'skills/perf-audit/SKILL.md',
        beforeContent: '',
        afterContent: '# Perf Audit\nAlways measure before optimizing.',
        baseSha256: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        afterSha256: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
        diffSummary: 'skills/perf-audit/SKILL.md: create (+2 lines)'
      }),
      status: 'pending' as const,
      decisionNote: null,
      decidedAt: null,
      createdAt: 1_700_000_000_000
    }
    render(
      <PelagoProposalsAndAuditCard
        target={{ kind: 'local' }}
        proposals={[stagedProposal]}
        audits={[]}
        sections="proposals"
        onChanged={vi.fn(async () => {})}
      />
    )
    expect(screen.getByRole('button', { name: /Approve & Activate/i })).toBeTruthy()
    const toggle = screen.getByRole('button', { name: /Compare Changes/i })
    fireEvent.click(toggle)
    expect(screen.getByText(/Before \(Current Live\)/i)).toBeTruthy()
    expect(screen.getByText(/After \(Activates Upon Approval\)/i)).toBeTruthy()
    expect(screen.getByText(/Always measure before optimizing/i)).toBeTruthy()
  })

  it('renders staged before/after diff preview and Approve & Activate CTA for shared_soul.set and shared_defaults.set proposals', () => {
    const sharedSoulProposal = {
      proposalId: 'P-shared-soul-1',
      actorBotId: 'chief-1',
      actorBotName: 'Chief',
      authorizedByBotId: null,
      delegationId: null,
      action: 'shared_soul.set' as const,
      targetId: '_shared/SOUL.md',
      summary: 'Update shared global bot instructions (_shared/SOUL.md: +1 / -1 lines)',
      reason: 'Align team writing tone',
      payloadJson: JSON.stringify({
        kind: 'subordinate_staged_write',
        artifactKind: 'soul',
        targetLabel: '_shared/SOUL.md',
        beforeContent: '# Global Soul\nOld tone.\n',
        afterContent: '# Global Soul\nConcise direct tone.\n',
        baseSha256: '1111111111111111111111111111111111111111111111111111111111111111',
        afterSha256: '2222222222222222222222222222222222222222222222222222222222222222',
        diffSummary: '_shared/SOUL.md: +1 / -1 lines',
        text: '# Global Soul\nConcise direct tone.\n'
      }),
      status: 'pending' as const,
      decisionNote: null,
      decidedAt: null,
      createdAt: 1_700_000_000_000
    }
    const sharedDefaultsProposal = {
      proposalId: 'P-shared-defaults-1',
      actorBotId: 'chief-1',
      actorBotName: 'Chief',
      authorizedByBotId: null,
      delegationId: null,
      action: 'shared_defaults.set' as const,
      targetId: '_shared/defaults.json',
      summary: 'Update shared global bot defaults (_shared/defaults.json: +1 / -1 lines)',
      reason: 'Enable chief triage',
      payloadJson: JSON.stringify({
        kind: 'subordinate_staged_write',
        artifactKind: 'description',
        targetLabel: '_shared/defaults.json',
        beforeContent: '{\n  "chiefGroupTriage": false\n}\n',
        afterContent: '{\n  "chiefGroupTriage": true\n}\n',
        baseSha256: '3333333333333333333333333333333333333333333333333333333333333333',
        afterSha256: '4444444444444444444444444444444444444444444444444444444444444444',
        diffSummary: '_shared/defaults.json: +1 / -1 lines',
        defaults: { chiefGroupTriage: true }
      }),
      status: 'pending' as const,
      decisionNote: null,
      decidedAt: null,
      createdAt: 1_700_000_000_001
    }
    render(
      <PelagoProposalsAndAuditCard
        target={{ kind: 'local' }}
        proposals={[sharedSoulProposal, sharedDefaultsProposal]}
        audits={[]}
        sections="proposals"
        onChanged={vi.fn(async () => {})}
      />
    )
    expect(screen.getAllByRole('button', { name: /Approve & Activate/i })).toHaveLength(2)
    const toggles = screen.getAllByRole('button', { name: /Compare Changes/i })
    expect(toggles).toHaveLength(2)
    fireEvent.click(toggles[0]!)
    fireEvent.click(toggles[1]!)
    expect(screen.getByText('_shared/SOUL.md')).toBeTruthy()
    expect(screen.getByText('_shared/defaults.json')).toBeTruthy()
    expect(screen.getByText(/Concise direct tone/i)).toBeTruthy()
    expect(screen.getByText(/"chiefGroupTriage": true/i)).toBeTruthy()
  })

  it('shows who undid a rolled-back file change and labels employee undo entries cleanly', () => {
    render(
      <PelagoProposalsAndAuditCard
        target={{ kind: 'local' }}
        proposals={[]}
        audits={[
          makeAudit({
            auditId: 'A-undo-1',
            actorKind: 'bot',
            actorBotId: 'bot-nora',
            actorBotName: 'Nora',
            action: 'exec.file_write',
            targetId: 'budget.xlsx',
            summary: 'Restored budget.xlsx to 14:05 version',
            reason: 'Undone by Nora (2 changes)',
            beforeJson: JSON.stringify({ kind: 'exec_file_before', existed: true }),
            afterJson: JSON.stringify({
              kind: 'exec_file_after',
              displayPath: 'budget.xlsx',
              isUndo: true,
              undoOfAuditIds: ['A-orig-1']
            }),
            rolledBackAt: null
          }),
          makeAudit({
            auditId: 'A-orig-1',
            actorKind: 'bot',
            actorBotId: 'bot-nora',
            actorBotName: 'Nora',
            action: 'exec.file_write',
            targetId: 'budget.xlsx',
            summary: 'Edited budget.xlsx',
            beforeJson: JSON.stringify({ kind: 'exec_file_before', existed: true }),
            afterJson: JSON.stringify({ kind: 'exec_file_after', displayPath: 'budget.xlsx' }),
            rolledBackAt: 1_700_000_010_000
          }),
          makeAudit({
            auditId: 'A-owner-rb',
            actorKind: 'owner',
            actorBotId: null,
            actorBotName: null,
            action: 'exec.file_write',
            targetId: 'notes.md',
            summary: 'Rolled back notes.md',
            afterJson: JSON.stringify({ rollbackOfAuditId: 'A-orig-2' }),
            rolledBackAt: null
          }),
          makeAudit({
            auditId: 'A-orig-2',
            actorKind: 'bot',
            actorBotId: 'bot-nora',
            actorBotName: 'Nora',
            action: 'exec.file_write',
            targetId: 'notes.md',
            summary: 'Edited notes.md',
            rolledBackAt: 1_700_000_020_000
          })
        ]}
        sections="audit"
        onChanged={vi.fn(async () => {})}
      />
    )
    expect(screen.getByText('Restore earlier file')).toBeTruthy()
    expect(screen.getByText('Undone by Nora')).toBeTruthy()
    expect(screen.getByText('Undone by Nora (2 change(s)).')).toBeTruthy()
    expect(screen.getByText('Undone by owner')).toBeTruthy()
  })
})
