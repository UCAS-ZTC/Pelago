// Writes a workflow's two rows into the chat it was made in, whatever program that employee runs on: the plan
// that waits (once per revision) and how a run went (once per end of a run).
import type { AgentJournalPlainStatusItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../../../shared/agent-session/journal/agent-session-turn-notice'
import {
  WORKFLOW_DRAFT_FRAME_KIND,
  WORKFLOW_REPORT_FRAME_KIND,
  workflowDraftRowText,
  workflowReportRowText,
  type PelagoWorkflowRunReport
} from '../../../shared/ztc-bots/pelago-workflow-notice-rows'
import type { SimpleWorkflowLocale } from '../../../shared/ztc-bots/pelago-simple-workflow'
import type { PelagoWorkflowDraftNotice } from '../../../shared/ztc-bots/pelago-workflow-plan'
import {
  boundPayload,
  PROVIDER_FRAME_PAYLOAD_LIMITS
} from '../../native-chat/agent-session-journal/item-lifecycle/journal-payload-bounds'
import { appendOrcaChatCard } from '../../runtime/orca-chat-card'

function statusRow(text: string, kind: string, data: unknown): AgentJournalPlainStatusItem {
  return {
    kind: 'status',
    text,
    presentation: AGENT_SESSION_TURN_NOTICE_PRESENTATION,
    providerFrame: {
      provider: 'orca',
      kind,
      payload: boundPayload(JSON.stringify(data), PROVIDER_FRAME_PAYLOAD_LIMITS)
    }
  }
}

/** The row's own message id: the answer check finds the row by it. */
export function workflowDraftRowId(pipelineId: string, revision: number): string {
  return `workflow-draft:${pipelineId}:${revision}`
}

export function appendWorkflowDraftRow(
  sessionId: string,
  { pipelineId, revision, name }: PelagoWorkflowDraftNotice,
  locale: SimpleWorkflowLocale
): Promise<boolean> {
  const notice = { pipelineId, revision, name }
  return appendOrcaChatCard(
    sessionId,
    {
      messageId: workflowDraftRowId(pipelineId, revision),
      body: statusRow(workflowDraftRowText(notice, locale), WORKFLOW_DRAFT_FRAME_KIND, notice)
    },
    'showing a workflow plan in its chat'
  )
}

export function appendWorkflowReportRow(
  sessionId: string,
  report: PelagoWorkflowRunReport,
  /** Goes up when a failed run is taken up again, so that its next end is told too. */
  attempt: number,
  locale: SimpleWorkflowLocale
): Promise<boolean> {
  return appendOrcaChatCard(
    sessionId,
    {
      messageId: `workflow-report:${report.runId}:${attempt}`,
      body: statusRow(workflowReportRowText(report, locale), WORKFLOW_REPORT_FRAME_KIND, report)
    },
    'showing how a workflow run went in its chat'
  )
}
