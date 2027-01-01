// Preflight grounding gate check with optional approved `presentation_grounding` skip grant.
import type { PelagoPresentationSpec } from '../../shared/pelago-presentations/pelago-presentation-schema'
import type { PelagoVerifiedArtifact } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  findMatterRequestGrant,
  recordSessionGateBlock
} from '../bots/pelago-org/pelago-matter-request-grants'
import type { DirectToolRunContext } from '../pelago-direct/pelago-direct-tool-runner'
import type { GroundingSourceCorpus } from './pelago-presentation-grounding-lint'
import { internalNumberIn, internalNumberOn, withoutOrderCitations } from './pelago-presentation-owner-order'
import { lintPresentationSpec } from './pelago-presentation-linter'

const GROUNDING_ERR_CODES = new Set([
  'missing_citations',
  'ungrounded_number',
  'unknown_citation_artifact',
  'ungrounded_citation_span',
  'ungrounded_claim'
])

const WHAT_NEEDS_A_SOURCE =
  'What the owner said needs no source. A fact from elsewhere does: cite the document or page it comes from, never the order or a task. Your own wording that states no fact belongs in a heading, or on a cover or agenda slide.'

/** Words for a deck that shows a number of the company, which nobody outside can do anything with. */
function internalNumberRefusal(spec: PelagoPresentationSpec): string | null {
  const found = internalNumberOn(spec)
  return found
    ? `${found.slideId === null ? 'The deck' : `Slide "${found.slideId}"`} shows the internal number ${found.number}. Take it out, also from the notes: whoever gets the file must not see it.`
    : null
}

/** The same for a change of an existing deck. What is replaced may hold one: that is how it is taken out. */
export function internalNumberInChanges(changes: unknown): string | null {
  const number = internalNumberIn(changes)
  return number ? `Nothing was changed: this would put the internal number ${number} into the deck. Leave it out.` : null
}

export function runPresentationPreflightWithSkipGrant(args: {
  spec: PelagoPresentationSpec
  artifacts: readonly PelagoVerifiedArtifact[]
  sourceTexts: readonly GroundingSourceCorpus[]
  strictGrounding: boolean
  ownerWords: readonly string[]
  ctx: Pick<DirectToolRunContext, 'botId' | 'sessionId' | 'governancePolicy'>
}): {
  effectiveSpec: PelagoPresentationSpec
  strictGrounding: boolean
  /** Why it cannot be made like this. */
  refusal: string | null
} {
  let strictGrounding = args.strictGrounding
  let effectiveSpec = withoutOrderCitations(args.spec)
  const internal = internalNumberRefusal(effectiveSpec)
  if (internal) {
    return { effectiveSpec, strictGrounding, refusal: internal }
  }
  let preLint = lintPresentationSpec(effectiveSpec, {
    artifacts: args.artifacts,
    sourceTexts: args.sourceTexts,
    ownerWords: args.ownerWords,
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
  const needsSource = preLint.errors.some(({ code }) => code === 'missing_citations')
  return {
    effectiveSpec,
    strictGrounding,
    refusal: preLint.valid
      ? null
      : `Preflight linter blocked compilation with ${preLint.errors.length} error(s): ${preLint.errors.map((e) => `[${e.code}] ${e.message}`).join('; ')}${needsSource ? ` ${WHAT_NEEDS_A_SOURCE}` : ''}`
  }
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
