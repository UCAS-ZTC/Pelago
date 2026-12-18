// Shared parser for Model Fabric and catalog modelSpec strings across pipelines, grounding, and routing.
import { isSafeModelFabricProviderId } from './model-fabric-identifiers'
import { PELAGO_ROUTE_GROUP_PROVIDER_ID } from './model-fabric-schemas'

export type ParsedModelSpecParts = {
  agent?: string
  providerId?: string
  modelId?: string
}

export type ParseModelSpecOptions = {
  /** Known Model Fabric provider IDs (enabled or disabled) used to disambiguate `<provider>/<model>` from bare slash model IDs. */
  knownProviderIds?: ReadonlySet<string>
  /** Known bare model IDs containing `/` (e.g. `anthropic/claude-3.5-sonnet` hosted on OpenRouter). */
  knownSlashModelIds?: ReadonlySet<string>
}

const DIRECT_AGENT_PREFIX = 'pelago-direct'

/**
 * Parses model specs emitted by `bot model catalog` or entered manually by users:
 * 1. `<agent>@<provider>::<model>` -> `{ agent, providerId, modelId }`
 * 2. `<provider>::<model>` -> `{ providerId, modelId }` (stripping `pelago-direct::`)
 * 3. `<provider>@<model>` -> `{ providerId, modelId }` (stripping `pelago-direct@`)
 * 4. `<provider>/<model>` -> `{ providerId, modelId }` (preserving known bare slash model IDs)
 * 5. `<model>` -> `{ modelId }`
 */
export function parseModelSpecParts(
  spec: string,
  options?: ParseModelSpecOptions
): ParsedModelSpecParts {
  const trimmed = spec.trim()
  if (!trimmed) {
    return {}
  }

  // 1 & 2. Catalog / scoped `::` format (`<agent>@<provider>::<model>` or `<provider>::<model>`).
  const doubleColonIdx = trimmed.indexOf('::')
  if (doubleColonIdx > 0 && doubleColonIdx < trimmed.length - 2) {
    const scope = trimmed.slice(0, doubleColonIdx).trim()
    const modelId = trimmed.slice(doubleColonIdx + 2).trim()
    if (scope && modelId) {
      const scopeAtIdx = scope.indexOf('@')
      if (scopeAtIdx > 0 && scopeAtIdx < scope.length - 1) {
        const agent = scope.slice(0, scopeAtIdx).trim()
        const providerId = scope.slice(scopeAtIdx + 1).trim()
        if (providerId) {
          return { ...(agent ? { agent } : {}), providerId, modelId }
        }
      }
      if (scope.toLowerCase() === DIRECT_AGENT_PREFIX) {
        return { agent: DIRECT_AGENT_PREFIX, modelId }
      }
      return { providerId: scope, modelId }
    }
  }

  // 3. Explicit `@` format (`<provider>@<model>`), taking precedence over `/` inside model IDs.
  const atIdx = trimmed.indexOf('@')
  if (atIdx > 0 && atIdx < trimmed.length - 1) {
    const left = trimmed.slice(0, atIdx).trim()
    const right = trimmed.slice(atIdx + 1).trim()
    if (left && right) {
      if (left.toLowerCase() === DIRECT_AGENT_PREFIX) {
        const inner = parseModelSpecParts(right, options)
        return { agent: DIRECT_AGENT_PREFIX, ...inner }
      }
      return { providerId: left, modelId: right }
    }
  }

  // 4. Slash format (`<provider>/<model>`), guarding bare model IDs that contain `/`.
  const slashIdx = trimmed.indexOf('/')
  if (slashIdx > 0 && slashIdx < trimmed.length - 1) {
    const first = trimmed.slice(0, slashIdx).trim()
    const rest = trimmed.slice(slashIdx + 1).trim()
    if (first && rest) {
      const isKnownProvider =
        first === PELAGO_ROUTE_GROUP_PROVIDER_ID || Boolean(options?.knownProviderIds?.has(first))
      const isKnownBareSlashModel = Boolean(options?.knownSlashModelIds?.has(trimmed))
      if (isKnownProvider || (!isKnownBareSlashModel && isSafeModelFabricProviderId(first))) {
        return { providerId: first, modelId: rest }
      }
    }
  }

  return { modelId: trimmed }
}
