import { describe, expect, it } from 'vitest'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import { buildGovernanceProposalCard } from '../../im-bridge/im-bridge-prompt-cards'
import { buildExecutionApprovalRequest } from '../../pelago-direct/pelago-direct-tool-exec-proposal'
import { buildApprovalRequestPrompt } from './pelago-approval-request-prompt'

const command = 'python check.py'
const purpose = 'Check that the totals in your table are right'
const proposal = {
  proposalId: 'P-1',
  actorBotName: 'Ada',
  action: 'exec.shell',
  targetId: command,
  summary: `Run terminal command: ${command}`,
  reason: null,
  payloadJson: JSON.stringify({ kind: 'exec_approval', action: 'exec.shell', command, purpose })
} as unknown as PelagoGovernanceProposalRecord

describe('why a command is needed', () => {
  it('goes from the tool call into the request', () => {
    const { request } = buildExecutionApprovalRequest({
      call: { name: 'run_shell', argsJson: '{}' },
      parsedArgs: { command, purpose },
      ctx: { sessionId: 's1', secrets: [] },
      decision: {
        action: 'exec.shell',
        targetId: command,
        summary: '',
        impactSummary: '',
        irreversible: true,
        preview: command
      },
      governancePolicy: 'balanced',
      resolvedFile: null,
      preApprovalSnap: null,
      preGitCheck: null,
      precheckedVault: null,
      precheckedA2a: null,
      browserFields: {},
      matterScope: null
    } as unknown as Parameters<typeof buildExecutionApprovalRequest>[0])
    expect(request).toMatchObject({ command, purpose })
  })

  it('is read by the manager and in a chat app beside the command, as what the employee says', () => {
    const prompt = buildApprovalRequestPrompt(proposal, 'Weekly table')
    expect(prompt).toContain(command)
    expect(prompt).toContain(`(the employee says it is for: ${purpose})`)
    const card = JSON.stringify(buildGovernanceProposalCard({ proposal, secrets: [] }))
    expect(card).toContain(purpose)
    expect(card).toContain(command)
  })
})
