// Shared proposal and audit helpers for governed `bots.shared.memory.*` RPC methods.
import type { PelagoGovernanceDecision } from '../../../bots/pelago-org/pelago-governance-gate'
import type { OrcaRuntimeService } from '../../orca-runtime'

type PelagoGovernanceAuthorization = Exclude<PelagoGovernanceDecision, { verdict: 'deny' }>

export type SharedMemoryGovernanceAction = 'shared_memory.edit' | 'shared_memory.undo'

export function createSharedMemoryProposal(
  runtime: OrcaRuntimeService,
  gate: Extract<PelagoGovernanceAuthorization, { actorKind: 'bot' }>,
  action: SharedMemoryGovernanceAction,
  summary: string,
  reason: string | undefined,
  payload: Record<string, unknown>
) {
  return runtime.pelagoOrg.createProposal({
    actorBotId: gate.actorBot.id,
    actorBotName: gate.actorBot.name,
    authorizedByBotId: gate.authorizedByBotId,
    delegationId: gate.delegationId,
    action,
    targetId: '_shared/MEMORY.md',
    summary,
    reason: reason ?? null,
    payloadJson: JSON.stringify(payload)
  })
}

export async function auditBotSharedMemoryAction(
  runtime: OrcaRuntimeService,
  gate: PelagoGovernanceAuthorization,
  action: SharedMemoryGovernanceAction,
  summary: string,
  reason: string | undefined,
  beforeJson: string | null,
  afterJson: string | null
): Promise<void> {
  if (gate.actorKind !== 'bot') {
    return
  }
  await runtime.pelagoOrg.recordAudit({
    actorKind: 'bot',
    actorBotId: gate.actorBot.id,
    actorBotName: gate.actorBot.name,
    authorizedByBotId: gate.authorizedByBotId,
    delegationId: gate.delegationId,
    action,
    targetId: '_shared/MEMORY.md',
    summary,
    reason: reason ?? null,
    beforeJson,
    afterJson
  })
}
