// In-app alert for approvals an employee is waiting on: one toast per host and kind that goes when they are
// decided, seen on their own cards, or closed, or after a while, and comes back only when a new approval arrives.
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { proposalActorWords } from '@/lib/pelago-memory-source'
import { useAppStore } from '@/store'
import type { UnifiedApprovalAsk } from '../../../../shared/approvals/unified-approval-ask'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import {
  readPelagoApprovalBoundary,
  readPelagoApprovalBoundaryDetail,
  readPelagoApprovalBoundaryTarget
} from '../../../../shared/ztc-bots/pelago-approval-boundary'
import { formatBoundaryCrossing } from '../../../../shared/ztc-bots/pelago-approval-boundary-copy'
import { parsePelagoApprovalPayload } from '../../../../shared/ztc-bots/pelago-approval-request-kind'
import type { PelagoGovernanceProposalRecord } from '../../../../shared/ztc-bots/pelago-governance-contract'
import { approvalHeadline } from './pelago-approval-copy'
import { requestPelagoOrgRailNavigation } from './pelago-org-rail-navigation'

/** Long enough to read and act on. The counts on Home and in the bars stay; a toast that stays too covers the
 *  input box of the coding panel. Sonner stops the clock while the window is hidden. */
const ALERT_SHOWS_MS = 30_000

type HostAlert = {
  /** Every approval it was ever shown for; one that is gone for a moment is not new when it is back. */
  known: Set<string>
  waiting: readonly string[]
  showing: boolean
  /** The one its text is about, and when it goes by itself. */
  about: string | null
  /** As it stands there; the language may be loaded after the first approvals. */
  words: string
  until: number
}

const alerts = new Map<string, HostAlert>()
/** Approvals whose card has been on screen; an alert for them would only cover the card. */
const seen = new Set<string>()

function toastId(key: string): string {
  return `pelago-approvals:${key}`
}

function chatKey(hostId: ExecutionHostId): string {
  return `chat:${hostId}`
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

type WaitingEntry = { id: string; line: string }

function dismissAlert(key: string, alert: HostAlert): void {
  if (alert.showing) {
    alert.showing = false
    toast.dismiss(toastId(key))
  }
}

export function markPelagoApprovalSeen(approvalId: string): void {
  seen.add(approvalId)
  for (const [key, alert] of alerts) {
    if (alert.waiting.every((id) => seen.has(id))) {
      dismissAlert(key, alert)
    }
  }
}

function syncAlert(
  key: string,
  waiting: readonly WaitingEntry[],
  copy: { title: (total: number) => string; action: string; open: () => void }
): void {
  const alert: HostAlert = alerts.get(key) ?? {
    known: new Set(),
    waiting: [],
    showing: false,
    about: null,
    words: '',
    until: 0
  }
  alerts.set(key, alert)
  const newest = waiting.find((entry) => !alert.known.has(entry.id) && !seen.has(entry.id))
  const before = alert.waiting.length
  alert.waiting = waiting.map((entry) => entry.id)
  alert.waiting.forEach((id) => alert.known.add(id))
  if (waiting.every((entry) => seen.has(entry.id))) {
    dismissAlert(key, alert)
    return
  }
  const about = newest ?? waiting.find((entry) => entry.id === alert.about)
  if (!about) {
    // What it spoke of is decided and nothing new waits: no reason to speak again.
    dismissAlert(key, alert)
    return
  }
  const title = copy.title(waiting.length)
  const words = `${title}\n${about.line}`
  if (!newest && (!alert.showing || (waiting.length === before && words === alert.words))) {
    return
  }
  if (newest) {
    alert.until = Date.now() + ALERT_SHOWS_MS
  }
  alert.about = about.id
  alert.words = words
  alert.showing = true
  const hidden = (): void => {
    alert.showing = false
  }
  toast.warning(title, {
    id: toastId(key),
    description: about.line,
    // A smaller number is put right in place; it gives the alert no more time.
    duration: Math.max(1_000, alert.until - Date.now()),
    closeButton: true,
    action: { label: copy.action, onClick: copy.open },
    onDismiss: hidden,
    onAutoClose: hidden
  })
}

export type PelagoChatWait = { id: string; botName: string; open: () => void }

/** Employees that stopped in a chat for an answer only that chat can take, newest first. */
export function syncPelagoChatWaitAlert(
  hostId: ExecutionHostId,
  waits: readonly PelagoChatWait[]
): void {
  syncAlert(
    chatKey(hostId),
    waits.map(({ id, botName }) => ({
      id,
      line: translate('ztc.org.approvalAlert.chatLine', '{{actor}} needs your answer to go on', {
        actor: botName
      })
    })),
    {
      title: (total) =>
        total === 1
          ? translate('ztc.org.approvalAlert.chatTitleOne', 'An employee is waiting for you in chat')
          : translate(
              'ztc.org.approvalAlert.chatTitleMany',
              '{{total}} chats are waiting for you',
              { total }
            ),
      action: translate('ztc.org.approvalAlert.openChat', 'Open chat'),
      open: () => waits[0]?.open()
    }
  )
}

function proposalAlertLine(proposal: PelagoGovernanceProposalRecord): string {
  const payload = parsePelagoApprovalPayload(proposal.payloadJson)
  const boundary = readPelagoApprovalBoundary(payload)
  const detail = readPelagoApprovalBoundaryDetail(payload)
  if (boundary || (detail && detail.actionKind !== 'workspace_work')) {
    const crossing = formatBoundaryCrossing(
      detail,
      boundary,
      readPelagoApprovalBoundaryTarget(payload),
      translate
    )
    const actor = proposalActorWords(proposal.actorBotName)
    return translate('ztc.org.approvalAlert.boundaryLine', '{{actor}}: {{crossing}}', {
      actor,
      crossing
    })
  }
  return approvalHeadline(proposal, translate)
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
        line: proposalAlertLine(proposal)
      }))
      .sort((a, b) => b.createdAt - a.createdAt),
    ...cliAsks.map((ask) => ({ id: ask.askId, line: ask.title }))
  ]
  syncAlert(hostId, waiting, {
    title: (total) =>
      total === 1
        ? translate('ztc.org.approvalAlert.titleOne', 'An approval is waiting for you')
        : translate('ztc.org.approvalAlert.titleMany', '{{total}} approvals are waiting for you', {
            total
          }),
    action: translate('ztc.org.approvalAlert.review', 'Review'),
    open: openApprovals
  })
}

function clearAlertKey(key: string): void {
  const alert = alerts.get(key)
  if (alert) {
    dismissAlert(key, alert)
  }
  alerts.delete(key)
}

/** For a host whose approvals left screen; what waits there alerts again when it returns. */
export function clearPelagoApprovalAlert(hostId: ExecutionHostId): void {
  clearAlertKey(hostId)
}

/** For a host the owner switched away from; its waiting chats alert again when selected back. */
export function clearPelagoChatWaitAlert(hostId: ExecutionHostId): void {
  clearAlertKey(chatKey(hostId))
}
