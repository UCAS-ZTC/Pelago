// Human-readable chat wait/outcome notice formatters for Pelago Direct execution approvals.
import {
  normalizePelagoApprovalNoticePurpose,
  type PelagoApprovalNotice
} from '../../shared/agent-session/journal/pelago-approval-notice'
import type {
  PelagoApprovalBoundary,
  PelagoApprovalBoundaryDetail
} from '../../shared/ztc-bots/pelago-approval-boundary'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

/** Scrubs and normalizes optional purpose + boundary metadata carried on in-chat approval notices. */
export function buildApprovalNoticeMetadata(input: {
  purpose?: string
  boundary?: PelagoApprovalBoundary
  boundaryTarget?: string
  boundaryDetail?: PelagoApprovalBoundaryDetail
  extraSecrets?: readonly string[]
}): Pick<PelagoApprovalNotice, 'purpose' | 'boundary' | 'boundaryTarget' | 'boundaryDetail'> {
  const secrets = input.extraSecrets ?? []
  const scrubShort = (raw: string | undefined): string | undefined =>
    raw !== undefined ? normalizePelagoApprovalNoticePurpose(scrubDirectToolText(raw, secrets)) : undefined
  const purpose = scrubShort(input.purpose)
  const boundaryTarget = scrubShort(input.boundaryTarget)
  const rawDetail = input.boundaryDetail
  const boundaryDetail: PelagoApprovalBoundaryDetail | undefined = rawDetail
    ? {
        actionKind: rawDetail.actionKind,
        ...(scrubShort(rawDetail.target) ? { target: scrubShort(rawDetail.target) } : {}),
        ...(rawDetail.branch ? { branch: rawDetail.branch.slice(0, 120) } : {}),
        ...(rawDetail.fileCount ? { fileCount: rawDetail.fileCount } : {}),
        ...(scrubShort(rawDetail.detail) ? { detail: scrubShort(rawDetail.detail) } : {})
      }
    : undefined
  return {
    ...(purpose ? { purpose } : {}),
    ...(input.boundary ? { boundary: input.boundary } : {}),
    ...(boundaryTarget ? { boundaryTarget } : {}),
    ...(boundaryDetail ? { boundaryDetail } : {})
  }
}

/** The chat's line while a manager is asked; the app reads it back in the user's language. */
export function managerWaitNotice(
  managerName: string,
  decision: { action: string; summary: string }
): string {
  const name = managerName.replace(/["\r\n]+/g, ' ').trim()
  return `Waiting for manager "${name}" to approve (${decision.action}): ${decision.summary}.`
}

/** Appended outcome line paired with an earlier wait notice by proposalId (older clients read it directly). */
export function approvalDecisionNotice(input: {
  approved: boolean
  managerName?: string | null
  action: string
  summary: string
  a2aPeer?: { peerName: string; skillId?: string | null } | null
}): string {
  const verb = input.approved ? 'Approved' : 'Rejected'
  const cleanName = input.managerName?.replace(/["\r\n]+/g, ' ').trim()
  const by = cleanName ? ` by "${cleanName}"` : ''
  if (input.a2aPeer) {
    const skill = input.a2aPeer.skillId ? ` (${input.a2aPeer.skillId})` : ''
    return `${verb}${by} delegating to external A2A peer "${input.a2aPeer.peerName}"${skill}.`
  }
  return `${verb}${by} (${input.action}): ${input.summary}.`
}

/** What the employee reads when a request was rejected. */
export function refusalWords(answer: {
  proposalId?: string
  managerName?: string | null
  note?: string | null
  handedBack?: string
}): string {
  if (answer.handedBack) {
    return answer.handedBack
  }
  const who = answer.managerName ? `Your manager ${answer.managerName}` : 'The owner'
  const id = answer.proposalId ? ` (${answer.proposalId})` : ''
  return `${who} rejected this request${id}${answer.note ? `: ${answer.note}` : ''}.`
}

/** Whose no it was goes along with the words, so that every engine can tell its model. */
export const refusalMarks = (answer: {
  note?: string | null
  handedBack?: string
}): { byPerson?: true; reasonFromPerson?: true } => ({
  ...(answer.handedBack ? {} : { byPerson: true }),
  ...(answer.note?.trim() ? { reasonFromPerson: true } : {})
})
