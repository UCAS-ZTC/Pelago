// The protected-file read reported on v0.1.38, as the host stores it.
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'

export const PROTECTED_PATH = 'C:\\Users\\owner\\.orca\\bots\\bot-2\\bot.json'

export function sensitiveReadProposal(
  overrides: Partial<PelagoGovernanceProposalRecord> = {}
): PelagoGovernanceProposalRecord {
  return {
    proposalId: 'P-read-1',
    actorBotId: 'bot-7',
    actorBotName: 'Ops Lead',
    authorizedByBotId: null,
    delegationId: 'D-1',
    action: 'exec.vault_proxy',
    targetId: `secret_read:${PROTECTED_PATH}`,
    summary: `Read sensitive credential file ${PROTECTED_PATH}`,
    reason:
      'Reading workspace credential/secret files exposes plaintext secrets to the model context and requires explicit Founder approval.',
    payloadJson: JSON.stringify({
      kind: 'exec_approval',
      action: 'exec.vault_proxy',
      toolName: 'read_file',
      sessionId: 'session-1',
      argsPreview: PROTECTED_PATH,
      irreversible: true,
      impactSummary: 'Reading workspace credential/secret files exposes plaintext secrets.',
      fingerprint: 'f',
      governancePolicy: 'balanced'
    }),
    status: 'pending',
    decisionNote: null,
    decidedAt: null,
    createdAt: 1_700_000_000_000,
    ...overrides
  }
}
