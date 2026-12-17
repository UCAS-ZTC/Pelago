// Provenance snapshot & bounded JSON helpers shared between shared-memory governance and rollback.
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { hashMemoryFactText } from '../pelago-artifacts/pelago-artifacts-rows'
import { MAX_ZTC_SHARED_MEMORY_BYTES } from '../ztc-shared/ztc-shared-safe-fs'

export type SharedProvenanceSnapshot = {
  factText: string
  artifactId: string
  spanIds?: string[]
}

export function boundedBeforeMemoryJson(
  memory: string,
  provenance?: readonly SharedProvenanceSnapshot[]
): string | null {
  if (memory.length > MAX_ZTC_SHARED_MEMORY_BYTES) {
    return null
  }
  return JSON.stringify({
    memory,
    ...(provenance && provenance.length > 0 ? { provenance } : {})
  })
}

export async function snapshotSharedProvenanceForFacts(
  runtime: OrcaRuntimeService,
  factTexts: readonly string[]
): Promise<SharedProvenanceSnapshot[]> {
  if (
    factTexts.length === 0 ||
    typeof runtime.pelagoArtifacts?.listMemoryProvenance !== 'function'
  ) {
    return []
  }
  const records = await runtime.pelagoArtifacts.listMemoryProvenance('shared').catch(() => [])
  if (records.length === 0) {
    return []
  }
  const byHash = new Map(records.map((record) => [record.factHash, record] as const))
  const out: SharedProvenanceSnapshot[] = []
  const seen = new Set<string>()
  for (const raw of factTexts) {
    const factText = raw.trim()
    if (!factText) {
      continue
    }
    const hash = hashMemoryFactText(factText)
    if (seen.has(hash)) {
      continue
    }
    const matched = byHash.get(hash)
    if (matched) {
      seen.add(hash)
      out.push({
        factText,
        artifactId: matched.artifactId,
        ...(matched.spanIds.length > 0 ? { spanIds: [...matched.spanIds] } : {})
      })
    }
  }
  return out
}
