// What the Automations page asks the workflow and event pages to show when it opens them.
import { createPendingRequest } from '@/lib/pending-request'
import { useAppStore } from '@/store/index'

/** `null` asks for a new one: a workflow in the reader's own words, a rule in its form. */
export type ShowOneRequest = { id: string | null }

export const showWorkflowRequest = createPendingRequest<ShowOneRequest>()
export const showEventRuleRequest = createPendingRequest<ShowOneRequest>()
export const showEventTraceRequest = createPendingRequest<{ correlationId: string }>()
export const showAutomationsRunsRequest = createPendingRequest<Record<string, never>>()

export function openAutomationsRunsPage(): void {
  showAutomationsRunsRequest.request({})
  useAppStore.getState().openAutomationsPage()
}

export function openWorkflow(id: string | null): void {
  showWorkflowRequest.request({ id })
  useAppStore.getState().openZtcDashboardPage('pipelines')
}

export function openEventRule(id: string | null): void {
  showEventRuleRequest.request({ id })
  useAppStore.getState().openZtcDashboardPage('events')
}

export function openEventTrace(correlationId: string): void {
  showEventTraceRequest.request({ correlationId })
  useAppStore.getState().openZtcDashboardPage('events')
}
