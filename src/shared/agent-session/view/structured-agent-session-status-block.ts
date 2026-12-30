import {
  readClaudeModelFallbackFrame,
  claudeModelFallbackText
} from '../../native-chat/transcript/notices/claude-model-fallback'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../journal/agent-session-turn-notice'
import { readWholeAgentSessionFailureFact } from '../failures/agent-session-failure'
import type { AgentJournalStatusItem } from '../journal/agent-session-journal-types'
import type { AgentJournalTurnScope } from '../journal/agent-session-journal-turn-scope'
import { readAgentSessionOrcaStop } from '../lifecycle/stopping/agent-session-orca-stop'
import { readPelagoApprovalNotice } from '../journal/pelago-approval-notice'
import {
  readWorkflowDraftNotice,
  readWorkflowRunReport
} from '../../ztc-bots/pelago-workflow-notice-rows'
import { automationResultNoteOf } from '../../bots/bot-automation-result-note'
import { botMemoryUpdatedNoteOf } from '../../bots/bot-memory-updated-note'
import { botContextNoteOf } from '../../bots/bot-context-note'
import { tidyUpNoteOf } from '../../bots/bot-tidy-up'
import { connectorOfferOf } from '../../bots/bot-connector-offer'
import { botCreateOfferOf } from '../../bots/bot-proposal'
import { botImportDoneOf, botImportPlanOf } from '../../bots/bot-import-cards'
import { botRequestCardOf } from '../../bots/bot-request-card'
import { googleSetupCardOf } from '../../google/google-setup-card'
import { composioSetupCardOf } from '../../composio/composio-setup-card'
import type { NativeChatTextBlock } from '../../native-chat/native-chat-types'
import { SentSessionRequestSchema } from '../../native-chat/transcript/events/sent-session-request'
import {
  isPelagoHandoffMode,
  isPelagoRoutingSource,
  isPelagoRoutingTier
} from '../lifecycle/provider-switch/pelago-provider-handle-pool'
import {
  AGENT_SESSION_COMPACTION_SKIPPED_PRESENTATION,
  isAgentSessionLegacyCompactionResult
} from '../conversation-context/agent-session-compaction'

/** A status row as the line a chat paints: named fields only, so a host-only key never leaks. */
export function structuredAgentSessionStatusBlock(
  body: AgentJournalStatusItem,
  turnScope?: AgentJournalTurnScope,
  itemId?: string
): NativeChatTextBlock {
  const failure = readWholeAgentSessionFailureFact(body.failure)
  const approvalNotice = readPelagoApprovalNotice(body.approvalNotice)
  const workflowDraft = readWorkflowDraftNotice(body.providerFrame)
  const workflowReport = readWorkflowRunReport(body.providerFrame)
  const orcaStop = readAgentSessionOrcaStop(body.orcaStop)
  const automationResult = automationResultNoteOf(body)
  const botContext = botContextNoteOf(body)
  const botMemoryUpdated = botMemoryUpdatedNoteOf(body)
  const tidyUp = tidyUpNoteOf(body)
  const connectorOffer = connectorOfferOf(body)
  const botCreateOffer = botCreateOfferOf(body)
  const botImportPlan = botImportPlanOf(body)
  const botImportDone = botImportDoneOf(body)
  const botRequest = botRequestCardOf(body)
  const sentSessionRequest =
    'sentSessionRequest' in body
      ? SentSessionRequestSchema.safeParse(body.sentSessionRequest)
      : null
  const modelFallback =
    !failure && !orcaStop && body.presentation === undefined && body.tone === undefined
      ? readClaudeModelFallbackFrame(body.providerFrame)
      : null
  const googleSetup = googleSetupCardOf(body)
  const composioSetup = composioSetupCardOf(body)
  const presentation =
    body.presentation ??
    (modelFallback ? AGENT_SESSION_TURN_NOTICE_PRESENTATION : undefined) ??
    (body.tone === 'warning' && itemId !== undefined && isAgentSessionLegacyCompactionResult(itemId)
      ? AGENT_SESSION_COMPACTION_SKIPPED_PRESENTATION
      : undefined)
  return {
    type: 'text',
    text: modelFallback ? claudeModelFallbackText(modelFallback) : body.text,
    ...(presentation !== undefined ? { presentation } : {}),
    ...(body.contextClear !== undefined ? { contextClear: body.contextClear } : {}),
    ...(body.tone !== undefined ? { tone: body.tone } : modelFallback ? { tone: 'notice' } : {}),
    ...(workflowDraft ? { workflowDraft } : workflowReport ? { workflowReport } : body.providerFrame ? { providerFrame: body.providerFrame } : {}),
    ...(failure ? { failure } : {}),
    ...(automationResult ? { automationResult } : {}),
    ...(botContext ? { botContext } : {}),
    ...(botMemoryUpdated ? { botMemoryUpdated } : {}),
    ...(tidyUp ? { tidyUp } : {}),
    ...(approvalNotice ? { approvalNotice } : {}),
    ...(connectorOffer ? { connectorOffer } : {}),
    ...(botCreateOffer ? { botCreateOffer } : {}),
    ...(botImportPlan ? { botImportPlan } : {}),
    ...(botImportDone ? { botImportDone } : {}),
    ...(botRequest ? { botRequest } : {}),
    ...(sentSessionRequest?.success ? { sentSessionRequest: sentSessionRequest.data } : {}),
    ...(googleSetup ? { googleSetup } : {}),
    ...(composioSetup ? { composioSetup } : {}),
    ...(body.forkedFrom
      ? {
          forkedFrom: {
            sessionId: body.forkedFrom.sessionId,
            ...(body.forkedFrom.sourceForked ? { sourceForked: true as const } : {}),
            ...(body.forkedFrom.sourceMissing ? { sourceMissing: true as const } : {})
          }
        }
      : {}),
    ...(body.harnessSwitch
      ? {
          harnessSwitch: {
            fromAgent: body.harnessSwitch.fromAgent,
            ...(body.harnessSwitch.fromModel ? { fromModel: body.harnessSwitch.fromModel } : {}),
            toAgent: body.harnessSwitch.toAgent,
            ...(body.harnessSwitch.toModel ? { toModel: body.harnessSwitch.toModel } : {}),
            ...(body.harnessSwitch.routingSource &&
            isPelagoRoutingSource(body.harnessSwitch.routingSource)
              ? { routingSource: body.harnessSwitch.routingSource }
              : {}),
            ...(body.harnessSwitch.routingReason
              ? { routingReason: body.harnessSwitch.routingReason }
              : {}),
            ...(body.harnessSwitch.tier && isPelagoRoutingTier(body.harnessSwitch.tier)
              ? { tier: body.harnessSwitch.tier }
              : {}),
            ...(body.harnessSwitch.handoffMode &&
            isPelagoHandoffMode(body.harnessSwitch.handoffMode)
              ? { handoffMode: body.harnessSwitch.handoffMode }
              : {}),
            ...(body.harnessSwitch.handoffMessageCount !== undefined
              ? { handoffMessageCount: body.harnessSwitch.handoffMessageCount }
              : {}),
            ...(body.harnessSwitch.handoffChars !== undefined
              ? { handoffChars: body.harnessSwitch.handoffChars }
              : {}),
            ...(body.harnessSwitch.handoffPreview
              ? { handoffPreview: body.harnessSwitch.handoffPreview }
              : {}),
            ...(body.harnessSwitch.handoffModifiedFiles &&
            body.harnessSwitch.handoffModifiedFiles.length > 0
              ? { handoffModifiedFiles: body.harnessSwitch.handoffModifiedFiles }
              : {})
          }
        }
      : {}),
    ...(failure?.kind === 'usageLimitReached' && turnScope?.kind === 'turn'
      ? { usageLimitTurnItemId: turnScope.turnItemId }
      : {}),
    ...(orcaStop
      ? {
          orcaStop: {
            ...orcaStop,
            ...(turnScope?.kind === 'turn' ? { turnItemId: turnScope.turnItemId } : {})
          }
        }
      : {})
  }
}
