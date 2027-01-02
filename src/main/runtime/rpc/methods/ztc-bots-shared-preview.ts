// The preview of a change of the shared SOUL.md or the shared defaults: what would change, and nothing changed.
import type { PelagoStagedArtifactDiff } from '../../../../shared/ztc-bots/pelago-subordinate-rw-contract'
import type { PelagoGovernanceDecision } from '../../../bots/pelago-org/pelago-governance-gate'
import { scrubAuditText } from '../../../bots/pelago-org/pelago-shared-hub-governance'

export type SharedHubPreview = {
  dryRun: true
  predictedEffect: 'direct' | 'staged_approval'
  targetBotName: string
  targetLabel: string
  diffSummary: string
  baseSha256: string
  diffPreview?: string
}

/** For callers whose rights were checked already: `gate` says whether the real change would wait for the owner. */
export async function sharedHubPreview(
  gate: Exclude<PelagoGovernanceDecision, { verdict: 'deny' }>,
  diff: PelagoStagedArtifactDiff
): Promise<SharedHubPreview> {
  return {
    dryRun: true,
    predictedEffect: gate.verdict === 'propose' ? 'staged_approval' : 'direct',
    targetBotName: 'company',
    targetLabel: diff.targetLabel,
    diffSummary: diff.diffSummary,
    baseSha256: diff.baseSha256,
    // What was there before may hold a secret.
    ...(diff.diffPreview ? { diffPreview: await scrubAuditText(diff.diffPreview) } : {})
  }
}
