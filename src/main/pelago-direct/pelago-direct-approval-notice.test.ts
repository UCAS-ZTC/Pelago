import { describe, expect, it, vi } from 'vitest'
import {
  PELAGO_APPROVAL_NOTICE_PURPOSE_MAX_CHARS,
  type PelagoApprovalNotice
} from '../../shared/agent-session/journal/pelago-approval-notice'
import { createDirectTurnNoticeEmitter } from './pelago-direct-local-commands'
import { evaluateExecutionGovernanceGate } from './pelago-direct-tool-exec-gate'

function makeContext(
  requestApproval: (input: {
    onAsked?: (managerName: string | null, proposalId?: string) => void
  }) => Promise<{ approved: boolean; interrupted?: boolean; proposalId?: string; managerName?: string | null }>
) {
  const notices: { text: string; approvalNotice?: PelagoApprovalNotice }[] = []
  const ctx = {
    sessionId: 'sess-approval-notice',
    agent: 'pelago-direct' as const,
    turnScope: { kind: 'turn' as const, turnItemId: 'turn-1' },
    launchDirectory: process.cwd(),
    permissionMode: 'accept-edits' as const,
    interactionMode: 'default' as const,
    readOnlyMode: null,
    alwaysAllowed: new Set<string>(),
    secrets: [] as string[],
    isBotHomeSession: true,
    botId: 'bot-writer',
    initialBotId: 'bot-writer',
    actsForOwner: true,
    pelagoDirectCollab: {
      readGovernancePolicy: async () => 'approval' as const,
      executionGovernance: {
        requestApproval,
        capturePreFileSnapshot: async () => null,
        recordFileAudit: async () => undefined,
        capturePreGitCommit: async () => null,
        recordGitCommitAudit: async () => false,
        recordIrreversibleAudit: async () => undefined
      }
    },
    sink: { appendItem: vi.fn(), publish: vi.fn() },
    signal: new AbortController().signal,
    emitApprovalWaitNotice: (text: string, approvalNotice?: PelagoApprovalNotice) => {
      notices.push({ text, approvalNotice })
    }
  }
  return { ctx, notices }
}

describe('evaluateExecutionGovernanceGate append-only approval notices', () => {
  const call = { callId: 'c1', name: 'run_shell', argsJson: JSON.stringify({ command: 'npm test' }) }
  const args = { command: 'npm test' }

  it('appends an approved outcome notice carrying the same proposalId after owner approval', async () => {
    const { ctx, notices } = makeContext(async (input) => {
      input.onAsked?.(null, 'P-owner123')
      return { approved: true, proposalId: 'P-owner123', managerName: null }
    })

    const result = await evaluateExecutionGovernanceGate(call, args, ctx as never, false)
    expect(result).toMatchObject({ kind: 'approved', approvedProposalId: 'P-owner123' })
    expect(notices).toHaveLength(2)
    expect(notices[0]).toMatchObject({
      text: expect.stringContaining('Waiting for Founder approval (exec.shell):'),
      approvalNotice: { proposalId: 'P-owner123', state: 'waiting' }
    })
    expect(notices[1]).toMatchObject({
      text: 'Approved (exec.shell): Run terminal command: npm test.',
      approvalNotice: { proposalId: 'P-owner123', state: 'approved' }
    })
    expect(notices[1]?.approvalNotice?.boundaryDetail).toBeDefined()
  })

  it('records the approving manager name and appends a rejected outcome on manager rejection', async () => {
    const { ctx, notices } = makeContext(async (input) => {
      input.onAsked?.('测试主管', 'P-mgr456')
      return { approved: false, proposalId: 'P-mgr456', managerName: '测试主管', note: 'Not now' }
    })

    const result = await evaluateExecutionGovernanceGate(call, args, ctx as never, false)
    expect(result.kind).toBe('deny')
    expect(notices).toHaveLength(2)
    expect(notices[0]).toMatchObject({
      text: expect.stringContaining('Waiting for manager "测试主管" to approve (exec.shell):'),
      approvalNotice: { proposalId: 'P-mgr456', state: 'waiting' }
    })
    expect(notices[1]).toMatchObject({
      text: 'Rejected by "测试主管" (exec.shell): Run terminal command: npm test.',
      approvalNotice: { proposalId: 'P-mgr456', state: 'rejected', deciderName: '测试主管' }
    })
    expect(notices[1]?.approvalNotice?.boundaryDetail).toBeDefined()
  })

  it('does not append an approved/rejected outcome when waiting was interrupted', async () => {
    const { ctx, notices } = makeContext(async (input) => {
      input.onAsked?.(null, 'P-int789')
      return { approved: false, interrupted: true, proposalId: 'P-int789' }
    })

    const result = await evaluateExecutionGovernanceGate(call, args, ctx as never, false)
    expect(result.kind).toBe('interrupted')
    expect(notices).toHaveLength(1)
    expect(notices[0]?.approvalNotice).toMatchObject({ proposalId: 'P-int789', state: 'waiting' })
    expect(notices[0]?.approvalNotice?.boundaryDetail).toBeDefined()
  })

  it('carries scrubbed, length-bounded purpose onto both waiting and decided approvalNotice records', async () => {
    const syntheticVaultSecret = ['pelago', 'vault', 'secret', '9988776655'].join('_')
    const syntheticKey = ['sk', 'live', 'approvalpurpose1234567890'].join('-')
    const rawPurpose = `  Check table totals\nwith ${syntheticVaultSecret} and ${syntheticKey} ${'x'.repeat(260)} `
    const { ctx, notices } = makeContext(async (input) => {
      input.onAsked?.(null, 'P-purp1')
      return { approved: true, proposalId: 'P-purp1', managerName: null }
    })
    ctx.secrets = [syntheticVaultSecret]
    const purposeCall = {
      callId: 'c2',
      name: 'run_shell',
      argsJson: JSON.stringify({ command: 'python check.py', purpose: rawPurpose })
    }

    const result = await evaluateExecutionGovernanceGate(
      purposeCall,
      { command: 'python check.py', purpose: rawPurpose },
      ctx as never,
      false
    )
    expect(result.kind).toBe('approved')
    expect(notices).toHaveLength(2)
    for (const notice of notices) {
      const purpose = notice.approvalNotice?.purpose ?? ''
      expect(purpose.length).toBeGreaterThan(0)
      expect(purpose.length).toBeLessThanOrEqual(PELAGO_APPROVAL_NOTICE_PURPOSE_MAX_CHARS)
      expect(purpose).toContain('Check table totals with')
      expect(purpose).not.toContain('\n')
      expect(purpose).not.toContain(syntheticVaultSecret)
      expect(purpose).not.toContain(syntheticKey)
    }

    // Emitter also scrubs and bounds approvalNotice.purpose before writing to the journal.
    const appended: unknown[] = []
    const emit = createDirectTurnNoticeEmitter({
      sessionId: 'sess-emit',
      turnScope: { kind: 'turn', turnItemId: 'turn-1' },
      sink: {
        appendItem: (_id: unknown, body: unknown) => {
          appended.push(body)
        },
        publish: vi.fn()
      } as never,
      isEnded: () => false,
      getSecrets: () => [syntheticVaultSecret]
    })
    emit('Waiting for Founder approval (exec.shell): Run terminal command: python check.py.', 'turn-notice', {
      proposalId: 'P-purp2',
      state: 'waiting',
      purpose: `Check ${syntheticVaultSecret} ${'a'.repeat(300)}`
    })
    const body = appended[0] as { approvalNotice?: PelagoApprovalNotice }
    expect(body.approvalNotice?.purpose).toBeDefined()
    expect(body.approvalNotice?.purpose?.length).toBeLessThanOrEqual(
      PELAGO_APPROVAL_NOTICE_PURPOSE_MAX_CHARS
    )
    expect(body.approvalNotice?.purpose).not.toContain(syntheticVaultSecret)
  })
})
