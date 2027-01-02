// Zero-token deterministic event-driven supervision engine for hierarchical Bot delegations.
// Guarantees no subordinate can silently stop, crash, pause, or stall without notifying its superior.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import {
  PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES,
  PELAGO_DEFAULT_MAX_REVISIONS
} from '../../../shared/ztc-bots/pelago-org-schema'
import { callsPelagoTools, usesToolEntrancePromptFallback } from '../ztc-shared/pelago-calls-tools'
import { resolveDelegationDispatchTarget } from './pelago-delegation-target'
import {
  actOnPelagoDelegation,
  escalatePelagoDelegation,
  handleUnavailableSubordinate,
  sweepStalledPelagoDelegations
} from './pelago-delegation-actions'
import { acceptPelagoDelegationBatch } from './pelago-delegation-batch-accept'
import { batchWith, beginAfter, tasksBefore } from './pelago-delegation-after'
import { botNames, orderWords } from './pelago-delegation-order'
import { keepOrigin, orderContextForDispatch } from './pelago-order-origin'
import { putRightLines } from './pelago-delegation-put-right'
import { buildPelagoDirectivePrompt } from './pelago-delegation-prompts'
import { recordDelegationColleagueAsk } from './pelago-colleague-ask-chat-row'
import {
  failDelegationDispatch,
  routeForDispatch,
  validateDelegationDispatchInputs
} from './pelago-delegation-dispatch-failure'
import {
  type BatchIncompleteReminders,
  notifyIncompleteExpectedBatchesOnIssuerTurnEnd
} from './pelago-delegation-batch-incomplete'
import { flushPendingBatchInterimReviews } from './pelago-delegation-batch-interim'
import {
  prepareDispatchSharedFiles,
  stageAndRecordDispatchSharedFiles,
  sweepExpiredDelegationSharedFiles
} from './pelago-delegation-shared-files-cleanup'
import { prepareHandedWorkAutoCarry } from './pelago-handed-file-carry'
import { mayContainFileReference } from './pelago-handed-file-refs'
import { findReportableDelegationBySession } from './pelago-handoff-delegation'
import {
  handleSubordinateTurnFinished,
  reportPelagoDelegationLocked,
  type SubordinateTurnFinishedInput
} from './pelago-delegation-turn-hook'
import { assertChatMayHandOut, assertNotStoppedMeanwhile } from './pelago-matter-handout-guard'
import { matterStopPorts } from './pelago-matter-stop-runtime'
import { moveChangeChecks, noteChangeAnswer } from './pelago-change-check'
import { takeAnswerBehindTurn } from './pelago-delegation-answer-behind-turn'
import { PelagoDelegationSupervisorBase } from './pelago-delegation-supervisor-base'
import type {
  PelagoDelegationDispatchInput,
  PelagoSupervisorDeps
} from './pelago-delegation-supervisor-types'

export type {
  PelagoDelegationDispatchInput,
  PelagoSupervisorDeps
} from './pelago-delegation-supervisor-types'

export class PelagoDelegationSupervisor extends PelagoDelegationSupervisorBase {
  // Tracks sessions that explicitly called `report()` mid-turn so an instant `reject()` cannot
  // let the still-finishing original turn get auto-captured as the rework deliverable.
  private readonly reportedMidTurnSessions = new Set<string>()
  private readonly batchIncompleteReminded = new Map() as BatchIncompleteReminders

  constructor(deps: PelagoSupervisorDeps) {
    super(deps)
  }

  /** Dispatches a top-down directive from Owner or an ancestor Bot to a subordinate in an isolated session. */
  async dispatch(asked: PelagoDelegationDispatchInput): Promise<PelagoDelegationRecord> {
    assertChatMayHandOut(this.deps, asked.issuerSessionId)
    const before = await tasksBefore(this.deps, asked)
    const input = batchWith(asked, before)
    const bots = this.deps.listBots()
    const departments = this.deps.listDepartments ? await this.deps.listDepartments() : undefined
    const target = resolveDelegationDispatchTarget(bots, input.toBot, input.issuerBot, departments)
    const { policy, defaultTimeoutMinutes } = await this.deps.readPolicy()
    const { parent, depth, grantScopes, expectedCount } = await validateDelegationDispatchInputs({
      deps: this.deps,
      input,
      bots,
      departments,
      target,
      policy
    })
    const store = this.deps.store()
    const notifyPolicy = input.notifyPolicy ?? 'each'
    const timeoutMinutes =
      input.timeoutMinutes ?? defaultTimeoutMinutes ?? PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES
    const route = await routeForDispatch(this.deps, target, input)
    const batchId = input.batchId?.trim() || null
    const order = await orderContextForDispatch(this.deps, input, parent?.delegationId ?? null, this.now())
    const handedDown = orderWords(order)
    const validatedShared = await prepareDispatchSharedFiles(this.deps, input)
    const carryPlan =
      validatedShared.length > 0 ||
      mayContainFileReference([input.title, input.body, input.acceptanceCriteria, handedDown])
        ? await prepareHandedWorkAutoCarry({
            fields: {
              title: input.title,
              body: input.body,
              acceptanceCriteria: input.acceptanceCriteria,
              handedDown
            },
            issuerBot: input.issuerBot,
            issuerSessionId: input.issuerSessionId,
            assigneeBot: target,
            botsRoot: this.deps.botsRoot,
            bots,
            departments,
            resolveReadScope: this.deps.resolveIssuerReadScope,
            explicitValidated: validatedShared,
            passesOnOwnerNamed: true,
            readonlyAllowedFiles: input.readonlyAllowedFiles
          })
        : null
    let created = await store.createDelegation(
      {
        batchId,
        expectedCount,
        parentDelegationId: parent?.delegationId ?? null,
        issuerBotId: input.issuerBot?.id ?? null,
        issuerSessionId: input.issuerSessionId ?? null,
        assigneeBotId: target.id,
        title: input.title,
        body: input.body,
        acceptanceCriteria: input.acceptanceCriteria ?? null,
        notifyPolicy,
        grantScopes,
        depth,
        maxRevisions: input.maxRevisions ?? PELAGO_DEFAULT_MAX_REVISIONS,
        timeoutMs: timeoutMinutes * 60_000,
        routingJson: route?.meta ? JSON.stringify(route.meta) : null
      },
      this.now()
    )
    await keepOrigin(this.deps, created.delegationId, order)
    const sourcesToStage = carryPlan ? carryPlan.sourcesToStage : validatedShared
    created = await stageAndRecordDispatchSharedFiles(
      this.deps,
      created,
      target,
      sourcesToStage,
      this.now()
    )
    if (before.length > 0) {
      await recordDelegationColleagueAsk(this.deps.recordColleagueAsk, Boolean(input.issuerBot), created, target, this.now())
      return beginAfter(this.deps, created, before, this.now())
    }
    const rewritten = carryPlan ? carryPlan.applyRewrites(created.sharedFiles ?? []) : null

    await assertNotStoppedMeanwhile(this.deps, created, this.now())
    let sessionId: string
    try {
      const effectiveAgent = route?.bot.agent ?? target.agent
      sessionId = await this.deps.startSubordinateSession(
        target,
        buildPelagoDirectivePrompt(created, input.issuerBot, {
          order: { context: order, nameOf: botNames(bots) }, putRight: await putRightLines(store, created, bots),
          useNativeCollabTools: callsPelagoTools(effectiveAgent),
          fallbackCliReport: usesToolEntrancePromptFallback(effectiveAgent),
          ...(rewritten
            ? {
                display: {
                  title: rewritten.title ?? created.title,
                  body: rewritten.body ?? created.body,
                  acceptanceCriteria:
                    created.acceptanceCriteria === null
                      ? null
                      : (rewritten.acceptanceCriteria ?? created.acceptanceCriteria)
                }
              }
            : {})
        }),
        route
      )
    } catch (error) {
      await failDelegationDispatch(
        this.deps,
        created.delegationId,
        'Session start failed',
        error,
        this.now()
      )
      throw error
    }

    const now = this.now()
    let active: PelagoDelegationRecord | null
    try {
      active = await store.updateDelegation(
        created.delegationId,
        { assigneeSessionId: sessionId, status: 'in_progress', lastActivityAt: now },
        now,
        ['assigned']
      )
    } catch (error) {
      await this.deps.cancelSessionTurn?.(sessionId, created.delegationId).catch(() => undefined)
      await failDelegationDispatch(
        this.deps,
        created.delegationId,
        'Recording the started session failed',
        error,
        now
      )
      throw error
    }
    if (!active) {
      // Stopped while its chat was being opened.
      await matterStopPorts(this.deps).stopChat(sessionId, created.delegationId).catch(() => undefined)
      return (await store.getDelegation(created.delegationId)) ?? created
    }
    if (parent) { await store.touchDelegationActivity(parent.delegationId, now) }
    this.deps.notifyChanged()
    await this.deps.syncDelegationBriefingCard?.(active).catch(() => undefined)
    await recordDelegationColleagueAsk(this.deps.recordColleagueAsk, Boolean(input.issuerBot), active, target, now)
    await this.deps.emitEvent({
      type: 'delegation.assigned',
      source: input.issuerBot ? `bot:${input.issuerBot.id}` : 'owner',
      subject: active.delegationId,
      actorBotId: input.issuerBot?.id,
      payload: { delegationId: active.delegationId, batchId: active.batchId, assigneeBotId: target.id, assigneeName: target.name, title: active.title },
      result: { status: 'in_progress', delegationId: active.delegationId }
    })
    return carryPlan && carryPlan.skipped.length > 0
      ? { ...active, skippedSharedFiles: carryPlan.skipped }
      : active
  }

  /** Explicit subordinate completion report (`orca bot report`). */
  async report(input: { callerBot: Bot | null; callerSessionId?: string; delegationId?: string; summary: string; result?: Record<string, unknown>; deliverablePaths?: readonly string[]; checks?: readonly string[]; correctionNote?: string }): Promise<PelagoDelegationRecord> {
    const store = this.deps.store()
    const lookup = input.delegationId
      ? await store.getDelegation(input.delegationId)
      : input.callerSessionId
        ? await findReportableDelegationBySession(store, input.callerSessionId, input.callerBot?.id)
        : null
    if (!lookup) { throw new Error('No active delegation found for this report.') }
    return this.withKeyLock(`del:${lookup.delegationId}`, () =>
      reportPelagoDelegationLocked(this.deps, this.now(), this.reportedMidTurnSessions, lookup.delegationId, input)
    )
  }

  /**
   * Anti-Silent-Stop Runtime Hook: invoked on every `bot.turn.completed` / `bot.turn.failed`.
   * Zero LLM tokens when idle; guarantees superiors always learn about silent completion or crashes.
   */
  async onSubordinateTurnFinished(input: SubordinateTurnFinishedInput) {
    if (input.outcome === 'superseded') {
      return null
    }
    await noteChangeAnswer(this.deps, this.now(), input).catch((error: unknown) => console.warn('[pelago-org] an answer to a change was not noted', error))
    const lookup = await this.deps.store().findActiveDelegationBySession(input.sessionId)
    if (!lookup || lookup.assigneeBotId !== input.botId) {
      this.reportedMidTurnSessions.delete(input.sessionId)
      takeAnswerBehindTurn(input.sessionId)
      return null
    }
    const settled = await this.withKeyLock(`del:${lookup.delegationId}`, () =>
      handleSubordinateTurnFinished(this.deps, this.now(), this.reportedMidTurnSessions, input)
    )
    if (input.outcome === 'success' && settled?.status === 'in_progress') {
      await notifyIncompleteExpectedBatchesOnIssuerTurnEnd(
        this.deps,
        this.batchIncompleteReminded,
        this.now(),
        input
      )
    }
    return settled
  }

  /** Checks on any bot's turn end (including top-level Chief) if expected_count batches are missing dispatches. */
  onIssuerTurnFinished = (input: { botId: string; sessionId: string; outcome: string }) =>
    notifyIncompleteExpectedBatchesOnIssuerTurnEnd(
      this.deps,
      this.batchIncompleteReminded,
      this.now(),
      input
    )

  escalate = (input: Parameters<typeof escalatePelagoDelegation>[2]) =>
    this.withKeyLock(
      input.delegationId ? `del:${input.delegationId}` : `esc:${input.callerBot.id}`,
      () => escalatePelagoDelegation(this.deps, this.now(), input)
    )
  actOnDelegation = (input: Parameters<typeof actOnPelagoDelegation>[2]) =>
    this.withKeyLock(`del:${input.delegationId}`, () =>
      actOnPelagoDelegation(this.deps, this.now(), { ...input, lock: this.lockDelegation })
    ).finally(() => moveChangeChecks(this.deps, this.now()))
  acceptBatch = (input: Parameters<typeof acceptPelagoDelegationBatch>[3]) =>
    acceptPelagoDelegationBatch(
      this.deps,
      this.now,
      (delegationId, fn) => this.withKeyLock(`del:${delegationId}`, fn),
      input
    )
  sweepStalledDelegations = (now = this.now()) =>
    this.withKeyLock('sweep:stalled', () =>
      sweepStalledPelagoDelegations(
        this.deps,
        now,
        (delegationId, fn) => this.withKeyLock(`del:${delegationId}`, fn),
        this.batchIncompleteReminded
      )
    )
  onSubordinateUnavailable = (botId: string, reason: string) =>
    this.withKeyLock(`unavail:${botId}`, () =>
      handleUnavailableSubordinate(this.deps, this.now(), botId, reason)
    )
  flushPendingBatchInterimReviews = (options?: { botId?: string }) =>
    flushPendingBatchInterimReviews(this.deps, this.now(), options)
  sweepExpiredSharedFiles = async (now = this.now()) => {
    const delegations = await sweepExpiredDelegationSharedFiles(this.deps, now)
    const peer = (await this.deps.sweepExpiredPeerHandoffSharedFiles?.(now).catch(() => 0)) ?? 0
    return delegations + peer
  }
}
