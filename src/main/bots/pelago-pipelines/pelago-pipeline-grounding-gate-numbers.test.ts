// The pipeline grounding gate fails on a changed number, unit or negation and hands both words to whoever reworks the step.
import { describe, expect, it } from 'vitest'
import type { PelagoVerifiedArtifactSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { verifyClaimsDeterministically } from '../../pelago-grounding/pelago-grounded-artifact-builder'
import { evaluateGroundingGate } from './pelago-pipeline-grounding-gate'

function gateFor(claim: string, text = '工程中心有一名专员') {
  const artifact = verifyClaimsDeterministically({
    title: 'Team',
    producerKind: 'pipeline_step',
    source: { kind: 'inline_text', label: 'team.md', text },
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

describe('grounding gate and changed facts', () => {
  it('fails an opposite and another unit with both words', async () => {
    expect(await gateFor('客户同意该项变更方案', '客户不同意该项变更方案')).toMatchObject({
      passed: false,
      numberMismatches: [{ kind: 'wording', claimNumber: '同意', sourceNumber: '不同意' }]
    })
    expect(await gateFor('货物重量为5 g', '货物重量为5 kg')).toMatchObject({
      passed: false,
      numberMismatches: [{ kind: 'unit', claimNumber: '5 g', sourceNumber: '5 kg' }]
    })
  })

  it('passes the true number and fails the changed one with the reason', async () => {
    expect(await gateFor('工程中心有1名专员')).toMatchObject({ passed: true })
    expect(await gateFor('工程中心有五名专员')).toMatchObject({
      passed: false,
      ungroundedTexts: ['工程中心有五名专员'],
      numberMismatches: [{ claimText: '工程中心有五名专员', claimNumber: '五', sourceNumber: '一' }]
    })
  })
})
