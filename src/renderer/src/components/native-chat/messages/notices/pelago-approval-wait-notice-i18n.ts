// The in-chat "waiting for approval" line. The host's summary is an English sentence, so the request is
// named by its localized label and only its target (a path, a command, a site) is kept from the summary.
import type { Translate } from '@/i18n/use-translate'
import {
  PELAGO_GOVERNANCE_ACTIONS,
  type PelagoGovernanceAction
} from '../../../../../../shared/ztc-bots/pelago-governance-contract'
import { approvalRequestLabel } from '../../../pelago-org/pelago-approval-copy'
import { labelGovernanceAction } from '../../../pelago-org/pelago-governance-format'

const APPROVAL_WAIT_RE = /^Waiting for Founder approval \(([^)]+)\): ([\s\S]+?)\.$/
const MANAGER_WAIT_RE = /^Waiting for manager "([^"\n]+)" to approve \(([^)]+)\): ([\s\S]+?)\.$/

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

/** Null when `text` is not an approval wait. */
export function localizeApprovalWaitNotice(text: string, t: Translate): string | null {
  const manager = MANAGER_WAIT_RE.exec(text)
  if (manager?.[1] && manager[2] && manager[3]) {
    return t(
      'pelago.direct.waitingManagerNotice',
      'Asked {{name}} to approve this step: {{summary}}.',
      { name: manager[1], summary: waitSummary(manager[2], manager[3], t) }
    )
  }
  const match = APPROVAL_WAIT_RE.exec(text)
  if (!match?.[1] || !match[2]) {
    return null
  }
  return t(
    'pelago.direct.waitingApprovalNotice',
    'This step needs your approval: {{summary}}.',
    { summary: waitSummary(match[1], match[2], t) }
  )
}
