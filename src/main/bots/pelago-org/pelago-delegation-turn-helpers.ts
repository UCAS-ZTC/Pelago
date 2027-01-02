// Helper routines for subordinate auto-escalation retries and full delegation report persistence.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoCodeDeliverySummary } from '../../../shared/ztc-bots/pelago-code-delivery-contract'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { countedRevisions } from '../../../shared/ztc-bots/pelago-delegation-send-back'
import { delegationReportVersion } from '../../../shared/ztc-bots/pelago-delegation-correction'
import { botHomeFolder } from '../bot-home'
import { BOT_ORCA_CLI } from '../bot-preamble'
import {
  callsPelagoTools,
  usesToolEntrancePromptFallback
} from '../ztc-shared/pelago-calls-tools'
import {
  DELEGATION_BATCH_INLINE_SUMMARY_CHARS,
  persistFullDelegationReport
} from './pelago-delegation-deliverables'
import {
  buildPelagoDirectivePrompt,
  buildPelagoReworkPrompt,
  buildPelagoRetryNote
} from './pelago-delegation-prompts'
import { changedByManagerLines, filesPutRightBy } from './pelago-delegation-put-right'
import { checkFindingLine } from './pelago-delegation-sent-back-answer'
import { botNames, orderContextOf } from './pelago-delegation-order'
import { cleanupStagedDelegationSharedFiles, resolveOptionalBotsRoot } from './pelago-delegation-shared-files-cleanup'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import { prepareAndStageReworkCarriedFiles } from './pelago-peer-handoff-shared-files'
import {
  abortBatchSiblingsOnFailFast,
  notifyBatchBarrierIfComplete,
  RECOVERABLE_DELEGATION_STATUSES
} from './pelago-delegation-wake'

/** Removes server-only delivery keys (`fullReportPath`, `codeDelivery`, `codeDeliveries`) from caller result payloads. */
export function stripServerOnlyReportResultKeys(
  payload: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  if (
    !payload ||
    !('fullReportPath' in payload || 'codeDelivery' in payload || 'codeDeliveries' in payload)
  ) {
    return payload
  }
  const { fullReportPath: _a, codeDelivery: _b, codeDeliveries: _c, ...rest } = payload
  void _a
  void _b
  void _c
  return Object.keys(rest).length > 0 ? rest : undefined
}

export async function hasPendingDelegationWork(
  deps: PelagoSupervisorDeps,
  delegationId: string,
  sessionId: string
): Promise<boolean> {
  return (
    ((await deps.store().hasOpenQuestionForDelegation?.(delegationId)) ?? false) ||
    (await deps.store().hasOpenChildDelegations(delegationId)) ||
    (await deps.store().hasPendingExpectedBatchChildren(delegationId)) ||
    deps.hasActiveWorkersForSession(sessionId) ||
    deps.hasOpenPeerRequestsForSession?.(sessionId) === true
  )
}

export async function collectAndTrackDelegationCodeDeliveries(
  deps: PelagoSupervisorDeps,
  input: {
    sessionId: string | null
    vaultSecrets: readonly string[]
    sinceAt: number
    deliveryText?: string
    botId?: string
  }
): Promise<PelagoCodeDeliverySummary[]> {
  let collected: PelagoCodeDeliverySummary[] = []
  if (input.sessionId && (deps.collectCodeDeliveries || deps.collectCodeDelivery)) {
    collected = deps.collectCodeDeliveries
      ? await deps
          .collectCodeDeliveries(input.sessionId, input.vaultSecrets, { sinceAt: input.sinceAt })
          .catch(() => [])
      : await deps
          .collectCodeDelivery!(input.sessionId, input.vaultSecrets, { sinceAt: input.sinceAt })
          .then((one) => (one ? [one] : []))
          .catch(() => [])
  }
  if (!deps.trackDeliveryPullRequests || (!collected.length && !input.deliveryText)) {
    return collected
  }
  return deps
    .trackDeliveryPullRequests({
      text: input.deliveryText,
      deliveries: collected,
      botId: input.botId,
      sessionId: input.sessionId ?? undefined
    })
    .catch(() => collected)
}

export async function maybePersistFullDelegationReport(
  deps: PelagoSupervisorDeps,
  record: PelagoDelegationRecord,
  fullText: string,
  vaultSecrets: readonly string[]
): Promise<string | null> {
  if (fullText.length <= DELEGATION_BATCH_INLINE_SUMMARY_CHARS) {
    return null
  }
  const bots = deps.listBots()
  const assigneeBot = bots.find((b) => b.id === record.assigneeBotId) ?? null
  const issuerBot = record.issuerBotId
    ? (bots.find((b) => b.id === record.issuerBotId) ?? null)
    : null
  const departments = deps.listDepartments ? await deps.listDepartments().catch(() => []) : []
  return persistFullDelegationReport({
    delegation: record,
    assigneeBot,
    issuerBot,
    departments,
    fullText,
    // What is handed in already stays; this report comes after it.
    version: delegationReportVersion(record) + (record.status === 'submitted' ? 1 : 0),
    botsRoot: deps.botsRoot,
    vaultSecrets
  })
}

export async function retryFailedSubordinateTurn(
  deps: PelagoSupervisorDeps,
  record: PelagoDelegationRecord,
  errorText: string,
  now: number
): Promise<{ handled: boolean; record: PelagoDelegationRecord | null }> {
  const assignee = deps.listBots().find((b) => b.id === record.assigneeBotId) ?? null
  if (!assignee || assignee.paused || !deps.resolveDelegationRetry) {
    return { handled: false, record: null }
  }
  const retryRoute = await deps
    .resolveDelegationRetry(assignee, record, errorText)
    .catch(() => null)
  if (!retryRoute) {
    return { handled: false, record: null }
  }
  const store = deps.store()
  const claimed = await store.updateDelegation(
    record.delegationId,
    { routingJson: JSON.stringify(retryRoute.meta), lastActivityAt: now },
    now,
    RECOVERABLE_DELEGATION_STATUSES
  )
  if (!claimed) {
    return { handled: true, record: null }
  }
  const issuer = record.issuerBotId
    ? (deps.listBots().find((b) => b.id === record.issuerBotId) ?? null)
    : null
  const rootForRetry = resolveOptionalBotsRoot(deps.botsRoot)
  const retryPrompt = `${buildPelagoDirectivePrompt(record, issuer, {
    order: { context: await orderContextOf(store, record), nameOf: botNames(deps.listBots()) },
    useNativeCollabTools: callsPelagoTools(retryRoute.bot.agent),
    fallbackCliReport: usesToolEntrancePromptFallback(retryRoute.bot.agent),
    issuerHome: issuer && issuer.folder && rootForRetry ? botHomeFolder(issuer, rootForRetry) : undefined
  })}\n\n${buildPelagoRetryNote(`Previous attempt failed: ${errorText}`)}`
  try {
    const retrySessionId = await deps.startSubordinateSession(assignee, retryPrompt, retryRoute)
    const retried = await store.updateDelegation(
      record.delegationId,
      {
        assigneeSessionId: retrySessionId,
        status: 'in_progress',
        stallNotifiedAt: null,
        lastError: null,
        routingJson: JSON.stringify(retryRoute.meta),
        lastActivityAt: now
      },
      now,
      RECOVERABLE_DELEGATION_STATUSES
    )
    if (retried) {
      deps.notifyChanged()
      await deps.syncDelegationBriefingCard?.(retried).catch(() => undefined)
      await deps.emitEvent({
        type: 'delegation.escalated_tier',
        source: `bot:${record.assigneeBotId}`,
        subject: record.delegationId,
        actorBotId: record.assigneeBotId,
        payload: {
          delegationId: record.delegationId,
          reason: errorText,
          model: retryRoute.meta.model ?? null
        },
        result: { ok: true, status: 'in_progress' }
      })
      return { handled: true, record: retried }
    }
    await deps.cancelSessionTurn?.(retrySessionId).catch(() => undefined)
  } catch {
    // Fall through to standard failed settlement if retry session cannot start.
  }
  return { handled: false, record: null }
}

/** Hands rejected work back to the employee who did it, in the same chat, with cancel/barrier safety. */
export async function deliverPelagoReworkTurn(args: {
  deps: PelagoSupervisorDeps
  assignee: Bot
  record: PelagoDelegationRecord
  rejected: PelagoDelegationRecord
  callerBot: Bot | null
  feedback?: string
  now: number
}): Promise<{ rejected: PelagoDelegationRecord; deliveryError: unknown }> {
  const { deps, assignee, record, callerBot, feedback, now } = args
  const store = deps.store()
  let rejected = args.rejected
  let deliveryError: unknown = null
  // The owner hears of the end when they asked for the rework, or when no bot issued the task and
  // so none is woken by it.
  const origin = record.issuerBotId ? callerBot : null
  const reworkHintFor = (agent: Bot['agent']): string =>
    callsPelagoTools(agent, record.assigneeSessionId)
      ? 'Please revise and resubmit via the native `delegation_report` tool.'
      : `Please revise and resubmit via \`${BOT_ORCA_CLI} bot report\`.`
  let newlyStaged: NonNullable<PelagoDelegationRecord['sharedFiles']> = []
  try {
    const carried = await prepareAndStageReworkCarriedFiles({
      deps,
      assignee,
      record,
      callerBot,
      feedback
    })
    newlyStaged = carried.newlyStaged
    let effectiveFiles = carried.mergedFiles
    if (newlyStaged.length > 0 && carried.mergedFiles) {
      const saved = await store.updateDelegation(
        rejected.delegationId,
        { sharedFilesJson: JSON.stringify(carried.mergedFiles), sharedFilesCleanedAt: null },
        now,
        RECOVERABLE_DELEGATION_STATUSES
      )
      effectiveFiles = saved?.sharedFiles ?? carried.mergedFiles
      if (saved) { rejected = saved }
    }
    const prompt = buildPelagoReworkPrompt(
      record.delegationId,
      countedRevisions(rejected),
      record.maxRevisions,
      carried.deliveredFeedback ?? reworkHintFor(assignee.agent),
      origin,
      effectiveFiles,
      origin && feedback?.trim()
        ? [
            ...changedByManagerLines(await filesPutRightBy(store, record, origin.id).catch(() => []), origin.name),
            checkFindingLine(origin.name, callsPelagoTools(assignee.agent, record.assigneeSessionId))
          ]
        : []
    )
    const deliveredSessionId = await deps.sendToBotSession(
      assignee,
      record.assigneeSessionId,
      prompt,
      {
        taskKind: record.routing?.taskKind ?? 'delegation_general'
      }
    )
    if (deliveredSessionId && deliveredSessionId !== rejected.assigneeSessionId) {
      const updated = await store.updateDelegation(
        rejected.delegationId,
        { assigneeSessionId: deliveredSessionId, lastActivityAt: now },
        now,
        RECOVERABLE_DELEGATION_STATUSES
      )
      if (!updated) {
        await deps.cancelSessionTurn?.(deliveredSessionId, rejected.delegationId).catch(() => undefined)
        rejected = (await store.getDelegation(rejected.delegationId)) ?? rejected
      } else {
        rejected = updated
      }
    }
    if (carried.skipped.length > 0) {
      rejected = { ...rejected, skippedSharedFiles: carried.skipped }
    }
  } catch (error) {
    if (newlyStaged.length > 0) {
      await cleanupStagedDelegationSharedFiles({
        files: newlyStaged,
        delegationId: record.delegationId,
        botsRoot: deps.botsRoot
      }).catch(() => undefined)
    }
    deliveryError = error
    const errText = error instanceof Error ? error.message.slice(0, 600) : String(error).slice(0, 600)
    const failed = await store.updateDelegation(
      rejected.delegationId,
      {
        status: 'failed',
        lastError: `Failed to deliver rework prompt: ${errText}`,
        settledAt: now,
        lastActivityAt: now
      },
      now,
      RECOVERABLE_DELEGATION_STATUSES
    )
    if (failed) {
      rejected = failed
      await abortBatchSiblingsOnFailFast(deps, failed, errText, now)
      await notifyBatchBarrierIfComplete(deps, failed, now)
    } else {
      rejected = (await store.getDelegation(rejected.delegationId)) ?? rejected
    }
  }
  return { rejected, deliveryError }
}
