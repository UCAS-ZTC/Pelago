// UI rendering tests for P2-3 execution-layer approval cards, irreversibility warnings, and real audit rollback states.
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  canRollbackAuditEntry,
  PelagoGovernanceAuditCard
} from './PelagoGovernanceAuditCard'
import { PelagoProposalsAndAuditCard } from './PelagoProposalsAndAuditCard'
import { PelagoNeedsYouRow } from '../ztc-dashboard/PelagoNeedsYouRow'
import type {
  PelagoGovernanceAuditRecord,
  PelagoGovernanceProposalRecord
} from '../../../../shared/ztc-bots/pelago-governance-contract'

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string, params?: Record<string, unknown>) => {
    if (!params) {
      return fallback
    }
    return Object.entries(params).reduce(
      (acc, [k, v]) => acc.replaceAll(`{{${k}}}`, String(v)),
      fallback
    )
  },
  useIntlLocale: () => 'en-US'
}))

describe('P2-3 execution governance & rollback UI', () => {
  it('shows irreversibility warning callout and command preview on irreversible exec.shell proposals and Home Inbox rows', () => {
    const shellProposal: PelagoGovernanceProposalRecord = {
      proposalId: 'P-shell01',
      actorBotId: 'bot-1',
      actorBotName: 'Dev Bot',
      authorizedByBotId: null,
      delegationId: null,
      action: 'exec.shell',
      targetId: 'npm run deploy',
      summary: 'Run terminal command: npm run deploy',
      reason: 'Terminal commands cannot be auto-rolled back.',
      payloadJson: JSON.stringify({
        kind: 'exec_approval',
        action: 'exec.shell',
        command: 'npm run deploy --env=prod',
        irreversible: true
      }),
      status: 'pending',
      decisionNote: null,
      createdAt: 1_700_000_000_000,
      decidedAt: null
    }
    const fileProposal: PelagoGovernanceProposalRecord = {
      proposalId: 'P-file01',
      actorBotId: 'bot-1',
      actorBotName: 'Dev Bot',
      authorizedByBotId: null,
      delegationId: null,
      action: 'exec.file_write',
      targetId: 'deliverables/plan.md',
      summary: 'Write file deliverables/plan.md',
      reason: 'Snapshot captured before write.',
      payloadJson: JSON.stringify({
        kind: 'exec_approval',
        action: 'exec.file_write',
        displayPath: 'deliverables/plan.md',
        irreversible: false
      }),
      status: 'pending',
      decisionNote: null,
      createdAt: 1_700_000_000_001,
      decidedAt: null
    }

    const html = renderToStaticMarkup(
      <PelagoProposalsAndAuditCard
        target={{ kind: 'local' }}
        proposals={[shellProposal, fileProposal]}
        audits={[]}
        sections="proposals"
        onChanged={async () => undefined}
      />
    )
    expect(html).toContain('npm run deploy --env=prod')
    expect(html).toContain('cannot be automatically rolled back')
    expect(html).toContain('data-pelago-irreversible-badge')
    expect(html).toContain('deliverables/plan.md')

    const inboxHtml = renderToStaticMarkup(
      <ul>
        <PelagoNeedsYouRow
          canApproveMatter
          item={{
            id: 'approval:P-shell01',
            kind: 'approval',
            priority: 0,
            createdAt: shellProposal.createdAt,
            title: 'Run Terminal Command',
            subtitle: 'Dev Bot',
            proposal: shellProposal
          }}
          selected={false}
          busy={false}
          onFocusRow={() => undefined}
          onActivate={() => undefined}
          onDecideProposal={() => undefined}
          onAcceptDelegation={() => undefined}
          onSendBackDelegation={async () => true}
        />
      </ul>
    )
    expect(inboxHtml).toContain('data-pelago-irreversible-badge')
    expect(inboxHtml).toContain('Cannot be undone automatically')
  })

  it('enables rollback button for file/git snapshots and renders explicit Irreversible badge for shell/MCP audits', () => {
    const fileAudit: PelagoGovernanceAuditRecord = {
      auditId: 'A-file01',
      actorKind: 'bot',
      actorBotId: 'bot-1',
      actorBotName: 'Dev Bot',
      authorizedByBotId: null,
      delegationId: null,
      action: 'exec.file_write',
      targetId: 'deliverables/plan.md',
      summary: 'Updated deliverables/plan.md',
      reason: null,
      beforeJson: JSON.stringify({
        kind: 'exec_file_before',
        existed: true,
        path: '/tmp/plan.md',
        displayPath: 'deliverables/plan.md',
        zoneKind: 'shared_deliverable',
        sha256: 'abc',
        byteLength: 10,
        inlineText: 'old text'
      }),
      afterJson: JSON.stringify({
        kind: 'exec_file_after',
        op: 'overwrite',
        existed: true,
        displayPath: 'deliverables/plan.md'
      }),
      rolledBackAt: null,
      createdAt: 1_700_000_000_000
    }
    const shellAudit: PelagoGovernanceAuditRecord = {
      auditId: 'A-shell01',
      actorKind: 'bot',
      actorBotId: 'bot-1',
      actorBotName: 'Dev Bot',
      authorizedByBotId: null,
      delegationId: null,
      action: 'exec.shell',
      targetId: 'curl https://example.com',
      summary: 'Ran terminal command: curl https://example.com',
      reason: 'Irreversible external execution action',
      beforeJson: null,
      afterJson: JSON.stringify({ irreversible: true, command: 'curl https://example.com' }),
      rolledBackAt: null,
      createdAt: 1_700_000_000_001
    }

    expect(canRollbackAuditEntry(fileAudit)).toBe(true)
    expect(canRollbackAuditEntry(shellAudit)).toBe(false)

    const html = renderToStaticMarkup(
      <PelagoGovernanceAuditCard
        target={{ kind: 'local' }}
        audits={[fileAudit, shellAudit]}
        onChanged={async () => undefined}
      />
    )
    expect(html).toContain('Rollback')
    expect(html).toContain('data-pelago-audit-irreversible')
    expect(html).toContain('Cannot be undone automatically')
  })
})
