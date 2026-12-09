// Non-ReDoS wildcard matcher & precedence resolver for scoped (`agent@provider::model`) overrides.
import type { PelagoModelClassificationOverride } from './pelago-model-registry-schema'

/** Iterative case-insensitive wildcard matcher supporting `*` and `?` with zero regex backtracking. */
export function matchModelGlob(pattern: string, candidate: string): boolean {
  const p = pattern.trim().toLowerCase()
  const s = candidate.trim().toLowerCase()
  let pi = 0
  let si = 0
  let starIdx = -1
  let matchIdx = 0
  while (si < s.length) {
    if (pi < p.length && (p[pi] === '?' || p[pi] === s[si])) {
      pi += 1
      si += 1
    } else if (pi < p.length && p[pi] === '*') {
      starIdx = pi
      matchIdx = si
      pi += 1
    } else if (starIdx !== -1) {
      pi = starIdx + 1
      matchIdx += 1
      si = matchIdx
    } else {
      return false
    }
  }
  while (pi < p.length && p[pi] === '*') {
    pi += 1
  }
  return pi === p.length
}

function globSpecificity(pattern: string): number {
  const trimmed = pattern.trim()
  const sep = trimmed.indexOf('::')
  const agentPart = sep === -1 ? '*' : trimmed.slice(0, sep)
  const modelPart = sep === -1 ? trimmed : trimmed.slice(sep + 2)
  let modelLiterals = 0
  for (const ch of modelPart) {
    if (ch !== '*' && ch !== '?') {
      modelLiterals += 1
    }
  }
  const atIdx = agentPart.indexOf('@')
  const baseAgent = atIdx === -1 ? agentPart : agentPart.slice(0, atIdx)
  const scopedProvider = atIdx === -1 ? undefined : agentPart.slice(atIdx + 1)
  const agentWeight = baseAgent !== '*' ? 2 : 0
  const providerWeight = scopedProvider === undefined ? 0 : scopedProvider === '*' ? 1 : 4
  return modelLiterals * 10 + providerWeight + agentWeight
}

function pickBestGlob(
  list: readonly PelagoModelClassificationOverride[]
): PelagoModelClassificationOverride | undefined {
  return list.toSorted((a, b) => {
    const diff = globSpecificity(b.pattern) - globSpecificity(a.pattern)
    return diff !== 0 ? diff : a.pattern.localeCompare(b.pattern)
  })[0]
}

function isScopedPattern(pattern: string): boolean {
  const sep = pattern.indexOf('::')
  return sep !== -1 && pattern.slice(0, sep).includes('@')
}

export function selectMatchingModelOverride(
  overrides: readonly PelagoModelClassificationOverride[],
  lowerKey: string,
  baseLowerKey: string,
  providerId?: string
): { entry: PelagoModelClassificationOverride; isExact: boolean } | null {
  const exactScoped = overrides.find(
    (e) => e.matchKind === 'exact' && e.pattern.trim().toLowerCase() === lowerKey
  )
  if (exactScoped) {
    return { entry: exactScoped, isExact: true }
  }
  if (providerId) {
    const globScoped = pickBestGlob(
      overrides.filter(
        (e) =>
          e.matchKind === 'glob' &&
          isScopedPattern(e.pattern) &&
          matchModelGlob(e.pattern, lowerKey)
      )
    )
    if (globScoped) {
      return { entry: globScoped, isExact: false }
    }
    const exactUnscoped = overrides.find(
      (e) => e.matchKind === 'exact' && e.pattern.trim().toLowerCase() === baseLowerKey
    )
    if (exactUnscoped) {
      return { entry: exactUnscoped, isExact: true }
    }
  }
  const globUnscoped = pickBestGlob(
    overrides.filter(
      (e) =>
        e.matchKind === 'glob' &&
        !isScopedPattern(e.pattern) &&
        (matchModelGlob(e.pattern, lowerKey) ||
          (providerId !== undefined && matchModelGlob(e.pattern, baseLowerKey)))
    )
  )
  return globUnscoped ? { entry: globUnscoped, isExact: false } : null
}
