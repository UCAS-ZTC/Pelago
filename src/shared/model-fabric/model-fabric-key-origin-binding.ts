// Decides when a change to a provider's address or sign-in must drop its saved API keys.
import type { ModelFabricProvider } from './model-fabric-schemas'

export type ProviderKeyOriginBindingCheck = {
  requiresKeyReset: boolean
  reasons: string[]
  previousOrigin: string | null
  nextOrigin: string | null
}

function originOfUrl(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).origin.toLowerCase()
  } catch {
    return null
  }
}

/** Detects endpoint/auth/network changes that must NEVER silently migrate existing saved API keys. */
export function inspectProviderKeyOriginBinding(
  existing: ModelFabricProvider | null,
  next: {
    baseUrl: string
    protocol: ModelFabricProvider['protocol']
    authHeaderMode: ModelFabricProvider['authHeaderMode']
    allowPrivateNetwork: boolean
  }
): ProviderKeyOriginBindingCheck {
  const nextOrigin = originOfUrl(next.baseUrl)
  if (!existing) {
    return { requiresKeyReset: false, reasons: [], previousOrigin: null, nextOrigin }
  }
  const previousOrigin = originOfUrl(existing.baseUrl)
  const reasons: string[] = []
  if (previousOrigin !== nextOrigin) {
    reasons.push('origin_changed')
  }
  if (existing.protocol !== next.protocol) {
    reasons.push('protocol_changed')
  }
  if (existing.authHeaderMode !== next.authHeaderMode) {
    reasons.push('auth_header_mode_changed')
  }
  if (existing.allowPrivateNetwork !== true && next.allowPrivateNetwork === true) {
    reasons.push('allow_private_network_enabled')
  }
  return {
    requiresKeyReset: existing.keys.length > 0 && reasons.length > 0,
    reasons,
    previousOrigin,
    nextOrigin
  }
}
