// Pagination, filtering, page-only enrichment, and plain-text formatting helpers for unified run history.
import {
  isAfterUnifiedRunsCursor,
  type UnifiedRunItem,
  type UnifiedRunKind,
  type UnifiedRunOutcome,
  type UnifiedRunsCursor,
  type UnifiedRunsPageResponse
} from '../../../shared/automations/unified-run-history'
import { getHostModelLedgerRemote } from '../../bots/pelago-model-routing/pelago-model-ledger-store'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { UnifiedRunCallerScope } from './unified-run-scope'

const MAX_KEYSET_CHUNKS_PER_SOURCE = 20

export type UnifiedRunFilterSpec = {
  kinds: ReadonlySet<UnifiedRunKind> | null
  botId?: string
  outcomes: ReadonlySet<UnifiedRunOutcome> | null
  sinceMs?: number
  untilMs?: number
  queryLower: string
}

export function cursorBoundsForPrefix(
  cursor: UnifiedRunsCursor | null,
  prefix: 'auto' | 'evt' | 'pipe' | 'del'
): { beforeTime?: number; beforeId?: string; untilMsOverride?: number } {
  if (!cursor) {
    return {}
  }
  const sep = cursor.beforeId.indexOf(':')
  const cursorPrefix = sep > 0 ? cursor.beforeId.slice(0, sep) : ''
  const cursorRawId = sep > 0 ? cursor.beforeId.slice(sep + 1) : ''
  if (prefix === cursorPrefix) {
    return { beforeTime: cursor.beforeTime, beforeId: cursorRawId }
  }
  if (prefix > cursorPrefix) {
    return { untilMsOverride: Math.max(0, cursor.beforeTime - 1) }
  }
  return { untilMsOverride: cursor.beforeTime }
}

export function matchesUnifiedRunFilters(
  item: UnifiedRunItem,
  filter: UnifiedRunFilterSpec
): boolean {
  if (filter.kinds && !filter.kinds.has(item.kind)) {
    return false
  }
  if (filter.botId && item.botId !== filter.botId) {
    return false
  }
  if (filter.outcomes && !filter.outcomes.has(item.outcome)) {
    return false
  }
  if (filter.sinceMs !== undefined && item.occurredAt < filter.sinceMs) {
    return false
  }
  if (filter.untilMs !== undefined && item.occurredAt > filter.untilMs) {
    return false
  }
  if (filter.queryLower) {
    const hay = [
      item.title,
      item.sourceName,
      item.botName,
      item.summary,
      item.needsText,
      item.errorText
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    if (!hay.includes(filter.queryLower)) {
      return false
    }
  }
  return true
}

export async function fetchKeysetSource<TRaw>(input: {
  targetCount: number
  cursor: UnifiedRunsCursor | null
  prefix: 'evt' | 'pipe' | 'del'
  sinceMs?: number
  untilMs?: number
  fetchChunk: (bounds: {
    sinceMs?: number
    untilMs?: number
    beforeTime?: number
    beforeId?: string
    limit: number
  }) => Promise<TRaw[]>
  rawKey: (raw: TRaw) => { time: number; id: string }
  mapAndFilter: (raw: TRaw) => UnifiedRunItem | null
}): Promise<UnifiedRunItem[]> {
  const init = cursorBoundsForPrefix(input.cursor, input.prefix)
  let beforeTime = init.beforeTime
  let beforeId = init.beforeId
  let untilMs =
    init.untilMsOverride !== undefined
      ? input.untilMs !== undefined
        ? Math.min(input.untilMs, init.untilMsOverride)
        : init.untilMsOverride
      : input.untilMs
  const chunkSize = Math.min(250, Math.max(input.targetCount * 2, 60))
  const collected: UnifiedRunItem[] = []
  for (
    let round = 0;
    round < MAX_KEYSET_CHUNKS_PER_SOURCE && collected.length < input.targetCount;
    round += 1
  ) {
    const rows = await input.fetchChunk({
      sinceMs: input.sinceMs,
      untilMs,
      beforeTime,
      beforeId,
      limit: chunkSize
    })
    if (rows.length === 0) {
      break
    }
    for (const raw of rows) {
      const mapped = input.mapAndFilter(raw)
      if (mapped && (!input.cursor || isAfterUnifiedRunsCursor(mapped, input.cursor))) {
        collected.push(mapped)
        if (collected.length >= input.targetCount) {
          break
        }
      }
    }
    if (rows.length < chunkSize) {
      break
    }
    const tail = input.rawKey(rows.at(-1)!)
    beforeTime = tail.time
    beforeId = tail.id
    untilMs = input.untilMs
  }
  return collected
}

/** Enriches ONLY the returned page with artifact names/paths and metered delegation spend. */
export async function enrichUnifiedRunsPage(
  runtime: OrcaRuntimeService,
  items: UnifiedRunItem[],
  scope: UnifiedRunCallerScope,
  now: number
): Promise<void> {
  const artifactIds = [
    ...new Set(
      items.flatMap((item) => item.deliverables.flatMap((d) => (d.artifactId ? [d.artifactId] : [])))
    )
  ]
  if (artifactIds.length > 0 && runtime.pelagoArtifacts?.getManySummaries) {
    const summaries = await runtime.pelagoArtifacts.getManySummaries(artifactIds).catch(() => [])
    const byId = new Map(
      summaries.map((s) => [s.artifactId, s] as const)
    )
    for (const item of items) {
      item.deliverables = item.deliverables.map((d) => {
        if (!d.artifactId) {
          return d
        }
        const art = byId.get(d.artifactId)
        if (!art) {
          return d
        }
        return {
          name: scope.scrub(art.title || art.artifactId),
          artifactId: art.artifactId,
          ...(art.sourcePath && scope.canSeeSecrets ? { path: scope.scrub(art.sourcePath) } : {})
        }
      })
    }
  }

  let ledger: ReturnType<typeof getHostModelLedgerRemote> | null = null
  try {
    ledger = getHostModelLedgerRemote()
  } catch {
    ledger = null
  }
  if (!ledger?.readSessionsUsage) {
    return
  }
  const delItems = items.filter(
    (item) => item.openTarget.kind === 'delegation' && Boolean(item.openTarget.sessionId)
  )
  await Promise.all(
    delItems.map(async (item) => {
      if (item.openTarget.kind !== 'delegation' || !item.openTarget.sessionId) {
        return
      }
      const untilMs = item.durationMs !== null ? item.occurredAt + item.durationMs + 1_000 : now
      const totals = await ledger!
        .readSessionsUsage([item.openTarget.sessionId], item.occurredAt - 1_000, untilMs)
        .catch(() => null)
      if (totals && (totals.countedCalls ?? 0) > 0 && Number.isFinite(totals.costUsd)) {
        item.cost = {
          status: 'known',
          usd: totals.costUsd,
          ...(totals.inputTokens > 0 ? { inputTokens: totals.inputTokens } : {}),
          ...(totals.outputTokens > 0 ? { outputTokens: totals.outputTokens } : {})
        }
      }
    })
  )
}

const OUTCOME_TEXT: Record<UnifiedRunOutcome, string> = {
  done: 'Done',
  nothing_to_do: 'Nothing to do',
  needs_owner: 'Needs you',
  failed: 'Failed',
  running: 'Running',
  unspecified: 'Not stated',
  trial: 'Trial'
}

const KIND_TEXT: Record<UnifiedRunKind, string> = {
  scheduled: 'Scheduled',
  event: 'Event',
  workflow: 'Workflow',
  delegation: 'Delegated'
}

function formatDurationShort(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) {
    return '-'
  }
  if (ms < 1_000) {
    return '<1s'
  }
  const sec = Math.round(ms / 1_000)
  if (sec < 60) {
    return `${sec}s`
  }
  const min = Math.floor(sec / 60)
  const rem = sec % 60
  return rem > 0 ? `${min}m ${rem}s` : `${min}m`
}

function formatCostShort(cost: UnifiedRunItem['cost']): string {
  if (cost.status !== 'known') {
    return 'Unknown'
  }
  return cost.usd < 0.01 && cost.usd > 0 ? '<$0.01' : `$${cost.usd.toFixed(2)}`
}

/** Formats a unified run history page for CLI and native employee tool output. */
export function formatUnifiedRunsText(page: UnifiedRunsPageResponse): string {
  const s = page.todaySummary
  const lines: string[] = [
    `Today: ${s.total} runs | Done ${s.done} | Needs you ${s.needsOwner} | Failed ${s.failed} | Running ${s.running}`
  ]
  if (page.sourceErrors.length > 0) {
    const failedKinds = page.sourceErrors.map((e) => `${KIND_TEXT[e.source]} (${e.message})`).join('; ')
    lines.push(`Warning: Could not read some sources: ${failedKinds}`)
  }
  if (page.items.length === 0) {
    lines.push(
      page.sourceErrors.length > 0
        ? 'No readable runs in this view (some sources failed to load).'
        : 'No runs match the current filters.'
    )
    return lines.join('\n')
  }
  for (const item of page.items) {
    const when = new Date(item.occurredAt).toISOString().replace('T', ' ').slice(0, 16)
    const who = item.botName ?? '-'
    const dur = formatDurationShort(item.durationMs)
    const cost = formatCostShort(item.cost)
    const files =
      item.deliverables.length > 0
        ? ` | Files: ${item.deliverables.map((d) => d.name).join(', ')}`
        : ''
    const note = item.needsText || item.errorText || item.summary
    const notePart = note ? ` — ${note}` : ''
    lines.push(
      `- [${KIND_TEXT[item.kind]}] ${item.title} | ${who} | ${when} | ${dur} | ${OUTCOME_TEXT[item.outcome]} | Cost: ${cost}${files}${notePart}`
    )
  }
  if (page.nextCursor) {
    lines.push(`More runs available (cursor: ${page.nextCursor})`)
  }
  return lines.join('\n')
}
