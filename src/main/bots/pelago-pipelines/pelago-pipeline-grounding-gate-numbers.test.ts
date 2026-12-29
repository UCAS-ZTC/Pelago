// The pipeline grounding gate fails on a changed number and hands both numbers to whoever reworks the step.
import { describe, expect, it } from 'vitest'
import type { PelagoVerifiedArtifactSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { verifyClaimsDeterministically } from '../../pelago-grounding/pelago-grounded-artifact-builder'
import { evaluateGroundingGate } from './pelago-pipeline-grounding-gate'

function gateFor(claim: string) {
  const artifact = verifyClaimsDeterministically({
    title: 'Team',
    producerKind: 'pipeline_step',
    source: { kind: 'inline_text', label: 'team.md', text: '工程中心有一名专员' },
    claims: [{ extractionClass: 'headcount', extractionText: claim }]
  })
  const summary: PelagoVerifiedArtifactSummary = { ...artifact, sourceLabels: [], spanCount: 1 }
  return evaluateGroundingGate(
    {
      getArtifact: async () => artifact,
      getManyArtifactSummaries: async () => [summary],
      checkSourceFreshness: async () => []
    },
    { kind: 'grounding', minGroundingRate: 0.9 },
    [artifact.artifactId],
    1
  )
}

describe('grounding gate and changed numbers', () => {
  it('passes the true number and fails the changed one with the reason', async () => {
    expect(await gateFor('工程中心有1名专员')).toMatchObject({ passed: true })
    expect(await gateFor('工程中心有五名专员')).toMatchObject({
      passed: false,
      ungroundedTexts: ['工程中心有五名专员'],
      numberMismatches: [{ claimText: '工程中心有五名专员', claimNumber: '五', sourceNumber: '一' }]
    })
  })
})
