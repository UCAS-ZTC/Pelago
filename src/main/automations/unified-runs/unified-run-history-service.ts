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
import { readTasksToResume } from '../../bots/pelago-org/pelago-tasks-to-resume'
import { readZtcSharedDefaults } from '../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { getRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { enrichUnifiedRunsPage, fetchKeysetSource, formatUnifiedRunsText, matchesUnifiedRunFilters } from './unified-run-history-helpers'
import {
  mapAutomationRunToUnified,
  mapDelegationToUnified,
  mapEventDispatchToUnified,
  mapPipelineRunToUnified
} from './unified-run-mappers'
import { createAnsweredRuns } from './unified-run-answered'
import { createWakeDispatchReader } from './unified-run-wake-outcomes'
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
  const translate = getRuntimeDesktopSurface().translateNotification ?? englishTranslate

  const bots = runtime.bots?.enabled?.() ? runtime.bots.list() : (runtime.bots?.list?.() ?? [])
  const botNameById = new Map(bots.map((b) => [b.id, b.name]))
  const [departments, policy, secrets, needsOfRuns, toResume] = await Promise.all([
    runtime.pelagoOrg?.listDepartments?.().catch(() => []) ?? Promise.resolve([]),
    readZtcSharedDefaults().then((d) => d.governancePolicy).catch(() => 'balanced' as const),
    callerBot ? collectUnifiedRedactionSecrets(runtime) : Promise.resolve([] as string[]),
    runtime.pelagoOrg?.automationGuards?.listNeedsOfRuns?.().catch(() => []) ?? [],
    readTasksToResume(runtime)
  ])
  const isAnswered = createAnsweredRuns(needsOfRuns)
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
  let automationReadFailed = false
  try {
    const automations = runtime.listAutomations()
    const autoById = new Map(automations.map((a) => [a.id, a]))
    const rawRuns = runtime.listAutomationRuns()
    const mappedAll: UnifiedRunItem[] = []
    for (const run of rawRuns) {
      const item = mapAutomationRunToUnified({
        run,
        automation: autoById.get(run.automationId),
        botNameById,
        now,
        scrub: scope.scrub,
        translate,
        isAnswered
      })
      if (!isUnifiedItemVisibleInScope(item, scope)) {
        continue
      }
      if (item.occurredAt >= todayStartMs && item.occurredAt <= now) {
        autoTodayItems.push(item)
      }
      if (matchesUnifiedRunFilters(item, filter) && (!cursor || isAfterUnifiedRunsCursor(item, cursor))) {
        mappedAll.push(item)
      }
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
    const todayItems: UnifiedRunItem[] = []
    const mapOne = (run: Awaited<ReturnType<typeof runtime.pelagoPipelines.listRunsKeyset>>[number]) => {
      const def = defById.get(run.pipelineId)
      const item = mapPipelineRunToUnified({
        run,
        definition: def,
        botNameById,
        now,
        scrub: scope.scrub,
        translate
      })
      if (!isUnifiedItemVisibleInScope(item, scope, { pipelineOwnerBotId: def?.ownerBotId })) {
        return null
      }
      seenRunIds.add(run.runId)
      return item
    }
    const todayRows = await runtime.pelagoPipelines.listRunsKeyset({ sinceMs: todayStartMs, untilMs: now, limit: 500 })
    for (const row of todayRows) {
      const item = mapOne(row)
      if (item) {
        todayItems.push(item)
      }
    }
    const items = wantWorkflow
      ? await fetchKeysetSource({
          targetCount,
          cursor,
          prefix: 'pipe',
          sinceMs,
          untilMs,
          fetchChunk: (bounds) => runtime.pelagoPipelines.listRunsKeyset(bounds),
          rawKey: (r) => ({ time: r.createdAt, id: r.runId }),
          mapAndFilter: (r) => {
            const item = mapOne(r)
            return item && matchesUnifiedRunFilters(item, filter) ? item : null
          }
        })
      : []
    return { items, todayItems, seenRunIds }
  })().catch((error: unknown) => {
    sourceErrors.push({ source: 'workflow', message: error instanceof Error ? error.message : String(error) })
    return { items: [] as UnifiedRunItem[], todayItems: [] as UnifiedRunItem[], seenRunIds: new Set<string>() }
  })

  // 3. Delegations (PelagoOrg)
  const delPromise = (async () => {
    const todayItems: UnifiedRunItem[] = []
    const mapOne = (del: Awaited<ReturnType<typeof runtime.pelagoOrg.listDelegationsKeyset>>[number]) => {
      const item = mapDelegationToUnified({ delegation: del, botNameById, now, scrub: scope.scrub, translate, isToResume: toResume.has(del.delegationId) })
      return isUnifiedItemVisibleInScope(item, scope, {
        delegationAssigneeBotId: del.assigneeBotId,
        delegationIssuerBotId: del.issuerBotId
      })
        ? item
        : null
    }
    const todayRows = await runtime.pelagoOrg.listDelegationsKeyset({ sinceMs: todayStartMs, untilMs: now, limit: 500 })
    for (const row of todayRows) {
      const item = mapOne(row)
      if (item) {
        todayItems.push(item)
      }
    }
    const items = wantDelegation
      ? await fetchKeysetSource({
          targetCount,
          cursor,
          prefix: 'del',
          sinceMs,
          untilMs,
          fetchChunk: (bounds) => runtime.pelagoOrg.listDelegationsKeyset({ ...bounds, botId: params.botId }),
          rawKey: (d) => ({ time: d.createdAt, id: d.delegationId }),
          mapAndFilter: (d) => {
            const item = mapOne(d)
            return item && matchesUnifiedRunFilters(item, filter) ? item : null
          }
        })
      : []
    return { items, todayItems }
  })().catch((error: unknown) => {
    sourceErrors.push({ source: 'delegation', message: error instanceof Error ? error.message : String(error) })
    return { items: [] as UnifiedRunItem[], todayItems: [] as UnifiedRunItem[] }
  })

  // 4. Event-rule dispatches (`ztc-events`) — deduplicated against pipeline runs deterministically after Promise.all.
  type TaggedEvt = { item: UnifiedRunItem; spawnedPipeId: string | null }
  const evtPromise = (async () => {
    const rules = await runtime.ztcEvents.engine.listRules().catch(() => [])
    const ruleById = new Map(rules.map((r) => [r.id, r] as const))
    const wakes = createWakeDispatchReader(runtime.ztcEvents)
    const toTagged = (dsp: Awaited<ReturnType<typeof runtime.ztcEvents.listDispatchesKeyset>>[number]): TaggedEvt | null => {
      const item = mapEventDispatchToUnified({
        dispatch: dsp,
        rule: ruleById.get(dsp.ruleId),
        botNameById,
        scrub: scope.scrub,
        translate,
        wakeOutcomes: wakes.outcomes
      })
      if (!isUnifiedItemVisibleInScope(item, scope)) {
        return null
      }
      const spawnedPipeId =
        dsp.actionKind === 'run_pipeline' && dsp.status === 'ok' && typeof dsp.metadata?.runId === 'string'
          ? dsp.metadata.runId
          : null
      return { item, spawnedPipeId }
    }
    const todayRows = await wakes.list({ sinceMs: todayStartMs, untilMs: now, limit: 500 })
    const todayTagged: TaggedEvt[] = []
    for (const row of todayRows) {
      const t = toTagged(row)
      if (t) {
        todayTagged.push(t)
      }
    }
    const pageTagged: TaggedEvt[] = []
    if (wantEvent) {
      await fetchKeysetSource({
        targetCount,
        cursor,
        prefix: 'evt',
        sinceMs,
        untilMs,
        fetchChunk: (bounds) => wakes.list(bounds),
        rawKey: (d) => ({ time: d.startedAt, id: d.dispatchId }),
        mapAndFilter: (d) => {
          const t = toTagged(d)
          if (t && matchesUnifiedRunFilters(t.item, filter)) {
            pageTagged.push(t)
            return t.item
          }
          return null
        }
      })
    }
    return { pageTagged, todayTagged }
  })().catch((error: unknown) => {
    if (!automationReadFailed) {
      sourceErrors.push({ source: 'event', message: error instanceof Error ? error.message : String(error) })
    }
    return { pageTagged: [] as TaggedEvt[], todayTagged: [] as TaggedEvt[] }
  })

  const [pipeRes, delRes, evtRes] = await Promise.all([pipePromise, delPromise, evtPromise])
  const withoutShownTwice = (tagged: readonly TaggedEvt[]): UnifiedRunItem[] =>
    tagged.filter((t) => !(t.spawnedPipeId && pipeRes.seenRunIds.has(t.spawnedPipeId))).map((t) => t.item)
  const evtItems = withoutShownTwice(evtRes.pageTagged)
  const evtTodayItems = withoutShownTwice(evtRes.todayTagged)

  for (const item of [...autoTodayItems, ...pipeRes.todayItems, ...delRes.todayItems, ...evtTodayItems]) {
    addItemToUnifiedTodaySummary(todaySummary, item.outcome)
  }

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
    sourceErrors,
    generatedAt: now
  }
  response.formattedText = formatUnifiedRunsText(response, translate)
  return response
}
