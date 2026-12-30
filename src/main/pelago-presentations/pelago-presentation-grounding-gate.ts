// Preflight grounding gate check with optional approved `presentation_grounding` skip grant.
import type { PelagoPresentationSpec } from '../../shared/pelago-presentations/pelago-presentation-schema'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  findMatterRequestGrant,
  recordSessionGateBlock
} from '../bots/pelago-org/pelago-matter-request-grants'
import type { DirectToolRunContext } from '../pelago-direct/pelago-direct-tool-runner'
import type { GroundingSourceCorpus } from './pelago-presentation-grounding-lint'
import { lintPresentationSpec } from './pelago-presentation-linter'

const GROUNDING_ERR_CODES = new Set([
  'missing_citations',
  'ungrounded_number',
  'unknown_citation_artifact',
  'ungrounded_citation_span',
  'ungrounded_claim'
])

export function runPresentationPreflightWithSkipGrant(args: {
  spec: PelagoPresentationSpec
  artifacts: readonly PelagoVerifiedArtifact[]
  sourceTexts: readonly GroundingSourceCorpus[]
  strictGrounding: boolean
  ctx: Pick<DirectToolRunContext, 'botId' | 'sessionId' | 'governancePolicy'>
}): {
  effectiveSpec: PelagoPresentationSpec
  strictGrounding: boolean
  preLint: ReturnType<typeof lintPresentationSpec>
} {
  let strictGrounding = args.strictGrounding
  let effectiveSpec = args.spec
  let preLint = lintPresentationSpec(effectiveSpec, {
    artifacts: args.artifacts,
    sourceTexts: args.sourceTexts,
    strictGrounding
  })
  if (!preLint.valid && strictGrounding && preLint.errors.some((e) => GROUNDING_ERR_CODES.has(e.code))) {
    const skipGrant = findMatterRequestGrant({
      actorBotId: args.ctx.botId,
      sessionId: args.ctx.sessionId,
      boundary: 'skip_step',
      targetKind: 'presentation_grounding',
      governancePolicy: args.ctx.governancePolicy
    })
    if (skipGrant) {
      strictGrounding = false
      effectiveSpec = { ...effectiveSpec, design: { ...effectiveSpec.design, requireCitations: false } }
      preLint = lintPresentationSpec(effectiveSpec, {
        artifacts: args.artifacts,
        sourceTexts: args.sourceTexts,
        strictGrounding: false
      })
    } else {
      recordSessionGateBlock(
        args.ctx.sessionId,
        'presentation_grounding',
        'presentation_grounding',
        preLint.errors.map((e) => e.message).join('; ')
      )
    }
  }
  return { effectiveSpec, strictGrounding, preLint }
}

export function buildSyntheticVerifySpec(
  title: string,
  slides: { id: string; layout: 'summary'; title: string; bullets?: string[]; citations: [] }[],
  opts: {
    minTitleFontPt: number
    minBodyFontPt: number
    maxBulletsPerSlide: number
    maxWordsPerSlide: number
  }
) {
  return {
    version: 1 as const,
    revision: 1,
    title,
    author: 'Pelago',
    themeId: 'nebula-aura-light' as const,
    aspectRatio: '16:9' as const,
    design: {
      density: 'balanced' as const,
      ...opts,
      minContrastRatio: 4.5,
      requireCitations: false
    },
    slides
  }
}
