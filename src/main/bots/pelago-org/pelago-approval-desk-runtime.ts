// Connects the approval desk to the running app.
import { requestInApprovalNotice } from '../../../shared/ztc-bots/pelago-approval-notice-text'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import {
  isPelagoExecutionGovernanceAction,
  type PelagoGovernanceProposalRecord
} from '../../../shared/ztc-bots/pelago-governance-contract'
import { APPROVAL_REQUEST_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { requireStructuredHost } from '../bot-chat-session'
import { turnMessages } from '../bot-turn-messages'
import { readZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import { PelagoApprovalDesk, type ApprovalDeskDeps } from './pelago-approval-desk'
import { withdrawQueuedDelegationWakesForBot } from './pelago-delegation-wake-guard'
import type { PelagoOrgRemote } from './pelago-org-ops'
import { sendWorkMessageToBot } from './pelago-work-message'

export async function approvalRequestsOfTurn(
  runtime: OrcaRuntimeService,
  sessionId: string,
  turnId: string
): Promise<ReadonlySet<string>> {
  const reads = await (await requireStructuredHost(runtime)).journalReads(sessionId)
  const { snapshot } = await reads.operationWindow({ turnIds: [turnId], withoutTurnAhead: true, withoutToolOutput: true })
  const turn = snapshot.items.filter(({ body }) => body.kind === 'turn' && body.turnId === turnId)
  const asked = turnMessages(snapshot.items, snapshot.submissions, turn)
    .flat()
    .flatMap(({ body }) =>
      body.kind === 'message' && body.memorySource === APPROVAL_REQUEST_SOURCE
        ? body.blocks.flatMap((block) => (block.type === 'text' ? [requestInApprovalNotice(block.text)] : []))
        : []
    )
  return new Set(asked.filter((id) => id !== null))
}

export function createRuntimeApprovalDesk(
  input: Pick<ApprovalDeskDeps, 'store' | 'askOwner' | 'changed'> & {
    runtime: () => OrcaRuntimeService
    listDepartments: () => Promise<PelagoDepartmentRecord[]>
  }
): PelagoApprovalDesk {
  return new PelagoApprovalDesk({
    store: input.store,
    listDepartments: input.listDepartments,
    changed: input.changed,
    askOwner: input.askOwner,
    listBots: () => {
      const { bots } = input.runtime()
      return bots.enabled() ? bots.list() : []
    },
    // Unreadable settings leave the answer to the owner.
    readPolicy: async () =>
      (await readZtcSharedDefaults().catch(() => null))?.governancePolicy ?? 'approval',
    send: (bot, sessionId, prompt, messageId, delivery) =>
      sendWorkMessageToBot(input.runtime(), bot, sessionId, prompt, {
        messageId,
        source: APPROVAL_REQUEST_SOURCE,
        delivery
      }),
    isTurnRunning: (sessionId) =>
      getStructuredAgentSessionHost()?.publishedWork(sessionId)?.working ?? false,
    withdraw: withdrawQueuedDelegationWakesForBot,
    requestsOfTurn: (sessionId, turnId) => approvalRequestsOfTurn(input.runtime(), sessionId, turnId)
  })
}

/** A waiting tool call does not survive a restart, so its request is closed. */
export async function closeOrphanedExecutionRequests(
  store: PelagoOrgRemote,
  onClosed: (proposal: PelagoGovernanceProposalRecord) => void
): Promise<void> {
  const pending = await store.listProposals('pending', 200).catch(() => [])
  for (const proposal of pending) {
    if (
      !isPelagoExecutionGovernanceAction(proposal.action) &&
      proposal.action !== 'approval.matter_request'
    ) {
      continue
    }
    const closed = await store
      .decideProposal(
        proposal.proposalId,
        'rejected',
        'Session ended or app restarted before approval.'
      )
      .catch(() => null)
    if (closed) {
      onClosed(closed)
    }
  }
}
