// Passive token-usage & Anthropic cache-tier signal extractors for non-stream JSON and SSE frames.
import type { ModelFabricProtocol } from '../../shared/model-fabric/model-fabric-identifiers'
import { extractAnthropicUsage } from './model-fabric-anthropic-response-codec'
import {
  extractAnthropicCacheSignal,
  type ModelFabricCacheSignal
} from './model-fabric-cache-signal'
import { extractGeminiUsage } from './model-fabric-gemini-response-codec'
import {
  emptyIrUsage,
  hasAnyIrUsage,
  isJsonRecord,
  type ModelFabricIrUsage
} from './model-fabric-ir-types'
import { extractOpenAiUsage } from './model-fabric-openai-response-codec'

function mergeUsageMax(target: ModelFabricIrUsage, sample: ModelFabricIrUsage): void {
  target.inputTokens = Math.max(target.inputTokens, sample.inputTokens)
  target.outputTokens = Math.max(target.outputTokens, sample.outputTokens)
  target.cacheReadTokens = Math.max(target.cacheReadTokens, sample.cacheReadTokens)
  target.cacheCreationTokens = Math.max(target.cacheCreationTokens, sample.cacheCreationTokens)
}

function mergeCumulativePrompt(target: ModelFabricIrUsage, sample: ModelFabricIrUsage): void {
  const maxPrompt = Math.max(
    target.inputTokens + target.cacheReadTokens,
    sample.inputTokens + sample.cacheReadTokens
  )
  target.cacheReadTokens = Math.max(target.cacheReadTokens, sample.cacheReadTokens)
  target.inputTokens = Math.max(0, maxPrompt - target.cacheReadTokens)
  target.outputTokens = Math.max(target.outputTokens, sample.outputTokens)
  target.cacheCreationTokens = Math.max(target.cacheCreationTokens, sample.cacheCreationTokens)
}

/** Extracts exact token usage from a non-streaming JSON body of any of the 4 supported dialects. */
export function extractJsonBodyUsage(
  body: unknown,
  protocol: ModelFabricProtocol
): ModelFabricIrUsage | null {
  if (protocol === 'gemini' && Array.isArray(body)) {
    const acc = emptyIrUsage()
    for (const item of body) {
      if (isJsonRecord(item) && item.usageMetadata) {
        mergeCumulativePrompt(acc, extractGeminiUsage(item.usageMetadata))
      }
    }
    return hasAnyIrUsage(acc) ? acc : null
  }
  if (!isJsonRecord(body)) {
    return null
  }
  const usage =
    protocol === 'anthropic-messages'
      ? extractAnthropicUsage(body.usage)
      : protocol === 'gemini'
        ? extractGeminiUsage(body.usageMetadata)
        : extractOpenAiUsage(body.usage)
  return hasAnyIrUsage(usage) ? usage : null
}

/** Extracts Anthropic 5m/1h cache-creation sidecar breakdown from a non-streaming JSON payload. */
export function extractJsonCacheSignal(
  body: unknown,
  protocol: ModelFabricProtocol
): ModelFabricCacheSignal | null {
  return protocol === 'anthropic-messages' && isJsonRecord(body)
    ? extractAnthropicCacheSignal(body.usage)
    : null
}

/** Passively sniffs usage & Anthropic cache-tier signals from a single SSE `data:` payload. */
export function sniffSseDataUsage(
  data: string,
  protocol: ModelFabricProtocol,
  acc: ModelFabricIrUsage,
  onCacheSignal?: (sig: ModelFabricCacheSignal) => void
): void {
  const trimmed = data.trim()
  if (!trimmed || trimmed === '[DONE]') {
    return
  }
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (!isJsonRecord(parsed)) {
      return
    }
    if (protocol === 'anthropic-messages') {
      const msgUsage = isJsonRecord(parsed.message) ? parsed.message.usage : undefined
      for (const raw of [msgUsage, parsed.usage]) {
        if (!raw) {
          continue
        }
        mergeUsageMax(acc, extractAnthropicUsage(raw))
        const sig = extractAnthropicCacheSignal(raw)
        if (sig) {
          onCacheSignal?.(sig)
        }
      }
    } else if (protocol === 'openai-responses') {
      if (isJsonRecord(parsed.response) && parsed.response.usage) {
        mergeUsageMax(acc, extractOpenAiUsage(parsed.response.usage))
      }
      if (parsed.usage) {
        mergeUsageMax(acc, extractOpenAiUsage(parsed.usage))
      }
    } else if (protocol === 'gemini') {
      if (parsed.usageMetadata) {
        mergeCumulativePrompt(acc, extractGeminiUsage(parsed.usageMetadata))
      }
    } else if (parsed.usage) {
      mergeCumulativePrompt(acc, extractOpenAiUsage(parsed.usage))
    }
  } catch {
    // Non-JSON SSE frame ignored during passive telemetry sniffing.
  }
}
