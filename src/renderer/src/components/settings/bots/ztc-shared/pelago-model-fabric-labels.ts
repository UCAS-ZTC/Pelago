// Localized display labels, validation mappers, and safe provider-ID slug helper for Model Fabric UI.
import type { Translate } from '@/i18n/use-translate'
import {
  isSafeModelFabricProviderId,
  MODEL_FABRIC_AUTH_MODES,
  MODEL_FABRIC_PROTOCOLS
} from '../../../../../../shared/model-fabric/model-fabric-identifiers'
import type { ModelFabricPreset } from '../../../../../../shared/model-fabric/model-fabric-presets'
import {
  MODEL_FABRIC_CACHE_AFFINITY_MODES,
  MODEL_FABRIC_KEY_STRATEGIES,
  MODEL_FABRIC_ROUTE_STRATEGIES,
  isReservedRouteGroupProviderId,
  resolveDefaultCacheAffinity,
  type ModelFabricAuthMode,
  type ModelFabricCacheAffinityMode,
  type ModelFabricKeyStrategy,
  type ModelFabricLearnedAuthMode,
  type ModelFabricProtocol,
  type ModelFabricProvider,
  type ModelFabricRouteStrategy
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import type { SecretAtRestProtection } from '../../../../../../shared/secure-storage/secret-at-rest-protection'

/** AA-compliant destructive text token on tinted Archipelago light/dark surfaces. */
export const DESTRUCTIVE_TEXT_CLASS =
  'text-[color-mix(in_srgb,var(--destructive)_82%,var(--foreground))]'

export function isLegacyModelFabricRpcError(err: unknown): boolean {
  if (err && typeof err === 'object' && 'code' in err) {
    if (err.code === 'method_not_found' || err.code === -32601) {
      return true
    }
  }
  const msg = err instanceof Error ? err.message : String(err)
  return /method_not_found|unknown method|not implemented/i.test(msg)
}

export function parseModelFabricProtocol(value: string): ModelFabricProtocol | undefined {
  return MODEL_FABRIC_PROTOCOLS.find((item) => item === value)
}

export function parseModelFabricAuthMode(value: string): ModelFabricAuthMode | undefined {
  return MODEL_FABRIC_AUTH_MODES.find((item) => item === value)
}

export function parseModelFabricKeyStrategy(value: string): ModelFabricKeyStrategy | undefined {
  return MODEL_FABRIC_KEY_STRATEGIES.find((item) => item === value)
}

export function parseModelFabricRouteStrategy(value: string): ModelFabricRouteStrategy | undefined {
  return MODEL_FABRIC_ROUTE_STRATEGIES.find((item) => item === value)
}

export function parseModelFabricCacheAffinity(
  value: string
): ModelFabricCacheAffinityMode | 'auto' | undefined {
  if (value === 'auto') {
    return 'auto'
  }
  return MODEL_FABRIC_CACHE_AFFINITY_MODES.find((item) => item === value)
}

export function modelFabricKeyStrategyLabel(
  t: Translate,
  strategy: ModelFabricKeyStrategy
): string {
  switch (strategy) {
    case 'order':
      return t('pelago.modelFabric.strategy.order', 'Order')
    case 'rotate':
      return t('pelago.modelFabric.strategy.rotate', 'Rotate')
    case 'smart':
      return t('pelago.modelFabric.strategy.smart', 'Smart')
    case 'pace':
      return t('pelago.modelFabric.strategy.pace', 'Pace')
  }
}

export function modelFabricRouteStrategyLabel(
  t: Translate,
  strategy: ModelFabricRouteStrategy
): string {
  if (strategy === 'cheapest') {
    return t('pelago.modelFabric.strategy.cheapest', 'Cheapest')
  }
  return modelFabricKeyStrategyLabel(t, strategy)
}

export function modelFabricKeyStrategyHint(t: Translate, strategy: ModelFabricKeyStrategy): string {
  switch (strategy) {
    case 'order':
      return t(
        'pelago.modelFabric.keys.failoverHint',
        'Tried top-to-bottom. On 429/5xx before the first byte, the next enabled key takes over automatically.'
      )
    case 'rotate':
      return t(
        'pelago.modelFabric.keys.rotateHint',
        'Round-robin across healthy keys while keeping active sessions sticky when cache affinity is on.'
      )
    case 'smart':
      return t(
        'pelago.modelFabric.keys.smartHint',
        'Ranks healthy keys by rate-limit headroom, EWMA TTFB latency, in-flight load, and recent errors.'
      )
    case 'pace':
      return t(
        'pelago.modelFabric.keys.paceHint',
        'Uses official rate-limit headers to spread load and waits up to 5s when all keys are near reset.'
      )
  }
}

export function modelFabricCacheAffinityLabel(
  t: Translate,
  mode: ModelFabricCacheAffinityMode | 'auto',
  strategy: ModelFabricRouteStrategy = 'order'
): string {
  switch (mode) {
    case 'auto': {
      const def = resolveDefaultCacheAffinity(strategy)
      const defLabel = modelFabricCacheAffinityLabel(t, def, strategy)
      return t('pelago.modelFabric.affinity.auto', 'Auto ({{mode}})', { mode: defLabel })
    }
    case 'off':
      return t('pelago.modelFabric.affinity.off', 'Off')
    case 'session':
      return t('pelago.modelFabric.affinity.session', 'Session (5m / 1h TTL)')
    case 'prefix':
      return t('pelago.modelFabric.affinity.prefix', 'Prompt prefix hash')
  }
}

export function buildUniqueRouteGroupId(seed: string, existingIds: ReadonlySet<string>): string {
  const base = buildUniqueProviderId(seed, existingIds, 'group')
  if (!isReservedRouteGroupProviderId(base)) {
    return base
  }
  return buildUniqueProviderId('route-group', existingIds, 'route-group')
}

export function modelFabricPresetLabel(t: Translate, preset: ModelFabricPreset): string {
  switch (preset.id) {
    case 'magpie-local':
      return t('pelago.modelFabric.preset.magpie-local', preset.label)
    case 'dashscope':
      return t('pelago.modelFabric.preset.dashscope', preset.label)
    case 'zhipu':
      return t('pelago.modelFabric.preset.zhipu', preset.label)
    case 'moonshot':
      return t('pelago.modelFabric.preset.moonshot', preset.label)
    case 'volcengine':
      return t('pelago.modelFabric.preset.volcengine', preset.label)
    case 'custom':
      return t('pelago.modelFabric.preset.custom', preset.label)
    default:
      return preset.label
  }
}

export function modelFabricProtocolLabel(t: Translate, protocol: ModelFabricProtocol): string {
  switch (protocol) {
    case 'openai-chat':
      return t('pelago.modelFabric.protocol.openaiChat', 'OpenAI Chat')
    case 'anthropic-messages':
      return t('pelago.modelFabric.protocol.anthropic', 'Anthropic Messages')
    case 'openai-responses':
      return t('pelago.modelFabric.protocol.openaiResponses', 'OpenAI Responses')
    case 'gemini':
      return t('pelago.modelFabric.protocol.gemini', 'Gemini')
  }
}

export function modelFabricAuthModeLabel(t: Translate, mode: ModelFabricAuthMode): string {
  switch (mode) {
    case 'auto':
      return t('pelago.modelFabric.auth.auto', 'Auto (detect header)')
    case 'bearer':
      return t('pelago.modelFabric.auth.bearer', 'Authorization: Bearer')
    case 'x-api-key':
      return t('pelago.modelFabric.auth.xApiKey', 'x-api-key')
    case 'x-goog-api-key':
      return t('pelago.modelFabric.auth.xGoogApiKey', 'x-goog-api-key')
    case 'none':
      return t('pelago.modelFabric.auth.none', 'None (no API key)')
  }
}

export function localizeUrlValidationReason(t: Translate, reason: string): string {
  if (/control characters/i.test(reason)) {
    return t(
      'pelago.modelFabric.validation.urlControlChars',
      'Base URL cannot contain control characters.'
    )
  }
  if (/required/i.test(reason)) {
    return t('pelago.modelFabric.validation.urlRequired', 'Base URL is required.')
  }
  if (/maximum length/i.test(reason)) {
    return t('pelago.modelFabric.validation.urlTooLong', 'Base URL exceeds maximum length.')
  }
  if (/only http/i.test(reason)) {
    return t(
      'pelago.modelFabric.validation.urlScheme',
      'Only http:// and https:// base URLs are supported.'
    )
  }
  if (/credentials/i.test(reason)) {
    return t(
      'pelago.modelFabric.validation.urlCredentials',
      'Base URL must not contain embedded credentials.'
    )
  }
  if (/query|fragment/i.test(reason)) {
    return t(
      'pelago.modelFabric.validation.urlQueryOrFragment',
      'Base URL must not include query parameters or fragments.'
    )
  }
  if (/hostname/i.test(reason)) {
    return t(
      'pelago.modelFabric.validation.urlForbiddenHost',
      'Base URL hostname is not permitted.'
    )
  }
  return t(
    'pelago.modelFabric.validation.urlInvalid',
    'Base URL must be a valid http:// or https:// URL.'
  )
}

export function localizeKeyValidationError(t: Translate, reason: string): string {
  if (/control/i.test(reason)) {
    return t(
      'pelago.modelFabric.validation.keyControlChars',
      'API key cannot contain control characters or newlines.'
    )
  }
  if (/empty/i.test(reason)) {
    return t('pelago.modelFabric.validation.keyEmpty', 'API key cannot be empty.')
  }
  if (/whitespace/i.test(reason)) {
    return t('pelago.modelFabric.validation.keyWhitespace', 'API key cannot contain whitespace.')
  }
  if (/exceeds/i.test(reason)) {
    return t('pelago.modelFabric.validation.keyTooLong', 'API key exceeds maximum length.')
  }
  return reason
}

export function modelFabricLearnedHeaderLabel(mode: ModelFabricLearnedAuthMode): string {
  return mode === 'x-api-key' ? 'x-api-key' : 'Bearer'
}

export function vaultProtectionLabel(
  t: Translate,
  protection: SecretAtRestProtection | null
): string {
  if (protection === 'sealed') {
    return t('pelago.modelFabric.vault.sealed', 'OS Keyring Encrypted')
  }
  if (protection === 'plaintext') {
    return t('pelago.modelFabric.vault.plaintext', 'Local File (Unsealed)')
  }
  return t('pelago.modelFabric.vault.empty', 'Vault Empty')
}

export function countActiveProviderKeys(provider: ModelFabricProvider): number {
  return provider.keys.filter((key) => key.enabled).length
}

export function providerNeedsApiKey(provider: ModelFabricProvider): boolean {
  return provider.authHeaderMode !== 'none' && countActiveProviderKeys(provider) === 0
}

export function buildUniqueProviderId(
  seed: string,
  existingIds: ReadonlySet<string>,
  fallback = 'provider'
): string {
  const cleaned = seed
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[^a-z0-9]+|[-_]+$/g, '')
    .slice(0, 48)
  const base = cleaned && isSafeModelFabricProviderId(cleaned) ? cleaned : fallback
  if (!existingIds.has(base)) {
    return base
  }
  for (let idx = 2; idx < 1000; idx += 1) {
    const candidate = `${base.slice(0, 56)}-${idx}`
    if (!existingIds.has(candidate) && isSafeModelFabricProviderId(candidate)) {
      return candidate
    }
  }
  return `${base.slice(0, 50)}-${Date.now().toString(36)}`
}

export function modelFabricTargetKey(
  target: { kind: string; environmentId?: string } | undefined
): string {
  return target?.kind === 'environment' && target.environmentId
    ? `env:${target.environmentId}`
    : 'local'
}
