// Debounced `@` mention lookup for `pelago://` entities (12 kinds) and 30-minute scratch clips.
import { useEffect, useMemo, useState } from 'react'
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { PelagoReferenceCandidate } from '../../../../../shared/references/pelago-reference-contracts'
import type { PelagoReferenceKind } from '../../../../../shared/references/pelago-reference-kinds'
import { parsePelagoPickerQuery } from '../../../../../shared/references/pelago-reference-uri'

export const PELAGO_REF_MENTION_VALUE_PREFIX = 'pelago-ref:'
const SEARCH_DEBOUNCE_MS = 100
const DEFAULT_ENTITY_KINDS: readonly PelagoReferenceKind[] = [
  'scratch',
  'sop',
  'approval',
  'task',
  'memory',
  'artifact',
  'cron',
  'worktree',
  'pr',
  'chat'
]

export function toPelagoRefMentionValue(uri: string): string {
  return `${PELAGO_REF_MENTION_VALUE_PREFIX}${uri}`
}

export function isPelagoRefMentionValue(value: string): boolean {
  return value.startsWith(PELAGO_REF_MENTION_VALUE_PREFIX)
}

export function usePelagoReferenceMentions(args: {
  query: string | null
  workspaceId?: string
}): {
  candidates: readonly PelagoReferenceCandidate[]
  byValue: ReadonlyMap<string, PelagoReferenceCandidate>
  loading: boolean
} {
  const { query, workspaceId } = args
  const [candidates, setCandidates] = useState<readonly PelagoReferenceCandidate[]>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (query === null) {
      setCandidates([])
      setLoading(false)
      return
    }
    const parsed = parsePelagoPickerQuery(query)
    const kinds = parsed.kind ? [parsed.kind] : DEFAULT_ENTITY_KINDS
    let cancelled = false
    setLoading(true)
    const timer = setTimeout(() => {
      void callRuntimeRpc<{ candidates: PelagoReferenceCandidate[] }>(
        ownBotHost().target,
        'pelago.references.search',
        {
          query: parsed.query,
          kinds: [...kinds],
          limit: parsed.kind ? 20 : 12,
          ...(workspaceId ? { workspaceId } : {})
        }
      )
        .then((res) => {
          if (!cancelled) {
            setCandidates(Array.isArray(res?.candidates) ? res.candidates : [])
          }
        })
        .catch(() => {
          if (!cancelled) {
            setCandidates([])
          }
        })
        .finally(() => {
          if (!cancelled) {
            setLoading(false)
          }
        })
    }, SEARCH_DEBOUNCE_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query, workspaceId])

  const byValue = useMemo(() => {
    const map = new Map<string, PelagoReferenceCandidate>()
    for (const c of candidates) {
      map.set(toPelagoRefMentionValue(c.uri), c)
    }
    return map
  }, [candidates])

  return { candidates, byValue, loading }
}
