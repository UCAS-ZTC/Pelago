// Unit tests for W2-05 Layer 4 Vision-LLM QA (>=85 gate, 6-slide overlap, anti-skip, repair, graceful degradation) & Direct tools.
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import { PelagoPresentationSpecSchema } from '../../shared/pelago-presentations/pelago-presentation-schema'
import { verifyClaimsDeterministically } from '../pelago-grounding/pelago-grounded-artifact-builder'
import { executeDirectSandboxedTool } from '../pelago-direct/pelago-direct-tool-runner'
import { compileAndVerifyPresentation } from './pelago-presentation-pipeline'
import {
  downloadVerifiedLibreOfficeArchive,
  type RenderedSlideImage
} from './pelago-presentation-renderer-manager'
import {
  buildOverlappingReviewBatches,
  runPresentationVisualQa
} from './pelago-presentation-visual-qa'

const tempDirs: string[] = []

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  vi.restoreAllMocks()
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true }).catch(() => undefined)
  }
})

function makeVisionProvider(supportsVision: boolean): ModelFabricProvider {
  return {
    id: 'vision-prov',
    label: 'Vision Provider',
    presetId: 'openai',
    protocol: 'openai-chat',
    baseUrl: 'https://api.example.com/v1',
    authHeaderMode: 'bearer',
    enabled: true,
    keys: [
      { keyId: 'k1', label: 'Primary', maskedTail: '...1234', enabled: true, order: 0, addedAt: 0 }
    ],
    models: [
      {
        id: supportsVision ? 'gpt-4o-vision' : 'deepseek-chat',
        tier: 'balanced',
        enabled: true,
        supportsVision,
        ...(supportsVision ? { specialties: ['vision'] } : {})
      }
    ],
    failover: { cooldownMs: 15_000, maxAttempts: 1 },
    createdAt: 0,
    updatedAt: 0
  }
}

function makeFakeImages(slideIds: readonly string[]): RenderedSlideImage[] {
  const tinyPngBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  return slideIds.map((slideId, idx) => ({
    slideNumber: idx + 1,
    slideId,
    mediaType: 'image/png',
    dataBase64: tinyPngBase64
  }))
}

function makeDeckWithSlides(count: number) {
  return PelagoPresentationSpecSchema.parse({
    title: 'Multi-Slide Deck',
    themeId: 'nebula-aura-light',
    design: { requireCitations: false },
    slides: Array.from({ length: count }, (_, idx) => ({
      id: `s-${idx + 1}`,
      layout: idx === 0 ? 'cover' : 'summary',
      title: `Slide Heading ${idx + 1}`,
      bullets: idx === 0 ? undefined : [`Concise insight for section ${idx + 1}.`],
      citations: []
    }))
  })
}

describe('W2-05 Layer 4: 6-Slide Overlapping Vision QA Loop, >=85 Gate & Bounded Auto-Repair', () => {
  it('builds 6-slide overlapping batches (1..6, 5..10, 9..12) and merges overlapping slide scores with Math.min', async () => {
    const items = Array.from({ length: 10 }, (_, i) => `s-${i + 1}`)
    const batches = buildOverlappingReviewBatches(items)
    expect(batches).toEqual([
      ['s-1', 's-2', 's-3', 's-4', 's-5', 's-6'],
      ['s-5', 's-6', 's-7', 's-8', 's-9', 's-10']
    ])

    const spec = makeDeckWithSlides(10)
    const images = makeFakeImages(items)
    let callIdx = 0
    const completeIrText = vi.fn(async () => {
      callIdx += 1
      const batchIds = batches[callIdx - 1]!
      return {
        providerId: 'vision-prov',
        modelId: 'gpt-4o-vision',
        text: JSON.stringify({
          slides: batchIds.map((slideId) => ({
            slideId,
            // Batch 1 gives s-5 score 92; Batch 2 gives s-5 score 81 -> merged score MUST be 81 (<85 -> fail!).
            score: callIdx === 2 && slideId === 's-5' ? 81 : 92,
            issues:
              callIdx === 2 && slideId === 's-5'
                ? [
                    {
                      severity: 'major',
                      category: 'clipping',
                      description: 'Text near lower edge.',
                      suggestedRepair: 'Reduce font size by 2pt.'
                    }
                  ]
                : [],
            strengths: ['Clean hierarchy']
          })),
          deckIssues: []
        })
      }
    })

    const scorecard = await runPresentationVisualQa({
      spec,
      images,
      ctx: {
        modelFabricService: {
          completeIrText: completeIrText as never,
          store: {
            listProviders: async () => ({
              providers: [makeVisionProvider(true)],
              routeGroups: [],
              recoveredFromBackup: false
            })
          } as never
        },
        activeSelection: { providerId: 'vision-prov', modelId: 'gpt-4o-vision' },
        allowedTiers: ['economy', 'balanced', 'frontier']
      }
    })

    expect(completeIrText).toHaveBeenCalledTimes(2)
    expect(scorecard.status).toBe('failed')
    expect(scorecard.passingScore).toBe(85)
    const s5 = scorecard.slides.find((s) => s.slideId === 's-5')!
    expect(s5.score).toBe(81)
    expect(s5.passed).toBe(false)
  })

  it('detects skipped slides via anti-skip guard and fails with score 0 + review-integrity blocker', async () => {
    const spec = makeDeckWithSlides(3)
    const images = makeFakeImages(['s-1', 's-2', 's-3'])
    const completeIrText = vi.fn(async () => ({
      providerId: 'vision-prov',
      modelId: 'gpt-4o-vision',
      text: JSON.stringify({
        // Deliberately omit s-2!
        slides: [
          { slideId: 's-1', score: 94, issues: [], strengths: ['Strong cover'] },
          { slideId: 's-3', score: 90, issues: [], strengths: ['Clear summary'] }
        ],
        deckIssues: []
      })
    }))

    const scorecard = await runPresentationVisualQa({
      spec,
      images,
      ctx: {
        modelFabricService: {
          completeIrText: completeIrText as never,
          store: {
            listProviders: async () => ({
              providers: [makeVisionProvider(true)],
              routeGroups: [],
              recoveredFromBackup: false
            })
          } as never
        },
        allowedTiers: ['balanced']
      }
    })

    expect(scorecard.status).toBe('failed')
    const skipped = scorecard.slides.find((s) => s.slideId === 's-2')!
    expect(skipped.skipped).toBe(true)
    expect(skipped.score).toBe(0)
    expect(skipped.passed).toBe(false)
    expect(skipped.issues[0]?.category).toBe('review-integrity')
    expect(skipped.issues[0]?.severity).toBe('blocker')
  })

  it('runs bounded auto-repair pass when pass 1 scores <85 and passes on pass 2', async () => {
    const spec = makeDeckWithSlides(2)
    let pass = 0
    const completeIrText = vi.fn(async () => {
      pass += 1
      if (pass === 1) {
        return {
          providerId: 'vision-prov',
          modelId: 'gpt-4o-vision',
          text: JSON.stringify({
            slides: [
              { slideId: 's-1', score: 91, issues: [], strengths: ['Crisp cover'] },
              {
                slideId: 's-2',
                score: 74,
                issues: [
                  {
                    severity: 'major',
                    category: 'clipping',
                    description: 'Body text tightly packed.',
                    suggestedRepair: 'Reduce body font size and enable compact spacing.'
                  }
                ],
                strengths: []
              }
            ],
            deckIssues: []
          })
        }
      }
      return {
        providerId: 'vision-prov',
        modelId: 'gpt-4o-vision',
        text: JSON.stringify({
          slides: [
            { slideId: 's-1', score: 92, issues: [], strengths: ['Crisp cover'] },
            { slideId: 's-2', score: 89, issues: [], strengths: ['Improved spacing'] }
          ],
          deckIssues: []
        })
      }
    })

    const result = await compileAndVerifyPresentation({
      rawSpec: spec,
      runVisualQa: true,
      maxRepairPasses: 2,
      customRenderer: async ({ slideIds }) => ({
        ok: true,
        status: 'ready',
        rendererPath: '/mock/soffice',
        images: makeFakeImages(slideIds)
      }),
      visionQa: {
        modelFabricService: {
          completeIrText: completeIrText as never,
          store: {
            listProviders: async () => ({
              providers: [makeVisionProvider(true)],
              routeGroups: [],
              recoveredFromBackup: false
            })
          } as never
        },
        allowedTiers: ['balanced']
      }
    })

    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.qaScorecard.status).toBe('passed')
      expect(result.qaScorecard.passesCompleted).toBe(2)
      expect(result.qaScorecard.repairAppliedCount).toBe(1)
      expect(result.qaScorecard.overallScore).toBeGreaterThanOrEqual(85)
      expect(result.spec.revision).toBe(2)
      expect(result.spec.slides[1]?.overrides?.compactSpacing).toBe(true)
    }
  })

  it('degrades gracefully when LibreOffice is absent, vision model is text-only (fail-closed), or budget is hard-locked', async () => {
    const spec = makeDeckWithSlides(2)

    // 1. LibreOffice absent -> clean degraded scorecard, valid compiled PPTX still delivered.
    const noLo = await compileAndVerifyPresentation({
      rawSpec: spec,
      runVisualQa: true,
      customRenderer: async () => ({
        ok: false,
        status: 'libreoffice_unavailable',
        reason: 'LibreOffice not installed on headless test host.'
      })
    })
    expect(noLo.ok).toBe(true)
    if (noLo.ok) {
      expect(noLo.qaScorecard.status).toBe('degraded')
      expect(noLo.qaScorecard.rendererStatus).toBe('libreoffice_unavailable')
      expect(noLo.compiled.byteLength).toBeGreaterThan(1_000)
    }

    // 2. Text-only model (`supportsVision: false`) -> fail-closed refusal to degraded status, zero upstream calls.
    const textOnlySpy = vi.fn()
    const noVision = await runPresentationVisualQa({
      spec,
      images: makeFakeImages(['s-1', 's-2']),
      ctx: {
        modelFabricService: {
          completeIrText: textOnlySpy as never,
          store: {
            listProviders: async () => ({
              providers: [makeVisionProvider(false)],
              routeGroups: [],
              recoveredFromBackup: false
            })
          } as never
        },
        activeSelection: { providerId: 'vision-prov', modelId: 'deepseek-chat' },
        allowedTiers: ['balanced']
      }
    })
    expect(noVision.status).toBe('degraded')
    expect(noVision.degradedReason).toContain('supportsVision=true')
    expect(textOnlySpy).not.toHaveBeenCalled()

    // 3. 3-tier budget hard lock -> zero upstream calls.
    const locked = await runPresentationVisualQa({
      spec,
      images: makeFakeImages(['s-1', 's-2']),
      ctx: {
        modelFabricService: {
          completeIrText: textOnlySpy as never,
          store: {
            listProviders: async () => ({
              providers: [makeVisionProvider(true)],
              routeGroups: [],
              recoveredFromBackup: false
            })
          } as never
        },
        checkBudgetHardLocked: () => 'Monthly USD budget reached 100%'
      }
    })
    expect(locked.status).toBe('degraded')
    expect(locked.degradedReason).toContain('budget hard lock')
    expect(textOnlySpy).not.toHaveBeenCalled()
  })

  it('enforces opt-in SHA-256 verification on LibreOffice downloads (never downloads without allowDownload: true)', async () => {
    const dir = await makeTempDir('lo-dl-')
    const dest = join(dir, 'lo.tar.xz')
    const fetchSpy = vi.fn()

    const blocked = await downloadVerifiedLibreOfficeArchive({
      spec: {
        version: '25.2',
        url: 'https://download.libreoffice.org/fake.tar.xz',
        expectedSha256: '0'.repeat(64),
        executableRelPath: 'program/soffice'
      },
      destinationPath: dest,
      allowDownload: false,
      fetchFn: fetchSpy as never
    })
    expect(blocked.ok).toBe(false)
    expect(fetchSpy).not.toHaveBeenCalled()

    const payload = Buffer.from('fake-libreoffice-archive', 'utf8')
    const validSha = createHash('sha256').update(payload).digest('hex')
    const mismatch = await downloadVerifiedLibreOfficeArchive({
      spec: {
        version: '25.2',
        url: 'https://download.libreoffice.org/fake.tar.xz',
        expectedSha256: 'f'.repeat(64),
        executableRelPath: 'program/soffice'
      },
      destinationPath: dest,
      allowDownload: true,
      fetchFn: (async () => new Response(payload, { status: 200 })) as never
    })
    expect(mismatch.ok).toBe(false)
    expect(existsSync(dest)).toBe(false)

    const matched = await downloadVerifiedLibreOfficeArchive({
      spec: {
        version: '25.2',
        url: 'https://download.libreoffice.org/fake.tar.xz',
        expectedSha256: validSha,
        executableRelPath: 'program/soffice'
      },
      destinationPath: dest,
      allowDownload: true,
      fetchFn: (async () => new Response(payload, { status: 200 })) as never
    })
    expect(matched.ok).toBe(true)
    expect(existsSync(dest)).toBe(true)
  })
})

describe('W2-05 End-to-End Pelago Direct Tools: generate_presentation & verify_presentation', () => {
  it('grounds against VerifiedArtifact, writes sandboxed .pptx, blocks traversal, and verifies output', async () => {
    const ws = await makeTempDir('pelago-pptx-ws-')
    await writeFile(join(ws, 'metrics.txt'), 'Revenue reached $42.5M with 91.2% retention.\n', 'utf8')
    const artifact = verifyClaimsDeterministically({
      title: 'Metrics Evidence',
      producerKind: 'pelago_direct',
      source: {
        kind: 'file',
        label: 'metrics.txt',
        text: 'Revenue reached $42.5M with 91.2% retention.\n'
      },
      claims: [
        { extractionClass: 'metric', extractionText: 'Revenue reached $42.5M with 91.2% retention.' }
      ]
    })

    const baseCtx = {
      launchDirectory: ws,
      sessionId: 'sess-pptx-e2e',
      actsForOwner: true,
      loadVerifiedArtifact: async (id: string) => (id === artifact.artifactId ? artifact : null)
    }

    const deckSpec = {
      title: 'Revenue Deck',
      themeId: 'corporate-clean',
      slides: [
        {
          id: 'cover',
          layout: 'cover',
          title: 'Revenue Performance',
          citations: []
        },
        {
          id: 'metrics',
          layout: 'kpi-grid',
          title: 'Verified Growth',
          kpis: [
            { label: 'Revenue', value: '$42.5M', tone: 'positive' },
            { label: 'Retention', value: '91.2%', tone: 'positive' }
          ],
          citations: [
            {
              claimText: 'Revenue reached $42.5M with 91.2% retention.',
              sourceLabel: 'metrics.txt',
              artifactId: artifact.artifactId,
              spanId: 'sp_1',
              lineStart: 1,
              lineEnd: 1
            }
          ]
        }
      ]
    }

    // Traversal attempt MUST be blocked by Pelago path sandbox.
    const escaped = await executeDirectSandboxedTool(
      'generate_presentation',
      {
        output_path: '../escape.pptx',
        spec: deckSpec,
        artifact_ids: [artifact.artifactId],
        run_visual_qa: false
      },
      baseCtx
    )
    expect(escaped.isError).toBe(true)
    expect(escaped.text).toMatch(/escapes workspace/i)

    // Valid sandboxed write succeeds and returns PreviewMetadata.
    const generated = await executeDirectSandboxedTool(
      'generate_presentation',
      {
        output_path: 'deliverables/revenue-review.pptx',
        spec: deckSpec,
        artifact_ids: [artifact.artifactId],
        run_visual_qa: false
      },
      baseCtx
    )
    expect(generated.isError).toBe(false)
    expect(generated.text).toContain('Generated presentation: deliverables/revenue-review.pptx')
    expect(generated.text).toContain('PreviewMetadata:')
    expect(existsSync(join(ws, 'deliverables', 'revenue-review.pptx'))).toBe(true)

    // Verify generated PPTX via verify_presentation tool.
    const verified = await executeDirectSandboxedTool(
      'verify_presentation',
      {
        path: 'deliverables/revenue-review.pptx',
        artifact_ids: [artifact.artifactId],
        run_visual_qa: false
      },
      baseCtx
    )
    expect(verified.isError).toBe(false)
    expect(verified.text).toContain('OOXML valid')
    expect(verified.text).toContain('Numeric grounding valid: true')
    expect(generated.text).toContain('Verified citations: 1 of 1')
  })

  it('calls nothing verified when no source was given', async () => {
    const ws = await makeTempDir('pelago-pptx-ws-')
    const ctx = { launchDirectory: ws, sessionId: 'sess-pptx-bare', actsForOwner: true }
    const citations = ['Sales rose by 40%.', 'Rent fell by 12%.'].map((claimText) => ({
      claimText,
      sourceLabel: 'a report that does not exist.pdf'
    }))
    const generated = await executeDirectSandboxedTool(
      'generate_presentation',
      {
        output_path: 'bare.pptx',
        spec: {
          title: 'Bare Deck',
          themeId: 'corporate-clean',
          slides: [
            { id: 'cover', layout: 'cover', title: 'Bare', citations: [] },
            { id: 'sum', layout: 'summary', title: 'Results', bullets: ['Sales rose by 40%'], citations }
          ]
        },
        run_visual_qa: false
      },
      ctx
    )
    expect(generated.isError, generated.text).toBe(false)
    expect(generated.text).not.toContain('Verified citations')
    expect(generated.text).toContain('2 citation(s) are only labels')
    expect(generated.text).toContain('"groundedCitationCount":0')
    const verified = await executeDirectSandboxedTool(
      'verify_presentation',
      { path: 'bare.pptx', run_visual_qa: false },
      ctx
    )
    expect(verified.text).toContain('Numbers: not checked')
    expect(verified.text).not.toContain('Numeric grounding valid')
  })
})
