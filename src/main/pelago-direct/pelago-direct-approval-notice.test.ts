import { describe, expect, it, vi } from 'vitest'
import type { PelagoApprovalNotice } from '../../shared/agent-session/journal/pelago-approval-notice'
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
    secrets: [],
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
    expect(notices[1]).toEqual({
      text: 'Approved (exec.shell): Run terminal command: npm test.',
      approvalNotice: { proposalId: 'P-owner123', state: 'approved' }
    })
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
    expect(notices[1]).toEqual({
      text: 'Rejected by "测试主管" (exec.shell): Run terminal command: npm test.',
      approvalNotice: { proposalId: 'P-mgr456', state: 'rejected', deciderName: '测试主管' }
    })
  })

  it('does not append an approved/rejected outcome when waiting was interrupted', async () => {
    const { ctx, notices } = makeContext(async (input) => {
      input.onAsked?.(null, 'P-int789')
      return { approved: false, interrupted: true, proposalId: 'P-int789' }
    })

    const result = await evaluateExecutionGovernanceGate(call, args, ctx as never, false)
    expect(result.kind).toBe('interrupted')
    expect(notices).toHaveLength(1)
    expect(notices[0]?.approvalNotice).toEqual({ proposalId: 'P-int789', state: 'waiting' })
  })
})
