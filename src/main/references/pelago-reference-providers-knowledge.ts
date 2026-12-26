// Knowledge & artifact reference providers (`memory`, `artifact`) + all-12 registrar.
import type { PelagoReferenceCandidate } from '../../shared/references/pelago-reference-contracts'
import { formatPelagoReferenceUri } from '../../shared/references/pelago-reference-uri'
import {
  canAccessArtifactRef,
  canAccessMemoryRef,
  deniedReferenceResult
} from './pelago-reference-access'
import {
  clipReferenceText,
  rankPelagoReferenceCandidates,
  scorePelagoReferenceMatch,
  type PelagoReferenceProvider
} from './pelago-reference-registry'
import type { PelagoReferenceDataSources } from './pelago-reference-providers-types'

export function createKnowledgeReferenceProviders(
  sources: PelagoReferenceDataSources
): PelagoReferenceProvider[] {
  const memoryProvider: PelagoReferenceProvider = {
    kind: 'memory',
    async search({ query, limit }, ctx) {
      const rows = (sources.listMemories ? await sources.listMemories() : []).filter((m) =>
        canAccessMemoryRef(m, ctx)
      )
      const candidates: PelagoReferenceCandidate[] = rows.map((m) => ({
        uri: formatPelagoReferenceUri('memory', m.id),
        kind: 'memory',
        id: m.id,
        title: m.title,
        subtitle: m.scope,
        score: query ? scorePelagoReferenceMatch(query, m.title, m.content, m.scope) : 1,
        meta: {
          ...(m.memoryScopeType ? { memoryScopeType: m.memoryScopeType } : {}),
          ...(m.ownerName ? { ownerName: m.ownerName } : {})
        }
      }))
      return query ? rankPelagoReferenceCandidates(candidates, limit) : candidates.slice(0, limit)
    },
    async resolve(ref, { full }, ctx) {
      const rows = sources.listMemories ? await sources.listMemories() : []
      const found = rows.find((m) => m.id === ref.id)
      if (!found) {
        return null
      }
      if (!canAccessMemoryRef(found, ctx)) {
        return deniedReferenceResult(ref.id, 'memory')
      }
      return {
        exists: true,
        title: found.title,
        subtitle: [found.scope, found.provenance ? `provenance:${found.provenance}` : null]
          .filter(Boolean)
          .join(' | '),
        summary: clipReferenceText(found.content, 360),
        updatedAt: found.updatedAt,
        ...(full ? { body: found.content } : {})
      }
    }
  }

  const artifactProvider: PelagoReferenceProvider = {
    kind: 'artifact',
    async search({ query, limit }, ctx) {
      const rows = (sources.listArtifacts ? await sources.listArtifacts() : []).filter((a) =>
        canAccessArtifactRef(a, ctx)
      )
      const candidates: PelagoReferenceCandidate[] = rows.map((a) => ({
        uri: formatPelagoReferenceUri('artifact', a.id),
        kind: 'artifact',
        id: a.id,
        title: a.title,
        subtitle: `${a.verdict} | ${a.spanCount} spans`,
        score: query ? scorePelagoReferenceMatch(query, a.title, a.sourceLabel, a.summary, a.id) : 1
      }))
      return query ? rankPelagoReferenceCandidates(candidates, limit) : candidates.slice(0, limit)
    },
    async resolve(ref, { full }, ctx) {
      const rows = sources.listArtifacts ? await sources.listArtifacts() : []
      const found = rows.find((a) => a.id === ref.id)
      if (!found) {
        return null
      }
      if (!canAccessArtifactRef(found, ctx)) {
        return deniedReferenceResult(ref.id, 'artifact')
      }
      const loadedFull = full
        ? found.readFullText
          ? await found.readFullText()
          : found.fullText
        : null
      return {
        exists: true,
        title: found.title,
        subtitle: [found.verdict, `${found.spanCount} grounded spans`, found.sourceLabel ?? null]
          .filter(Boolean)
          .join(' | '),
        summary: found.summary || `Verified artifact "${found.title}" (${found.verdict}).`,
        updatedAt: found.createdAt,
        ...(full ? { body: loadedFull ?? found.summary ?? '' } : {})
      }
    }
  }

  return [memoryProvider, artifactProvider]
}
