// Whether something the owner started by hand is at work: a stop of everything automatic leaves it alone, and says so.
import { isFinalAutomationRunStatus } from '../../../shared/automations/history/automation-run'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { ACTIVE_WORKFLOW_STATES, listOpenMatters, workOfRun } from './automation-automatic-work'

/** Tasks handed out from a run started longer ago are not looked for. */
const LOOKED_BACK_MS = 7 * 24 * 60 * 60 * 1_000

export async function hasOwnRunsAtWork(runtime: OrcaRuntimeService, now = Date.now()): Promise<boolean> {
  const own = (runtime.listAutomationRuns?.() ?? []).filter((run) => run.trigger === 'manual')
  if (own.some((run) => !isFinalAutomationRunStatus(run.status))) {
    return true
  }
  const workflows = await Promise.all(
    ACTIVE_WORKFLOW_STATES.map(async (status) => (await runtime.pelagoPipelines?.listRuns?.({ status, limit: 200 })) ?? [])
  )
  if (workflows.flat().some((run) => run.triggerKind === 'owner')) {
    return true
  }
  const recent = own.filter((run) => run.chatSessionId && now - run.createdAt < LOOKED_BACK_MS)
  const matters = recent.length > 0 ? await listOpenMatters(runtime) : []
  const started = recent.filter((run) => matters.some(({ from }) => from.includes(run.chatSessionId!)))
  const work = await Promise.all(started.map((run) => workOfRun(runtime, run, matters)))
  return work.some((found) => (found?.tasks.length ?? 0) > 0)
}
