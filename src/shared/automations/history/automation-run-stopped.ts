import type { AutomationRun } from './automation-run'

const STOPPED_BY_SOMEBODY = new Set(['stopped', 'runCancelled'])

/** A run somebody stopped is stored like one that failed, with this as its reason. Nothing went wrong, so
 *  it is neither shown nor counted as a failure. */
export function wasRunStopped(run: { status: AutomationRun['status']; errorCode?: string }): boolean {
  return run.status === 'dispatch_failed' && STOPPED_BY_SOMEBODY.has(run.errorCode ?? '')
}
