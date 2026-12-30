// Trial launch execution and refusal helper delegated by AutomationService to stay modular.
import type { Automation } from '../../shared/automations/automation-definition'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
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
import type { AutomationRunWriter } from './run-history/run-writer'
import {
  effectiveAutomationForRun,
  findLatestRealEventForAutomation,
  isEventOnlyAutomation,
  NO_REAL_EVENT_FOR_TRIAL_ERROR
} from './automation-trial'

export type AutomationServiceRunActionDeps = {
  store: Store
  runs: AutomationRunWriter
  allowRemoteHostScheduling: boolean
  currentGeneration: () => number
  assertManualOverlapAllowed: (automation: Automation, allowOverlap?: boolean) => Promise<void>
  resolveTarget: (automation: Automation) => AutomationRunTargetResult
  launchInLane: (
    automation: Automation,
    run: AutomationRun,
    target: AutomationRunTargetResult,
    generation: number
  ) => void
  onDefinitionChanged: () => void
}

export class AutomationServiceRunActions {
  constructor(private readonly deps: AutomationServiceRunActionDeps) {}

  async runNow(
    automationId: string,
    options?: { allowOverlap?: boolean }
  ): Promise<AutomationRun> {
    const generation = this.deps.currentGeneration()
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
  }

  async runTrial(
    automationId: string,
    options?: { trialKind?: 'new' | 'edit' }
  ): Promise<AutomationRun> {
    const generation = this.deps.currentGeneration()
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
    const target = this.deps.resolveTarget(automation)
    const run = await this.deps.runs.createRun(
      automation,
      Date.now(),
      'manual',
      event ?? undefined,
      undefined,
      { trial: true, trialKind }
    )
    if (listed.trial) {
      this.deps.store.updateAutomation(listed.id, {
        trial: {
          ...listed.trial,
          status: 'running',
          lastTrialRunId: run.id,
          updatedAt: Date.now()
        }
      })
      await this.deps.store.flushPendingOrThrowAsync({
        drainToStableGeneration: false,
        trackedOnly: true
      })
      this.deps.onDefinitionChanged()
    }
    this.deps.launchInLane(automation, run, target, generation)
    return run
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
