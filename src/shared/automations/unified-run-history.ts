// Shared contracts and deterministic (timestamp, id) cursor helpers for the unified automatic run history.

export const UNIFIED_RUN_KINDS = ['scheduled', 'event', 'workflow', 'delegation'] as const
export type UnifiedRunKind = (typeof UNIFIED_RUN_KINDS)[number]

export const UNIFIED_RUN_OUTCOMES = [
  'done',
  'nothing_to_do',
  'needs_owner',
  'failed',
  'running',
  'stopped',
  'skipped',
  'unspecified',
  'trial'
] as const
export type UnifiedRunOutcome = (typeof UNIFIED_RUN_OUTCOMES)[number]

export const UNIFIED_RUN_TIME_RANGES = ['all', 'today', '24h', '7d', '30d'] as const
export type UnifiedRunTimeRange = (typeof UNIFIED_RUN_TIME_RANGES)[number]

export type UnifiedRunCost =
  | {
      status: 'known'
      usd: number
      inputTokens?: number
      outputTokens?: number
    }
  | {
      status: 'unknown'
      reason?: string
    }

export type UnifiedRunDeliverable = {
  name: string
  path?: string
  artifactId?: string
}

export type UnifiedRunOpenTarget =
  | {
      kind: 'automation_run'
      automationId: string
      runId: string
      chatSessionId?: string
      workspaceId?: string
    }
  | {
      kind: 'pipeline_run'
      pipelineId: string
      runId: string
    }
  | {
      kind: 'delegation'
      delegationId: string
      botId: string
      sessionId?: string | null
    }
  | {
      kind: 'event_dispatch'
      correlationId: string
      ruleId: string
      eventId: string
      dispatchId: string
      botId?: string
      sessionId?: string
    }

export type UnifiedRunWaitingFor = {
  /** resume: cut off by the end of the app, and it goes on when the owner has it resumed. */
  kind: 'handle' | 'review' | 'resume'
  botId: string
  botName: string
}

export type UnifiedRunItem = {
  /** Globally unique stable sort key (`auto:<id>`, `evt:<id>`, `pipe:<id>`, `del:<id>`). */
  id: string
  kind: UnifiedRunKind
  title: string
  /** Optional secondary subtitle (task/rule/workflow name when different from title). */
  sourceName?: string
  botId: string | null
  botName: string | null
  /** Primary ordering timestamp in epoch ms. */
  occurredAt: number
  /** Duration in ms when measurable, null otherwise. Of a delegation: the time its employee worked on it. */
  durationMs: number | null
  /** Of a delegation: from when until when it was open (null: still is); its cost is counted between the two. */
  openBetween?: { from: number; until: number | null }
  outcome: UnifiedRunOutcome
  /** Set on manager-issued delegations awaiting that manager's attention or review (not the owner's), and on those that
   *  wait to be resumed. */
  waitingFor?: UnifiedRunWaitingFor
  /** Short plain-language summary, needs note, or error (scrubbed for non-owners). */
  summary?: string | null
  needsText?: string | null
  errorText?: string | null
  /** Optional structured automation failure code/params so renderer UI can re-localize via automationRunErrorText. */
  errorCode?: string
  errorParams?: Record<string, string | number>
  isTrial?: boolean
  /** It needed the owner and was answered; its outcome is `unspecified`, because the work went on in the chat. */
  isAnswered?: boolean
  /** A handed-in task whose report the employee corrected before anybody accepted it. */
  isCorrectedReport?: boolean
  cost: UnifiedRunCost
  deliverables: UnifiedRunDeliverable[]
  openTarget: UnifiedRunOpenTarget
  /** Optional host tag attached by multi-host renderer aggregation. */
  hostId?: string
  hostLabel?: string
}

export type UnifiedRunSourceError = {
  source: UnifiedRunKind
  message: string
}

export type BriefingRecentSourceError = {
  source: UnifiedRunKind | 'artifact'
  message: string
}

export type UnifiedRunTodaySummary = {
  total: number
  done: number
  needsOwner: number
  failed: number
  running: number
}

export type UnifiedRunRangeSummary = {
  done: number
  failed: number
  /** True when at least one source reached its server scan cap within the requested window. */
  truncated?: boolean
}

export type UnifiedRunFailingSchedule = {
  automationId: string
  automationName: string
  botId: string | null
  botName: string | null
  consecutiveFailures: number
  latestRunId: string
  latestOccurredAt: number
}

export type BriefingRecentStandaloneArtifact = {
  id: string
  artifactId: string
  title: string
  producerBotId: string | null
  botName: string | null
  occurredAt: number
  primaryFileName: string
  primaryFilePath?: string
  /** Total distinct files produced in this conversation turn (>= 1). */
  fileCount: number
  verdict: 'verified' | 'partial' | 'ungrounded' | 'unverified'
}

export type BriefingRecentRunsResponse = {
  items: UnifiedRunItem[]
  standaloneArtifacts: BriefingRecentStandaloneArtifact[]
  doneCount: number
  failedCount: number
  /** False when any source failed, hit its scan limit, or could not be counted exactly. */
  countsExact: boolean
  failingSchedules: UnifiedRunFailingSchedule[]
  sourceErrors: BriefingRecentSourceError[]
  generatedAt: number
}

export type UnifiedRunsCursor = {
  beforeTime: number
  beforeId: string
}

export type UnifiedRunsPageResponse = {
  items: UnifiedRunItem[]
  nextCursor: string | null
  todaySummary: UnifiedRunTodaySummary
  /** Optional done/failed totals over the caller's `[sinceMs, untilMs]` window (present on hosts supporting briefing home). */
  rangeSummary?: UnifiedRunRangeSummary
  /** Optional enabled scheduled tasks whose latest consecutive finished runs failed (>= 2 in a row). */
  failingSchedules?: UnifiedRunFailingSchedule[]
  sourceErrors: UnifiedRunSourceError[]
  /** Plain-language summary rendered on the host in the owner's UI language for CLI and native tools. */
  formattedText?: string
  generatedAt: number
}

export function encodeUnifiedRunsCursor(cursor: UnifiedRunsCursor): string {
  return `${cursor.beforeTime}:${cursor.beforeId}`
}

export function decodeUnifiedRunsCursor(raw: string | undefined | null): UnifiedRunsCursor | null {
  if (!raw || typeof raw !== 'string') {
    return null
  }
  const sep = raw.indexOf(':')
  if (sep <= 0 || sep >= raw.length - 1) {
    return null
  }
  const beforeTime = Number(raw.slice(0, sep))
  const beforeId = raw.slice(sep + 1)
  if (!Number.isFinite(beforeTime) || beforeTime < 0 || !beforeId) {
    return null
  }
  return { beforeTime, beforeId }
}

/** Strict descending total order on (occurredAt DESC, id DESC) so pages never skip or repeat rows. */
export function compareUnifiedRunsDesc(
  a: Pick<UnifiedRunItem, 'occurredAt' | 'id'>,
  b: Pick<UnifiedRunItem, 'occurredAt' | 'id'>
): number {
  if (a.occurredAt !== b.occurredAt) {
    return b.occurredAt - a.occurredAt
  }
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0
}

/** True when `item` sorts strictly after `cursor` in descending (occurredAt, id) order. */
export function isAfterUnifiedRunsCursor(
  item: Pick<UnifiedRunItem, 'occurredAt' | 'id'>,
  cursor: UnifiedRunsCursor
): boolean {
  if (item.occurredAt < cursor.beforeTime) {
    return true
  }
  return item.occurredAt === cursor.beforeTime && item.id < cursor.beforeId
}

export function emptyUnifiedRunTodaySummary(): UnifiedRunTodaySummary {
  return { total: 0, done: 0, needsOwner: 0, failed: 0, running: 0 }
}

export function addItemToUnifiedTodaySummary(
  summary: UnifiedRunTodaySummary,
  outcome: UnifiedRunOutcome
): void {
  // Runs that never started (`skipped`) are excluded from "runs today".
  if (outcome === 'skipped') {
    return
  }
  summary.total += 1
  if (outcome === 'done') {
    summary.done += 1
  } else if (outcome === 'needs_owner') {
    summary.needsOwner += 1
  } else if (outcome === 'failed') {
    summary.failed += 1
  } else if (outcome === 'running') {
    summary.running += 1
  }
}

export function mergeUnifiedTodaySummaries(
  summaries: readonly UnifiedRunTodaySummary[]
): UnifiedRunTodaySummary {
  const merged = emptyUnifiedRunTodaySummary()
  for (const part of summaries) {
    merged.total += part.total
    merged.done += part.done
    merged.needsOwner += part.needsOwner
    merged.failed += part.failed
    merged.running += part.running
  }
  return merged
}

export function startOfLocalDayMs(now: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export function resolveUnifiedRunTimeRangeSinceMs(
  range: UnifiedRunTimeRange | undefined,
  now: number
): number | undefined {
  switch (range) {
    case 'today':
      return startOfLocalDayMs(now)
    case '24h':
      return now - 24 * 60 * 60 * 1_000
    case '7d':
      return now - 7 * 24 * 60 * 60 * 1_000
    case '30d':
      return now - 30 * 24 * 60 * 60 * 1_000
    default:
      return undefined
  }
}
