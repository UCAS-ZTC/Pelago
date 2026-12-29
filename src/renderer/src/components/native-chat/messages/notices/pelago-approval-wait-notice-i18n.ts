// The in-chat approval notice line. The host's summary is an English sentence, so the request is
// named by its localized label and only its target (a path, a command, a site) is kept from the summary.
import type { Translate } from '@/i18n/use-translate'
import type { PelagoApprovalNotice } from '../../../../../../shared/agent-session/journal/pelago-approval-notice'
import {
  PELAGO_GOVERNANCE_ACTIONS,
  type PelagoGovernanceAction
} from '../../../../../../shared/ztc-bots/pelago-governance-contract'
import { approvalRequestLabel } from '../../../pelago-org/pelago-approval-copy'
import { labelGovernanceAction } from '../../../pelago-org/pelago-governance-format'

const APPROVAL_WAIT_RE = /^Waiting for Founder approval \(([^)]+)\): ([\s\S]+?)\.$/
const MANAGER_WAIT_RE = /^Waiting for manager "([^"\n]+)" to approve \(([^)]+)\): ([\s\S]+?)\.$/
const APPROVAL_WAIT_A2A_RE =
  /^Waiting for Founder approval before delegating to external A2A peer "(.+?)"(?: \((.+?)\))?\. Check Home Briefing, Org Governance, or IM\.$/
const APPROVAL_DECIDED_RE =
  /^(Approved|Rejected)(?: by "([^"\n]+)")? \(([^)]+)\): ([\s\S]+?)\.$/
const APPROVAL_DECIDED_A2A_RE =
  /^(Approved|Rejected)(?: by "([^"\n]+)")? delegating to external A2A peer "(.+?)"(?: \((.+?)\))?\.$/

type ApprovalNoticeOutcome = Pick<PelagoApprovalNotice, 'state' | 'deciderName'>

type SummaryShape = { re: RegExp; targetIdPrefix?: string; toolName?: string }

const SUMMARY_SHAPES: readonly SummaryShape[] = [
  { re: /^Read sensitive credential file ([\s\S]+)$/, targetIdPrefix: 'secret_read:' },
  { re: /^Send file "([\s\S]+)" via IM\b/, toolName: 'im_send_file' },
  { re: /^Start isolated code worker in "([\s\S]+?)"/, toolName: 'code_task_start' },
  { re: /^Run terminal command: ([\s\S]+)$/ },
  { re: /^(?:Write|Edit|Delete) file ([\s\S]+)$/ },
  { re: /^\w+ build\/hook script ([\s\S]+)$/ },
  { re: /^Call external MCP tool ([\s\S]+)$/ },
  { re: /^Fetch webpage ([\s\S]+)$/ },
  { re: /^Search web: ([\s\S]+)$/ },
  { re: /^Proxy ([\s\S]+)$/ }
]

function isGovernanceAction(value: string): value is PelagoGovernanceAction {
  return (PELAGO_GOVERNANCE_ACTIONS as readonly string[]).includes(value)
}

function describeWait(action: PelagoGovernanceAction, summary: string, t: Translate): string {
  for (const shape of SUMMARY_SHAPES) {
    const target = shape.re.exec(summary)?.[1]?.replace(/\s+/g, ' ').trim()
    if (target) {
      const label =
        approvalRequestLabel(
          {
            action,
            targetId: `${shape.targetIdPrefix ?? ''}${target}`,
            payloadJson: shape.toolName ? JSON.stringify({ toolName: shape.toolName }) : null
          },
          t
        ) ?? labelGovernanceAction(action, t)
      return `${label} · ${target}`
    }
  }
  return labelGovernanceAction(action, t)
}

const waitSummary = (action: string, summary: string, t: Translate): string =>
  isGovernanceAction(action) ? describeWait(action, summary, t) : summary

function formatDecidedNotice(
  state: 'approved' | 'rejected',
  deciderName: string | undefined,
  summary: string,
  t: Translate
): string {
  const name = deciderName?.trim()
  if (state === 'approved') {
    return name
      ? t('pelago.direct.managerApprovedNotice', '{{name}} approved: {{summary}}.', {
          name,
          summary
        })
      : t('pelago.direct.approvedApprovalNotice', 'Approved: {{summary}}.', { summary })
  }
  return name
    ? t('pelago.direct.managerRejectedNotice', '{{name}} rejected: {{summary}}.', {
        name,
        summary
      })
    : t('pelago.direct.rejectedApprovalNotice', 'Rejected: {{summary}}.', { summary })
}

/** Null when `text` is not an approval wait or decision notice. */
export function localizeApprovalWaitNotice(
  text: string,
  t: Translate,
  outcome?: ApprovalNoticeOutcome
): string | null {
  const decidedState =
    outcome?.state === 'approved' || outcome?.state === 'rejected' ? outcome.state : null
  const manager = MANAGER_WAIT_RE.exec(text)
  if (manager?.[1] && manager[2] && manager[3]) {
    const summary = waitSummary(manager[2], manager[3], t)
    if (decidedState) {
      return formatDecidedNotice(decidedState, outcome?.deciderName, summary, t)
    }
    return t(
      'pelago.direct.waitingManagerNotice',
      'Asked {{name}} to approve this step: {{summary}}.',
      { name: manager[1], summary }
    )
  }
  const match = APPROVAL_WAIT_RE.exec(text)
  if (match?.[1] && match[2]) {
    const summary = waitSummary(match[1], match[2], t)
    if (decidedState) {
      return formatDecidedNotice(decidedState, outcome?.deciderName, summary, t)
    }
    return t(
      'pelago.direct.waitingApprovalNotice',
      'This step needs your approval: {{summary}}.',
      { summary }
    )
  }
  const a2aWait = APPROVAL_WAIT_A2A_RE.exec(text)
  if (a2aWait?.[1] && decidedState) {
    const peerLabel = a2aWait[2] ? `${a2aWait[1]} (${a2aWait[2]})` : a2aWait[1]
    const summary = `${labelGovernanceAction('exec.a2a_invoke', t)} · ${peerLabel}`
    return formatDecidedNotice(decidedState, outcome?.deciderName, summary, t)
  }
  const decided = APPROVAL_DECIDED_RE.exec(text)
  if (decided?.[1] && decided[3] && decided[4]) {
    const state = decidedState ?? (decided[1] === 'Approved' ? 'approved' : 'rejected')
    return formatDecidedNotice(
      state,
      outcome?.deciderName ?? decided[2],
      waitSummary(decided[3], decided[4], t),
      t
    )
  }
  const a2aDecided = APPROVAL_DECIDED_A2A_RE.exec(text)
  if (a2aDecided?.[1] && a2aDecided[3]) {
    const state = decidedState ?? (a2aDecided[1] === 'Approved' ? 'approved' : 'rejected')
    const peerLabel = a2aDecided[4] ? `${a2aDecided[3]} (${a2aDecided[4]})` : a2aDecided[3]
    const summary = `${labelGovernanceAction('exec.a2a_invoke', t)} · ${peerLabel}`
    return formatDecidedNotice(state, outcome?.deciderName ?? a2aDecided[2], summary, t)
  }
  return null
}
