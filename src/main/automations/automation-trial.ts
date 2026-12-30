// Pre-launch trial lifecycle helpers: effective trial config, real-event lookup, finish transition,
// and owner / journal-verified in-chat acceptance.
import type {
  Automation,
  AutomationTrialPendingChanges,
  AutomationTrialState,
  AutomationUpdateInput
} from '../../shared/automations/automation-definition'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import {
  hasAutomationSchedule,
  type AutomationRunEvent
} from '../../shared/automation-event-triggers'
import type { AutomationOwnerPrecondition } from '../../shared/automations/ownership/automation-owner-precondition'
import type { Bot } from '../../shared/bot-types'
import { isRunningAgentJournalTurn } from '../../shared/agent-session/lifecycle/records/agent-session-turn-record'
import { structuredAgentTurnAnchors } from '../../shared/native-chat/transcript/turns/native-chat-turn-membership'
import type { Store } from '../persistence/loading-store/store'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { requireStructuredHost } from '../bots/bot-structured-host'
import { botTurnFor, sameSession } from '../bots/bot-turn-for'
import { isRootTurnRecord, isRootUserMessage } from '../bots/bot-turn-messages'
import { personSendsOf, typedInOrcaByOwner } from '../bots/bot-typed-in-orca'
import { isPlainAnswer } from '../bots/pelago-pipelines/pelago-workflow-owner-answer'

export const NO_REAL_EVENT_FOR_TRIAL_ERROR =
  'No recent real event is available to try this task. Pelago will not make up an example.'

const PENDING_CHANGE_KEYS: readonly (keyof AutomationTrialPendingChanges)[] = [
  'name',
  'prompt',
  'precheck',
  'agentId',
  'extraAgentArgs',
  'bot',
  'on',
  'workspaceMode',
  'workspaceId',
  'baseBranch',
  'setupDecision',
  'setupTrustHash',
  'reuseSession',
  'timezone',
  'timezoneExplicit',
  'rrule',
  'dtstart',
  'missedRunGraceMinutes',
  'maxRunCostUsd',
  'maxDailyCostUsd',
  'maxRunDurationMinutes',
  'preventOverlap'
]

/** Returns the effective automation config executed by `run` (applies staged edits for edit trials). */
export function effectiveAutomationForRun(
  automation: Automation,
  run: Pick<AutomationRun, 'trial' | 'trialKind'>
): Automation {
  if (
    run.trial === true &&
    run.trialKind === 'edit' &&
    automation.trial?.kind === 'edit' &&
    automation.trial.pendingChanges
  ) {
    return {
      ...automation,
      ...automation.trial.pendingChanges
    }
  }
  return automation
}

/** True when the automation runs solely on events (no recurring schedule and not a one-time wait). */
export function isEventOnlyAutomation(
  automation: Pick<Automation, 'dtstart' | 'rrule' | 'on' | 'once'>
): boolean {
  return !automation.once && !hasAutomationSchedule(automation) && Boolean(automation.on?.length)
}

function isRealEvent(event: AutomationRunEvent | undefined): event is AutomationRunEvent {
  return Boolean(event && event.webhook?.sample !== true)
}

/**
 * Finds the most recent real (non-sample) event matching `automation`'s triggers:
 * first from its own run history, then from the same employee's other runs matching `(source, event)`.
 * Returns null when none exists; callers must never fabricate an example event.
 */
export function findLatestRealEventForAutomation(
  store: Pick<Store, 'listAutomations' | 'listAutomationRuns'>,
  automation: Pick<Automation, 'bot' | 'on'> & { id?: string }
): AutomationRunEvent | null {
  const triggers = automation.on ?? []
  if (triggers.length === 0) {
    return null
  }
  let latest: AutomationRunEvent | null = null
  const consider = (event: AutomationRunEvent | undefined): void => {
    if (!isRealEvent(event)) {
      return
    }
    if (!latest || event.occurredAt > latest.occurredAt) {
      latest = event
    }
  }

  const allRuns = store.listAutomationRuns()
  if (automation.id) {
    for (const run of allRuns) {
      if (run.automationId === automation.id) {
        consider(run.event)
      }
    }
    if (latest) {
      return latest
    }
  }

  const botId = automation.bot?.botId
  if (!botId) {
    return null
  }
  const triggerPairs = new Set(triggers.map((t) => `${t.source}:${t.event}`))
  const sameBotIds = new Set(
    store
      .listAutomations()
      .filter((entry) => entry.bot?.botId === botId)
      .map((entry) => entry.id)
  )
  for (const run of allRuns) {
    if (!sameBotIds.has(run.automationId) || !isRealEvent(run.event)) {
      continue
    }
    if (triggerPairs.has(`${run.event.source}:${run.event.event}`)) {
      consider(run.event)
    }
  }
  return latest
}

/** Extracts trialable staged-edit fields from an update payload. */
export function extractTrialPendingChanges(
  updates: Partial<AutomationUpdateInput>
): AutomationTrialPendingChanges {
  const staged: Record<string, unknown> = {}
  for (const key of PENDING_CHANGE_KEYS) {
    if (Object.hasOwn(updates, key) && updates[key] !== undefined) {
      staged[key] = updates[key]
    }
  }
  return staged as AutomationTrialPendingChanges
}

/** Marks an automation's active trial as finished/ready for owner review when its trial run settles. */
export function markAutomationTrialRunFinished(
  store: Pick<Store, 'listAutomations' | 'updateAutomation'>,
  run: Pick<AutomationRun, 'id' | 'automationId' | 'trial'>
): Automation | null {
  if (run.trial !== true) {
    return null
  }
  const automation = store.listAutomations().find((entry) => entry.id === run.automationId)
  if (!automation?.trial) {
    return null
  }
  if (automation.trial.lastTrialRunId && automation.trial.lastTrialRunId !== run.id) {
    return null
  }
  const now = Date.now()
  const nextTrial: AutomationTrialState = {
    ...automation.trial,
    status: 'ready',
    lastTrialRunId: run.id,
    resultShownAt: now,
    updatedAt: now
  }
  try {
    return store.updateAutomation(automation.id, { trial: nextTrial })
  } catch {
    return null
  }
}

export type AutomationTrialAcceptor =
  | { kind: 'owner' }
  | { kind: 'employee'; bot: Pick<Bot, 'id' | 'name'>; sessionId: string }

/** Reads the running turn's owner-typed message in `sessionId` if it arrived after `afterMs`. */
async function readOwnerTrialConfirmationMessage(
  runtime: OrcaRuntimeService,
  sessionId: string,
  afterMs: number
): Promise<string | null> {
  try {
    if ((await botTurnFor(runtime, sessionId, { verifiedSessionId: sessionId })) !== 'owner') {
      return null
    }
    const host = await requireStructuredHost(runtime)
    const reads = await host.journalReads(sessionId)
    const { snapshot } = await reads.operationWindow({ latestTurns: 1, turnShape: true })
    const turn = snapshot.items.findLast(isRootTurnRecord)
    if (!turn || !isRunningAgentJournalTurn(turn.body)) {
      return null
    }
    const openerId = structuredAgentTurnAnchors(snapshot.items, snapshot.submissions).get(
      turn.itemId
    )
    const opener = snapshot.items.find((item) => item.itemId === openerId)
    if (!opener || !isRootUserMessage(opener) || opener.body.kind !== 'message') {
      return null
    }
    if (!typedInOrcaByOwner(opener, personSendsOf(snapshot.submissions))) {
      return null
    }
    if (opener.observedAt < afterMs) {
      return null
    }
    const text = opener.body.blocks
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join('\n')
      .trim()
    return text || null
  } catch {
    return null
  }
}

/**
 * Accepts a finished trial: enables a newly trialed task, or applies staged edits onto a live task.
 * When called by an employee, requires the trial to belong to that employee and the owner to have
 * written a plain "yes" / "可以" in that chat after the trial finished.
 */
export async function acceptAutomationTrial(
  runtime: OrcaRuntimeService,
  input: {
    id: string
    by: AutomationTrialAcceptor
    expectedOwner?: AutomationOwnerPrecondition
    readOwnerReply?: (sessionId: string, afterMs: number) => Promise<string | null>
  }
): Promise<Automation> {
  const current = runtime.showAutomation(input.id, input.expectedOwner)
  const trial = current.trial
  if (!trial) {
    throw new Error('This automation does not have a pending trial to activate.')
  }
  if (input.by.kind === 'employee') {
    const { bot, sessionId } = input.by
    if (current.bot?.botId !== bot.id) {
      throw new Error('An employee can only activate trials for its own automations.')
    }
    if (trial.status !== 'ready') {
      throw new Error('The trial run is still running. Wait for it to finish and show the owner the result first.')
    }
    if (trial.originSessionId && !sameSession(trial.originSessionId, sessionId)) {
      // Allow Home Chat or the originating chat as long as the owner actually confirmed in this chat.
      const homeSessionId = runtime.bots
        .list()
        .find((entry) => entry.id === bot.id)?.chatSessionId
      if (!homeSessionId || !sameSession(homeSessionId, sessionId)) {
        throw new Error(
          'Only the owner can activate this trial from another chat, or press the button on the trial result.'
        )
      }
    }
    const afterMs = trial.resultShownAt ?? trial.updatedAt
    const reader = input.readOwnerReply ?? ((sid, after) => readOwnerTrialConfirmationMessage(runtime, sid, after))
    const ownerText = await reader(sessionId, afterMs)
    if (!ownerText || !isPlainAnswer({ text: ownerText }, 'confirm')) {
      throw new Error(
        'The owner has not confirmed this trial in chat yet. Show them the trial result and wait for them to say yes or click the button.'
      )
    }
  }

  if (trial.kind === 'edit') {
    const staged = trial.pendingChanges ?? {}
    return await runtime.updateAutomation(
      current.id,
      { ...staged, trial: null },
      input.expectedOwner ? { expectedOwner: input.expectedOwner } : undefined
    )
  }

  return await runtime.updateAutomation(
    current.id,
    { enabled: true, trial: null },
    input.expectedOwner ? { expectedOwner: input.expectedOwner } : undefined
  )
}

/** Discards staged trial edits (leaving the live task untouched) or clears pending trial state. */
export async function discardAutomationTrial(
  runtime: OrcaRuntimeService,
  input: {
    id: string
    expectedOwner?: AutomationOwnerPrecondition
  }
): Promise<Automation> {
  const current = runtime.showAutomation(input.id, input.expectedOwner)
  if (!current.trial) {
    return current
  }
  return await runtime.updateAutomation(
    current.id,
    { trial: null },
    input.expectedOwner ? { expectedOwner: input.expectedOwner } : undefined
  )
}
