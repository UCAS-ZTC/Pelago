// The in-chat approval notice line. The host's summary is an English sentence, so the request is
// named by its localized label and only its target (a path, a command, a site) is kept from the summary.
import type { Translate } from '@/i18n/use-translate'
import type { PelagoApprovalNotice } from '../../../../../../shared/agent-session/journal/pelago-approval-notice'
import { formatBoundaryCrossing } from '../../../../../../shared/ztc-bots/pelago-approval-boundary-copy'
import {
  PELAGO_GOVERNANCE_ACTIONS,
  type PelagoGovernanceAction
} from '../../../../../../shared/ztc-bots/pelago-governance-contract'
import { approvalRequestLabel } from '../../../pelago-org/pelago-approval-copy'
import { labelGovernanceAction } from '../../../pelago-org/pelago-governance-format'

const APPROVAL_WAIT_RE = /^Waiting for (?:Founder )?approval \(([^)]+)\): ([\s\S]+?)\.$/
const MANAGER_WAIT_RE = /^Waiting for manager "([^"\n]+)" to approve \(([^)]+)\): ([\s\S]+?)\.$/
const APPROVAL_WAIT_A2A_RE =
  /^Waiting for Founder approval before delegating to external A2A peer "(.+?)"(?: \((.+?)\))?\. Check Home Briefing, Org Governance, or IM\.$/
const APPROVAL_DECIDED_RE =
  /^(Approved|Rejected)(?: by "([^"\n]+)")? \(([^)]+)\): ([\s\S]+?)\.$/
const APPROVAL_DECIDED_A2A_RE =
  /^(Approved|Rejected)(?: by "([^"\n]+)")? delegating to external A2A peer "(.+?)"(?: \((.+?)\))?\.$/
const SHELL_COMMAND_SUMMARY_RE = /^Run terminal command: ([\s\S]+)$/

type ApprovalNoticeOutcome = Pick<
  PelagoApprovalNotice,
  'state' | 'deciderName' | 'purpose' | 'boundary' | 'boundaryTarget' | 'boundaryDetail'
>

export type LocalizedApprovalWaitNotice = {
  text: string
  /** Underlying command tucked behind the plain-language purpose for hover or expand. */
  command?: string
}

type SummaryShape = { re: RegExp; targetIdPrefix?: string; toolName?: string }

const SUMMARY_SHAPES: readonly SummaryShape[] = [
  { re: /^Read sensitive credential file ([\s\S]+)$/, targetIdPrefix: 'secret_read:' },
  { re: /^Send file "([\s\S]+)" via IM\b/, toolName: 'im_send_file' },
  { re: /^Start isolated code worker in "([\s\S]+?)"/, toolName: 'code_task_start' },
  { re: SHELL_COMMAND_SUMMARY_RE },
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

function cleanPurposeSummary(purpose: string | undefined): string | null {
  const singleLine = purpose?.replace(/\s+/g, ' ').trim()
  if (!singleLine) {
    return null
  }
  return singleLine.replace(/[.\u3002]+$/, '').trim() || singleLine
}

function extractShellCommand(summary: string): string | undefined {
  const command = SHELL_COMMAND_SUMMARY_RE.exec(summary)?.[1]?.replace(/\s+/g, ' ').trim()
  return command || undefined
}

function hasBoundaryCrossing(outcome: ApprovalNoticeOutcome | undefined): boolean {
  if (!outcome) {
    return false
  }
  return (
    outcome.boundary !== undefined ||
    (outcome.boundaryDetail !== undefined && outcome.boundaryDetail.actionKind !== 'workspace_work')
  )
}

function resolveApprovalSummary(
  action: string,
  rawSummary: string,
  outcome: ApprovalNoticeOutcome | undefined,
  t: Translate
): { summary: string; command?: string; isBoundary: boolean } {
  const command = extractShellCommand(rawSummary)
  if (hasBoundaryCrossing(outcome)) {
    const crossing = formatBoundaryCrossing(
      outcome?.boundaryDetail ?? null,
      outcome?.boundary ?? null,
      outcome?.boundaryTarget ?? null,
      t
    )
    return { summary: crossing, ...(command ? { command } : {}), isBoundary: true }
  }
  if (action === 'approval.matter_request') {
    const skipMatch = /^Skip\s+([\s\S]+)$/i.exec(rawSummary)
    if (skipMatch?.[1]) {
      const target = /"([^"]+)"/.exec(skipMatch[1])?.[1]?.trim() || skipMatch[1].trim()
      return {
        summary: formatBoundaryCrossing({ actionKind: 'skip_step', target }, 'skip_step', target, t),
        isBoundary: true
      }
    }
    const useMatch = /^Use\s+([\s\S]+?)(?:\s+for this task)?$/i.exec(rawSummary)
    if (useMatch?.[1]) {
      const target = /"([^"]+)"/.exec(useMatch[1])?.[1]?.trim() || useMatch[1].trim()
      return {
        summary: formatBoundaryCrossing(
          { actionKind: 'outside_tool', target },
          'outside_tool',
          target,
          t
        ),
        isBoundary: true
      }
    }
  }
  const cleanedPurpose = cleanPurposeSummary(outcome?.purpose)
  if (cleanedPurpose) {
    return command ? { summary: cleanedPurpose, command, isBoundary: false } : { summary: cleanedPurpose, isBoundary: false }
  }
  return {
    summary: isGovernanceAction(action) ? describeWait(action, rawSummary, t) : rawSummary,
    isBoundary: false
  }
}

function formatDecidedNotice(
  state: 'approved' | 'rejected',
  deciderName: string | undefined,
  summary: string,
  isBoundary: boolean,
  t: Translate
): string {
  const name = deciderName?.trim()
  if (isBoundary) {
    if (state === 'approved') {
      return name
        ? t('pelago.direct.managerApprovedBoundaryNotice', '{{name}} approved: {{summary}}', {
            name,
            summary
          })
        : t('pelago.direct.approvedBoundaryNotice', 'Approved: {{summary}}', { summary })
    }
    return name
      ? t('pelago.direct.managerRejectedBoundaryNotice', '{{name}} rejected: {{summary}}', {
          name,
          summary
        })
      : t('pelago.direct.rejectedBoundaryNotice', 'Rejected: {{summary}}', { summary })
  }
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
export function describeApprovalWaitNotice(
  text: string,
  t: Translate,
  outcome?: ApprovalNoticeOutcome
): LocalizedApprovalWaitNotice | null {
  const decidedState =
    outcome?.state === 'approved' || outcome?.state === 'rejected' ? outcome.state : null
  const manager = MANAGER_WAIT_RE.exec(text)
  if (manager?.[1] && manager[2] && manager[3]) {
    const { summary, command, isBoundary } = resolveApprovalSummary(manager[2], manager[3], outcome, t)
    const rendered = decidedState
      ? formatDecidedNotice(decidedState, outcome?.deciderName, summary, isBoundary, t)
      : isBoundary
        ? t('pelago.direct.waitingManagerBoundaryNotice', 'Waiting for {{name}} to approve: {{summary}}', {
            name: manager[1],
            summary
          })
        : t(
            'pelago.direct.waitingManagerNotice',
            'Asked {{name}} to approve this step: {{summary}}.',
            { name: manager[1], summary }
          )
    return command ? { text: rendered, command } : { text: rendered }
  }
  const match = APPROVAL_WAIT_RE.exec(text)
  if (match?.[1] && match[2]) {
    const { summary, command, isBoundary } = resolveApprovalSummary(match[1], match[2], outcome, t)
    const rendered = decidedState
      ? formatDecidedNotice(decidedState, outcome?.deciderName, summary, isBoundary, t)
      : isBoundary
        ? t('pelago.direct.waitingBoundaryNotice', 'Waiting for your approval: {{summary}}', { summary })
        : t(
            'pelago.direct.waitingApprovalNotice',
            'This step needs your approval: {{summary}}.',
            { summary }
          )
    return command ? { text: rendered, command } : { text: rendered }
  }
  const a2aWait = APPROVAL_WAIT_A2A_RE.exec(text)
  if (a2aWait?.[1] && decidedState) {
    const peerLabel = a2aWait[2] ? `${a2aWait[1]} (${a2aWait[2]})` : a2aWait[1]
    const summary = `${labelGovernanceAction('exec.a2a_invoke', t)} · ${peerLabel}`
    return { text: formatDecidedNotice(decidedState, outcome?.deciderName, summary, false, t) }
  }
  const decided = APPROVAL_DECIDED_RE.exec(text)
  if (decided?.[1] && decided[3] && decided[4]) {
    const state = decidedState ?? (decided[1] === 'Approved' ? 'approved' : 'rejected')
    const { summary, command, isBoundary } = resolveApprovalSummary(decided[3], decided[4], outcome, t)
    const rendered = formatDecidedNotice(state, outcome?.deciderName ?? decided[2], summary, isBoundary, t)
    return command ? { text: rendered, command } : { text: rendered }
  }
  const a2aDecided = APPROVAL_DECIDED_A2A_RE.exec(text)
  if (a2aDecided?.[1] && a2aDecided[3]) {
    const state = decidedState ?? (a2aDecided[1] === 'Approved' ? 'approved' : 'rejected')
    const peerLabel = a2aDecided[4] ? `${a2aDecided[3]} (${a2aDecided[4]})` : a2aDecided[3]
    const summary = `${labelGovernanceAction('exec.a2a_invoke', t)} · ${peerLabel}`
    return {
      text: formatDecidedNotice(state, outcome?.deciderName ?? a2aDecided[2], summary, false, t)
    }
  }
  return null
}

/** Null when `text` is not an approval wait or decision notice. */
export function localizeApprovalWaitNotice(
  text: string,
  t: Translate,
  outcome?: ApprovalNoticeOutcome
): string | null {
  return describeApprovalWaitNotice(text, t, outcome)?.text ?? null
}
