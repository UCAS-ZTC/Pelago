// Boundary-aware chunked grounded extraction over Model Fabric `completeIrText`.
import { randomUUID } from 'node:crypto'
import {
  isSafeModelFabricModelId,
  isSafeModelFabricProviderId
} from '../../shared/model-fabric/model-fabric-identifiers'
import { isManagedModelFabricAgent } from '../../shared/model-fabric/model-fabric-harness-capabilities'
import type { ModelFabricSelection } from '../../shared/model-fabric/model-fabric-schemas'
import { resolveModelClassification } from '../../shared/ztc-bots/pelago-model-registry-defaults'
import type { PelagoRoutableTier } from '../../shared/ztc-bots/pelago-model-registry-schema'
import type {
  PelagoGroundingSpan,
  PelagoVerifiedArtifact
} from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { readModelCatalogOverrides } from '../bots/pelago-model-routing/pelago-model-registry-store'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import { isLocalModelFabricProvider } from '../model-fabric/model-fabric-usage-costing'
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
  allowedTiers?: readonly PelagoRoutableTier[]
  modelFabricService: ModelFabricRuntimeService
  dryRun?: boolean
  checkBudgetHardLocked?: () => Promise<string | null> | string | null
  signal?: AbortSignal
}

async function resolveExtractionModelSelection(
  svc: ModelFabricRuntimeService,
  modelSpec?: string,
  allowedTiers?: readonly PelagoRoutableTier[]
): Promise<{
  selection: ModelFabricSelection
  tier: PelagoRoutableTier
  agent: 'claude' | 'codex'
}> {
  const [snapshot, overrides] = await Promise.all([
    svc.store.listProviders(),
    readModelCatalogOverrides().catch(() => [])
  ])
  const readyProviders = snapshot.providers
    .filter(
      (p) =>
        p.enabled &&
        p.models.length > 0 &&
        (p.authHeaderMode === 'none' || p.keys.some((k) => k.enabled))
    )
    .toSorted(
      (a, b) => (isLocalModelFabricProvider(a) ? 0 : 1) - (isLocalModelFabricProvider(b) ? 0 : 1)
    )
  const agent: 'claude' | 'codex' = isManagedModelFabricAgent('claude') ? 'claude' : 'codex'
  const tierAllowed = (tier: PelagoRoutableTier): boolean =>
    !allowedTiers || allowedTiers.includes(tier)

  const trimmedSpec = modelSpec?.trim()
  if (trimmedSpec) {
    const atIndex = trimmedSpec.indexOf('@')
    if (atIndex > 0) {
      const providerId = trimmedSpec.slice(0, atIndex).trim()
      const modelId = trimmedSpec.slice(atIndex + 1).trim()
      if (!isSafeModelFabricProviderId(providerId) || !isSafeModelFabricModelId(modelId)) {
        throw new Error(`Invalid modelSpec "${trimmedSpec}".`)
      }
      const provider = readyProviders.find((p) => p.id === providerId)
      if (!provider) {
        throw new Error(`Model Fabric provider "${providerId}" is not enabled or ready.`)
      }
      const listed = provider.models.find((m) => m.id === modelId)
      if (!listed || listed.enabled === false) {
        throw new Error(
          `Model "${modelId}" on provider "${providerId}" is unavailable or disabled.`
        )
      }
      const resolved = resolveModelClassification(agent, modelId, overrides, provider.id, {
        ...(listed?.tier ? { tier: listed.tier } : {}),
        billingKind: isLocalModelFabricProvider(provider) ? 'local' : 'api'
      })
      if (resolved.tier === 'excluded' || !tierAllowed(resolved.tier)) {
        throw new Error(
          `Model "${trimmedSpec}" (${resolved.tier}) is disallowed by bot model policy.`
        )
      }
      return { selection: { providerId: provider.id, modelId }, tier: resolved.tier, agent }
    }
    if (!isSafeModelFabricModelId(trimmedSpec)) {
      throw new Error(`Invalid modelSpec "${trimmedSpec}".`)
    }
    for (const provider of readyProviders) {
      const hit = provider.models.find((m) => m.enabled !== false && m.id === trimmedSpec)
      if (hit) {
        const resolved = resolveModelClassification(agent, hit.id, overrides, provider.id, {
          ...(hit.tier ? { tier: hit.tier } : {}),
          billingKind: isLocalModelFabricProvider(provider) ? 'local' : 'api'
        })
        if (resolved.tier === 'excluded' || !tierAllowed(resolved.tier)) {
          throw new Error(
            `Model "${trimmedSpec}" (${resolved.tier}) is disallowed by bot model policy.`
          )
        }
        return {
          selection: { providerId: provider.id, modelId: hit.id },
          tier: resolved.tier,
          agent
        }
      }
    }
    throw new Error(
      `Requested modelSpec "${trimmedSpec}" was not found on any ready Model Fabric provider.`
    )
  }

  for (const tierPref of ['economy', 'balanced', 'frontier'] as const) {
    if (!tierAllowed(tierPref)) {
      continue
    }
    for (const provider of readyProviders) {
      const isLocal = isLocalModelFabricProvider(provider)
      const hit = provider.models.find((m) => {
        if (m.enabled === false || !m.id.trim()) {
          return false
        }
        const resolved = resolveModelClassification(agent, m.id, overrides, provider.id, {
          ...(m.tier ? { tier: m.tier } : {}),
          billingKind: isLocal ? 'local' : 'api'
        })
        return resolved.tier === tierPref
      })
      if (hit) {
        return { selection: { providerId: provider.id, modelId: hit.id }, tier: tierPref, agent }
      }
    }
  }

  throw new Error(
    'No ready Model Fabric provider matching the bot model policy is configured for LLM extraction. Configure a provider in Shared Brain -> Model Routing, or use 0-Token verification (`pelago.artifacts.verify`).'
  )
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
    request.allowedTiers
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
