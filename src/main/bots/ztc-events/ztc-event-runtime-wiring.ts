// Runtime assembly and producer hooks connecting Orca subsystems to ZtcEventEngine.
import { access } from 'node:fs/promises'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import type { BotChangeScope } from '../../../shared/bots/bot-change-scope'
import type { PelagoPipelineRun } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { extractZtcStructuredResult } from '../../../shared/ztc-events/ztc-event-matcher'
import { resolveDynamicOrgBotTarget } from '../../../shared/ztc-bots/pelago-org-tree'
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
import { isPipelinePrivilegedForEvent } from './ztc-event-bot-emit-guard'
import { wakeBotFromZtcEvent } from './ztc-event-bot-wake'
import { runEventPipelineRoute, runSandboxedEventCommand } from './ztc-event-command-runner'
import { refreshShippedRulesOnStartup } from './ztc-event-default-triage'
import { reconcileModelSubrunsOnStartup } from '../pelago-model-routing/pelago-model-subrun-wake'
import { ZtcEventEngine } from './ztc-event-engine'
import { automationRunErrorText, eventWordsLocale, failedTaskFacts, startOfReply, TransientChatFailureTracker, turnFailureOwner, turnFailureResult } from './ztc-event-failure-facts'
import { ztcEventsStoreFile, type ZtcEventsRemote } from './ztc-events-ops'
import { ZtcLocalWebhookServer } from './ztc-local-webhook'

export class ZtcEventsHost {
  private readonly stores = new Map<string, ZtcEventsRemote>()
  private readonly transientFailures = new TransientChatFailureTracker()
  private disposed = false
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
    this.engine = new ZtcEventEngine({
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
        if (active) {
          return this.engine.emit(enrichPelagoEventActor(this.deps.runtime(), build()))
        }
        if (this.engine.hasEventListeners()) {
          this.engine.emitListenersOnly(enrichPelagoEventActor(this.deps.runtime(), build()))
        }
        return undefined
      })
      .catch((error: unknown) => console.warn(`[ztc-events] ${label} emit failed`, error))
  }

  startWebhookIfEnabled(): void {
    if (this.disposed) { return }
    void refreshShippedRulesOnStartup(this.engine, () => this.hasActiveStore(), () => this.deps.runtime().bots.list())
    void this.deps.runtime().pelagoOrg.reconcileOnStartup()
    void this.deps.runtime().pelagoPipelines.start()
    void reconcileModelSubrunsOnStartup(this.deps.runtime()).catch((error: unknown) => {
      console.warn('[pelago-models] startup subrun recovery failed', error)
    })
    void this.webhook.startIfEnabled().catch((error: unknown) => {
      console.warn('[ztc-events] failed to auto-start local webhook listener', error)
    })
  }

  async dispose(): Promise<void> {
    if (this.disposed) {
      return
    }
    this.disposed = true
    this.engine.dispose()
    this.stores.clear()
    this.transientFailures.clear()
    this.deps.botCards.setActionEventListener(null)
    await this.webhook.dispose().catch(() => {})
  }

  /** Emits `automation.completed` or `automation.failed` with 3-tier structured return extraction. */
  onAutomationRunFinished(automation: Automation | undefined, run: AutomationRun): void {
    const failed = run.status !== 'completed'
    const outputText = run.outputSnapshot?.content ?? ''
    const explicit = this.engine.takeExplicitReturn([run.chatSessionId, run.id], 'automation')
    const fenced = explicit ? null : extractZtcStructuredResult(outputText)
    const durationMs = run.startedAt ? Math.max(0, Date.now() - run.startedAt) : null
    const mergedResult = {
      status: run.status,
      ok: !failed,
      durationMs,
      error: automationRunErrorText(run),
      outputPreview: startOfReply(outputText),
      ...fenced,
      ...explicit
    }
    this.emitPassiveEvent('automation', () => ({
      type: failed ? 'automation.failed' : 'automation.completed',
      source: `automation:${run.automationId}`,
      subject: run.automationId,
      actorBotId: automation?.bot?.botId,
      payload: {
        automationId: run.automationId,
        automationName: automation?.name ?? run.automationId,
        runId: run.id,
        status: run.status, chatSessionId: run.chatSessionId ?? null,
        ...(failed ? failedTaskFacts(this.deps.runtime(), automation, run) : {})
      },
      result: mergedResult
    }))
  }

  /** Emits `bot.turn.completed` or `bot.turn.failed` with 3-tier structured return extraction. */
  onBotTurnFinished(input: { botId: string; sessionId: string; turnId: string; outcome: string; assistantText?: string; userInitiated?: boolean }): void {
    // Only true failures emit `bot.turn.failed` (never owner `/stop` cancellation or superseded turns).
    const failed = input.outcome === 'failure'
    const explicit = this.engine.takeExplicitReturn(input.sessionId, 'turn')
    const fenced = explicit ? null : extractZtcStructuredResult(input.assistantText)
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
    const fenced = extractZtcStructuredResult(input.body)
    this.emitPassiveEvent('worker', () => ({
      type: input.status === 'failed' ? 'worker.failed' : 'worker.done',
      source: `worker:${input.fromHandle}`,
      subject: input.dispatchId ?? input.fromHandle,
      actorBotId,
      payload: {
        dispatchId: input.dispatchId ?? null,
        fromHandle: input.fromHandle,
        subject: input.subject ?? null,
        ...(input.reason ? { reason: input.reason } : {})
      },
      result: {
        status: input.status,
        ok: input.status === 'completed',
        ...(input.reason ? { reason: input.reason } : {}),
        summary: (input.body ?? '').slice(0, 500),
        ...fenced
      }
    }))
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
    if (this.disposed || run.dryRunSinks) { return }
    if (run.status !== 'completed' && run.status !== 'failed' && run.status !== 'canceled') { return }
    const cursorObj = run.cursor as unknown as Record<string, unknown>
    const ruleId = typeof cursorObj?.sourceEventRuleId === 'string' && cursorObj.sourceEventRuleId.trim()
      ? cursorObj.sourceEventRuleId.trim() : null
    if (!ruleId || !(await this.hasActiveStore())) { return }
    const dispatchId = typeof cursorObj?.sourceEventDispatchId === 'string' && cursorObj.sourceEventDispatchId.trim()
      ? cursorObj.sourceEventDispatchId.trim() : null
    const outcomeStatus: 'ok' | 'failed' | 'canceled' =
      run.status === 'completed' ? 'ok' : run.status === 'canceled' ? 'canceled' : 'failed'
    await this.engine
      .recordAsyncRuleOutcome({
        ruleId, dispatchId, ok: outcomeStatus === 'ok', status: outcomeStatus,
        error: run.errorMessage ?? null, finishedAt: run.settledAt ?? Date.now()
      })
      .catch((error: unknown) => {
        console.warn('[ztc-events] failed to record async pipeline circuit-breaker outcome', error)
      })
  }
}

export const createRuntimeZtcEvents = (runtime: OrcaRuntimeService, db: Pick<BotsDbWorkerClient, 'events'>, botCards: ZtcCardsHost, notify: () => void): ZtcEventsHost =>
  new ZtcEventsHost({ db, botCards, runtime: () => runtime, notify })
