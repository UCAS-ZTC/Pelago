// Sandboxed Pelago Direct executors for `generate_presentation` and `verify_presentation`.
import { PelagoPresentationSpecSchema } from '../../shared/pelago-presentations/pelago-presentation-schema'
import type { PelagoPresentationPreviewMetadata } from '../../shared/pelago-presentations/pelago-presentation-types'
import {
  PELAGO_ARTIFACT_MAX_SOURCE_BYTES,
  type PelagoVerifiedArtifact
} from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { resolveSandboxedReadPath } from '../pelago-direct/pelago-direct-path-sandbox'
import type {
  DirectToolExecutionOutput,
  DirectToolRunContext
} from '../pelago-direct/pelago-direct-tool-runner'
import { readGroundedDocumentFile } from '../pelago-grounding/pelago-document-source-parser'
import { extractPptxGroundingSource } from '../pelago-grounding/pelago-pptx-source-parser'
import type { GroundingSourceCorpus } from './pelago-presentation-grounding-lint'
import {
  compileAndVerifyPresentation,
  inspectPptxBufferMetadata
} from './pelago-presentation-pipeline'
import { lintPresentationSpec } from './pelago-presentation-linter'
import { renderPptxBufferToSlideImages } from './pelago-presentation-renderer-manager'
import {
  readSandboxedBinaryFile,
  resolveSlideMediaAssets,
  writeSandboxedPptxFile
} from './pelago-presentation-sandbox-io'
import {
  buildSyntheticVerifySpec,
  runPresentationPreflightWithSkipGrant
} from './pelago-presentation-grounding-gate'
import { runPresentationVisualQa } from './pelago-presentation-visual-qa'

function parseStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return []
  }
  return raw
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim())
    .slice(0, 20)
}

async function loadGroundingCorpus(args: {
  artifactIds: readonly string[]
  sourceFiles: readonly string[]
  ctx: DirectToolRunContext
}): Promise<{ artifacts: PelagoVerifiedArtifact[]; sourceTexts: GroundingSourceCorpus[] }> {
  const artifacts: PelagoVerifiedArtifact[] = []
  if (args.artifactIds.length > 0 && args.ctx.loadVerifiedArtifact) {
    for (const id of args.artifactIds) {
      const loaded = await args.ctx.loadVerifiedArtifact(id, {
        botId: args.ctx.botId ?? null,
        sessionId: args.ctx.sessionId,
        actsForOwner: args.ctx.actsForOwner === true,
        isStructuredWorkerSession: args.ctx.isStructuredWorkerSession === true
      })
      if (loaded) {
        artifacts.push(loaded)
      }
    }
  }
  const sourceTexts: GroundingSourceCorpus[] = []
  for (const rel of args.sourceFiles) {
    const resolved = await resolveSandboxedReadPath(args.ctx.launchDirectory, rel, {
      readonlyAllowedDirs: args.ctx.readonlyAllowedDirs,
      readonlyAllowedFiles: args.ctx.readonlyAllowedFiles,
      writableAllowedDirs: args.ctx.writableAllowedDirs,
      externalWriteScope: args.ctx.externalWriteScope,
      actsForOwner: args.ctx.actsForOwner
    })
    const doc = await readGroundedDocumentFile(
      resolved.targetPath,
      resolved.displayPath,
      PELAGO_ARTIFACT_MAX_SOURCE_BYTES
    )
    sourceTexts.push({ label: resolved.displayPath, text: doc.text })
  }
  return { artifacts, sourceTexts }
}

/** Executes `generate_presentation`: grounds, lints, compiles OOXML .pptx, runs Vision QA, writes via path sandbox. */
export async function execDirectGeneratePresentation(
  args: Record<string, unknown>,
  ctx: DirectToolRunContext
): Promise<DirectToolExecutionOutput> {
  const outputPath = typeof args.output_path === 'string' ? args.output_path.trim() : ''
  if (!outputPath) {
    return { text: 'generate_presentation requires a non-empty "output_path" ending in ".pptx".', isError: true }
  }
  if (!args.spec || typeof args.spec !== 'object' || Array.isArray(args.spec)) {
    return { text: 'generate_presentation requires a structured "spec" object.', isError: true }
  }
  const artifactIds = parseStringArray(args.artifact_ids)
  const sourceFiles = parseStringArray(args.source_files)
  const { artifacts, sourceTexts } = await loadGroundingCorpus({ artifactIds, sourceFiles, ctx })

  let strictGrounding = args.strict_grounding !== false
  const runVisualQa = args.run_visual_qa !== false
  const maxRepairPasses =
    typeof args.max_repair_passes === 'number' && Number.isFinite(args.max_repair_passes)
      ? Math.max(0, Math.min(3, Math.floor(args.max_repair_passes)))
      : 2

  // Schema + preflight lint BEFORE resolving workspace media so we NEVER compile OOXML twice.
  const parsedSpec = PelagoPresentationSpecSchema.safeParse(args.spec)
  if (!parsedSpec.success) {
    const first = parsedSpec.error.issues[0]
    return {
      text: `generate_presentation failed (schema): Invalid presentation specification${first?.path.length ? ` at ${first.path.join('.')}` : ''}: ${first?.message ?? parsedSpec.error.message}`,
      isError: true
    }
  }
  const preflight = runPresentationPreflightWithSkipGrant({
    spec: parsedSpec.data,
    artifacts,
    sourceTexts,
    strictGrounding,
    ctx
  })
  const { effectiveSpec, preLint } = preflight
  strictGrounding = preflight.strictGrounding
  if (!preLint.valid) {
    return {
      text: `generate_presentation failed (preflight): Preflight linter blocked compilation with ${preLint.errors.length} error(s): ${preLint.errors.map((e) => `[${e.code}] ${e.message}`).join('; ')}`,
      isError: true
    }
  }

  let resolvedMedia
  try {
    resolvedMedia = await resolveSlideMediaAssets({
      spec: effectiveSpec,
      launchDirectory: ctx.launchDirectory,
      readOptions: {
        readonlyAllowedDirs: ctx.readonlyAllowedDirs,
        readonlyAllowedFiles: ctx.readonlyAllowedFiles,
        writableAllowedDirs: ctx.writableAllowedDirs,
        externalWriteScope: ctx.externalWriteScope,
        actsForOwner: ctx.actsForOwner
      }
    })
  } catch (err) {
    return {
      text: `generate_presentation failed (media): ${err instanceof Error ? err.message : String(err)}`,
      isError: true
    }
  }

  const pipeline = await compileAndVerifyPresentation({
    rawSpec: effectiveSpec,
    grounding: { artifacts, sourceTexts, strictGrounding },
    resolvedMediaBySlideId: resolvedMedia,
    runVisualQa,
    maxRepairPasses,
    visionQa: {
      modelFabricService: ctx.modelFabricService,
      activeSelection: ctx.activeSelection,
      allowedTiers: ctx.allowedTiers,
      botId: ctx.botId,
      sessionId: ctx.sessionId,
      signal: ctx.signal,
      checkBudgetHardLocked: ctx.checkBudgetHardLocked
    }
  })
  if (!pipeline.ok) {
    return { text: `generate_presentation failed (${pipeline.stage}): ${pipeline.error}`, isError: true }
  }

  const written = await writeSandboxedPptxFile({
    launchDirectory: ctx.launchDirectory,
    outputPath,
    buffer: pipeline.compiled.buffer,
    writableAllowedDirs: ctx.writableAllowedDirs,
    externalWriteScope: ctx.externalWriteScope,
    exclusiveCreate: ctx.exclusiveCreate
  })

  const preview: PelagoPresentationPreviewMetadata = {
    filePath: written.targetPath,
    displayPath: written.displayPath,
    sha256: pipeline.compiled.sha256,
    byteLength: written.byteLength,
    slideCount: pipeline.compiled.slideCount,
    themeId: pipeline.spec.themeId,
    title: pipeline.spec.title,
    groundedCitationCount: pipeline.lintReport.verifiedCitationCount,
    preflightValid: pipeline.lintReport.valid,
    preflightErrorCount: pipeline.lintReport.errors.length,
    preflightWarningCount: pipeline.lintReport.warnings.length,
    qaScorecard: pipeline.qaScorecard,
    slidesSummary: pipeline.slidesSummary,
    generatedAt: Date.now()
  }

  const sourcesGiven = artifacts.length > 0 || sourceTexts.length > 0
  const lines = [
    `Generated presentation: ${preview.displayPath} (${preview.byteLength} bytes, ${preview.slideCount} slides, SHA-256: ${preview.sha256.slice(0, 12)})`,
    `Theme: ${preview.themeId} | ${citationsLine(preview, sourcesGiven)} | Preflight warnings: ${preview.preflightWarningCount}`,
    `Visual QA: ${preview.qaScorecard.status}${preview.qaScorecard.overallScore !== null ? ` (score ${preview.qaScorecard.overallScore}/100, gate >=${preview.qaScorecard.passingScore}, passes=${preview.qaScorecard.passesCompleted}, repairs=${preview.qaScorecard.repairAppliedCount})` : ''}`,
    ...(preview.qaScorecard.degradedReason ? [`Note: ${preview.qaScorecard.degradedReason}`] : []),
    `PreviewMetadata: ${JSON.stringify(preview)}`
  ]
  return { text: lines.join('\n'), isError: false }
}

const NOT_CHECKED = 'not checked, no source was given (source_files or artifact_ids)'

/** Only what was found in a given source is called verified; a bare label is not. */
function citationsLine(preview: PelagoPresentationPreviewMetadata, sourcesGiven: boolean): string {
  const listed = preview.slidesSummary.reduce((sum, slide) => sum + slide.citationCount, 0)
  return sourcesGiven
    ? `Verified citations: ${preview.groundedCitationCount} of ${listed}`
    : `Citations and numbers: ${NOT_CHECKED}; ${listed} citation(s) are only labels, do not call them verified`
}

/** Executes `verify_presentation`: validates OOXML integrity, grounding coverage, and optional Vision QA. */
export async function execDirectVerifyPresentation(
  args: Record<string, unknown>,
  ctx: DirectToolRunContext
): Promise<DirectToolExecutionOutput> {
  const rawPath = typeof args.path === 'string' ? args.path.trim() : ''
  if (!rawPath) {
    return { text: 'verify_presentation requires a non-empty "path" to a .pptx file.', isError: true }
  }
  const read = await readSandboxedBinaryFile(ctx.launchDirectory, rawPath, {
    readonlyAllowedDirs: ctx.readonlyAllowedDirs,
    readonlyAllowedFiles: ctx.readonlyAllowedFiles,
    writableAllowedDirs: ctx.writableAllowedDirs,
    externalWriteScope: ctx.externalWriteScope,
    actsForOwner: ctx.actsForOwner
  })

  const extracted = extractPptxGroundingSource(read.bytes, read.displayPath)
  const artifactIds = parseStringArray(args.artifact_ids)
  const sourceFiles = parseStringArray(args.source_files)
  const { artifacts, sourceTexts } = await loadGroundingCorpus({ artifactIds, sourceFiles, ctx })

  let preview = inspectPptxBufferMetadata({
    buffer: read.bytes,
    filePath: read.targetPath,
    displayPath: read.displayPath
  })

  // Cross-check extracted slide prose numbers when artifacts or source files are supplied.
  const sourcesGiven = artifacts.length > 0 || sourceTexts.length > 0
  if (sourcesGiven) {
    const syntheticSlides = preview.slidesSummary.map((s) => {
      const rawSlideBlock =
        extracted.text
          .split(`--- Slide ${s.slideNumber} ---`)[1]
          ?.split(`--- Slide ${s.slideNumber + 1} ---`)[0] ?? ''
      const bodyOnlyBlock = rawSlideBlock.split('[Speaker Notes]')[0] ?? rawSlideBlock
      const bullets = bodyOnlyBlock
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('Sources:') && !/^\d+\s*\/\s*\d+$/.test(l))
        .slice(0, 12)
      return { id: s.slideId, layout: 'summary' as const, title: s.title, bullets, citations: [] as [] }
    })
    const lint = lintPresentationSpec(
      buildSyntheticVerifySpec(preview.title, syntheticSlides, {
        minTitleFontPt: 18,
        minBodyFontPt: 12,
        maxBulletsPerSlide: 12,
        maxWordsPerSlide: 300
      }),
      { artifacts, sourceTexts, strictGrounding: true }
    )
    const numErrors = lint.errors.filter((e) => e.code === 'ungrounded_number')
    preview = {
      ...preview,
      preflightValid: numErrors.length === 0,
      preflightErrorCount: numErrors.length,
      preflightWarningCount: lint.warnings.length
    }
  }

  if (args.run_visual_qa === true) {
    const rendered = await renderPptxBufferToSlideImages({
      pptxBuffer: read.bytes,
      slideIds: preview.slidesSummary.map((s) => s.slideId),
      signal: ctx.signal
    })
    if (rendered.ok) {
      const qa = await runPresentationVisualQa({
        spec: buildSyntheticVerifySpec(
          preview.title,
          preview.slidesSummary.map((s) => ({ id: s.slideId, layout: 'summary' as const, title: s.title, citations: [] as [] })),
          { minTitleFontPt: 24, minBodyFontPt: 14, maxBulletsPerSlide: 6, maxWordsPerSlide: 150 }
        ),
        images: rendered.images,
        ctx: {
          modelFabricService: ctx.modelFabricService,
          activeSelection: ctx.activeSelection,
          allowedTiers: ctx.allowedTiers,
          botId: ctx.botId,
          sessionId: ctx.sessionId,
          signal: ctx.signal,
          checkBudgetHardLocked: ctx.checkBudgetHardLocked
        }
      })
      preview = { ...preview, qaScorecard: qa }
    } else {
      preview = {
        ...preview,
        qaScorecard: {
          ...preview.qaScorecard,
          status: 'degraded',
          rendererStatus: rendered.status,
          degradedReason: rendered.reason
        }
      }
    }
  }

  const summary = [
    `Verified presentation: ${preview.displayPath} (${preview.slideCount} slides, ${preview.byteLength} bytes, OOXML valid)`,
    `Citations listed in the notes: ${preview.groundedCitationCount} (not checked here) | ${sourcesGiven ? `Numeric grounding valid: ${preview.preflightValid}` : `Numbers: ${NOT_CHECKED}`}`,
    `Visual QA: ${preview.qaScorecard.status}${preview.qaScorecard.overallScore !== null ? ` (${preview.qaScorecard.overallScore}/100)` : ''}`,
    `PreviewMetadata: ${JSON.stringify(preview)}`
  ]
  return { text: summary.join('\n'), isError: false }
}
