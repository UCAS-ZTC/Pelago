// The owner's yes to a company tool: it is saved while they wait, tried right after. The employee's waiting call gets
// the result; when nobody waits any more (the app was restarted, the turn stopped), the chat gets a line.
import { randomUUID } from 'node:crypto'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../../../shared/agent-session/journal/agent-session-turn-notice'
import {
  readCompanyToolRequest,
  type PelagoCompanyToolRequest
} from '../../../shared/ztc-bots/pelago-company-tool-request'
import type { PelagoCompanyToolSaved } from '../../../shared/ztc-bots/pelago-company-tool'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { writeStructuredAgentSessionOrcaNote } from '../../native-chat/agent-session-wire/structured-agent-session-orca-note'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { resolveExecutionApprovalWaiter } from '../pelago-org/pelago-exec-approval-registry'
import { companyToolContext } from './pelago-company-tool-context'
import { storeCompanyTool } from './pelago-company-tool-save'
import { companyToolStates } from './pelago-company-tool-state'
import { tryCompanyTool } from './pelago-company-tool-try'

/** What came of a yes, for the call that waits for it. */
const results = new Map<string, Promise<PelagoCompanyToolSaved>>()

export function takeCompanyToolResult(proposalId: string): Promise<PelagoCompanyToolSaved> | undefined {
  const result = results.get(proposalId)
  results.delete(proposalId)
  return result
}

async function tellChat(request: PelagoCompanyToolRequest, saved: PelagoCompanyToolSaved): Promise<void> {
  const host = getStructuredAgentSessionHost()
  if (host) {
    await writeStructuredAgentSessionOrcaNote(host, request.sessionId, `company-tool:${randomUUID()}`, {
      kind: 'status',
      tone: 'notice',
      presentation: AGENT_SESSION_TURN_NOTICE_PRESENTATION,
      text: `${saved.name}: ${saved.tried.words}`
    })
  }
}

export async function applyApprovedCompanyTool(
  runtime: OrcaRuntimeService,
  proposal: PelagoGovernanceProposalRecord
): Promise<{ beforeJson: string; afterJson: string; auditTargetId: string }> {
  const request = readCompanyToolRequest(proposal.payloadJson)
  if (!request) {
    throw new InvalidArgumentError('This request cannot be read any more. Ask the employee to send it again.')
  }
  const context = companyToolContext(runtime)
  const saved = await storeCompanyTool(request.draft, context).catch((error: unknown) => {
    throw new InvalidArgumentError(error instanceof Error ? error.message : 'The tool could not be saved.')
  })
  if (!request.changes) {
    companyToolStates().added(saved, { botId: proposal.actorBotId, name: proposal.actorBotName })
  }
  const result = tryCompanyTool(saved, context)
    .catch(() => ({ ok: false, words: '' }))
    .then((tried) => ({ ...saved, tried }))
  results.set(proposal.proposalId, result)
  if (!resolveExecutionApprovalWaiter(proposal.proposalId, { approved: true, note: proposal.decisionNote })) {
    results.delete(proposal.proposalId)
    void result
      .then((outcome) => tellChat(request, outcome))
      .catch((error: unknown) => console.warn('[company-tools] could not tell the chat', error))
  }
  const { forWhom, kind, name } = request.draft
  return {
    beforeJson: JSON.stringify({ changes: request.changes }),
    afterJson: JSON.stringify({ id: saved.id, kind, name, forWhom, secretGoesTo: request.secretGoesTo }),
    auditTargetId: saved.id
  }
}
