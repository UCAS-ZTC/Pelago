// Completion-time Briefing Home query service across scheduled runs, workflows, delegations, events, and standalone artifacts.
import {
  compareUnifiedRunsDesc,
  type BriefingRecentRunsResponse,
  type BriefingRecentSourceError,
  type UnifiedRunItem
} from '../../../shared/automations/unified-run-history'
import type { Bot } from '../../../shared/bot-types'
import { delegationAsksOwner } from '../../../shared/ztc-bots/pelago-owner-attention'
import { englishTranslate } from '../../../shared/i18n/english-translate'
import { readZtcSharedDefaults } from '../../bots/ztc-shared/ztc-shared-defaults-and-skills'
import { getRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import {
  buildBriefingStandaloneArtifacts,
  normalizeArtifactPathKey
} from './unified-run-briefing-artifacts'
import {
  collectBriefingArtifactsAndEvents,
  collectBriefingAutomationRuns,
  isFinalBriefingOutcome
} from './unified-run-briefing-sources'
import { enrichUnifiedRunsPage } from './unified-run-history-helpers'
import { mapDelegationToUnified, mapPipelineRunToUnified } from './unified-run-mappers'
import {
  collectUnifiedRedactionSecrets,
  isUnifiedItemVisibleInScope,
  resolveUnifiedRunCallerScope
} from './unified-run-scope'

const DEFAULT_BRIEFING_LIMIT = 25
const MAX_BRIEFING_LIMIT = 100

export type QueryBriefingRecentRunsInput = {
  sinceMs: number
  untilMs?: number
  limit?: number
  now?: number
}

export async function queryBriefingRecentRuns(
  runtime: OrcaRuntimeService,
  callerBot: Bot | null,
  params: QueryBriefingRecentRunsInput
): Promise<BriefingRecentRunsResponse> {
  const now = params.now ?? Date.now()
  const sinceMs = Math.max(0, Math.floor(params.sinceMs))
  const untilMs = Math.max(sinceMs, Math.floor(params.untilMs ?? now))
  const limit = Math.max(1, Math.min(MAX_BRIEFING_LIMIT, Math.floor(params.limit ?? DEFAULT_BRIEFING_LIMIT)))
  const translate = getRuntimeDesktopSurface().translateNotification ?? englishTranslate

  const bots = runtime.bots?.enabled?.() ? runtime.bots.list() : (runtime.bots?.list?.() ?? [])
  const botNameById = new Map(bots.map((b) => [b.id, b.name]))
  const [departments, policy, secrets] = await Promise.all([
    runtime.pelagoOrg?.listDepartments?.().catch(() => []) ?? Promise.resolve([]),
    readZtcSharedDefaults().then((d) => d.governancePolicy).catch(() => 'balanced' as const),
    callerBot ? collectUnifiedRedactionSecrets(runtime) : Promise.resolve([] as string[])
  ])
  const scope = resolveUnifiedRunCallerScope({ callerBot, bots, departments, policy, secrets })
  const sourceErrors: BriefingRecentSourceError[] = []
  let countsExact = true

  const autoRes = collectBriefingAutomationRuns({
    runtime,
    botNameById,
    scope,
    translate,
    sinceMs,
    untilMs,
    limit,
    now
  })
  const automationReadFailed = Boolean(autoRes.error)
  if (autoRes.error) {
    countsExact = false
    sourceErrors.push({ source: 'scheduled', message: autoRes.error })
    sourceErrors.push({ source: 'event', message: autoRes.error })
  }

  const preRes = await collectBriefingArtifactsAndEvents({
    runtime,
    botNameById,
    scope,
    translate,
    sinceMs,
    untilMs,
    automationReadFailed
  })
  sourceErrors.push(...preRes.sourceErrors)
  if (preRes.truncated || preRes.sourceErrors.length > 0) {
    countsExact = false
  }

  const candidateArtifacts = preRes.artifacts.filter(
    (art) => !callerBot || art.producerBotId === callerBot.id || scope.canSeeSecrets
  )
  const candArtifactIds = candidateArtifacts.map((a) => a.artifactId)
  const candTaskIds = candidateArtifacts.flatMap((a) => (a.taskId ? [a.taskId] : []))
  const candContextIds = candidateArtifacts.flatMap((a) => (a.contextId ? [a.contextId] : []))
  const candSessionIds = candidateArtifacts.flatMap((a) => (a.sessionId ? [a.sessionId] : []))

  const [pipeRes, delRes] = await Promise.all([
    (async () => {
      const [defs, queryRes] = await Promise.all([
        runtime.pelagoPipelines.listDefinitions(false),
        runtime.pelagoPipelines.queryBriefingRuns({
          sinceMs,
          untilMs,
          limit,
          spawnedRunIds: preRes.spawnedPipeIds,
          artifactIds: candArtifactIds,
          taskIds: candTaskIds,
          contextIds: candContextIds,
          sessionIds: candSessionIds
        })
      ])
      const defById = new Map(defs.map((d) => [d.pipelineId, d]))
      const mapped: UnifiedRunItem[] = []
      for (const run of queryRes.items) {
        const def = defById.get(run.pipelineId)
        const base = mapPipelineRunToUnified({
          run,
          definition: def,
          botNameById,
          now,
          scrub: scope.scrub,
          translate
        })
        if (
          !isUnifiedItemVisibleInScope(base, scope, { pipelineOwnerBotId: def?.ownerBotId }) ||
          !isFinalBriefingOutcome(base.outcome)
        ) {
          continue
        }
        mapped.push({ ...base, occurredAt: run.settledAt ?? run.updatedAt })
      }
      if (callerBot && queryRes.doneCount + queryRes.failedCount > queryRes.items.length) {
        countsExact = false
      }
      return {
        items: mapped,
        doneCount: callerBot ? mapped.filter((i) => i.outcome === 'done').length : queryRes.doneCount,
        failedCount: callerBot
          ? mapped.filter((i) => i.outcome === 'failed').length
          : queryRes.failedCount,
        existingRunIds: new Set(queryRes.existingRunIds),
        linkedArtifactIds: queryRes.linkedArtifactIds,
        linkedTaskIds: queryRes.linkedTaskIds,
        linkedContextIds: queryRes.linkedContextIds,
        linkedSessionIds: queryRes.linkedSessionIds
      }
    })().catch((error: unknown) => {
      countsExact = false
      sourceErrors.push({
        source: 'workflow',
        message: error instanceof Error ? error.message : String(error)
      })
      return {
        items: [] as UnifiedRunItem[],
        doneCount: 0,
        failedCount: 0,
        existingRunIds: new Set<string>(),
        linkedArtifactIds: [] as string[],
        linkedTaskIds: [] as string[],
        linkedContextIds: [] as string[],
        linkedSessionIds: [] as string[]
      }
    }),
    (async () => {
      const queryRes = await runtime.pelagoOrg.automationGuards.queryBriefingDelegations({
        sinceMs,
        untilMs,
        limit,
        artifactIds: candArtifactIds,
        taskIds: candTaskIds,
        sessionIds: candSessionIds
      })
      const mapped: UnifiedRunItem[] = []
      for (const del of queryRes.items) {
        const base = mapDelegationToUnified({
          delegation: del,
          botNameById,
          now,
          scrub: scope.scrub,
          translate
        })
        if (
          !isUnifiedItemVisibleInScope(base, scope, {
            delegationAssigneeBotId: del.assigneeBotId,
            delegationIssuerBotId: del.issuerBotId
          }) ||
          !(isFinalBriefingOutcome(base.outcome) || delegationAsksOwner(del, now))
        ) {
          continue
        }
        mapped.push({ ...base, occurredAt: del.settledAt ?? del.updatedAt })
      }
      const finished = queryRes.items.filter((del) => del.status !== 'submitted').length
      if (callerBot && queryRes.doneCount + queryRes.failedCount > finished) {
        countsExact = false
      }
      return {
        items: mapped,
        doneCount: callerBot ? mapped.filter((i) => i.outcome === 'done').length : queryRes.doneCount,
        failedCount: callerBot
          ? mapped.filter((i) => i.outcome === 'failed').length
          : queryRes.failedCount,
        linkedArtifactIds: queryRes.linkedArtifactIds,
        linkedTaskIds: queryRes.linkedTaskIds,
        linkedSessionIds: queryRes.linkedSessionIds
      }
    })().catch((error: unknown) => {
      countsExact = false
      sourceErrors.push({
        source: 'delegation',
        message: error instanceof Error ? error.message : String(error)
      })
      return {
        items: [] as UnifiedRunItem[],
        doneCount: 0,
        failedCount: 0,
        linkedArtifactIds: [] as string[],
        linkedTaskIds: [] as string[],
        linkedSessionIds: [] as string[]
      }
    })
  ])

  const evtItems = preRes.eventCandidates
    .filter((entry) => !(entry.spawnedPipeId && pipeRes.existingRunIds.has(entry.spawnedPipeId)))
    .map((entry) => entry.item)
  const evtDoneCount = evtItems.filter((item) => item.outcome === 'done').length
  const evtFailedCount = evtItems.filter((item) => item.outcome === 'failed').length

  // Results to accept come first, so that a busy day never pushes them off the page.
  const waits = (item: UnifiedRunItem): number =>
    Number(item.kind === 'delegation' && item.outcome === 'needs_owner')
  const mergedRuns = [...autoRes.items, ...pipeRes.items, ...delRes.items, ...evtItems].sort(
    (a, b) => waits(b) - waits(a) || compareUnifiedRunsDesc(a, b)
  )
  const pageItems = mergedRuns.slice(0, limit)
  await enrichUnifiedRunsPage(runtime, pageItems, scope, now)

  const linkedArtifactIds = new Set([...pipeRes.linkedArtifactIds, ...delRes.linkedArtifactIds])
  const linkedPaths = new Set(autoRes.linkedPaths)
  for (const item of pageItems) {
    for (const deliv of item.deliverables) {
      if (deliv.artifactId) {
        linkedArtifactIds.add(deliv.artifactId)
      }
      if (deliv.path) {
        linkedPaths.add(normalizeArtifactPathKey(deliv.path))
      }
    }
  }
  const linkedTaskIds = new Set([...pipeRes.linkedTaskIds, ...delRes.linkedTaskIds])
  const linkedContextIds = new Set(pipeRes.linkedContextIds)
  const linkedSessionIds = new Set([
    ...autoRes.linkedSessionIds,
    ...preRes.linkedSessionIds,
    ...pipeRes.linkedSessionIds,
    ...delRes.linkedSessionIds
  ])

  const standaloneArtifacts = buildBriefingStandaloneArtifacts({
    artifacts: candidateArtifacts,
    linkedArtifactIds,
    linkedTaskIds,
    linkedContextIds,
    linkedSessionIds,
    linkedPaths,
    botNameById,
    scrub: scope.scrub,
    canSeeSecrets: scope.canSeeSecrets
  })

  return {
    items: pageItems,
    standaloneArtifacts: standaloneArtifacts.slice(0, limit),
    doneCount:
      autoRes.doneCount +
      pipeRes.doneCount +
      delRes.doneCount +
      evtDoneCount +
      standaloneArtifacts.length,
    failedCount: autoRes.failedCount + pipeRes.failedCount + delRes.failedCount + evtFailedCount,
    countsExact,
    failingSchedules: autoRes.failingSchedules,
    sourceErrors,
    generatedAt: now
  }
}
