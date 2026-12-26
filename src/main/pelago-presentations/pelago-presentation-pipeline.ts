// End-to-end 4-Layer Presentation Pipeline orchestrator: Schema -> Preflight Lint -> OOXML Compile -> Vision QA & Repair.
import { createHash } from 'node:crypto'
import { PelagoPresentationSpecSchema } from '../../shared/pelago-presentations/pelago-presentation-schema'
import {
  PELAGO_PRESENTATION_MAX_REPAIR_PASSES,
  PELAGO_PRESENTATION_QA_PASSING_SCORE,
  type PelagoPresentationLintReport,
  type PelagoPresentationPreviewMetadata,
  type PelagoPresentationQaScorecard,
  type PelagoPresentationSlideSummary,
  type PelagoPresentationSpec
} from '../../shared/pelago-presentations/pelago-presentation-types'
import { openOoxmlZipArchive } from '../pelago-grounding/pelago-ooxml-zip'
import { extractPptxGroundingSource } from '../pelago-grounding/pelago-pptx-source-parser'
import type { HostPdfPageRasterizerFn } from '../pelago-grounding/pelago-pdf-rasterizer'
import type { GroundingLintContext } from './pelago-presentation-grounding-lint'
import { lintPresentationSpec } from './pelago-presentation-linter'
import {
  renderPptxBufferToSlideImages,
  type PresentationRenderResult
} from './pelago-presentation-renderer-manager'
import { applyVisualQaRepairsToSpec } from './pelago-presentation-repair'
import {
  runPresentationVisualQa,
  type VisionQaReviewContext
} from './pelago-presentation-visual-qa'
import {
  compilePresentationIsolated,
  type CompiledPresentationPackage
} from './pelago-pptx-package-builder'
import type { ResolvedSlideMediaAsset } from './pelago-pptx-slide-builder'

export type CompileAndVerifyPresentationOptions = {
  rawSpec: unknown
  grounding?: GroundingLintContext
  resolvedMediaBySlideId?: ReadonlyMap<string, ResolvedSlideMediaAsset>
  isolateZipInWorker?: boolean
  runVisualQa?: boolean
  maxRepairPasses?: number
  explicitRendererPath?: string
  renderTimeoutMs?: number
  pdfRasterizer?: HostPdfPageRasterizerFn
  customRenderer?: (input: {
    pptxBuffer: Uint8Array
    slideIds: readonly string[]
  }) => Promise<PresentationRenderResult>
  customRepair?: (
    spec: PelagoPresentationSpec,
    scorecard: PelagoPresentationQaScorecard
  ) => Promise<PelagoPresentationSpec> | PelagoPresentationSpec
  visionQa?: VisionQaReviewContext
}

export type CompileAndVerifyPresentationResult =
  | {
      ok: true
      spec: PelagoPresentationSpec
      lintReport: PelagoPresentationLintReport
      compiled: CompiledPresentationPackage
      qaScorecard: PelagoPresentationQaScorecard
      slidesSummary: PelagoPresentationSlideSummary[]
    }
  | {
      ok: false
      stage: 'schema' | 'preflight'
      error: string
      lintReport?: PelagoPresentationLintReport
    }

function buildSlidesSummary(spec: PelagoPresentationSpec): PelagoPresentationSlideSummary[] {
  return spec.slides.map((s, idx) => ({
    slideNumber: idx + 1,
    slideId: s.id,
    layout: s.layout,
    title: s.title,
    citationCount: s.citations.length,
    hasChart: Boolean(s.chart),
    hasTable: Boolean(s.table),
    hasNotes: Boolean(s.speakerNotes?.trim() || s.citations.length > 0)
  }))
}

/** Runs all 4 layers of the Pelago Grounded Presentation Pipeline with bounded auto-repair. */
export async function compileAndVerifyPresentation(
  options: CompileAndVerifyPresentationOptions
): Promise<CompileAndVerifyPresentationResult> {
  const parsed = PelagoPresentationSpecSchema.safeParse(options.rawSpec)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    return {
      ok: false,
      stage: 'schema',
      error: `Invalid presentation specification${first?.path.length ? ` at ${first.path.join('.')}` : ''}: ${first?.message ?? parsed.error.message}`
    }
  }

  let currentSpec: PelagoPresentationSpec = parsed.data
  let lintReport = lintPresentationSpec(currentSpec, options.grounding)
  if (!lintReport.valid) {
    return {
      ok: false,
      stage: 'preflight',
      error: `Preflight linter blocked compilation with ${lintReport.errors.length} error(s): ${lintReport.errors.map((e) => `[${e.code}] ${e.message}`).join('; ')}`,
      lintReport
    }
  }

  let compiled = await compilePresentationIsolated(currentSpec, {
    resolvedMediaBySlideId: options.resolvedMediaBySlideId,
    isolateZipInWorker: options.isolateZipInWorker
  })

  const passingScore = options.visionQa?.passingScore ?? PELAGO_PRESENTATION_QA_PASSING_SCORE
  if (options.runVisualQa === false) {
    return {
      ok: true,
      spec: currentSpec,
      lintReport,
      compiled,
      qaScorecard: {
        status: 'degraded',
        passingScore,
        overallScore: null,
        passesCompleted: 0,
        repairAppliedCount: 0,
        rendererStatus: 'skipped',
        degradedReason: 'Visual QA was explicitly skipped by caller.',
        slides: [],
        deckIssues: []
      },
      slidesSummary: buildSlidesSummary(currentSpec)
    }
  }

  const maxRepairs = Math.max(
    0,
    Math.min(PELAGO_PRESENTATION_MAX_REPAIR_PASSES, options.maxRepairPasses ?? 2)
  )
  let passesCompleted = 0
  let repairAppliedCount = 0
  let lastScorecard: PelagoPresentationQaScorecard | null = null

  for (let attempt = 0; attempt <= maxRepairs; attempt += 1) {
    const rendered = await renderPptxBufferToSlideImages({
      pptxBuffer: compiled.buffer,
      slideIds: currentSpec.slides.map((s) => s.id),
      explicitRendererPath: options.explicitRendererPath,
      timeoutMs: options.renderTimeoutMs,
      signal: options.visionQa?.signal,
      pdfRasterizer: options.pdfRasterizer,
      customRenderer: options.customRenderer
    })
    if (!rendered.ok) {
      lastScorecard = {
        status: 'degraded',
        passingScore,
        overallScore: null,
        passesCompleted,
        repairAppliedCount,
        rendererStatus: rendered.status,
        degradedReason: rendered.reason,
        slides: [],
        deckIssues: []
      }
      break
    }

    let review: PelagoPresentationQaScorecard
    try {
      review = await runPresentationVisualQa({
        spec: currentSpec,
        images: rendered.images,
        ctx: options.visionQa ?? {}
      })
    } catch (err) {
      lastScorecard = {
        status: 'degraded',
        passingScore,
        overallScore: null,
        passesCompleted,
        repairAppliedCount,
        rendererStatus: 'ready',
        degradedReason: `Visual QA failed unexpectedly: ${err instanceof Error ? err.message : String(err)}`,
        slides: [],
        deckIssues: []
      }
      break
    }
    if (review.status === 'degraded') {
      lastScorecard = {
        ...review,
        passesCompleted,
        repairAppliedCount
      }
      break
    }

    passesCompleted += 1
    lastScorecard = {
      ...review,
      passesCompleted,
      repairAppliedCount
    }
    if (review.status === 'passed' || attempt >= maxRepairs) {
      break
    }

    // Feed concrete slide-specific repair instructions back into the deck spec & recompile.
    if (options.customRepair) {
      currentSpec = await options.customRepair(currentSpec, lastScorecard)
      repairAppliedCount += 1
    } else {
      const repaired = applyVisualQaRepairsToSpec(currentSpec, lastScorecard)
      if (repaired.repairedSlideIds.length === 0) {
        break
      }
      currentSpec = repaired.spec
      repairAppliedCount += 1
    }
    const postRepairLint = lintPresentationSpec(currentSpec, options.grounding)
    if (postRepairLint.valid) {
      lintReport = postRepairLint
    }
    compiled = await compilePresentationIsolated(currentSpec, {
      resolvedMediaBySlideId: options.resolvedMediaBySlideId,
      isolateZipInWorker: options.isolateZipInWorker
    })
  }

  return {
    ok: true,
    spec: currentSpec,
    lintReport,
    compiled,
    qaScorecard: lastScorecard!,
    slidesSummary: buildSlidesSummary(currentSpec)
  }
}

/** Builds structured preview metadata for an existing `.pptx` file on disk (used by RPC & `verify_presentation`). */
export function inspectPptxBufferMetadata(args: {
  buffer: Uint8Array
  filePath: string
  displayPath: string
  qaScorecard?: PelagoPresentationQaScorecard
}): PelagoPresentationPreviewMetadata {
  const zip = openOoxmlZipArchive(args.buffer, args.displayPath)
  const extracted = extractPptxGroundingSource(args.buffer, args.displayPath)
  const entries = zip.listEntries()
  const slideEntries = entries
    .filter((e) => /^ppt\/slides\/slide\d+\.xml$/i.test(e))
    .toSorted((a, b) => {
      const na = Number.parseInt(/\d+/.exec(a)?.[0] ?? '0', 10)
      const nb = Number.parseInt(/\d+/.exec(b)?.[0] ?? '0', 10)
      return na - nb
    })

  let groundedCitationCount = 0
  const slidesSummary: PelagoPresentationSlideSummary[] = slideEntries.map((entry, idx) => {
    const slideNum = idx + 1
    const slideXml = zip.readXmlEntry(entry) ?? ''
    const notesXml = zip.readXmlEntry(`ppt/notesSlides/notesSlide${slideNum}.xml`) ?? ''
    const relsXml = zip.readXmlEntry(`ppt/slides/_rels/slide${slideNum}.xml.rels`) ?? ''
    const titleMatch = /<a:t>([^<]{1,140})<\/a:t>/.exec(slideXml)
    const citationMatches = notesXml.match(/-\s+[^<]+-&gt;/g) ?? []
    groundedCitationCount += citationMatches.length
    return {
      slideNumber: slideNum,
      slideId: `slide-${slideNum}`,
      layout: 'pptx',
      title: titleMatch?.[1] ?? `Slide ${slideNum}`,
      citationCount: citationMatches.length,
      hasChart: /relationships\/chart/i.test(relsXml),
      hasTable: /<a:tbl\b/i.test(slideXml),
      hasNotes: notesXml.length > 0
    }
  })

  const coreXml = zip.readXmlEntry('docProps/core.xml') ?? ''
  const titleMatch = /<dc:title>([^<]+)<\/dc:title>/i.exec(coreXml)
  const sha256 = createHash('sha256').update(args.buffer).digest('hex')

  return {
    filePath: args.filePath,
    displayPath: args.displayPath,
    sha256,
    byteLength: args.buffer.byteLength,
    slideCount: extracted.pageCount,
    themeId: 'detected',
    title: titleMatch?.[1] ?? args.displayPath,
    groundedCitationCount,
    preflightValid: true,
    preflightErrorCount: 0,
    preflightWarningCount: 0,
    qaScorecard: args.qaScorecard ?? {
      status: 'degraded',
      passingScore: PELAGO_PRESENTATION_QA_PASSING_SCORE,
      overallScore: null,
      passesCompleted: 0,
      repairAppliedCount: 0,
      rendererStatus: 'skipped',
      degradedReason: 'Static OOXML inspection only.',
      slides: [],
      deckIssues: []
    },
    slidesSummary,
    generatedAt: Date.now()
  }
}
