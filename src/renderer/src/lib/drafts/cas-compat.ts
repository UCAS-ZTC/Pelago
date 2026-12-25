// Session-scoped compatibility cache for pre-CAS remote orcad hosts that reject strictObject signature keys.

const preCasRemoteHosts = new Set<string>()

function cacheKey(surface: 'topic' | 'dept-memory' | 'channel-purpose', environmentId: string): string {
  return `${surface}:${environmentId}`
}

export function isRemoteHostPreCas(
  surface: 'topic' | 'dept-memory' | 'channel-purpose',
  environmentId: string
): boolean {
  return preCasRemoteHosts.has(cacheKey(surface, environmentId))
}

export function markRemoteHostPreCas(
  surface: 'topic' | 'dept-memory' | 'channel-purpose',
  environmentId: string
): void {
  preCasRemoteHosts.add(cacheKey(surface, environmentId))
}

export function isUnrecognizedExpectedSigError(error: unknown, fieldName: string): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '')
  if (!message.includes(fieldName)) {
    return false
  }
  return /unrecognized|unknown|invalid_arguments|invalid argument|unexpected|additional/i.test(message)
}

export function resetPreCasRemoteHostsForTest(): void {
  preCasRemoteHosts.clear()
}
