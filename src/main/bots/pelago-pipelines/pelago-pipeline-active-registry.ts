// Plain-Node registry of live in-process Pelago SOP Pipeline executions (powers W0-02 awake/update guards & W0-04 snapshots).
import { acquireInProcessAwakeLease } from '../../power/in-process-awake-leases'

export type ActivePelagoPipelineRunInfo = {
  runId: string
  pipelineId: string
  pipelineName: string | null
  worktreeId: string | null
  startedAt: number
}

const activeRuns = new Map<string, ActivePelagoPipelineRunInfo>()

/** Registers a live pipeline run and acquires its in-process awake lease; returns an idempotent release function. */
export function registerActivePelagoPipelineRun(info: ActivePelagoPipelineRunInfo): () => void {
  activeRuns.set(info.runId, info)
  const releaseAwakeLease = acquireInProcessAwakeLease(`pelago-pipeline:${info.runId}`, 'pelago-pipeline')
  let released = false
  return () => {
    if (released) {
      return
    }
    released = true
    if (activeRuns.get(info.runId) === info) {
      activeRuns.delete(info.runId)
    }
    releaseAwakeLease()
  }
}

export function hasActivePelagoPipelineRuns(): boolean {
  return activeRuns.size > 0
}

export function listActivePelagoPipelineRuns(): ActivePelagoPipelineRunInfo[] {
  return [...activeRuns.values()]
}

export function _resetActivePelagoPipelineRunsForTests(): void {
  activeRuns.clear()
}
