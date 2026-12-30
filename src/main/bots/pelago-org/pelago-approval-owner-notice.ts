// System banner and phone push when an employee asks for an approval, so its wait is noticed while Pelago
// is in the background. Carries who asks for what, never the path, command, or payload.
import { englishTranslate } from '../../../shared/i18n/english-translate'
import {
  PELAGO_BOUNDARY_HEADLINE_COPY,
  readPelagoApprovalBoundary
} from '../../../shared/ztc-bots/pelago-approval-boundary'
import {
  PELAGO_APPROVAL_ASK_COPY,
  parsePelagoApprovalPayload,
  pelagoApprovalRequestKind
} from '../../../shared/ztc-bots/pelago-approval-request-kind'
import { getRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { OwnerNotice } from '../../runtime/push/notifications/runtime-mobile-notification-controller'
import type { PelagoProposalLifecycleEvent } from './pelago-org-host'

const MAX_ACTOR_LENGTH = 64

function noticeText(key: string, english: string, values: Record<string, string>): string {
  const translate = getRuntimeDesktopSurface().translateNotification
  return translate ? translate(key, english, values) : englishTranslate(key, english, values)
}

export function pelagoApprovalOwnerNotice(event: PelagoProposalLifecycleEvent): OwnerNotice | null {
  if (event.kind !== 'created' || event.silentImPush || event.proposal.status !== 'pending') {
    return null
  }
  const { proposal } = event
  const kind = pelagoApprovalRequestKind(proposal)
  const boundary = readPelagoApprovalBoundary(parsePelagoApprovalPayload(proposal.payloadJson))
  const actor = proposal.actorBotName.replace(/\s+/g, ' ').trim().slice(0, MAX_ACTOR_LENGTH)
  const body = boundary
    ? noticeText(`ztc.org.boundaryAsk.${boundary}`, PELAGO_BOUNDARY_HEADLINE_COPY[boundary], {
        actor
      })
    : noticeText(`ztc.org.approvalAsk.${kind}`, PELAGO_APPROVAL_ASK_COPY[kind], { actor })
  return {
    // Per employee, so a burst from one shares the notice cooldown.
    id: `pelago-approval:${proposal.actorBotId}`,
    title: noticeText('ztc.org.approvalAlert.titleOne', 'An approval is waiting for you', {}),
    body,
    revealOnClick: true
  }
}

type ProposalEventSource = {
  onProposalEvent(listener: (event: PelagoProposalLifecycleEvent) => void): () => void
}

/** Returns the same host with owner notices attached; the host drops its listeners on dispose. */
export function withPelagoApprovalOwnerNotices<T extends ProposalEventSource>(
  runtime: Pick<OrcaRuntimeService, 'dispatchOwnerNotice' | 'requireStore'>,
  host: T
): T {
  host.onProposalEvent((event) => {
    const notice = pelagoApprovalOwnerNotice(event)
    if (notice) {
      runtime.dispatchOwnerNotice(notice, runtime.requireStore().getSettings().notifications)
    }
  })
  return host
}
