// Runtime assembly and producer hooks connecting Orca subsystems to ZtcEventEngine.
import { access } from 'node:fs/promises'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import type { BotChangeScope } from '../../../shared/bots/bot-change-scope'
import type { PelagoPipelineRun } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { resolveDynamicOrgBotTarget } from '../../../shared/ztc-bots/pelago-org-tree'
import { extractZtcStructuredResult } from '../../../shared/ztc-events/ztc-event-matcher'
import {
  enrichPelagoEventActor,
  notifyPelagoWorkerFailure,
  resolveWorkerCreatorActorBotId
} from '../pelago-org/pelago-event-hooks'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { BotsDbWorkerClient } from '../db-worker/bots-db-worker-client'
import type { ZtcCardsHost } from '../ztc-cards/ztc-cards-host'
import { resolvePipelineSessionTurnError } from '../pelago-pipelines/pelago-pipeline-session-waiters'
import { createRuntimeDutyRouter } from '../pelago-duty/pelago-duty-host'
import { missedRunEvent, type MissedRunKind } from '../pelago-duty/pelago-missed-run'
import type { PelagoDutyRouter } from '../pelago-duty/pelago-duty-router'
import { isPipelinePrivilegedForEvent } from './ztc-event-bot-emit-guard'
import { wakeBotFromZtcEvent } from './ztc-event-bot-wake'
import { runEventPipelineRoute, runSandboxedEventCommand } from './ztc-event-command-runner'
import type { WorkTurnFacts } from '../pelago-duty/pelago-work-turn'
import { ZtcEventEngine } from './ztc-event-engine'
import {
  automationRunErrorText,
  buildAutomationFinishedEvent,
  eventWordsLocale,
  startOfReply,
  TransientChatFailureTracker,
  turnFailureOwner,
  turnFailureResult
} from './ztc-event-failure-facts'
import type {
  ZtcEventDispatchesKeysetFilter,
  ZtcEventDispatchWithContext,
  ZtcWakeBotSessionDispatch
} from './ztc-events-dispatch-keyset'
import {
  buildWorkerFinishedEventInput,
  checkZtcEventsStoreExistsStrict,
  deferEmergencyStopZtcRuleEvent,
  startZtcEventsBackgroundServices
} from './ztc-event-deferred-replay'
import { isRuntimeEmergencyStopped } from '../../automations/emergency-stop/automation-emergency-stop-gate'
import { ztcEventsStoreFile, type ZtcEventsRemote } from './ztc-events-ops'
import { pipelineOutcomeForRule } from './ztc-event-pipeline-outcome'
import { ZtcLocalWebhookServer } from './ztc-local-webhook'

export class ZtcEventsHost {
  private readonly stores = new Map<string, ZtcEventsRemote>()
  private readonly transientFailures = new TransientChatFailureTracker()
  private disposed = false
  private readonly duty: PelagoDutyRouter
  readonly engine: ZtcEventEngine
  readonly webhook: ZtcLocalWebhookServer

  constructor(
    private readonly deps: {
      db: Pick<BotsDbWorkerClient, 'events'>
      botCards: ZtcCardsHost
      runtime: () => OrcaRuntimeService
      notify: () => void
    }
  ) {
    this.duty = createRuntimeDutyRouter(deps.runtime, () => this.store(), () => this.hasActiveStore(), deps.notify)
    this.engine = new ZtcEventEngine({
      duty: this.duty,
      store: () => this.store(),
      botCards: deps.botCards,
      resolveBotId: (selector, actorBotId) => {
        const runtime = deps.runtime()
        const bots = runtime.bots.list()
        const departments = runtime.pelagoOrg.listDepartmentsCached()
        return resolveDynamicOrgBotTarget(bots, selector, actorBotId, departments)?.id ?? selector
      },
      locale: () => eventWordsLocale(deps.runtime()),
      wakeBot: (input) => wakeBotFromZtcEvent(deps.runtime(), input),
      runAutomation: async (automationId) => {
        const run = await deps.runtime().runAutomationNow(automationId)
        return `Triggered automation ${automationId} (run ${run.id})`
      },
      runCommand: (input) => runSandboxedEventCommand(deps.runtime(), input),
      notifyIm: async (input) => deps.runtime().imBridge.notifyOwnerIm(input),
      runPipeline: (input) => runEventPipelineRoute(deps.runtime(), input),
      isPipelinePrivileged: (id) =>
        isPipelinePrivilegedForEvent(() => deps.runtime().pelagoPipelines.listDefinitions(false), id),
      isEmergencyStopped: () => isRuntimeEmergencyStopped(deps.runtime()),
      deferEmergencyStopRuleEvent: ({ rule, envelope }) =>
        deferEmergencyStopZtcRuleEvent(deps.runtime(), rule, envelope),
      notifyChanged: deps.notify
    })

    this.webhook = new ZtcLocalWebhookServer({
      userDataPath: () => getProfileUserDataPath(),
      onEvent: ({ type, subject, payload, result }) => this.engine.emit({ type, source: 'local.webhook', subject, payload, result })
    })

    deps.botCards.setActionEventListener(({ card, action, context }) =>
      this.engine.emit({
        type: action.eventType ?? 'card.action',
        source: `card:${card.cardId}`,
        subject: `${card.ownerBotId}:${card.cardId}:${action.id}`,
        actorBotId: card.ownerBotId === 'shared' ? undefined : card.ownerBotId,
        payload: {
          cardId: card.cardId,
          ownerBotId: card.ownerBotId,
          actionId: action.id,
          actionLabel: action.label,
          ...action.payload,
          ...context
        },
        result: {
          actionId: action.id,
          ...action.payload,
          ...context
        }
      })
    )
  }

  store(): ZtcEventsRemote {
    const path = ztcEventsStoreFile(getProfileUserDataPath())
    let store = this.stores.get(path)
    if (!store) {
      store = this.deps.db.events(path)
      this.stores.set(path, store)
    }
    return store
  }

  private hasActiveStoreStrict(): Promise<boolean> {
    const path = ztcEventsStoreFile(getProfileUserDataPath())
    return checkZtcEventsStoreExistsStrict(this.disposed, this.stores.has(path), path)
  }

  async listDispatchesKeyset(filter?: ZtcEventDispatchesKeysetFilter): Promise<ZtcEventDispatchWithContext[]> {
    return (await this.hasActiveStoreStrict()) ? this.store().listDispatchesKeyset(filter) : []
  }

  async listFinishedDispatches(filter: Parameters<ZtcEventsRemote['listFinishedDispatches']>[0]): Promise<ZtcEventDispatchWithContext[]> {
    return (await this.hasActiveStoreStrict()) ? this.store().listFinishedDispatches(filter) : []
  }

  async listWakeBotNewChatDispatches(botId: string, limit?: number): Promise<ZtcWakeBotSessionDispatch[]> {
    return (await this.hasActiveStoreStrict()) ? this.store().listWakeBotNewChatDispatches(botId, limit) : []
  }

  /**
   * Checks whether `ztc-events.sqlite` already exists (or was already opened) before passive
   * background hooks spawn the DB worker. Keeps idle runtimes and unit tests zero-overhead.
   */
  private async hasActiveStore(): Promise<boolean> {
    if (this.disposed) {
      return false
    }
    try {
      const path = ztcEventsStoreFile(getProfileUserDataPath())
      if (this.stores.has(path)) {
        return true
      }
      await access(path)
      return true
    } catch (error: unknown) {
      const code = (error as NodeJS.ErrnoException | null)?.code
      if (code !== 'ENOENT') {
        console.warn('[ztc-events] hasActiveStore access check failed:', error)
      }
      return false
    }
  }

  emitPassiveEvent(label: string, build: () => Parameters<ZtcEventEngine['emit']>[0]): void {
    void this.hasActiveStore()
      .then((active) => {
        if (this.disposed) {
          return undefined
        }
        const event = enrichPelagoEventActor(this.deps.runtime(), build())
        if (active || this.duty.finds(event)) {
          return this.engine.emit(event)
        }
        this.engine.emitListenersOnly(event)
        return undefined
      })
      .catch((error: unknown) => console.warn(`[ztc-events] ${label} emit failed`, error))
  }

  startWebhookIfEnabled(): void {
    startZtcEventsBackgroundServices({
      runtime: this.deps.runtime(), duty: this.duty,
      engine: this.engine,
      hasActiveStore: () => this.hasActiveStore(),
      webhook: this.webhook,
      isDisposed: () => this.disposed
    })
  }

  async dispose(): Promise<void> {
    if (this.disposed) {
      return
    }
    this.disposed = true
    this.duty.dispose()
    this.engine.dispose()
    this.stores.clear()
    this.transientFailures.clear()
    this.deps.botCards.setActionEventListener(null)
    await this.webhook.dispose().catch(() => {})
  }

  /** Emits `automation.completed` or `automation.failed` with 3-tier structured return extraction. */
  onAutomationRunFinished(automation: Automation | undefined, run: AutomationRun): void {
    const outputText = run.outputSnapshot?.content ?? ''
    const explicit = this.engine.takeExplicitReturn([run.chatSessionId, run.id], 'automation')
    const fenced = explicit ? null : extractZtcStructuredResult(outputText)
    this.emitPassiveEvent('automation', () =>
      buildAutomationFinishedEvent({
        runtime: this.deps.runtime(),
        automation,
        run,
        explicit,
        fenced
      })
    )
  }

  /** A scheduled run that did not take place although nobody decided so. */
  onAutomationRunMissed(automation: Automation | undefined, run: AutomationRun, missed: MissedRunKind): void {
    this.emitPassiveEvent('missed run', () => missedRunEvent(automation, run, missed, automationRunErrorText(run)))
  }

  /** Emits `bot.turn.completed` or `bot.turn.failed` with 3-tier structured return extraction: `assistantText` is what
   *  was said last and stands for the result, `turnText` all that was said, where a result block may stand earlier. */
  onBotTurnFinished(input: { botId: string; sessionId: string; turnId: string; outcome: string; assistantText?: string; turnText?: string; userInitiated?: boolean } & WorkTurnFacts): void {
    // Only true failures emit `bot.turn.failed` (never owner `/stop` cancellation or superseded turns).
    const failed = input.outcome === 'failure'
    const explicit = this.engine.takeExplicitReturn(input.sessionId, 'turn')
    const fenced = explicit ? null : (extractZtcStructuredResult(input.assistantText) ?? extractZtcStructuredResult(input.turnText))
    const mergedResult = {
      outcome: input.outcome, ok: !failed, ...turnFailureResult(failed, input),
      outputPreview: startOfReply(input.assistantText ?? ''),
      ...fenced,
      ...explicit
    }
    const runtime = this.deps.runtime()
    const fullAssistantText = (input.assistantText ?? '').slice(0, 32_000)
    const turnOk = !failed && (input.outcome === '' || input.outcome === 'success')
    runtime.pelagoPipelines?.engine?.onSessionTurnSettled?.({
      sessionId: input.sessionId,
      turnId: input.turnId,
      ok: turnOk,
      text: fullAssistantText,
      structuredResult: explicit ?? fenced,
      error: resolvePipelineSessionTurnError(turnOk, fullAssistantText, input.outcome)
    })
    void runtime.pelagoOrg
      .findActiveDelegationForSession(input.sessionId)
      .catch(() => null)
      .then((activeDel) => {
        void runtime.pelagoOrg.onBotTurnFinished({
          ...input,
          structuredResult: explicit ?? fenced
        })
        this.emitPassiveEvent('bot turn', () => ({
          type: failed ? 'bot.turn.failed' : 'bot.turn.completed',
          source: `bot:${input.botId}`,
          subject: input.sessionId,
          actorBotId: input.botId,
          payload: {
            botId: input.botId,
            sessionId: input.sessionId,
            turnId: input.turnId,
            ...(input.workTurn ? { workTurn: true, openedBy: input.openedBy } : {}),
            ...turnFailureOwner(runtime, { sessionId: input.sessionId, failed, delegated: Boolean(activeDel), homeChatId: runtime.bots.list().find((bot) => bot.id === input.botId)?.chatSessionId, botId: input.botId, error: mergedResult.error, userInitiated: input.userInitiated, transientTracker: this.transientFailures })
          },
          result: mergedResult
        }))
      })
  }

  /** Emits `worker.done` or `worker.failed` when an orchestration worker reports completion. */
  onWorkerFinished(input: {
    dispatchId?: string | null
    status: 'completed' | 'failed'
    reason?: string
    fromHandle: string
    subject?: string | null
    body?: string | null
  }): void {
    notifyPelagoWorkerFailure(this.deps.runtime(), input)
    const actorBotId = resolveWorkerCreatorActorBotId(this.deps.runtime(), input.dispatchId)
    this.emitPassiveEvent('worker', () => buildWorkerFinishedEventInput(input, actorBotId))
  }

  /** Emits `bot.item.changed` when one or more Bot Items are created or updated. */
  onBotItemsChanged(items: readonly { uid: string; ownerBotId: string }[]): void {
    if (items.length === 0) {
      return
    }
    const first = items[0]!
    this.emitPassiveEvent('bot item', () => ({
      type: 'bot.item.changed',
      source: `bot:${first.ownerBotId}`,
      subject: first.uid,
      actorBotId: first.ownerBotId,
      payload: { count: items.length, itemUids: items.map((i) => i.uid) },
      result: { count: items.length, firstItemUid: first.uid, ownerBotId: first.ownerBotId }
    }))
  }
  onBotChangeScope(scope: BotChangeScope): void {
    if (!scope.kinds?.includes('items') || !scope.itemUids) {
      return
    }
    this.onBotItemsChanged(
      Object.entries(scope.itemUids).flatMap(([ownerBotId, uids]) => uids.map((uid) => ({ uid, ownerBotId })))
    )
  }

  /** Feeds async pipeline terminal outcomes (`completed` / `failed` / `canceled`) back into the originating event rule's circuit breaker & trace. */
  async onPipelineRunSettled(run: PelagoPipelineRun): Promise<void> {
    const outcome = this.disposed || run.dryRunSinks ? null : pipelineOutcomeForRule(run)
    if (!outcome || !(await this.hasActiveStore())) { return }
    await this.engine.recordAsyncRuleOutcome(outcome).catch((error: unknown) => {
      console.warn('[ztc-events] failed to record async pipeline circuit-breaker outcome', error)
    })
  }
}

export const createRuntimeZtcEvents = (runtime: OrcaRuntimeService, db: Pick<BotsDbWorkerClient, 'events'>, botCards: ZtcCardsHost, notify: () => void): ZtcEventsHost =>
  new ZtcEventsHost({ db, botCards, runtime: () => runtime, notify })
