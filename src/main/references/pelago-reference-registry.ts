// Central Pelago reference registry: multi-kind search, permission guard, DLP scrubbing, and <=600-char pointer cards.
import type {
  PelagoReferenceCandidate,
  PelagoResolvedReference
} from '../../shared/references/pelago-reference-contracts'
import { formatPelagoReferencePointerCard } from '../../shared/references/pelago-reference-contracts'
import {
  PELAGO_REFERENCE_KINDS,
  PELAGO_REFERENCE_KIND_META,
  type PelagoReferenceKind
} from '../../shared/references/pelago-reference-kinds'
import {
  parsePelagoReferenceUri,
  type PelagoReferenceUri
} from '../../shared/references/pelago-reference-uri'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import {
  clipReferenceText,
  rankPelagoReferenceCandidates,
  scorePelagoReferenceMatch
} from './pelago-reference-scoring'

export { clipReferenceText, rankPelagoReferenceCandidates, scorePelagoReferenceMatch }

export type PelagoReferenceAccessContext = {
  sessionId?: string | null
  workspaceId?: string | null
  launchDirectory?: string | null
  allowedWorkspaceRoots?: readonly string[]
  callerBotId?: string | null
  actsForOwner?: boolean
  vaultSecrets?: readonly string[]
  checkAccess?: (
    ref: PelagoReferenceUri,
    options: { full: boolean }
  ) => Promise<{ allowed: boolean; reason?: string }> | { allowed: boolean; reason?: string }
}

export type PelagoReferenceSearchOptions = {
  query: string
  kinds?: readonly PelagoReferenceKind[]
  limitPerKind?: number
  limit?: number
}

export type PelagoReferenceResolveOptions = {
  full?: boolean
  label?: string
}

export type PelagoReferenceProviderResult = {
  exists: boolean
  denied?: boolean
  title: string
  subtitle?: string
  summary: string
  body?: string
  truncated?: boolean
  meta?: Readonly<Record<string, unknown>>
  updatedAt?: number
}

export type PelagoReferenceProvider = {
  readonly kind: PelagoReferenceKind
  search(
    options: { query: string; limit: number },
    ctx: PelagoReferenceAccessContext
  ): Promise<PelagoReferenceCandidate[]>
  resolve(
    ref: PelagoReferenceUri,
    options: { full: boolean },
    ctx: PelagoReferenceAccessContext
  ): Promise<PelagoReferenceProviderResult | null>
}

const DEFAULT_PER_KIND_LIMIT = 8
const PROVIDER_TIMEOUT_MS = 2_500
const RESOLVE_CACHE_TTL_MS = 3_000
const MAX_CACHE_ENTRIES = 500

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      () => {
        clearTimeout(timer)
        resolve(fallback)
      }
    )
  })
}

export type PelagoReferenceDefaultAccessChecker = (
  ref: PelagoReferenceUri,
  options: { full: boolean },
  ctx: PelagoReferenceAccessContext
) => Promise<{ allowed: boolean; reason?: string }> | { allowed: boolean; reason?: string }

export class PelagoReferenceRegistry {
  private readonly providers = new Map<PelagoReferenceKind, PelagoReferenceProvider>()
  private readonly cache = new Map<string, { at: number; value: PelagoResolvedReference }>()
  private defaultCheckAccess: PelagoReferenceDefaultAccessChecker | null = null

  setDefaultCheckAccess(checker: PelagoReferenceDefaultAccessChecker | null): this {
    this.defaultCheckAccess = checker
    this.invalidateCache()
    return this
  }

  register(provider: PelagoReferenceProvider): this {
    this.providers.set(provider.kind, provider)
    this.invalidateCache(`pelago://${provider.kind}/`)
    return this
  }

  getProvider(kind: PelagoReferenceKind): PelagoReferenceProvider | undefined {
    return this.providers.get(kind)
  }

  listRegisteredKinds(): PelagoReferenceKind[] {
    return PELAGO_REFERENCE_KINDS.filter((kind) => this.providers.has(kind))
  }

  invalidateCache(prefix?: string): void {
    if (!prefix) {
      this.cache.clear()
      return
    }
    for (const key of this.cache.keys()) {
      if (key.startsWith(prefix)) {
        this.cache.delete(key)
      }
    }
  }

  async search(
    options: PelagoReferenceSearchOptions,
    ctx: PelagoReferenceAccessContext = {}
  ): Promise<PelagoReferenceCandidate[]> {
    const requested =
      options.kinds && options.kinds.length > 0 ? options.kinds : PELAGO_REFERENCE_KINDS
    const kinds = requested.filter((k) => this.providers.has(k))
    const perKind =
      options.limitPerKind ?? (kinds.length === 1 ? 30 : DEFAULT_PER_KIND_LIMIT)
    const query = options.query.trim()
    const vaultSecrets = ctx.vaultSecrets ?? []
    const groups = await Promise.all(
      kinds.map(async (kind) => {
        const provider = this.providers.get(kind)!
        const hits = await withTimeout(
          provider.search({ query, limit: perKind }, ctx).catch(() => []),
          PROVIDER_TIMEOUT_MS,
          []
        )
        return hits.slice(0, perKind).map((hit) => ({
          ...hit,
          kind,
          title: scrubDirectToolText(hit.title, vaultSecrets),
          ...(hit.subtitle ? { subtitle: scrubDirectToolText(hit.subtitle, vaultSecrets) } : {})
        }))
      })
    )
    const kindOrder = (k: PelagoReferenceKind) => PELAGO_REFERENCE_KIND_META[k].order
    const flat = query
      ? groups
          .flat()
          .toSorted((a, b) => (b.score ?? 0) - (a.score ?? 0) || kindOrder(a.kind) - kindOrder(b.kind))
      : groups
          .flat()
          .toSorted((a, b) => kindOrder(a.kind) - kindOrder(b.kind) || (b.score ?? 0) - (a.score ?? 0))
    return typeof options.limit === 'number' ? flat.slice(0, options.limit) : flat
  }

  async resolve(
    rawUri: string,
    options: PelagoReferenceResolveOptions = {},
    ctx: PelagoReferenceAccessContext = {}
  ): Promise<PelagoResolvedReference | null> {
    const ref = parsePelagoReferenceUri(rawUri)
    if (!ref) {
      return null
    }
    const full = options.full === true
    const vaultSecrets = ctx.vaultSecrets ?? []
    const scrub = (text: string) => scrubDirectToolText(text, vaultSecrets)

    const accessVerdict = this.defaultCheckAccess
      ? await this.defaultCheckAccess(ref, { full }, ctx)
      : { allowed: true }
    const callerVerdict =
      accessVerdict.allowed && ctx.checkAccess ? await ctx.checkAccess(ref, { full }) : accessVerdict
    if (!callerVerdict.allowed) {
      const reason = scrub(callerVerdict.reason || 'Access denied for this reference in current session.')
      return this.finalizeResult(
        ref,
        { exists: false, denied: true, title: ref.id, subtitle: 'permission denied', summary: reason },
        full,
        options.label,
        vaultSecrets
      )
    }

    const rootsKey = ctx.allowedWorkspaceRoots ? ctx.allowedWorkspaceRoots.join(',') : ''
    const cacheKey = `${ref.uri}|${full ? 'full' : 'card'}|${ctx.sessionId ?? ''}|${ctx.callerBotId ?? ''}|${ctx.actsForOwner === true ? '1' : ctx.actsForOwner === false ? '0' : 'u'}|${ctx.workspaceId ?? ''}|${rootsKey}`
    if (!options.label) {
      const hit = this.cache.get(cacheKey)
      if (hit && Date.now() - hit.at < RESOLVE_CACHE_TTL_MS) {
        return hit.value
      }
    }

    const provider = this.providers.get(ref.kind)
    if (!provider) {
      return this.finalizeResult(
        ref,
        { exists: false, title: ref.id, summary: `No resolver registered for kind "${ref.kind}".` },
        full,
        options.label,
        vaultSecrets
      )
    }

    let rawResult: PelagoReferenceProviderResult | null
    try {
      rawResult = await provider.resolve(ref, { full }, ctx)
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      rawResult = { exists: false, title: ref.id, summary: `Failed to resolve reference: ${msg}` }
    }
    if (!rawResult) {
      rawResult = {
        exists: false,
        title: ref.id,
        summary: 'This referenced entity no longer exists (deleted, moved, or unavailable).'
      }
    }

    const resolved = this.finalizeResult(ref, rawResult, full, options.label, vaultSecrets)
    if (!options.label) {
      this.cache.set(cacheKey, { at: Date.now(), value: resolved })
      if (this.cache.size > MAX_CACHE_ENTRIES) {
        const oldest = this.cache.keys().next().value
        if (oldest) {
          this.cache.delete(oldest)
        }
      }
    }
    return resolved
  }

  private finalizeResult(
    ref: PelagoReferenceUri,
    raw: PelagoReferenceProviderResult,
    full: boolean,
    label: string | undefined,
    vaultSecrets: readonly string[]
  ): PelagoResolvedReference {
    const scrub = (s: string) => scrubDirectToolText(s, vaultSecrets)
    const title = scrub(raw.title || ref.id)
    const subtitle = raw.subtitle ? scrub(raw.subtitle) : undefined
    const summary = clipReferenceText(scrub(raw.summary), 520)
    const pointerCard = formatPelagoReferencePointerCard({
      uri: ref.uri,
      kind: ref.kind,
      title,
      subtitle,
      summary,
      exists: raw.exists,
      denied: raw.denied,
      label: label ? scrub(label) : undefined
    })
    const safeBody =
      full && raw.exists && !raw.denied && typeof raw.body === 'string'
        ? scrub(raw.body)
        : undefined
    return {
      uri: ref.uri,
      kind: ref.kind,
      id: ref.id,
      exists: raw.exists,
      ...(raw.denied ? { denied: true } : {}),
      title,
      ...(subtitle ? { subtitle } : {}),
      summary,
      pointerCard,
      ...(safeBody !== undefined ? { body: safeBody } : {}),
      ...(raw.truncated ? { truncated: true } : {}),
      ...(raw.meta ? { meta: raw.meta } : {}),
      ...(raw.updatedAt !== undefined ? { updatedAt: raw.updatedAt } : {})
    }
  }
}
