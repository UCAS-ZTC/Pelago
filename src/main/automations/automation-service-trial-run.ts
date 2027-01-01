// Trial launch execution (with superseding of prior in-flight trials) and refusal helpers.
import type {
  Automation,
  AutomationTrialState
} from '../../shared/automations/automation-definition'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import type { PelagoOrgHost } from '../bots/pelago-org/pelago-org-host'
import { onceClaimed } from '../../shared/automation-once'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import type { Store } from '../persistence/loading-store/store'
import {
  captureLegacyRunTarget,
  type AutomationRunTargetResult
} from './ownership/run-target-resolution'
import { latestAutomationEvent } from './automation-trigger-runs'
import {
  canDispatchTo,
  describeScheduledTickRefusal,
  recordRefusedAutomationRun
} from './dispatch/dispatch-refusal'
import type { AutomationRunWatchdogDeps } from './run-history/automation-run-watchdog'
import type { AutomationServiceOptions } from './automation-service-options'
import { AutomationServiceLimitsAdapter } from './automation-service-limits-adapter'
import { AutomationRunCompletionWatcher } from './observation/run-completion-watcher'
import {
  createAutomationRunWriter,
  type AutomationRunWriter
} from './run-history/run-writer'
import {
  effectiveAutomationForRun,
  findLatestRealEventForAutomation,
  isEventOnlyAutomation,
  NO_REAL_EVENT_FOR_TRIAL_ERROR
} from './automation-trial'
import {
  markAutomationTrialRunFinished,
  settleCommittedTrialRun,
  supersedeActiveTrialRuns
} from './automation-trial-lifecycle'
import type { AutomationDispatchResult } from '../../shared/automations/history/automation-run'

export type AutomationServiceRunActionDeps = {
  store: Store
  runs: AutomationRunWriter
  allowRemoteHostScheduling: boolean
  currentGeneration: () => number
  inLane: <T>(automationId: string, op: () => Promise<T>) => Promise<T>
  assertManualOverlapAllowed: (automation: Automation, allowOverlap?: boolean) => Promise<void>
  resolveTarget: (automation: Automation) => AutomationRunTargetResult
  launchInLane: (
    automation: Automation,
    run: AutomationRun,
    target: AutomationRunTargetResult,
    generation: number
  ) => void
  cancelSession?: AutomationRunWatchdogDeps['cancelSession']
  forgetTerminal?: (runId: string) => void
  pelagoOrg?: Pick<PelagoOrgHost, 'listDelegations'>
  onDefinitionChanged: () => void
}

export class AutomationServiceRunActions {
  // Serializes manual runNow admission (overlap check + createRun + markRunLaunching)
  // without blocking behind a slow launch currently occupying the dispatch lane.
  private readonly runNowAdmissionLanes = new Map<string, Promise<void>>()

  constructor(private readonly deps: AutomationServiceRunActionDeps) {}

  runNow(
    automationId: string,
    options?: { allowOverlap?: boolean }
  ): Promise<AutomationRun> {
    const generation = this.deps.currentGeneration()
    return runKeyedSerializedOperation(this.runNowAdmissionLanes, automationId, async () => {
      const listed = this.deps.store.listAutomations().find((entry) => entry.id === automationId)
      if (!listed) {
        throw new Error('Automation not found.')
      }
      const automation = captureLegacyRunTarget(
        this.deps.store,
        listed,
        this.deps.allowRemoteHostScheduling
      )
      await this.deps.assertManualOverlapAllowed(automation, options?.allowOverlap)
      const target = this.deps.resolveTarget(automation)
      const event = latestAutomationEvent(this.deps.store, automation)
      const run = await this.deps.runs.createRun(automation, Date.now(), 'manual', event)
      // The saved pending row is the acknowledgement; the lane owns execution behind earlier launches.
      this.deps.launchInLane(automation, run, target, generation)
      return run
    })
  }

  /** One overdue one-time reminder, unless something else already started it. */
  runOnceNow(automationId: string): Promise<AutomationRun | null> {
    const generation = this.deps.currentGeneration()
    return this.deps.inLane(automationId, async () => {
      const listed = this.deps.store.listAutomations().find((entry) => entry.id === automationId)
      if (!listed?.enabled || onceClaimed(this.deps.store.listAutomationRuns(automationId))) {
        return null
      }
      const automation = captureLegacyRunTarget(
        this.deps.store,
        listed,
        this.deps.allowRemoteHostScheduling
      )
      const run = await this.deps.runs.createRun(automation, Date.now(), 'scheduled')
      this.deps.launchInLane(automation, run, this.deps.resolveTarget(automation), generation)
      return run
    })
  }

  cancelActiveTrials(automationId: string): Promise<number> {
    return supersedeActiveTrialRuns({
      store: this.deps.store,
      runs: this.deps.runs,
      automationId,
      cancelSession: this.deps.cancelSession,
      forgetTerminal: this.deps.forgetTerminal,
      pelagoOrg: this.deps.pelagoOrg
    })
  }

  runTrial(
    automationId: string,
    options?: { trialKind?: 'new' | 'edit' }
  ): Promise<AutomationRun> {
    const generation = this.deps.currentGeneration()
    return this.deps.inLane(automationId, async () => {
      const listed = this.deps.store.listAutomations().find((entry) => entry.id === automationId)
      if (!listed) {
        throw new Error('Automation not found.')
      }
      const trialKind = options?.trialKind ?? listed.trial?.kind ?? (listed.enabled ? 'edit' : 'new')
      const effective = effectiveAutomationForRun(listed, { trial: true, trialKind })
      const automation = captureLegacyRunTarget(
        this.deps.store,
        effective,
        this.deps.allowRemoteHostScheduling
      )
      const event = isEventOnlyAutomation(automation)
        ? findLatestRealEventForAutomation(this.deps.store, automation)
        : latestAutomationEvent(this.deps.store, automation)
      if (isEventOnlyAutomation(automation) && !event) {
        throw new Error(NO_REAL_EVENT_FOR_TRIAL_ERROR)
      }
      // Cancel and supersede any prior in-flight trial run so stale output cannot land on newer edits.
      await this.cancelActiveTrials(listed.id)
      const target = this.deps.resolveTarget(automation)
      const run = await this.deps.runs.createRun(
        automation,
        Date.now(),
        'manual',
        event ?? undefined,
        undefined,
        { trial: true, trialKind }
      )
      const now = Date.now()
      const nextTrial: AutomationTrialState = listed.trial
        ? {
            kind: listed.trial.kind,
            status: 'running',
            lastTrialRunId: run.id,
            ...(listed.trial.originSessionId ? { originSessionId: listed.trial.originSessionId } : {}),
            ...(listed.trial.pendingChanges ? { pendingChanges: listed.trial.pendingChanges } : {}),
            createdAt: listed.trial.createdAt,
            updatedAt: now
          }
        : {
            kind: trialKind,
            status: 'running',
            lastTrialRunId: run.id,
            createdAt: now,
            updatedAt: now
          }
      this.deps.store.updateAutomation(listed.id, { trial: nextTrial })
      await this.deps.store.flushPendingOrThrowAsync({
        drainToStableGeneration: false,
        trackedOnly: true
      })
      this.deps.onDefinitionChanged()
      this.deps.launchInLane(automation, run, target, generation)
      return run
    })
  }

  recordRefusedRun(automationId: string): Promise<void> {
    return recordRefusedAutomationById({
      store: this.deps.store,
      runs: this.deps.runs,
      automationId,
      allowRemoteHostScheduling: this.deps.allowRemoteHostScheduling
    })
  }
}

export async function recordRefusedAutomationById(input: {
  store: Store
  runs: AutomationRunWriter
  automationId: string
  allowRemoteHostScheduling: boolean
}): Promise<void> {
  const automation = input.store.listAutomations().find((entry) => entry.id === input.automationId)
  if (automation) {
    await recordRefusedAutomationRun({
      store: input.store,
      runs: input.runs,
      automation,
      allowRemoteHostScheduling: input.allowRemoteHostScheduling
    })
  }
}

export function describeServiceScheduledRefusal(input: {
  store: Store
  hasRepoLauncher: boolean
  hasBotDispatcher: boolean
  target: AutomationRunTargetResult
}) {
  const canDispatch = canDispatchTo(
    { repo: input.hasRepoLauncher, bot: input.hasBotDispatcher },
    input.target
  )
  return describeScheduledTickRefusal(input.store, { target: input.target, canDispatch })
}

export function createAutomationServiceSubsystems(input: {
  store: Store
  opts: AutomationServiceOptions
  allowRemoteHostScheduling: boolean
  currentGeneration: () => number
  onRunSaved: (run: AutomationRun) => void
  onDefinitionChanged: () => void
  inLane: <T>(automationId: string, op: () => Promise<T>) => Promise<T>
  resolveTarget: (automation: Automation) => AutomationRunTargetResult
  launchInLane: (
    automation: Automation,
    run: AutomationRun,
    target: AutomationRunTargetResult,
    generation: number
  ) => void
  markDispatchResult: (result: AutomationDispatchResult) => Promise<AutomationRun>
}) {
  const { store, opts, onDefinitionChanged } = input
  const runs = createAutomationRunWriter(
    store,
    opts.onAutomationsChanged ?? null,
    input.onRunSaved,
    (run) =>
      settleCommittedTrialRun({
        store,
        run,
        markFinished: markAutomationTrialRunFinished,
        onDefinitionChanged
      })
  )
  const limits = new AutomationServiceLimitsAdapter(
    store,
    runs,
    opts.limitsGuard,
    opts.watchdog,
    Boolean(opts.terminalObserver),
    onDefinitionChanged
  )
  const completionWatcher = opts.terminalObserver
    ? new AutomationRunCompletionWatcher({
        observer: opts.terminalObserver,
        readRun: (automationId, runId) =>
          store.listAutomationRuns(automationId).find((entry) => entry.id === runId) ?? null,
        markDispatchResult: input.markDispatchResult,
        isHostQuitting: opts.isHostQuitting
      })
    : null
  const runActions = new AutomationServiceRunActions({
    store,
    runs,
    allowRemoteHostScheduling: input.allowRemoteHostScheduling,
    currentGeneration: input.currentGeneration,
    inLane: input.inLane,
    assertManualOverlapAllowed: (automation, allowOverlap) =>
      limits.assertManualOverlapAllowed(automation, allowOverlap),
    resolveTarget: input.resolveTarget,
    launchInLane: input.launchInLane,
    cancelSession: opts.watchdog?.cancelSession,
    forgetTerminal: (runId) => completionWatcher?.forget(runId),
    pelagoOrg: opts.limitsGuard?.pelagoOrg ?? opts.watchdog?.pelagoOrg,
    onDefinitionChanged
  })
  return { runs, limits, completionWatcher, runActions }
}
