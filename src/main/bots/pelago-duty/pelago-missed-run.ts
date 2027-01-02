// A scheduled run that never took place although nobody decided so, as an event.
import type { Automation } from '../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import type { AutomationRunFailureCode } from '../../../shared/automations/history/automation-run-failure-copy'
import type { ZtcEventEmitInput } from '../ztc-events/ztc-event-engine'

/** Something is broken, and the next run will be skipped for the same reason. Skips that somebody chose (a pause, a
 *  limit, a stop, an earlier run still at work) are not here. */
const CANNOT_START: ReadonlySet<string> = new Set<AutomationRunFailureCode>([
  'unevaluableSchedule',
  'noRunnableHost',
  'targetMissing',
  'targetReplaced',
  'workspaceHostAmbiguous',
  'legacyTwinHosts',
  'targetUnavailable',
  'projectSetupMissing',
  'projectSetupNotReady',
  'targetSetupMismatch',
  'repoUnavailable',
  'repoDetached',
  'projectPathChanged',
  'wslDistroStopped',
  'botFolderMissing'
])

export type MissedRunKind = 'off' | 'cannot_start'

/** off: the time passed while nothing was running; cannot_start: it will not run until somebody mends it. */
export function missedRunKind(run: Pick<AutomationRun, 'status' | 'errorCode'>): MissedRunKind | null {
  if (run.status === 'skipped_missed') {
    return 'off'
  }
  return run.status === 'skipped_unavailable' && run.errorCode && CANNOT_START.has(run.errorCode)
    ? 'cannot_start'
    : null
}

export function missedRunEvent(
  automation: Pick<Automation, 'name' | 'prompt' | 'bot'> | undefined,
  run: Pick<AutomationRun, 'id' | 'automationId' | 'scheduledFor' | 'earlierMissedCount'>,
  missed: MissedRunKind,
  error: string | null
): ZtcEventEmitInput {
  return {
    type: 'automation.missed',
    source: `automation:${run.automationId}`,
    subject: run.automationId,
    actorBotId: automation?.bot?.botId,
    payload: {
      automationId: run.automationId,
      automationName: automation?.name ?? run.automationId,
      runId: run.id,
      missed,
      dueAt: run.scheduledFor,
      ...(run.earlierMissedCount ? { earlierMissed: run.earlierMissedCount } : {}),
      ...(automation?.prompt ? { task: automation.prompt.slice(0, 400) } : {})
    },
    result: { ok: false, ...(error ? { error } : {}) }
  }
}
