// Ways from a workflow's card to its runs and to its place on the workflow page.
import { requestFocusPipelineRun } from '@/components/pelago-pipelines/pelago-pipeline-run-focus'
import { useAppStore } from '@/store/index'

export function openWorkflowRun(runId: string): void {
  requestFocusPipelineRun(runId)
  useAppStore.getState().openZtcDashboardPage('pipelines')
}
