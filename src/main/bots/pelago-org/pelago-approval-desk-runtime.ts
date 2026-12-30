// Connects the approval desk to the running app.
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import {
  isPelagoExecutionGovernanceAction,
  type PelagoGovernanceProposalRecord
} from '../../../shared/ztc-bots/pelago-governance-contract'
import { APPROVAL_REQUEST_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { readZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import { PelagoApprovalDesk, type ApprovalDeskDeps } from './pelago-approval-desk'
import { withdrawQueuedDelegationWakesForBot } from './pelago-delegation-wake-guard'
import type { PelagoOrgRemote } from './pelago-org-ops'
import { sendWorkMessageToBot } from './pelago-work-message'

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
    send: (bot, sessionId, prompt, messageId) =>
      sendWorkMessageToBot(input.runtime(), bot, sessionId, prompt, {
        messageId,
        source: APPROVAL_REQUEST_SOURCE
      }),
    withdraw: withdrawQueuedDelegationWakesForBot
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
