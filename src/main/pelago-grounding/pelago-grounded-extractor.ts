// Boundary-aware chunked grounded extraction over Model Fabric `completeIrText`.
import { randomUUID } from 'node:crypto'
import type { PelagoRoutableTier } from '../../shared/ztc-bots/pelago-model-registry-schema'
import type {
  PelagoGroundingSpan,
  PelagoVerifiedArtifact
} from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import { chunkDocumentByBoundary } from './pelago-document-chunker'
import {
  alignClaimsAgainstText,
  parseRawExtractionClaims,
  resolveAndDeduplicateSpans
} from './pelago-extraction-resolver'
import {
  annotateSpansWithDocumentLocations,
  buildSanitizedSource,
  buildVerifiedArtifactRecord,
  scrubGroundingSpans,
  sha256Text,
  verifyClaimsDeterministically,
  type DeterministicVerifyRequest,
  type GroundingMetaInput,
  type GroundingSourceInput
} from './pelago-grounded-artifact-builder'
import { resolveExtractionModelSelection } from './pelago-grounded-model-selection'
import { computeLineStarts } from './pelago-grounding-tokenizer'

export {
  sha256Text,
  verifyClaimsDeterministically,
  type DeterministicVerifyRequest,
  type GroundingMetaInput,
  type GroundingSourceInput
}

const MAX_CHUNK_CONCURRENCY = 3

export type GroundedExtractionRequest = GroundingMetaInput & {
  source: GroundingSourceInput
  instructions: string
  classes?: readonly string[]
  passes?: 1 | 2
  modelSpec?: string
  preferredTier?: PelagoRoutableTier
  allowedTiers?: readonly PelagoRoutableTier[]
  modelFabricService: ModelFabricRuntimeService
  dryRun?: boolean
  checkBudgetHardLocked?: () => Promise<string | null> | string | null
  signal?: AbortSignal
}

function buildExtractionSystemPrompt(classes?: readonly string[]): string {
  const classHint =
    classes && classes.length > 0
      ? `Allowed extractionClass values: ${classes.join(', ')}.`
      : 'Use concise snake_case extractionClass names (e.g. metric, claim, entity, date, risk, quote).'
  return [
    'You are a precision source-grounded information extraction engine.',
    'Extract structured facts STRICTLY grounded in the provided SOURCE_DOCUMENT.',
    classHint,
    'Rules:',
    '1. Every `extractionText` MUST be copied VERBATIM as a contiguous substring from SOURCE_DOCUMENT. Never paraphrase, invent, or alter numbers/units.',
    '2. Return ONLY valid JSON matching: {"extractions":[{"extractionClass":"...","extractionText":"exact substring","attributes":{}}]}.',
    '3. If nothing matches the instructions in this chunk, return {"extractions":[]}.'
  ].join('\n')
}

async function runWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results = Array.from<R>({ length: items.length })
  let nextIdx = 0
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx
      nextIdx += 1
      results[idx] = await worker(items[idx]!)
    }
  })
  await Promise.all(runners)
  return results
}

/**
 * Runs boundary-aware chunked extraction via Model Fabric `completeIrText` + deterministic WordAligner
 * + multi-pass overlap deduplication, returning a ready-to-persist `PelagoVerifiedArtifact`.
 */
export async function extractGroundedWithModelFabric(
  request: GroundedExtractionRequest
): Promise<PelagoVerifiedArtifact> {
  const assertActiveAndUnlocked = async (): Promise<void> => {
    if (request.signal?.aborted) {
      throw new Error('Grounded extraction aborted.')
    }
    const lockReason = await request.checkBudgetHardLocked?.()
    if (lockReason) {
      throw new Error(lockReason)
    }
  }
  await assertActiveAndUnlocked()
  const vaultSecrets = request.vaultSecrets ?? []
  const { source, scrubbedText } = buildSanitizedSource(request.source, vaultSecrets)
  const resolvedModel = await resolveExtractionModelSelection(
    request.modelFabricService,
    request.modelSpec,
    request.allowedTiers,
    request.preferredTier
  )

  const chunks = chunkDocumentByBoundary(scrubbedText)
  const lineStarts = computeLineStarts(scrubbedText)
  const passes = request.passes === 2 ? 2 : 1
  const cleanClasses = request.classes?.map((c) => scrubDirectToolText(c, vaultSecrets))
  const cleanInstructions = scrubDirectToolText(request.instructions, vaultSecrets).slice(0, 4_000)
  const systemPrompt = buildExtractionSystemPrompt(cleanClasses)
  const allSpans: PelagoGroundingSpan[] = []
  let anySchemaInvalid = false
  let resolvedProviderId = resolvedModel.selection.providerId
  let resolvedModelId = resolvedModel.selection.modelId
  // Serialize chunks when a FinOps budget hard-lock guard is active so parallel chunks cannot overshoot caps.
  const chunkConcurrency = request.checkBudgetHardLocked ? 1 : MAX_CHUNK_CONCURRENCY

  for (let pass = 1; pass <= passes; pass += 1) {
    const passPromptPrefix =
      pass === 1
        ? `Instructions:\n${cleanInstructions}`
        : `Instructions (second recall pass — extract any missed grounded facts):\n${cleanInstructions}`

    const chunkSpansList = await runWithConcurrency(chunks, chunkConcurrency, async (chunk) => {
      await assertActiveAndUnlocked()
      const safeChunkText = chunk.text.replace(/<\/SOURCE_DOCUMENT>/gi, '<\\/SOURCE_DOCUMENT>')
      const res = await request.modelFabricService.completeIrText(
        {
          sessionId: request.sessionId ?? `pelago-extract:${randomUUID()}`,
          ...(!request.dryRun && request.producerBotId ? { botId: request.producerBotId } : {}),
          agent: resolvedModel.agent,
          selection: resolvedModel.selection,
          tier: resolvedModel.tier,
          routingSource: 'bot-self',
          explicit: Boolean(request.modelSpec),
          ...(request.signal ? { signal: request.signal } : {})
        },
        {
          model: resolvedModel.selection.modelId,
          system: [systemPrompt],
          messages: [
            {
              role: 'user',
              parts: [
                {
                  kind: 'text',
                  text: `${passPromptPrefix}\n\n<SOURCE_DOCUMENT>\n${safeChunkText}\n</SOURCE_DOCUMENT>`
                }
              ]
            }
          ],
          tools: [],
          responseFormat: { kind: 'json_object' },
          stream: false
        }
      )
      resolvedProviderId = res.providerId
      resolvedModelId = res.modelId
      const parsed = parseRawExtractionClaims(res.text)
      anySchemaInvalid ||= !parsed.schemaValid
      return alignClaimsAgainstText({
        fullSourceText: scrubbedText,
        sliceText: chunk.text,
        baseCharOffset: chunk.baseCharOffset,
        claims: parsed.claims,
        lineStarts
      })
    })

    for (const chunkSpans of chunkSpansList) {
      allSpans.push(...chunkSpans)
    }
  }

  const deduped = annotateSpansWithDocumentLocations(
    scrubGroundingSpans(resolveAndDeduplicateSpans(allSpans), vaultSecrets),
    source,
    scrubbedText,
    request.source.pageLineRanges
  )
  return buildVerifiedArtifactRecord({
    meta: request,
    source,
    spans: deduped,
    schemaValid: !anySchemaInvalid,
    modelUsed: {
      providerId: resolvedProviderId,
      modelId: resolvedModelId,
      tier: resolvedModel.tier
    }
  })
}
