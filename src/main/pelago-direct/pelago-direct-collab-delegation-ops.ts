// Delegation dispatch, report, escalate, action, and listing operations for Pelago Direct collaboration services.
import type { MatterStopItem, MatterStopResult } from '../../shared/ztc-bots/pelago-matter-stop-contract'
import type { Bot } from '../../shared/bot-types'
import { HANDED_OUT_WORDS } from '../../shared/ztc-bots/pelago-handed-out-words'
import { delegationReportCorrection, delegationReportReplacement, delegationReportVersion } from '../../shared/ztc-bots/pelago-delegation-correction'
import { parseDelegationDeliverables } from '../bots/pelago-org/pelago-delegation-deliverables'
import { enrichDelegationsWithLiveProgress } from '../bots/pelago-org/pelago-delegation-live-progress'
import { agreementsAbout } from '../bots/pelago-org/pelago-agreement-list'
import { tasksVisibleTo } from '../bots/pelago-org/pelago-delegation-order'
import { enrichDelegationReportResult } from '../bots/pelago-org/pelago-delegation-report-enrichment'
import { formatSkippedSharedFilesNote } from '../bots/pelago-org/pelago-handed-file-carry'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { PelagoDirectCollabServices } from './pelago-direct-collab-types'
import { collectActiveModelFabricVaultSecrets } from './pelago-direct-model-catalog'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

export async function dispatchCollabDelegation(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  sessionId: string,
  input: Parameters<PelagoDirectCollabServices['dispatchDelegation']>[1]
): ReturnType<PelagoDirectCollabServices['dispatchDelegation']> {
  const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const scrub = (s: string) => scrubDirectToolText(s, vaultSecrets)
  runtime.pelagoOrg.armStallWatchdog()
  const delegation = await runtime.pelagoOrg.supervisor.dispatch({
    issuerBot: callerBot,
    issuerSessionId: sessionId,
    toBot: input.toBot,
    title: scrub(input.title),
    body: scrub(input.body),
    acceptanceCriteria: input.acceptanceCriteria ? scrub(input.acceptanceCriteria) : undefined,
    batchId: input.batchId,
    expectedCount: input.expectedCount,
    parentDelegationId: input.parentDelegationId,
    after: input.after,
    notifyPolicy: input.notifyPolicy,
    timeoutMinutes: input.timeoutMinutes,
    tier: input.tier,
    specialty: input.specialty,
    taskKind: input.taskKind,
    sharedFiles: input.sharedFiles,
    readonlyAllowedFiles: input.readonlyAllowedFiles
  })
  const skippedNote = formatSkippedSharedFilesNote(delegation.skippedSharedFiles)
  return {
    ok: true,
    delegationId: delegation.delegationId,
    assigneeBotId: delegation.assigneeBotId,
    status: delegation.status,
    batchId: delegation.batchId,
    theirs: HANDED_OUT_WORDS,
    ...(input.after?.length && delegation.assigneeSessionId === null
      ? { begins: 'by itself, with their result and files, as soon as what it builds on is handed in' }
      : {}),
    ...(delegation.routing ? { routing: delegation.routing } : {}),
    ...(delegation.sharedFiles?.length ? { sharedFiles: delegation.sharedFiles } : {}),
    ...(delegation.skippedSharedFiles?.length
      ? { skippedSharedFiles: delegation.skippedSharedFiles, note: skippedNote }
      : {})
  }
}

export async function reportCollabDelegation(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  sessionId: string,
  input: Parameters<PelagoDirectCollabServices['reportDelegation']>[1]
): ReturnType<PelagoDirectCollabServices['reportDelegation']> {
  const enrichedResult = await enrichDelegationReportResult({
    runtime,
    callerBot,
    verifiedSessionId: sessionId,
    delegationId: input.delegationId,
    deliverablePaths: input.deliverablePaths,
    checks: input.checks,
    artifactIds: input.artifactIds
  })
  const delegation = await runtime.pelagoOrg.supervisor.report({
    callerBot,
    callerSessionId: sessionId,
    delegationId: input.delegationId,
    summary: input.summary,
    result: enrichedResult,
    correctionNote: input.correctionNote
  })
  return {
    ok: true,
    delegationId: delegation.delegationId,
    status: delegation.status,
    settledAt: delegation.settledAt,
    ...(delegation.reportReceipt ? { report: delegation.reportReceipt.outcome, note: delegation.reportReceipt.message } : {}),
    // The owner reads the closing words in the chat of a task they gave; a colleague reads the report alone.
    ...(delegation.issuerBotId !== null &&
    delegation.status === 'submitted' &&
    delegation.assigneeSessionId === sessionId
      ? { turnEnds: true as const }
      : {})
  }
}

export async function escalateCollabDelegation(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  sessionId: string,
  input: Parameters<PelagoDirectCollabServices['escalateDelegation']>[1]
): ReturnType<PelagoDirectCollabServices['escalateDelegation']> {
  const outcome = await runtime.pelagoOrg.supervisor.escalate({
    callerBot,
    callerSessionId: sessionId,
    delegationId: input.delegationId,
    reason: input.reason,
    severity: input.severity
  })
  if (outcome.redirectedToNeedsOwner) {
    return {
      ok: false,
      redirectedToNeedsOwner: true,
      delegationId: null,
      message: outcome.message ?? 'Use run_result with result "needs-owner" for scheduled tasks.'
    }
  }
  return {
    ok: true,
    delegationId: outcome.delegation?.delegationId ?? null,
    escalatedTo: outcome.targetBot?.name ?? 'owner',
    status: outcome.delegation?.status ?? 'escalated'
  }
}

/** What an employee hears of a stop: what ended with it, what still runs and what stays done. */
function stopFacts(stops: readonly MatterStopResult[]): Record<string, unknown> {
  const name = ({ kind, title, who }: MatterStopItem): string => `${kind}: ${title}${who ? ` (${who})` : ''}`
  const stopped = stops.flatMap((stop) => stop.stopped.map(name))
  const stillRunning = stops.flatMap((stop) => stop.stillRunning.map(name))
  const cannotTakeBack = stops.flatMap((stop) => stop.cannotTakeBack.map(({ kind, target }) => `${kind}: ${target}`))
  return {
    ...(stopped.length > 0 ? { stoppedWithIt: stopped } : {}),
    ...(stillRunning.length > 0 ? { stillRunning } : {}),
    ...(cannotTakeBack.length > 0 ? { cannotTakeBack } : {})
  }
}

export async function actOnCollabDelegation(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  input: Parameters<PelagoDirectCollabServices['actOnDelegation']>[1],
  callerSessionId?: string
): ReturnType<PelagoDirectCollabServices['actOnDelegation']> {
  const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const safeFeedback = input.feedback ? scrubDirectToolText(input.feedback, vaultSecrets) : undefined
  const safeNote = input.note ? scrubDirectToolText(input.note, vaultSecrets) : undefined
  const stops: MatterStopResult[] = []
  const onStopped = (result: MatterStopResult): void => void stops.push(result)
  if (input.batchId) {
    if (input.action !== 'accept') {
      throw new Error('Batch action is only supported for "accept".')
    }
    const batch = await runtime.pelagoOrg.supervisor.acceptBatch({
      callerBot,
      batchId: input.batchId,
      feedback: safeFeedback,
      note: safeNote,
      openParts: input.openParts,
      onStopped
    })
    return {
      ok: true,
      ...stopFacts(stops),
      batchId: batch.batchId,
      acceptedCount: batch.acceptedCount,
      skippedCount: batch.skippedCount,
      accepted: batch.accepted.map((d) => ({ delegationId: d.delegationId, status: d.status })),
      skipped: batch.skipped
    }
  }
  if (!input.delegationId) {
    throw new Error('Provide either delegationId or batchId.')
  }
  const delegation = await runtime.pelagoOrg.supervisor.actOnDelegation({
    callerBot,
    ...(callerSessionId ? { callerSessionId } : {}),
    delegationId: input.delegationId,
    action: input.action,
    feedback: safeFeedback,
    note: safeNote,
    reportVersion: input.reportVersion,
    openParts: input.openParts,
    onStopped
  })
  if (input.action === 'reject' && delegation.status === 'in_progress') {
    runtime.pelagoOrg.armStallWatchdog()
  }
  const skippedNote = formatSkippedSharedFilesNote(delegation.skippedSharedFiles)
  return {
    ok: true,
    delegationId: delegation.delegationId,
    status: delegation.status,
    ...stopFacts(stops),
    revisionCount: delegation.revisionCount,
    ...(delegation.sharedFiles?.length ? { sharedFiles: delegation.sharedFiles } : {}),
    ...(delegation.skippedSharedFiles?.length
      ? { skippedSharedFiles: delegation.skippedSharedFiles, note: skippedNote }
      : {})
  }
}

export async function listCollabDelegations(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  input: Parameters<PelagoDirectCollabServices['listDelegations']>[1]
): ReturnType<PelagoDirectCollabServices['listDelegations']> {
  const vaultSecrets = await collectActiveModelFabricVaultSecrets().catch(() => [])
  const scrub = (s: string) => scrubDirectToolText(s, vaultSecrets)
  const limit = Math.max(1, Math.min(50, input.limit ?? 20))
  const [all, departments] = await Promise.all([
    runtime.pelagoOrg.listDelegations({
      batchId: input.batchId,
      activeOnly: input.activeOnly,
      limit: Math.max(limit, 200)
    }),
    runtime.pelagoOrg.listDepartments().catch(() => [])
  ])
  const bots = runtime.bots.list()
  const scoped = tasksVisibleTo(callerBot.id, all, bots, departments).slice(0, limit)
  const enriched = await enrichDelegationsWithLiveProgress(runtime, scoped).catch(() => scoped)
  const botNameById = new Map(bots.map((b) => [b.id, b.name]))
  const formatElapsed = (ms: number): string => {
    const mins = Math.max(0, Math.floor(ms / 60_000))
    if (mins < 1) { return '<1m' }
    if (mins < 60) { return `${mins}m` }
    const hours = Math.floor(mins / 60)
    const rem = mins % 60
    return rem > 0 ? `${hours}h ${rem}m` : `${hours}h`
  }
  const matters = await agreementsAbout(() => runtime.pelagoOrg.store(), scoped)
  return {
    count: enriched.length,
    ...(matters.agreements.length > 0 ? { agreements: matters.agreements.map((one) => ({ ...one, text: scrub(one.text) })) } : {}),
    delegations: enriched.map((d) => {
      const deliv = parseDelegationDeliverables(d.resultJson)
      const safeCodes = deliv.codeDeliveries.map((cd) => ({
        ...cd,
        branch: scrub(cd.branch),
        ...(cd.repoName ? { repoName: scrub(cd.repoName) } : {}),
        ...(cd.baseRef ? { baseRef: scrub(cd.baseRef) } : {})
      }))
      const lp = d.liveProgress
      const elapsedMs = lp?.elapsedMs ?? Math.max(0, Date.now() - d.createdAt)
      const waitingOn =
        lp?.waitingOnName ?? (lp?.waitingOnKind === 'owner_answer' || lp?.waitingOnKind === 'resume' ? 'owner' : null)
      return {
        delegationId: d.delegationId,
        parentDelegationId: d.parentDelegationId,
        title: scrub(d.title),
        status: d.status,
        ...(matters.sinceChange.has(d.delegationId) ? { sinceChange: matters.sinceChange.get(d.delegationId) } : {}),
        ...(delegationReportCorrection(d) ? { correctedReport: true } : {}),
        ...(delegationReportReplacement(d) ? { reportVersion: delegationReportVersion(d) } : {}),
        assigneeBotId: d.assigneeBotId,
        assigneeName: botNameById.get(d.assigneeBotId) ?? d.assigneeBotId,
        issuerBotId: d.issuerBotId,
        batchId: d.batchId,
        nowDoing: lp && lp.source !== 'status' && lp.note ? scrub(lp.note) : null,
        elapsed: formatElapsed(elapsedMs),
        elapsedMs,
        waitingOn,
        ...(lp?.waitingOnKind ? { waitingKind: lp.waitingOnKind } : {}),
        ...(lp?.openQuestionId ? { openQuestionId: lp.openQuestionId } : {}),
        ...(lp?.updatedAt ? { progressUpdatedAt: lp.updatedAt } : {}),
        summary: d.summary ? scrub(d.summary.slice(0, 240)) : null,
        ...(safeCodes[0] ? { codeDelivery: safeCodes[0] } : {}),
        ...(safeCodes.length > 1 ? { codeDeliveries: safeCodes } : {}),
        ...(deliv.artifactIds.length > 0 ? { artifactIds: deliv.artifactIds } : {}),
        ...(deliv.deliverablePaths.length > 0
          ? { deliverablePaths: deliv.deliverablePaths.map(scrub) }
          : {}),
        ...(d.sharedFiles && d.sharedFiles.length > 0
          ? {
              sharedFiles: d.sharedFiles.map((file) => ({
                name: scrub(file.name),
                path: scrub(file.path),
                sizeBytes: file.sizeBytes
              }))
            }
          : {})
      }
    })
  }
}
