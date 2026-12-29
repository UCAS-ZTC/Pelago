// What the Automations page asks the workflow and event pages to show when it opens them.
import { createPendingRequest } from '@/lib/pending-request'
import { useAppStore } from '@/store/index'

/** `null` opens the form for a new one. */
export type ShowOneRequest = { id: string | null }

export const showWorkflowRequest = createPendingRequest<ShowOneRequest>()
export const showEventRuleRequest = createPendingRequest<ShowOneRequest>()

export function openWorkflow(id: string | null): void {
  showWorkflowRequest.request({ id })
  useAppStore.getState().openZtcDashboardPage('pipelines')
}

export function openEventRule(id: string | null): void {
  showEventRuleRequest.request({ id })
  useAppStore.getState().openZtcDashboardPage('events')
}
