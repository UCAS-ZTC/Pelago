// Layer 4 Vision-LLM Pixel-Level QA Reviewer: 6-slide overlapping batches, >=85 gate, anti-skip & Model Routing Center guard.
import type { ModelFabricSelection } from '../../shared/model-fabric/model-fabric-schemas'
import {
  PELAGO_PRESENTATION_QA_PASSING_SCORE,
  type PelagoPresentationQaScorecard,
  type PelagoPresentationSlideQaScore,
  type PelagoPresentationSpec,
  type PelagoPresentationVisualIssue
} from '../../shared/pelago-presentations/pelago-presentation-types'
import type { PelagoRoutableTier } from '../../shared/ztc-bots/pelago-model-registry-schema'
import type { ModelFabricIrPart } from '../model-fabric/model-fabric-ir-types'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import { resolveDirectModelSupportsVision } from '../pelago-direct/pelago-direct-vision-gate'
import {
  resolveVisionOcrCandidates,
  type RankedVisionCandidate
} from '../pelago-grounding/pelago-vision-model-selection'
import type { RenderedSlideImage } from './pelago-presentation-renderer-manager'
import {
  buildOverlappingReviewBatches,
  buildVisualQaReviewPrompt,
  extractVisualQaJson,
  mergeOverlappingSlideScore,
  parseVisualQaIssue
} from './pelago-presentation-visual-qa-helpers'

export { buildOverlappingReviewBatches }

export type VisionQaReviewContext = {
  modelFabricService?: Pick<ModelFabricRuntimeService, 'completeIrText' | 'store'>
  activeSelection?: ModelFabricSelection
  allowedTiers?: readonly PelagoRoutableTier[]
  botId?: string
  sessionId?: string
  signal?: AbortSignal
  checkBudgetHardLocked?: () => Promise<string | null> | string | null
  passingScore?: number
}

function degradedScorecard(
  passingScore: number,
  reason: string,
  modelLabel?: string
): PelagoPresentationQaScorecard {
  return {
    status: 'degraded',
    passingScore,
    overallScore: null,
    ...(modelLabel ? { modelLabel } : {}),
    passesCompleted: 0,
    repairAppliedCount: 0,
    rendererStatus: 'ready',
    degradedReason: reason,
    slides: [],
    deckIssues: []
  }
}

/** Resolves strict fail-closed vision candidates where `supportsVision === true` is confirmed in Model Routing Center. */
export async function resolveStrictPresentationVisionCandidates(
  ctx: VisionQaReviewContext
): Promise<RankedVisionCandidate[]> {
  if (!ctx.modelFabricService) {
    return []
  }
  const candidates = await resolveVisionOcrCandidates({
    modelFabricService: ctx.modelFabricService,
    activeSelection: ctx.activeSelection,
    allowedTiers: ctx.allowedTiers
  })
  const confirmed: RankedVisionCandidate[] = []
  for (const cand of candidates) {
    const ok = await resolveDirectModelSupportsVision(cand.selection, ctx.modelFabricService.store)
    if (ok) {
      confirmed.push(cand)
    }
  }
  return confirmed
}

/** Runs pixel-level Vision-LLM QA in 6-slide overlapping batches with >=85 hard gate and anti-skip guard. */
export async function runPresentationVisualQa(args: {
  spec: PelagoPresentationSpec
  images: readonly RenderedSlideImage[]
  ctx: VisionQaReviewContext
}): Promise<PelagoPresentationQaScorecard> {
  const passingScore = args.ctx.passingScore ?? PELAGO_PRESENTATION_QA_PASSING_SCORE
  const budgetLock = await args.ctx.checkBudgetHardLocked?.()
  if (budgetLock) {
    return degradedScorecard(passingScore, `Visual QA skipped due to 3-tier budget hard lock: ${budgetLock}`)
  }
  if (!args.ctx.modelFabricService) {
    return degradedScorecard(passingScore, 'Model Routing Center service is unavailable for visual QA.')
  }
  let candidates: RankedVisionCandidate[]
  try {
    candidates = await resolveStrictPresentationVisionCandidates(args.ctx)
  } catch (err) {
    return degradedScorecard(
      passingScore,
      `Visual QA model selection failed: ${err instanceof Error ? err.message : String(err)}`
    )
  }
  if (candidates.length === 0) {
    return degradedScorecard(
      passingScore,
      'No permitted vision-capable model (supportsVision=true) is enabled in Model Routing Center.'
    )
  }

  const pairs = args.spec.slides.map((slide, idx) => ({ slide, image: args.images[idx] }))
  const batches = buildOverlappingReviewBatches(pairs)
  const merged = new Map<string, PelagoPresentationSlideQaScore>()
  const deckIssueMap = new Map<string, PelagoPresentationVisualIssue>()
  const chosen = candidates[0]!
  let modelLabel = chosen.label

  for (const batch of batches) {
    const liveLock = await args.ctx.checkBudgetHardLocked?.()
    if (liveLock) {
      return degradedScorecard(passingScore, `Visual QA stopped due to budget hard lock: ${liveLock}`, modelLabel)
    }
    const parts: ModelFabricIrPart[] = [
      { kind: 'text', text: buildVisualQaReviewPrompt(args.spec, batch.map((b) => b.slide), passingScore) }
    ]
    for (const item of batch) {
      if (item.image) {
        parts.push({ kind: 'image', mediaType: item.image.mediaType, data: item.image.dataBase64 })
      }
    }
    let parsed: Record<string, unknown>
    try {
      const res = await args.ctx.modelFabricService.completeIrText(
        {
          sessionId: args.ctx.sessionId ?? 'pelago-presentation-qa',
          ...(args.ctx.botId ? { botId: args.ctx.botId } : {}),
          agent: chosen.agent,
          selection: chosen.selection,
          tier: chosen.tier,
          routingSource: 'presentation-visual-qa',
          routingReason: 'pixel-level-slide-qa',
          signal: args.ctx.signal
        },
        {
          model: chosen.selection.modelId,
          system: [
            'You are a demanding presentation QA reviewer. Judge actual slide pixels strictly and respond with JSON only.'
          ],
          messages: [{ role: 'user', parts }],
          tools: [],
          stream: false
        }
      )
      modelLabel = `${res.providerId}/${res.modelId}`
      parsed = extractVisualQaJson(res.text)
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      return degradedScorecard(
        passingScore,
        `Visual QA degraded due to reviewer error: ${reason}`,
        modelLabel
      )
    }
    const expectedIds = new Set(batch.map((b) => b.slide.id))
    const rawSlides = Array.isArray(parsed.slides) ? parsed.slides : []
    for (const entry of rawSlides) {
      if (!entry || typeof entry !== 'object') {
        continue
      }
      const rec = entry as Record<string, unknown>
      const slideId = typeof rec.slideId === 'string' ? rec.slideId.trim() : ''
      if (!slideId || !expectedIds.has(slideId)) {
        continue
      }
      const rawScore = typeof rec.score === 'number' && Number.isFinite(rec.score) ? Math.round(rec.score) : 0
      const score = Math.max(0, Math.min(100, rawScore))
      const issues = Array.isArray(rec.issues)
        ? rec.issues
            .map((i) => parseVisualQaIssue(i, slideId))
            .filter((x): x is PelagoPresentationVisualIssue => x !== null)
        : []
      const strengths = Array.isArray(rec.strengths)
        ? rec.strengths.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 3)
        : []
      const passed = score >= passingScore && issues.every((i) => i.severity === 'minor')
      mergeOverlappingSlideScore(merged, { slideId, score, passed, issues, strengths }, passingScore)
    }
    const rawDeckIssues = Array.isArray(parsed.deckIssues) ? parsed.deckIssues : []
    for (const di of rawDeckIssues) {
      const parsedDi = parseVisualQaIssue(di)
      if (parsedDi) {
        deckIssueMap.set(`${parsedDi.severity}\0${parsedDi.category}\0${parsedDi.description}`, parsedDi)
      }
    }
  }

  // Anti-skip guard: any slide omitted by the vision model fails with score 0 and review-integrity blocker.
  const slides: PelagoPresentationSlideQaScore[] = args.spec.slides.map((slide) => {
    const existing = merged.get(slide.id)
    if (existing) {
      return existing
    }
    return {
      slideId: slide.id,
      score: 0,
      passed: false,
      skipped: true,
      strengths: [],
      issues: [
        {
          severity: 'blocker',
          category: 'review-integrity',
          slideId: slide.id,
          description: `Vision reviewer skipped slide "${slide.id}", so rendered pixels could not be verified.`,
          suggestedRepair: 'Re-run pixel-level QA ensuring every slide ID is explicitly scored.'
        }
      ]
    }
  })

  const deckIssues = [...deckIssueMap.values()]
  const overallScore =
    slides.length > 0 ? Math.round(slides.reduce((acc, s) => acc + s.score, 0) / slides.length) : 0
  const allPassed = slides.every((s) => s.passed) && deckIssues.every((i) => i.severity === 'minor')

  return {
    status: allPassed ? 'passed' : 'failed',
    passingScore,
    overallScore,
    modelLabel,
    passesCompleted: 1,
    repairAppliedCount: 0,
    rendererStatus: 'ready',
    slides,
    deckIssues
  }
}
