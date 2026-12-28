// Shared proposal and audit helpers for governed `bots.shared.memory.*` RPC methods.
import { parseBotMemoryFacts } from '../../../../shared/bot-memory-lines'
import type { PelagoGovernanceDecision } from '../../../bots/pelago-org/pelago-governance-gate'
import { serializeScrubbedAuditSnapshot } from '../../../bots/pelago-org/pelago-shared-hub-governance'
import { collectAllPelagoCredentialVaultSecrets } from '../../../bots/pelago-vault/pelago-credential-vault-store'
import { scrubDirectToolText } from '../../../pelago-direct/pelago-direct-output-sanitizer'
import { MAX_ZTC_SHARED_MEMORY_BYTES } from '../../../bots/ztc-shared/ztc-shared-safe-fs'
import type { OrcaRuntimeService } from '../../orca-runtime'

type PelagoGovernanceAuthorization = Exclude<PelagoGovernanceDecision, { verdict: 'deny' }>

export type SharedMemoryGovernanceAction = 'shared_memory.edit' | 'shared_memory.undo'

export function boundedBeforeSharedMemoryJson(
  memory: string | undefined,
  extra?: Record<string, unknown>
): string | null {
  if (memory === undefined || memory.length > MAX_ZTC_SHARED_MEMORY_BYTES) {
    return null
  }
  return JSON.stringify(extra ? { memory, ...extra } : { memory })
}

export async function validateSharedMemoryEvidence(
  runtime: OrcaRuntimeService,
  gate: PelagoGovernanceAuthorization,
  evidence: { artifactId: string; spanIds?: string[] }
): Promise<void> {
  const artifact = await runtime.pelagoArtifacts.get(evidence.artifactId, false)
  if (!artifact) {
    throw new Error(`Verified artifact not found or expired: ${evidence.artifactId}`)
  }
  if (gate.actorKind === 'bot' && artifact.producerBotId !== gate.actorBot.id) {
    throw new Error('Bots can only attach artifacts they produced as shared memory provenance.')
  }
  if (evidence.spanIds && evidence.spanIds.length > 0) {
    const validIds = new Set(artifact.spans.map((s) => s.spanId))
    if (evidence.spanIds.some((id) => !validIds.has(id))) {
      throw new Error('Shared memory evidence references an unknown spanId for this artifact.')
    }
  }
}

export async function linkSharedMemoryEvidence(
  runtime: OrcaRuntimeService,
  writtenLine: string,
  fallbackText: string,
  evidence: { artifactId: string; spanIds?: string[] }
): Promise<{ scopeKey: 'shared'; factText: string; artifactId: string }> {
  const canonicalFact =
    parseBotMemoryFacts(writtenLine)[0]?.text ??
    parseBotMemoryFacts(`- ${writtenLine.trim().replace(/^[-*]\s+/, '')}`)[0]?.text ??
    fallbackText
  await runtime.pelagoArtifacts.linkMemoryProvenance({
    scopeKey: 'shared',
    factText: canonicalFact,
    artifactId: evidence.artifactId,
    spanIds: evidence.spanIds
  })
  return { scopeKey: 'shared', factText: canonicalFact, artifactId: evidence.artifactId }
}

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
  const vaultSecrets =
    typeof collectAllPelagoCredentialVaultSecrets === 'function'
      ? await collectAllPelagoCredentialVaultSecrets().catch(() => [])
      : []
  const safeSummary = scrubDirectToolText(summary, vaultSecrets)
  const safeBefore = beforeJson
    ? await serializeScrubbedAuditSnapshot(JSON.parse(beforeJson), vaultSecrets).catch(() =>
        scrubDirectToolText(beforeJson, vaultSecrets)
      )
    : null
  const safeAfter = afterJson
    ? await serializeScrubbedAuditSnapshot(JSON.parse(afterJson), vaultSecrets).catch(() =>
        scrubDirectToolText(afterJson, vaultSecrets)
      )
    : null
  await runtime.pelagoOrg.recordAudit({
    actorKind: 'bot',
    actorBotId: gate.actorBot.id,
    actorBotName: gate.actorBot.name,
    authorizedByBotId: gate.authorizedByBotId,
    delegationId: gate.delegationId,
    action,
    targetId: '_shared/MEMORY.md',
    summary: safeSummary,
    reason: reason ? scrubDirectToolText(reason, vaultSecrets) : null,
    beforeJson: safeBefore,
    afterJson: safeAfter
  })
}
