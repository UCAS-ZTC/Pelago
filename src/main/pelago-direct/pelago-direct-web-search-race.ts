// Concurrent racing & true circuit-breaker execution for zero-key public web search providers.
import type { PelagoWebAccessPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import { evaluateWebDomainPolicy } from '../../shared/ztc-bots/pelago-web-access-policy'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import type { GuardedWebFetchOptions } from './pelago-direct-web-fetch-client'
import { guardedWebFetch } from './pelago-direct-web-fetch-client'
import {
  defaultZeroKeyProviderOrder,
  detectSearchAntiBotChallenge,
  detectSuspiciousEmptySearchHtml,
  hydrateWebSearchHealthOnce,
  partitionZeroKeyProvidersByHealth,
  recordSearchProviderFailure,
  recordSearchProviderSuccess,
  type ZeroKeySearchProviderId
} from './pelago-direct-web-search-health'

export type ZeroKeyParsedCandidate = { title: string; url: string; snippet: string }
export type ZeroKeyFilteredResult = { title: string; url: string; domain: string; snippet: string }

export type ZeroKeyRaceOutcome = {
  query: string
  effectiveQuery: string
  provider: ZeroKeySearchProviderId
  results: ZeroKeyFilteredResult[]
  filteredOutCount: number
}

export async function runZeroKeySearchProviders(input: {
  query: string
  effectiveQuery: string
  maxResults: number
  domainPolicy: Pick<PelagoWebAccessPolicy, 'allowedDomains' | 'blockedDomains'>
  effectivePolicy: Pick<PelagoWebAccessPolicy, 'allowedDomains' | 'blockedDomains'>
  allSecrets: readonly string[]
  signal?: AbortSignal
  fetchOptions?: Pick<GuardedWebFetchOptions, 'timeoutMs' | 'resolveDns' | 'customTransport'>
  providers: Readonly<
    Record<
      ZeroKeySearchProviderId,
      { rootDomain: string; url: string; parse: (html: string) => ZeroKeyParsedCandidate[] }
    >
  >
  filterCandidates: (
    candidates: readonly ZeroKeyParsedCandidate[]
  ) => { results: ZeroKeyFilteredResult[]; filteredOutCount: number }
}): Promise<ZeroKeyRaceOutcome> {
  await hydrateWebSearchHealthOnce()
  const errors: string[] = []
  let antiBotReason: string | undefined
  let fallbackOutcome: ZeroKeyRaceOutcome | null = null

  const baseOrder = defaultZeroKeyProviderOrder()
  const eligible = baseOrder.filter((id) => {
    const allowed = evaluateWebDomainPolicy(input.providers[id].rootDomain, {
      allowedDomains: [],
      blockedDomains: input.domainPolicy.blockedDomains
    }).allowed
    if (!allowed) {
      errors.push(`${id}: blocked by company denylist`)
    }
    return allowed
  })
  const { healthy, cooling } = partitionZeroKeyProvidersByHealth(eligible)

  type SingleAttempt =
    | { kind: 'hits'; outcome: ZeroKeyRaceOutcome }
    | { kind: 'empty'; outcome: ZeroKeyRaceOutcome }
    | { kind: 'error'; error: string; antiBot?: string }

  const runSingle = async (
    id: ZeroKeySearchProviderId,
    raceSignal?: AbortSignal
  ): Promise<SingleAttempt> => {
    const provider = input.providers[id]
    const merged = new AbortController()
    const onAbort = () => merged.abort(input.signal?.reason ?? raceSignal?.reason)
    if (input.signal?.aborted || raceSignal?.aborted) {
      onAbort()
    } else {
      input.signal?.addEventListener('abort', onAbort, { once: true })
      raceSignal?.addEventListener('abort', onAbort, { once: true })
    }
    const startedAt = Date.now()
    try {
      const res = await guardedWebFetch(provider.url, {
        domainPolicy: {
          allowedDomains: [provider.rootDomain],
          blockedDomains: input.domainPolicy.blockedDomains
        },
        enforceDomainPolicy: true,
        timeoutMs: input.fetchOptions?.timeoutMs ?? 12_000,
        maxBytes: 1_500_000,
        truncateOversizedText: true,
        vaultSecrets: input.allSecrets,
        signal: merged.signal,
        resolveDns: input.fetchOptions?.resolveDns,
        customTransport: input.fetchOptions?.customTransport
      })
      const challenge = detectSearchAntiBotChallenge(res.status, res.bodyText, id)
      if (res.status !== 200) {
        const reason = challenge.reason ?? `HTTP ${res.status}`
        recordSearchProviderFailure(id, reason)
        return {
          kind: 'error',
          error: `${id}: ${reason}`,
          ...(challenge.blocked ? { antiBot: reason } : {})
        }
      }
      const parsedCandidates = provider.parse(res.bodyText)
      if (parsedCandidates.length === 0) {
        const shellCheck = challenge.blocked
          ? challenge
          : detectSuspiciousEmptySearchHtml(res.bodyText, id)
        if (shellCheck.blocked) {
          const reason = shellCheck.reason ?? 'anti-bot challenge'
          recordSearchProviderFailure(id, reason)
          return { kind: 'error', error: `${id}: ${reason}`, antiBot: reason }
        }
      }
      recordSearchProviderSuccess(id, Date.now() - startedAt)
      const { results, filteredOutCount } = input.filterCandidates(parsedCandidates)
      const outcome: ZeroKeyRaceOutcome = {
        query: input.query,
        effectiveQuery: input.effectiveQuery,
        provider: id,
        results,
        filteredOutCount
      }
      return results.length > 0 ? { kind: 'hits', outcome } : { kind: 'empty', outcome }
    } catch (err) {
      if (input.signal?.aborted) {
        throw input.signal.reason instanceof Error ? input.signal.reason : new Error('Search aborted.')
      }
      if (raceSignal?.aborted) {
        return { kind: 'error', error: `${id}: superseded by faster provider` }
      }
      const msg = scrubDirectToolText(err instanceof Error ? err.message : String(err), input.allSecrets)
      recordSearchProviderFailure(id, msg)
      return { kind: 'error', error: `${id}: ${msg}` }
    } finally {
      input.signal?.removeEventListener('abort', onAbort)
      raceSignal?.removeEventListener('abort', onAbort)
    }
  }

  if (healthy.length >= 2) {
    const raceController = new AbortController()
    const winner = await new Promise<ZeroKeyRaceOutcome | null>((resolve, reject) => {
      let remaining = healthy.length
      let resolved = false
      for (const id of healthy) {
        void runSingle(id, raceController.signal).then(
          (attempt) => {
            remaining -= 1
            if (resolved) {
              return
            }
            if (attempt.kind === 'hits') {
              resolved = true
              raceController.abort()
              resolve(attempt.outcome)
              return
            }
            if (attempt.kind === 'empty') {
              fallbackOutcome ??= attempt.outcome
            } else {
              if (attempt.antiBot) {
                antiBotReason ??= attempt.antiBot
              }
              errors.push(attempt.error)
            }
            if (remaining === 0) {
              resolved = true
              resolve(null)
            }
          },
          (err) => {
            if (!resolved) {
              resolved = true
              raceController.abort()
              reject(err)
            }
          }
        )
      }
    })
    if (winner) {
      return winner
    }
  } else if (healthy.length === 1) {
    const attempt = await runSingle(healthy[0]!)
    if (attempt.kind === 'hits' || attempt.kind === 'empty') {
      return attempt.outcome
    }
    if (attempt.antiBot) {
      antiBotReason ??= attempt.antiBot
    }
    errors.push(attempt.error)
  }

  if (!fallbackOutcome) {
    for (const id of cooling) {
      if (input.signal?.aborted) {
        throw input.signal.reason instanceof Error ? input.signal.reason : new Error('Search aborted.')
      }
      const attempt = await runSingle(id)
      if (attempt.kind === 'hits') {
        return attempt.outcome
      }
      if (attempt.kind === 'empty') {
        fallbackOutcome ??= attempt.outcome
      } else {
        if (attempt.antiBot) {
          antiBotReason ??= attempt.antiBot
        }
        errors.push(attempt.error)
      }
    }
  }
  if (fallbackOutcome) {
    return fallbackOutcome
  }
  const hint = antiBotReason
    ? ' Consider configuring an official search API key (Brave, Tavily, Exa, Serper, Bocha, or self-hosted SearXNG) in Shared Brain -> Defaults -> Controlled Web Research.'
    : ''
  throw new Error(
    `Web search failed across all providers (${errors.join('; ') || 'network unreachable'}).${hint}`
  )
}
