// Read-only unified automatic run history service: merges all 4 sources with keyset pagination,
// partial-failure isolation, role scoping, confidential scrubbing, and page-only enrichment.
import type { Bot } from '../../../shared/bot-types'
import {
  addItemToUnifiedTodaySummary,
  compareUnifiedRunsDesc,
  decodeUnifiedRunsCursor,
  emptyUnifiedRunTodaySummary,
  encodeUnifiedRunsCursor,
  isAfterUnifiedRunsCursor,
  resolveUnifiedRunTimeRangeSinceMs,
  startOfLocalDayMs,
  type UnifiedRunItem,
  type UnifiedRunKind,
  type UnifiedRunOutcome,
  type UnifiedRunsPageResponse,
  type UnifiedRunSourceError,
  type UnifiedRunTimeRange
} from '../../../shared/automations/unified-run-history'
import { englishTranslate } from '../../../shared/i18n/english-translate'
import { readZtcSharedDefaults } from '../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { getRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import {
  buildUnifiedRangeSummary,
  computeConsecutiveFailingSchedules,
  partitionSummaryRows
} from './unified-run-briefing-stats'
import {
  enrichUnifiedRunsPage,
  fetchKeysetSource,
  formatUnifiedRunsText,
  matchesUnifiedRunFilters
} from './unified-run-history-helpers'
import {
  mapAutomationRunToUnified,
  mapDelegationToUnified,
  mapEventDispatchToUnified,
  mapPipelineRunToUnified
} from './unified-run-mappers'
import {
  collectUnifiedRedactionSecrets,
  isUnifiedItemVisibleInScope,
  resolveUnifiedRunCallerScope
} from './unified-run-scope'

export type QueryUnifiedRunsInput = {
  kinds?: readonly UnifiedRunKind[]
  botId?: string
  outcomes?: readonly UnifiedRunOutcome[]
  timeRange?: UnifiedRunTimeRange
  sinceMs?: number
  untilMs?: number
  query?: string
  limit?: number
  cursor?: string
  now?: number
}

const DEFAULT_PAGE_LIMIT = 40
const MAX_PAGE_LIMIT = 100

export async function queryUnifiedRunHistory(
  runtime: OrcaRuntimeService,
  callerBot: Bot | null,
  params: QueryUnifiedRunsInput = {}
): Promise<UnifiedRunsPageResponse> {
  const now = params.now ?? Date.now()
  const limit = Math.max(1, Math.min(MAX_PAGE_LIMIT, params.limit ?? DEFAULT_PAGE_LIMIT))
  const targetCount = limit + 1
  const cursor = decodeUnifiedRunsCursor(params.cursor)
  const kinds = params.kinds && params.kinds.length > 0 ? new Set(params.kinds) : null
  const outcomes = params.outcomes && params.outcomes.length > 0 ? new Set(params.outcomes) : null
  const rangeSince = resolveUnifiedRunTimeRangeSinceMs(params.timeRange, now)
  const sinceMs =
    params.sinceMs !== undefined && rangeSince !== undefined
      ? Math.max(params.sinceMs, rangeSince)
      : (params.sinceMs ?? rangeSince)
  const untilMs = params.untilMs
  const queryLower = (params.query ?? '').trim().toLowerCase()
  const todayStartMs = startOfLocalDayMs(now)
  const rangeSinceMs = !cursor ? sinceMs : undefined
  const summarySinceMs = rangeSinceMs !== undefined ? Math.min(todayStartMs, rangeSinceMs) : todayStartMs
  const summaryUntilMs = untilMs ?? now
  const summaryBounds = { todayStartMs, now, rangeSinceMs, rangeUntilMs: summaryUntilMs }
  const summaryWindow = { sinceMs: summarySinceMs, untilMs: Math.max(now, summaryUntilMs), limit: 500 }
  const translate = getRuntimeDesktopSurface().translateNotification ?? englishTranslate

  const bots = runtime.bots?.enabled?.() ? runtime.bots.list() : (runtime.bots?.list?.() ?? [])
  const botNameById = new Map(bots.map((b) => [b.id, b.name]))
  const [departments, policy, secrets] = await Promise.all([
    runtime.pelagoOrg?.listDepartments?.().catch(() => []) ?? Promise.resolve([]),
    readZtcSharedDefaults().then((d) => d.governancePolicy).catch(() => 'balanced' as const),
    callerBot ? collectUnifiedRedactionSecrets(runtime) : Promise.resolve([] as string[])
  ])
  const scope = resolveUnifiedRunCallerScope({ callerBot, bots, departments, policy, secrets })
  const filter = { kinds, botId: params.botId, outcomes, sinceMs, untilMs, queryLower }
  const sourceErrors: UnifiedRunSourceError[] = []
  const todaySummary = emptyUnifiedRunTodaySummary()

  const wantScheduled = !kinds || kinds.has('scheduled')
  const wantEvent = !kinds || kinds.has('event')
  const wantWorkflow = !kinds || kinds.has('workflow')
  const wantDelegation = !kinds || kinds.has('delegation')

  // 1. Scheduled + event-triggered AutomationRuns
  const autoItems: UnifiedRunItem[] = []
  const autoTodayItems: UnifiedRunItem[] = []
  const autoRangeItems: UnifiedRunItem[] = []
  let failingSchedules: UnifiedRunsPageResponse['failingSchedules']
  let automationReadFailed = false
  try {
    const automations = runtime.listAutomations()
    const autoById = new Map(automations.map((a) => [a.id, a]))
    const rawRuns = runtime.listAutomationRuns()
    const mappedAll: UnifiedRunItem[] = []
    const visibleScheduled: UnifiedRunItem[] = []
    for (const run of rawRuns) {
      const item = mapAutomationRunToUnified({
        run,
        automation: autoById.get(run.automationId),
        botNameById,
        now,
        scrub: scope.scrub,
        translate
      })
      if (!isUnifiedItemVisibleInScope(item, scope)) {
        continue
      }
      if (item.kind === 'scheduled') {
        visibleScheduled.push(item)
      }
      if (item.occurredAt >= todayStartMs && item.occurredAt <= now) {
        autoTodayItems.push(item)
      }
      if (!cursor && sinceMs !== undefined && item.occurredAt >= sinceMs && item.occurredAt <= summaryUntilMs) {
        autoRangeItems.push(item)
      }
      if (matchesUnifiedRunFilters(item, filter) && (!cursor || isAfterUnifiedRunsCursor(item, cursor))) {
        mappedAll.push(item)
      }
    }
    if (!cursor && wantScheduled) {
      failingSchedules = computeConsecutiveFailingSchedules(visibleScheduled, autoById)
    }
    mappedAll.sort(compareUnifiedRunsDesc)
    autoItems.push(...mappedAll.slice(0, targetCount))
  } catch (error: unknown) {
    automationReadFailed = true
    const msg = error instanceof Error ? error.message : String(error)
    if (wantScheduled) {
      sourceErrors.push({ source: 'scheduled', message: msg })
    }
    if (wantEvent) {
      sourceErrors.push({ source: 'event', message: msg })
    }
  }

  // 2. Workflows (PelagoPipelineRuns)
  const pipePromise = (async () => {
    const defs = await runtime.pelagoPipelines.listDefinitions(false)
    const defById = new Map(defs.map((d) => [d.pipelineId, d]))
    const seenRunIds = new Set<string>()
    const mapOne = (run: Awaited<ReturnType<typeof runtime.pelagoPipelines.listRunsKeyset>>[number]) => {
      const def = defById.get(run.pipelineId)
      const item = mapPipelineRunToUnified({ run, definition: def, botNameById, now, scrub: scope.scrub, translate })
      if (!isUnifiedItemVisibleInScope(item, scope, { pipelineOwnerBotId: def?.ownerBotId })) { return null }
      seenRunIds.add(run.runId)
      return item
    }
    const summaryRows = await runtime.pelagoPipelines.listRunsKeyset(summaryWindow)
    const mapped = summaryRows.map(mapOne).filter((item): item is UnifiedRunItem => item !== null)
    const { todayItems, rangeItems } = partitionSummaryRows(mapped, summaryBounds)
    const items = wantWorkflow
      ? await fetchKeysetSource({
          targetCount, cursor, prefix: 'pipe', sinceMs, untilMs,
          fetchChunk: (bounds) => runtime.pelagoPipelines.listRunsKeyset(bounds),
          rawKey: (r) => ({ time: r.createdAt, id: r.runId }),
          mapAndFilter: (r) => { const item = mapOne(r); return item && matchesUnifiedRunFilters(item, filter) ? item : null }
        })
      : []
    return { items, todayItems, rangeItems, truncated: summaryRows.length >= 500, seenRunIds }
  })().catch((error: unknown) => {
    sourceErrors.push({ source: 'workflow', message: error instanceof Error ? error.message : String(error) })
    return { items: [] as UnifiedRunItem[], todayItems: [] as UnifiedRunItem[], rangeItems: [] as UnifiedRunItem[], truncated: false, seenRunIds: new Set<string>() }
  })

  // 3. Delegations (PelagoOrg)
  const delPromise = (async () => {
    const mapOne = (del: Awaited<ReturnType<typeof runtime.pelagoOrg.listDelegationsKeyset>>[number]) => {
      const item = mapDelegationToUnified({ delegation: del, botNameById, now, scrub: scope.scrub, translate })
      return isUnifiedItemVisibleInScope(item, scope, { delegationAssigneeBotId: del.assigneeBotId, delegationIssuerBotId: del.issuerBotId }) ? item : null
    }
    const summaryRows = await runtime.pelagoOrg.listDelegationsKeyset(summaryWindow)
    const mapped = summaryRows.map(mapOne).filter((item): item is UnifiedRunItem => item !== null)
    const { todayItems, rangeItems } = partitionSummaryRows(mapped, summaryBounds)
    const items = wantDelegation
      ? await fetchKeysetSource({
          targetCount, cursor, prefix: 'del', sinceMs, untilMs,
          fetchChunk: (bounds) => runtime.pelagoOrg.listDelegationsKeyset({ ...bounds, botId: params.botId }),
          rawKey: (d) => ({ time: d.createdAt, id: d.delegationId }),
          mapAndFilter: (d) => { const item = mapOne(d); return item && matchesUnifiedRunFilters(item, filter) ? item : null }
        })
      : []
    return { items, todayItems, rangeItems, truncated: summaryRows.length >= 500 }
  })().catch((error: unknown) => {
    sourceErrors.push({ source: 'delegation', message: error instanceof Error ? error.message : String(error) })
    return { items: [] as UnifiedRunItem[], todayItems: [] as UnifiedRunItem[], rangeItems: [] as UnifiedRunItem[], truncated: false }
  })

  // 4. Event-rule dispatches (`ztc-events`) — deduplicated against pipeline runs deterministically after Promise.all.
  type TaggedEvt = { item: UnifiedRunItem; occurredAt: number; spawnedPipeId: string | null }
  const evtPromise = (async () => {
    const rules = await runtime.ztcEvents.engine.listRules().catch(() => [])
    const ruleById = new Map(rules.map((r) => [r.id, r] as const))
    const toTagged = (dsp: Awaited<ReturnType<typeof runtime.ztcEvents.listDispatchesKeyset>>[number]): TaggedEvt | null => {
      const item = mapEventDispatchToUnified({ dispatch: dsp, rule: ruleById.get(dsp.ruleId), botNameById, scrub: scope.scrub, translate })
      if (!isUnifiedItemVisibleInScope(item, scope)) { return null }
      const spawnedPipeId = dsp.actionKind === 'run_pipeline' && dsp.status === 'ok' && typeof dsp.metadata?.runId === 'string' ? dsp.metadata.runId : null
      return { item, occurredAt: item.occurredAt, spawnedPipeId }
    }
    const summaryRows = await runtime.ztcEvents.listDispatchesKeyset(summaryWindow)
    const mapped = summaryRows.map(toTagged).filter((entry): entry is TaggedEvt => entry !== null)
    const { todayItems: todayTagged, rangeItems: rangeTagged } = partitionSummaryRows(mapped, summaryBounds)
    const pageTagged: TaggedEvt[] = []
    if (wantEvent) {
      await fetchKeysetSource({
        targetCount, cursor, prefix: 'evt', sinceMs, untilMs,
        fetchChunk: (bounds) => runtime.ztcEvents.listDispatchesKeyset(bounds),
        rawKey: (d) => ({ time: d.startedAt, id: d.dispatchId }),
        mapAndFilter: (d) => {
          const t = toTagged(d)
          if (t && matchesUnifiedRunFilters(t.item, filter)) { pageTagged.push(t); return t.item }
          return null
        }
      })
    }
    return { pageTagged, todayTagged, rangeTagged, truncated: summaryRows.length >= 500 }
  })().catch((error: unknown) => {
    if (!automationReadFailed) {
      sourceErrors.push({ source: 'event', message: error instanceof Error ? error.message : String(error) })
    }
    return { pageTagged: [] as TaggedEvt[], todayTagged: [] as TaggedEvt[], rangeTagged: [] as TaggedEvt[], truncated: false }
  })

  const [pipeRes, delRes, evtRes] = await Promise.all([pipePromise, delPromise, evtPromise])
  const evtItems = evtRes.pageTagged
    .filter((t) => !(t.spawnedPipeId && pipeRes.seenRunIds.has(t.spawnedPipeId)))
    .map((t) => t.item)
  const evtTodayItems = evtRes.todayTagged
    .filter((t) => !(t.spawnedPipeId && pipeRes.seenRunIds.has(t.spawnedPipeId)))
    .map((t) => t.item)
  const evtRangeItems = evtRes.rangeTagged
    .filter((t) => !(t.spawnedPipeId && pipeRes.seenRunIds.has(t.spawnedPipeId)))
    .map((t) => t.item)

  for (const item of [...autoTodayItems, ...pipeRes.todayItems, ...delRes.todayItems, ...evtTodayItems]) {
    addItemToUnifiedTodaySummary(todaySummary, item.outcome)
  }
  const rangeSummary =
    !cursor && sinceMs !== undefined
      ? buildUnifiedRangeSummary({
          items: [...autoRangeItems, ...pipeRes.rangeItems, ...delRes.rangeItems, ...evtRangeItems],
          sinceMs,
          untilMs: summaryUntilMs,
          truncated: pipeRes.truncated || delRes.truncated || evtRes.truncated
        })
      : undefined

  const merged = [...autoItems, ...pipeRes.items, ...delRes.items, ...evtItems].sort(compareUnifiedRunsDesc)
  const hasMore = merged.length > limit
  const pageItems = merged.slice(0, limit)
  await enrichUnifiedRunsPage(runtime, pageItems, scope, now)

  const lastItem = pageItems.at(-1)
  const nextCursor =
    hasMore && lastItem
      ? encodeUnifiedRunsCursor({ beforeTime: lastItem.occurredAt, beforeId: lastItem.id })
      : null

  const response: UnifiedRunsPageResponse = {
    items: pageItems,
    nextCursor,
    todaySummary,
    ...(rangeSummary ? { rangeSummary } : {}),
    ...(failingSchedules ? { failingSchedules } : {}),
    sourceErrors,
    generatedAt: now
  }
  response.formattedText = formatUnifiedRunsText(response, translate)
  return response
}
