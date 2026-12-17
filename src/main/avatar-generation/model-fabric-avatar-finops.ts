// Endpoint URL normalization, image-model matching, budget check, and FinOps accounting for Model Fabric avatars.
import { randomUUID } from 'node:crypto'
import { hasAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import type { GeneratedAvatarImage } from '../../shared/avatar-generation/avatar-generation-contract'
import { MAX_BOT_AVATAR_SOURCE_BYTES } from '../../shared/bot-avatar'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import { normalizeProviderBaseUrl } from '../../shared/model-fabric/model-fabric-url-normalization'
import { checkBotLayeredBudgetLockReason } from '../bots/pelago-model-routing/pelago-layered-budget'
import {
  estimateTokensFromChars,
  recordBotModelUsageSafe
} from '../bots/pelago-model-routing/pelago-model-usage-recorder'
import { isJsonRecord } from '../model-fabric/model-fabric-ir-types'
import {
  computeProviderModelCostUsd,
  isLocalModelFabricProvider
} from '../model-fabric/model-fabric-usage-costing'

const TRAILING_VERSION_SEGMENT_RE = /\/v\d+(?:beta\d*|alpha\d*)?(?:\/openai)?$/i

export const IMAGE_MODEL_PATTERN =
  /(?:^|\/)(?:gpt-image|dall-e|flux|grok-2-image|imagen|sdxl|sd3|stable-diffusion|qwen-image|kolors|wanx|cogview|seedream|ideogram|recraft)|(?:^|[-_/])image(?:[-_/.]|$)/i

export type AvatarBudgetLockChecker = () => Promise<string | null> | string | null
export type AvatarUsageRecorder = typeof recordBotModelUsageSafe

/** Builds an OpenAI-compatible `.../images/generations` URL, adding `/v1` when the gateway base lacks a version segment. */
export function buildImagesGenerationsUrl(provider: ModelFabricProvider): string | null {
  const normalized = normalizeProviderBaseUrl(provider.baseUrl, provider.protocol)
  if (!normalized.ok) {
    return null
  }
  const parsed = new URL(normalized.normalized)
  const basePath = parsed.pathname.replace(/\/+$/, '').replace(/\/images\/generations$/i, '')
  const hasVersion = TRAILING_VERSION_SEGMENT_RE.test(basePath)
  return `${parsed.origin}${basePath}${hasVersion ? '' : '/v1'}/images/generations`
}

export function detectImageMimeType(buf: Buffer): string | null {
  if (buf.byteLength < 12) {
    return null
  }
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png'
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg'
  }
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp'
  }
  return null
}

export function decodeBase64Avatar(rawB64: string): GeneratedAvatarImage | null {
  const trimmed = rawB64.trim()
  if (!trimmed) {
    return null
  }
  const bytes = Buffer.from(trimmed, 'base64')
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_BOT_AVATAR_SOURCE_BYTES) {
    return null
  }
  const mimeType = detectImageMimeType(bytes)
  return mimeType ? { mimeType, base64: bytes.toString('base64') } : null
}

/** Evaluates company layered hard budget caps before invoking an upstream image generator. */
export async function checkAvatarBudgetLock(
  overrideChecker?: AvatarBudgetLockChecker
): Promise<string | null> {
  const checker =
    overrideChecker ??
    (hasAppEnvironment() ? () => checkBotLayeredBudgetLockReason({ bot: null }) : null)
  if (!checker) {
    return null
  }
  try {
    return await checker()
  } catch {
    return 'Company budget check failed; failing closed.'
  }
}

function nonNegInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null
}

/** Records a completed Model Fabric avatar generation call in the FinOps ledger (best-effort). */
export async function recordAvatarGenerationUsage(params: {
  provider: ModelFabricProvider
  model: string
  prompt: string
  parsedResponse: unknown
  recordUsage?: AvatarUsageRecorder
}): Promise<boolean> {
  const { provider, model, prompt, parsedResponse } = params
  const usageRec =
    isJsonRecord(parsedResponse) && isJsonRecord(parsedResponse.usage) ? parsedResponse.usage : null
  const rawInput = nonNegInt(usageRec?.input_tokens) ?? nonNegInt(usageRec?.prompt_tokens)
  const rawOutput = nonNegInt(usageRec?.output_tokens) ?? nonNegInt(usageRec?.completion_tokens)
  const rawCacheRead = nonNegInt(usageRec?.cached_tokens) ?? 0
  const hasTelemetry = rawInput !== null || rawOutput !== null
  const inputTokens = rawInput ?? estimateTokensFromChars(prompt.length)
  const outputTokens = rawOutput ?? 0
  const entry = provider.models.find((m) => m.id.trim().toLowerCase() === model.toLowerCase())
  const tier = entry?.tier && entry.tier !== 'excluded' ? entry.tier : undefined
  const reportedCostUsd = hasTelemetry
    ? computeProviderModelCostUsd(entry, provider.protocol, {
        inputTokens,
        outputTokens,
        cacheReadTokens: rawCacheRead,
        cacheCreationTokens: 0
      })
    : undefined
  const recorder = params.recordUsage ?? recordBotModelUsageSafe
  return recorder({
    id: `avatar:${randomUUID()}`,
    bot: null,
    fallbackBotId: '__direct__',
    sessionId: `avatar:${provider.id}`,
    agent: 'pelago-direct',
    providerId: provider.id,
    model: `${provider.id}/${model}`,
    overrideLookupModel: model,
    tier,
    billingKindOverride: isLocalModelFabricProvider(provider) ? 'local' : 'api',
    isModelFabric: true,
    inputTokens,
    outputTokens,
    cacheReadTokens: rawCacheRead,
    reportedCostUsd,
    tokensEstimated: !hasTelemetry,
    routingSource: 'avatar-generation'
  }).catch(() => false)
}
