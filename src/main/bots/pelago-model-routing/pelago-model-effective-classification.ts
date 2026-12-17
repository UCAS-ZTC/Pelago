// Effective model classification resolver supporting cross-harness provider-scoped overrides.
import type { BotAgent } from '../../../shared/bot-types'
import {
  resolveModelClassification,
  type ModelClassificationDefaultOverrides,
  type ResolvedModelClassification
} from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import type { PelagoModelClassificationOverride } from '../../../shared/ztc-bots/pelago-model-registry-schema'

/**
 * Resolves model classification while allowing Model Fabric provider-scoped overrides (`<harness>@<provider>::<model>`)
 * configured under another harness (e.g. Model Hub's primary harness row) to apply consistently across harnesses.
 */
export function resolveEffectiveModelClassification(
  agent: BotAgent,
  modelId: string,
  overrides: readonly PelagoModelClassificationOverride[],
  providerId?: string,
  defaultOverrides?: ModelClassificationDefaultOverrides,
  allowCrossHarnessProviderLookup = false
): ResolvedModelClassification {
  const direct = resolveModelClassification(agent, modelId, overrides, providerId, defaultOverrides)
  if (
    direct.source !== 'default' ||
    !allowCrossHarnessProviderLookup ||
    !providerId ||
    overrides.length === 0
  ) {
    return direct
  }
  const providerSuffix = `@${providerId.trim().toLowerCase()}::`
  const candidateAgents: string[] = []
  const seen = new Set<string>([agent])
  for (const ov of overrides) {
    const lower = ov.pattern.trim().toLowerCase()
    const atIdx = lower.indexOf(providerSuffix)
    if (atIdx <= 0) {
      continue
    }
    const candidateAgent = lower.slice(0, atIdx)
    if (!candidateAgent || candidateAgent === '*' || seen.has(candidateAgent)) {
      continue
    }
    seen.add(candidateAgent)
    if (candidateAgent === 'pelago-direct') {
      candidateAgents.unshift(candidateAgent)
    } else {
      candidateAgents.push(candidateAgent)
    }
  }
  for (const alt of candidateAgents) {
    const candidate = resolveModelClassification(
      alt as BotAgent,
      modelId,
      overrides,
      providerId,
      defaultOverrides
    )
    if (
      candidate.source !== 'default' &&
      candidate.matchedPattern?.trim().toLowerCase().includes(providerSuffix)
    ) {
      return candidate
    }
  }
  return direct
}
