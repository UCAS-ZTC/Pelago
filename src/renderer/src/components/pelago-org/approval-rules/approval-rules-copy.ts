// What the page of approval rules says about each of the three ways to approve. Every sentence here describes what
// the main process does; the file that decides is named beside it, and both have to change together.
import {
  Building2,
  CreditCard,
  FilePen,
  FileX,
  FolderLock,
  Globe,
  KeyRound,
  MessageSquare,
  MonitorCog,
  Plug,
  Send,
  Server,
  SquareTerminal,
  type LucideIcon
} from 'lucide-react'
import type { Translate } from '@/i18n/use-translate'
import type { PelagoGovernancePolicy } from '../../../../../shared/ztc-bots/pelago-org-schema'

export type ApprovalMatter = { id: string; icon: LucideIcon; text: string }

export type ApprovalRulesCopy = {
  /** What holds now, above the list. */
  title: string
  matters: readonly ApprovalMatter[]
  /** Under the three choices. */
  description: string
  /** Who else may answer a request. */
  approvers: string
  notes: readonly { id: string; text: string }[]
}

/** The same three names stand on the Organization page. */
export function approvalMethodName(policy: PelagoGovernancePolicy, t: Translate): string {
  switch (policy) {
    case 'autonomous':
      return t('ztc.org.policy.shortAutonomous', 'Employees decide')
    case 'balanced':
      return t('ztc.org.policy.shortBalanced', 'Ask if important')
    case 'approval':
      return t('ztc.org.policy.shortApproval', 'Ask every time')
  }
}

/** The short form; `managersNote` says which requests these are. */
function managersMayAnswer(t: Translate): string {
  return t(
    'pelago.approvalRules.approvers.short',
    'Superior managers can answer some requests for you. All others come to you.'
  )
}

/** pelago-approval-managers.ts `managerMayAnswer`; pelago-approval-desk.ts for the time a manager has. */
function managersNote(t: Translate): { id: string; text: string } {
  return {
    id: 'managers',
    text: t(
      'pelago.approvalRules.approvers.managers',
      'In assigned and scheduled tasks, a superior manager can answer for you: reading a file or folder outside the assigned ones, deleting a file that can be restored, using a tool that was not assigned and is not reserved for you, and skipping a required step. The last two also apply to workflows. The head of a department can answer additions to its memory. A request that is not answered in time comes to you, and so do all other requests.'
    )
  }
}

/** pelago-chief-company-config-gate.ts. */
function companySettingsNote(chief: string, t: Translate): { id: string; text: string } {
  return {
    id: 'company',
    text: t(
      'pelago.approvalRules.note.company',
      'Company settings: the {{chief}} can change most of them directly when you ask for it in the chat. In scheduled or assigned tasks, and after reading outside content, the {{chief}} asks you first.',
      { chief }
    )
  }
}

/** pelago-governed-engines.ts. */
function otherProgramsNote(t: Translate): { id: string; text: string } {
  return {
    id: 'programs',
    text: t(
      'pelago.approvalRules.note.programs',
      'These rules apply to employees who run on Pelago, Antigravity or Codex. Employees on other programs ask by the permission setting of that program.'
    )
  }
}

/** pelago-direct-owner-matters.ts `decidedWithoutTheOwner`: only five kinds of matter reach the owner. */
function balancedCopy(chief: string, t: Translate): ApprovalRulesCopy {
  return {
    title: t(
      'pelago.approvalRules.balanced.title',
      'Employees decide on ordinary work. These five kinds of matter are put to you first.'
    ),
    matters: [
      {
        id: 'send',
        icon: Send,
        text: t('pelago.approvalRules.balanced.send', 'Publishing, or sending to people outside the company')
      },
      { id: 'pay', icon: CreditCard, text: t('pelago.approvalRules.balanced.pay', 'Paying') },
      {
        id: 'delete',
        icon: FileX,
        text: t(
          'pelago.approvalRules.balanced.delete',
          'Deleting or changing what belongs to others, or deleting what cannot be restored'
        )
      },
      {
        id: 'system',
        icon: MonitorCog,
        text: t(
          'pelago.approvalRules.balanced.system',
          'Changing a server, installing software or changing system settings'
        )
      },
      {
        // pelago-direct-mcp-readonly.ts: an assigned tool server asks as well before it changes something.
        id: 'access',
        icon: KeyRound,
        text: t(
          'pelago.approvalRules.balanced.access',
          'Changing something with an external tool, or using a tool, folder or right that was not assigned'
        )
      }
    ],
    description: t(
      'pelago.approvalRules.balanced.description',
      'This is the default. What is listed under “Permissions granted” is not asked about again.'
    ),
    approvers: managersMayAnswer(t),
    notes: [
      managersNote(t),
      {
        // pelago-owner-said-so.ts; pelago-direct-browser-boundary.ts and the vault call ask in any case.
        id: 'own-words',
        text: t(
          'pelago.approvalRules.note.ownWords',
          'Publishing, sending, deleting and server changes: if your own words name the target, they count as your approval. Orders and payments on web pages, and changes through saved services, are still put to you.'
        )
      },
      {
        id: 'unclear',
        text: t(
          'pelago.approvalRules.note.unclear',
          'Steps Pelago cannot read, and reading files with passwords or keys, are refused without asking you.'
        )
      },
      companySettingsNote(chief, t),
      {
        // pelago-direct-governance-policy.ts, pelago-direct-mcp-readonly.ts, employee-action-desk.ts.
        id: 'full-access',
        text: t(
          'pelago.approvalRules.note.fullAccess',
          'If a chat has the permission “Full access”, commands and external tools are not asked about. Employees on Antigravity or Codex then also read and change files outside the assigned folders without asking.'
        )
      },
      otherProgramsNote(t)
    ]
  }
}

/** pelago-direct-governance-policy.ts lets the step through; what then still asks is listed. */
function autonomousCopy(chief: string, t: Translate): ApprovalRulesCopy {
  return {
    title: t(
      'pelago.approvalRules.autonomous.title',
      'Employees decide on their own. These matters are still put to you first.'
    ),
    matters: [
      {
        // pelago-direct-browser-governance.ts: what counts as high-risk.
        id: 'web-pay',
        icon: CreditCard,
        text: t(
          'pelago.approvalRules.autonomous.webPay',
          'Ordering, paying or closing an account on a web page, or typing into a form and submitting it at once'
        )
      },
      {
        // pelago-direct-tool-policy.ts `read_secret`.
        id: 'secret',
        icon: KeyRound,
        text: t('pelago.approvalRules.autonomous.secret', 'Opening files that hold passwords or keys')
      },
      {
        // pelago-direct-external-access-gate.ts.
        id: 'outside',
        icon: FolderLock,
        text: t(
          'pelago.approvalRules.autonomous.outside',
          'Reading, changing or deleting files outside the assigned folders'
        )
      },
      {
        // pelago-direct-server-governance.ts `serverCallAsks`; pelago-direct-vault-policy.ts.
        id: 'server',
        icon: Server,
        text: t(
          'pelago.approvalRules.autonomous.server',
          'Changing something through a saved service, or on a server marked “{{mark}}”',
          { mark: t('pelago.companyTool.table.asks', 'Changes need approval') }
        )
      },
      {
        // pelago-direct-a2a-governance.ts.
        id: 'partner',
        icon: Send,
        text: t(
          'pelago.approvalRules.autonomous.partner',
          'Handing work to an outside team, for employees without management rights'
        )
      },
      {
        // pelago-direct-tool-policy.ts, pelago-direct-mcp-meta.ts, pelago-direct-browser-policy.ts.
        id: 'chat-permission',
        icon: SquareTerminal,
        text: t(
          'pelago.approvalRules.autonomous.chatPermission',
          'Commands that change something, deletions, actions on web pages and changes with external tools: whether they ask depends on the permission of the chat'
        )
      }
    ],
    description: t(
      'pelago.approvalRules.autonomous.description',
      'Employees change files in their own folder, search the web and look things up without asking. What is listed under “Permissions granted” is not asked about again, except commands right after reading outside content.'
    ),
    approvers: managersMayAnswer(t),
    notes: [
      managersNote(t),
      companySettingsNote(chief, t),
      {
        id: 'full-access',
        text: t(
          'pelago.approvalRules.note.fullAccessAutonomous',
          'If a chat has the permission “Full access”, commands, deletions and external tools are not asked about, and employees on Pelago call saved services without asking. Employees on Antigravity or Codex then also read and change files outside the assigned folders, and files with passwords or keys, without asking.'
        )
      },
      otherProgramsNote(t)
    ]
  }
}

/** pelago-direct-governance-policy.ts, mode `approval`. */
function approvalCopy(t: Translate): ApprovalRulesCopy {
  return {
    title: t('pelago.approvalRules.approval.title', 'These matters are put to you first, every time.'),
    matters: [
      {
        id: 'files',
        icon: FilePen,
        text: t('pelago.approvalRules.approval.files', 'Creating, changing or deleting files')
      },
      {
        id: 'commands',
        icon: SquareTerminal,
        text: t('pelago.approvalRules.approval.commands', 'Running commands that do more than look')
      },
      {
        // pelago-direct-web-governance.ts, pelago-direct-browser-governance.ts.
        id: 'web',
        icon: Globe,
        text: t(
          'pelago.approvalRules.approval.web',
          'Searching the web, fetching a page, clicking or typing on a page'
        )
      },
      {
        id: 'tools',
        icon: Plug,
        text: t(
          'pelago.approvalRules.approval.tools',
          'Using external tools, saved services or servers, also just to look something up'
        )
      },
      {
        id: 'send',
        icon: MessageSquare,
        text: t(
          'pelago.approvalRules.approval.send',
          'Sending files to a chat app, or handing work to an outside team'
        )
      },
      {
        // pelago-governance-gate.ts; pelago-direct-governance-rules.ts for scheduled tasks.
        id: 'company',
        icon: Building2,
        text: t(
          'pelago.approvalRules.approval.company',
          'Changing company settings, scheduled tasks, event rules or workflows'
        )
      }
    ],
    description: t(
      'pelago.approvalRules.approval.description',
      'Not asked about: looking at files in the assigned folders, opening a page in the built-in browser, and messages and tasks between employees. “Permissions granted” has no effect.'
    ),
    approvers: t(
      'pelago.approvalRules.approvers.ownerOnly',
      'Superior managers cannot approve for you here. Every request comes to you.'
    ),
    notes: [
      {
        // bot-chat-session-start.ts starts new chats with "Ask for approval"; employee-action-desk.ts.
        id: 'chat-start',
        text: t(
          'pelago.approvalRules.note.strictChats',
          'New chats start with the permission “Ask for approval”. If you then set a chat of an employee on Antigravity or Codex to “Full access”, that employee runs commands and changes files without asking.'
        )
      },
      otherProgramsNote(t)
    ]
  }
}

export function approvalRulesCopy(
  policy: PelagoGovernancePolicy,
  chief: string,
  t: Translate
): ApprovalRulesCopy {
  switch (policy) {
    case 'balanced':
      return balancedCopy(chief, t)
    case 'autonomous':
      return autonomousCopy(chief, t)
    case 'approval':
      return approvalCopy(t)
  }
}
