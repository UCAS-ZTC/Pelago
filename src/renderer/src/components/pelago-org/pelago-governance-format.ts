// Pure localized formatters for governance proposal/audit actions, human-readable summaries, and JSON snapshots.
import type { Translate } from '@/i18n/use-translate'
import {
  isPelagoExecutionGovernanceAction,
  isPelagoIrreversibleGovernanceAction,
  type PelagoGovernanceAction,
  type PelagoGovernanceAuditRecord,
  type PelagoGovernanceProposalRecord
} from '../../../../shared/ztc-bots/pelago-governance-contract'
import { approvalRequestLabel, approvalRequestTarget, otherEngineReason } from './pelago-approval-copy'
import { formatEmployeeUndoAuditReason, isEmployeeUndoAuditRecord } from './pelago-audit-undo-format'
import { extractGovernanceDetailHint, parseGovernanceJsonObject, type GovernanceDetailInput } from './pelago-governance-detail-format'

export { extractShellWorkspaceChanges } from './pelago-governance-detail-format'

const ACTION_FALLBACKS: Record<PelagoGovernanceAction, string> = {
  'shared_soul.set': 'Update Shared SOUL',
  'shared_defaults.set': 'Update Shared Defaults',
  'shared_memory.edit': 'Edit Shared Memory',
  'shared_memory.undo': 'Undo Shared Memory',
  'event_rule.upsert': 'Save Event Rule',
  'event_rule.toggle': 'Toggle Event Rule',
  'event_rule.delete': 'Delete Event Rule',
  'bot.org.assign': 'Update Org Assignment',
  'bot.configure': 'Configure Bot',
  'bot.private_memory.write': 'Update Subordinate Private Memory',
  'bot.private_skill.write': 'Update Subordinate Private Skill',
  'bot.create': 'Create Subordinate Bot',
  'department.upsert': 'Save Department',
  'department.delete': 'Delete Department',
  'department.assign': 'Assign Department Members',
  'department.memory.set': 'Update Department Memory',
  'group_meta.set': 'Update Channel Type',
  'pipeline.upsert': 'Save SOP Pipeline',
  'pipeline.toggle': 'Toggle SOP Pipeline',
  'pipeline.delete': 'Delete SOP Pipeline',
  'pipeline.gate_approval': 'Decide whether an SOP pipeline continues',
  'company_tool.save': 'Save a tool for the company',
  'im.outbound_file_blocked': 'Blocked IM Outbound File',
  'exec.file_write': 'Write Project / Shared File',
  'exec.file_delete': 'Delete File',
  'exec.git_commit': 'Commit Code Branch',
  'exec.shell': 'Run Terminal Command',
  'exec.mcp_tool': 'Call External MCP Tool',
  'exec.web_access': 'Controlled Web Access',
  'exec.vault_proxy': 'Controlled Vault Proxy',
  'exec.server': 'Run a Command on a Server',
  'exec.browser_action': 'Controlled Browser Action',
  'exec.a2a_invoke': 'Cross-Team A2A Delegation'
}

const APPROVED_PREFIX_RE = /^\[Approved\s+([^\]]+)\]\s*/i
const BACKEND_ENGLISH_TEMPLATE_RE =
  /^(?:Update|Updated|Create|Created|Set|Edit|Edited|Undo|Undid|Upsert|Upserted|Enable|Enabled|Disable|Disabled|Delete|Deleted|Configure|Configured|Assign|Assigned|Approve|Approved|Toggle|Toggled|Remove|Removed|Save|Saved|Modify|Modified|Write|Written|Run|Ran|Call|Called|Execute|Executed|Commit|Committed|Fetch|Fetched|Search|Searched|Web\s+search|Proxy|Proxied|Click|Clicked|Fill|Filled|Open|Opened|Delegate|Delegated)\b/i

export type GovernanceDisplayInput = GovernanceDetailInput & { actorBotName?: string | null }

export function labelGovernanceAction(action: PelagoGovernanceAction, t: Translate): string {
  return t(`ztc.org.actions.${action}`, ACTION_FALLBACKS[action] ?? action)
}

export function formatGovernanceDateTime(ms: number, locale: string): string {
  try {
    return new Date(ms).toLocaleString(locale, {
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
  } catch {
    return String(ms)
  }
}

export function formatPrettyJson(raw: string | null): string {
  if (!raw) {
    return '—'
  }
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}

export function isGovernanceProposalIrreversible(
  proposal: Pick<PelagoGovernanceProposalRecord, 'action' | 'payloadJson'>
): boolean {
  if (!isPelagoExecutionGovernanceAction(proposal.action)) { return false }
  if (isPelagoIrreversibleGovernanceAction(proposal.action)) { return true }
  return parseGovernanceJsonObject(proposal.payloadJson)?.irreversible === true
}

export function extractExecutionProposalPreview(
  proposal: Pick<PelagoGovernanceProposalRecord, 'payloadJson'> &
    Partial<Pick<PelagoGovernanceProposalRecord, 'action'>>
): string | null {
  const payload = parseGovernanceJsonObject(proposal.payloadJson)
  if (!payload) {
    return null
  }
  if (payload.kind !== 'exec_approval') {
    if (
      proposal.action === 'shared_memory.edit' ||
      proposal.action === 'department.memory.set' ||
      payload.source === 'combat_memory_consolidation'
    ) {
      const memText =
        typeof payload.text === 'string' && payload.text.trim()
          ? payload.text.trim()
          : typeof payload.content === 'string' && payload.content.trim()
            ? payload.content.trim()
            : null
      return memText && memText.length > 360 ? `${memText.slice(0, 359)}…` : memText
    }
    return null
  }
  const vaultMethod =
    typeof payload.httpMethod === 'string' && payload.httpMethod.trim()
      ? payload.httpMethod.trim()
      : ''
  const vaultLabel =
    typeof payload.vaultEntryLabel === 'string' && payload.vaultEntryLabel.trim()
      ? payload.vaultEntryLabel.trim()
      : ''
  const raw =
    typeof payload.command === 'string' && payload.command.trim()
      ? payload.command.trim()
      : proposal.action === 'exec.browser_action' &&
          typeof payload.argsPreview === 'string' &&
          payload.argsPreview.trim()
        ? payload.argsPreview.trim()
        : proposal.action === 'exec.a2a_invoke' &&
            typeof payload.argsPreview === 'string' &&
            payload.argsPreview.trim()
          ? payload.argsPreview.trim()
        : proposal.action === 'exec.vault_proxy' &&
          typeof payload.url === 'string' &&
          payload.url.trim()
        ? `${vaultMethod || 'GET'} ${payload.url.trim()}${vaultLabel ? ` [${vaultLabel}]` : ''}`
        : typeof payload.url === 'string' && payload.url.trim()
          ? payload.url.trim()
          : typeof payload.query === 'string' && payload.query.trim()
            ? payload.query.trim()
            : typeof payload.diffPreview === 'string' && payload.diffPreview.trim()
              ? payload.diffPreview.trim()
              : typeof payload.displayPath === 'string' && payload.displayPath.trim()
                ? payload.displayPath.trim()
                : typeof payload.argsPreview === 'string' && payload.argsPreview.trim()
                  ? payload.argsPreview.trim()
                  : null
  // A command is shown whole: whoever approves it has to see all of it.
  if (!raw || (typeof payload.command === 'string' && raw === payload.command.trim())) {
    return raw
  }
  return raw.length > 420 ? `${raw.slice(0, 419)}…` : raw
}

export function formatGovernanceReason(
  reason: string | null | undefined,
  irreversibleBannerShown: boolean,
  t: Translate
): string | null {
  const trimmed = reason?.trim() ?? ''
  if (!trimmed) {
    return null
  }
  if (/^Irreversible external execution action$/i.test(trimmed)) {
    return irreversibleBannerShown
      ? null
      : t('ztc.org.audit.reasonIrreversible', 'Ran a command or an external tool.')
  }
  if (/^Terminal commands may have arbitrary side effects/i.test(trimmed)) {
    return irreversibleBannerShown
      ? null
      : t('ztc.org.proposals.impactShell', 'What a terminal command changes cannot be undone automatically.')
  }
  if (/^External MCP\/extension side effects/i.test(trimmed)) {
    return irreversibleBannerShown
      ? null
      : t('ztc.org.proposals.impactMcp', 'What an external tool changes cannot be undone automatically.')
  }
  if (/^Outbound web (?:requests|search queries)/i.test(trimmed)) {
    return irreversibleBannerShown
      ? null
      : t(
          'ztc.org.proposals.impactWebAccess',
          'A web request cannot be taken back once it is sent. Addresses on this computer and your local network are always blocked.'
        )
  }
  if (/^Authenticated credential proxy requests/i.test(trimmed)) {
    return irreversibleBannerShown
      ? null
      : t(
          'ztc.org.proposals.impactVaultProxy',
          'Calls an outside service in your name with a saved password or key. It cannot be taken back once sent. The AI model never sees the password or key.'
        )
  }
  if (/^Browser clicks and form submissions modify state/i.test(trimmed)) {
    return irreversibleBannerShown
      ? null
      : t(
          'ztc.org.proposals.impactBrowserAction',
          'Clicks and forms on a website take effect there and cannot be undone automatically.'
        )
  }
  if (/^Cross-team A2A delegations send scrubbed task requests/i.test(trimmed)) {
    return irreversibleBannerShown
      ? null
      : t(
          'ztc.org.proposals.impactA2aInvoke',
          'Sends the task to an outside team, with secrets removed first. It cannot be taken back once sent.'
        )
  }
  if (/^A pre-write snapshot will be captured/i.test(trimmed)) {
    return t(
      'ztc.org.proposals.impactFileWrite',
      'A backup is kept first, so you can undo this change with one click.'
    )
  }
  if (/^File deletion will be snapshotted/i.test(trimmed)) {
    return t(
      'ztc.org.proposals.impactFileDelete',
      'A backup is kept first if the file is under 2 MB, so you can restore it with one click.'
    )
  }
  if (/^Creates a local commit on the isolated branch/i.test(trimmed)) {
    return t(
      'ztc.org.proposals.impactGitCommit',
      'Creates a local commit on the isolated branch (safely revertible via Audit Rollback; never pushes to main).'
    )
  }
  if (/^Main worktree change \(irreversible\)$/i.test(trimmed)) {
    return t(
      'ztc.org.audit.reasonMainWorktree',
      'Changed the main project folder. This cannot be undone automatically; please check it yourself.'
    )
  }
  if (/^Snapshot exceeded 2 MB limit/i.test(trimmed)) {
    return t(
      'ztc.org.audit.reasonOversized',
      'The file is over 2 MB, so no backup was kept and it cannot be undone automatically.'
    )
  }
  const backupMatch = /^Backup-and-restore rollback(?:\s+of\s+(.+))?$/i.exec(trimmed)
  if (backupMatch) {
    return backupMatch[1]
      ? t(
          'ztc.org.audit.reasonBackupRollbackOf',
          'Undid {{auditId}} over a later change (that version was backed up first).',
          { auditId: backupMatch[1].trim() }
        )
      : t(
          'ztc.org.audit.reasonBackupRollback',
          'Undone over a later change (that version was backed up first).'
        )
  }
  return formatEmployeeUndoAuditReason(trimmed, t) ?? otherEngineReason(trimmed, t) ?? trimmed
}

export function isAuditEntryIrreversible(entry: PelagoGovernanceAuditRecord): boolean {
  if (isPelagoIrreversibleGovernanceAction(entry.action)) {
    return true
  }
  const before = parseGovernanceJsonObject(entry.beforeJson)
  if (before?.irreversible === true) {
    return true
  }
  const after = parseGovernanceJsonObject(entry.afterJson)
  return (
    entry.beforeJson === null &&
    (after?.irreversible === true || isPelagoExecutionGovernanceAction(entry.action))
  )
}

export function formatGovernanceRecordDisplay(
  record: GovernanceDisplayInput,
  t: Translate
): {
  actionLabel: string
  title: string
  summary: string
  detailHint: string | null
  approvedProposalId: string | null
} {
  const actionLabel = isEmployeeUndoAuditRecord(record)
    ? t('ztc.org.audit.undoActionLabel', 'Restore earlier file')
    : (approvalRequestLabel(record, t) ?? labelGovernanceAction(record.action, t))
  const raw = record.summary?.trim() ?? ''
  const approvedMatch = APPROVED_PREFIX_RE.exec(raw)
  const approvedProposalId = approvedMatch?.[1]?.trim() ?? null
  const stripped = approvedMatch ? raw.slice(approvedMatch[0].length).trim() : raw
  const detailHint = approvalRequestTarget(record) ?? extractGovernanceDetailHint(record, stripped, t)

  let title: string
  if (detailHint) {
    title = `${actionLabel} · ${detailHint}`
  } else if (stripped && !BACKEND_ENGLISH_TEMPLATE_RE.test(stripped)) {
    title = stripped.startsWith(actionLabel) ? stripped : `${actionLabel} · ${stripped}`
  } else {
    title = actionLabel
  }

  const summary = approvedProposalId
    ? t('ztc.org.audit.approvedPrefix', 'Approved · {{text}}', { text: title })
    : title

  return { actionLabel, title, summary, detailHint, approvedProposalId }
}
