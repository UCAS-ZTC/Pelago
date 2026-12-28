// In-app alert for approvals an employee is waiting on: one toast per host that stays until they are
// decided, seen on their own cards, or closed, and comes back only when a new approval arrives.
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import type { UnifiedApprovalAsk } from '../../../../shared/approvals/unified-approval-ask'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { parsePelagoApprovalPayload } from '../../../../shared/ztc-bots/pelago-approval-request-kind'
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import { approvalHeadline } from './pelago-approval-copy'
import { requestPelagoOrgRailNavigation } from './pelago-org-rail-navigation'

type HostAlert = { known: Set<string>; showing: boolean }

const alerts = new Map<ExecutionHostId, HostAlert>()
/** Approvals whose card has been on screen; an alert for them would only cover the card. */
const seen = new Set<string>()

function toastId(hostId: ExecutionHostId): string {
  return `pelago-approvals:${hostId}`
}

/** Routine memory digests queue for review but nobody waits on them. */
function isBackgroundProposal(proposal: PelagoGovernanceProposalRecord): boolean {
  return (
    parsePelagoApprovalPayload(proposal.payloadJson)?.source === 'combat_memory_consolidation'
  )
}

function openApprovals(): void {
  requestPelagoOrgRailNavigation({ tab: 'approvals', focus: 'proposals' })
  useAppStore.getState().openZtcDashboardPage('org')
}

function dismissAlert(hostId: ExecutionHostId, alert: HostAlert): void {
  if (alert.showing) {
    alert.showing = false
    toast.dismiss(toastId(hostId))
  }
}

export function markPelagoApprovalSeen(approvalId: string): void {
  seen.add(approvalId)
  for (const [hostId, alert] of alerts) {
    if ([...alert.known].every((id) => seen.has(id))) {
      dismissAlert(hostId, alert)
    }
  }
}

export function syncPelagoApprovalAlert(
  hostId: ExecutionHostId,
  proposals: readonly PelagoGovernanceProposalRecord[],
  cliAsks: readonly Pick<UnifiedApprovalAsk, 'askId' | 'title'>[]
): void {
  const waiting = [
    ...proposals
      .filter((proposal) => !isBackgroundProposal(proposal))
      .map((proposal) => ({
        id: proposal.proposalId,
        createdAt: proposal.createdAt,
        line: approvalHeadline(proposal, translate)
      }))
      .sort((a, b) => b.createdAt - a.createdAt),
    ...cliAsks.map((ask) => ({ id: ask.askId, line: ask.title }))
  ]
  const alert = alerts.get(hostId) ?? { known: new Set<string>(), showing: false }
  alerts.set(hostId, alert)
  const newest = waiting.find((entry) => !alert.known.has(entry.id) && !seen.has(entry.id))
  alert.known = new Set(waiting.map((entry) => entry.id))
  if (waiting.every((entry) => seen.has(entry.id))) {
    dismissAlert(hostId, alert)
    return
  }
  if (!newest && !alert.showing) {
    return
  }
  alert.showing = true
  toast.warning(
    waiting.length === 1
      ? translate('ztc.org.approvalAlert.titleOne', 'An approval is waiting for you')
      : translate('ztc.org.approvalAlert.titleMany', '{{total}} approvals are waiting for you', {
          total: waiting.length
        }),
    {
      id: toastId(hostId),
      description: (newest ?? waiting[0])?.line,
      duration: Infinity,
      closeButton: true,
      action: {
        label: translate('ztc.org.approvalAlert.review', 'Review'),
        onClick: openApprovals
      },
      onDismiss: () => {
        alert.showing = false
      }
    }
  )
}

/** For a host no longer on screen; its approvals alert again when it returns. */
export function clearPelagoApprovalAlert(hostId: ExecutionHostId): void {
  const alert = alerts.get(hostId)
  if (alert) {
    dismissAlert(hostId, alert)
  }
  alerts.delete(hostId)
}
