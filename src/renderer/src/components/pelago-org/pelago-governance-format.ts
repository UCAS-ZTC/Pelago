// Pure localized formatters for governance proposal/audit actions, human-readable summaries, and JSON snapshots.
import type { Translate } from '@/i18n/use-translate'
import {
  isPelagoExecutionGovernanceAction,
  isPelagoIrreversibleGovernanceAction,
  type PelagoGovernanceAction,
  type PelagoGovernanceAuditRecord,
  type PelagoGovernanceProposalRecord
} from '../../../../shared/ztc-bots/pelago-governance-contract'
import { approvalRequestLabel, approvalRequestTarget } from './pelago-approval-copy'
import {
  extractGovernanceDetailHint,
  parseGovernanceJsonObject,
  type GovernanceDetailInput
} from './pelago-governance-detail-format'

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
  'pipeline.gate_approval': 'Approve SOP Pipeline Gate',
  'im.outbound_file_blocked': 'Blocked IM Outbound File',
  'exec.file_write': 'Write Project / Shared File',
  'exec.file_delete': 'Delete File',
  'exec.git_commit': 'Commit Code Branch',
  'exec.shell': 'Run Terminal Command',
  'exec.mcp_tool': 'Call External MCP Tool',
  'exec.web_access': 'Controlled Web Access',
  'exec.vault_proxy': 'Controlled Vault Proxy',
  'exec.browser_action': 'Controlled Browser Action',
  'exec.a2a_invoke': 'Cross-Team A2A Delegation'
}

const APPROVED_PREFIX_RE = /^\[Approved\s+([^\]]+)\]\s*/i
const BACKEND_ENGLISH_TEMPLATE_RE =
  /^(?:Update|Updated|Create|Created|Set|Edit|Edited|Undo|Undid|Upsert|Upserted|Enable|Enabled|Disable|Disabled|Delete|Deleted|Configure|Configured|Assign|Assigned|Approve|Approved|Toggle|Toggled|Remove|Removed|Save|Saved|Modify|Modified|Write|Written|Run|Ran|Call|Called|Execute|Executed|Commit|Committed|Fetch|Fetched|Search|Searched|Web\s+search|Proxy|Proxied|Click|Clicked|Fill|Filled|Open|Opened|Delegate|Delegated)\b/i

export type GovernanceDisplayInput = GovernanceDetailInput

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
  if (!isPelagoExecutionGovernanceAction(proposal.action)) {
    return false
  }
  if (isPelagoIrreversibleGovernanceAction(proposal.action)) {
    return true
  }
  const payload = parseGovernanceJsonObject(proposal.payloadJson)
  return payload?.irreversible === true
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
      if (!memText) {
        return null
      }
      return memText.length > 360 ? `${memText.slice(0, 359)}…` : memText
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
  if (!raw) {
    return null
  }
  // A command is shown whole: whoever approves it has to see all of it.
  if (typeof payload.command === 'string' && raw === payload.command.trim()) {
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
      : t('ztc.org.audit.reasonIrreversible', 'Irreversible external or terminal execution action.')
  }
  if (/^Terminal commands may have arbitrary side effects/i.test(trimmed)) {
    return irreversibleBannerShown
      ? null
      : t('ztc.org.proposals.impactShell', 'Terminal commands cannot be automatically rolled back.')
  }
  if (/^External MCP\/extension side effects/i.test(trimmed)) {
    return irreversibleBannerShown
      ? null
      : t('ztc.org.proposals.impactMcp', 'External MCP or extension calls cannot be automatically rolled back.')
  }
  if (/^Outbound web (?:requests|search queries)/i.test(trimmed)) {
    return irreversibleBannerShown
      ? null
      : t(
          'ztc.org.proposals.impactWebAccess',
          'Outbound web requests cannot be automatically rolled back once sent; localhost/intranet/metadata targets remain strictly blocked.'
        )
  }
  if (/^Authenticated credential proxy requests/i.test(trimmed)) {
    return irreversibleBannerShown
      ? null
      : t(
          'ztc.org.proposals.impactVaultProxy',
          'Authenticated credential proxy requests call external APIs on your behalf and cannot be rolled back once sent; plaintext tokens are never disclosed to the model.'
        )
  }
  if (/^Browser clicks and form submissions modify state/i.test(trimmed)) {
    return irreversibleBannerShown
      ? null
      : t(
          'ztc.org.proposals.impactBrowserAction',
          'Browser clicks and form submissions modify state on external web applications and cannot be automatically rolled back.'
        )
  }
  if (/^Cross-team A2A delegations send scrubbed task requests/i.test(trimmed)) {
    return irreversibleBannerShown
      ? null
      : t(
          'ztc.org.proposals.impactA2aInvoke',
          'Cross-team A2A delegations send scrubbed requests to an external partner team and cannot be automatically rolled back once dispatched.'
        )
  }
  if (/^A pre-write snapshot will be captured/i.test(trimmed)) {
    return t(
      'ztc.org.proposals.impactFileWrite',
      'A pre-write snapshot will be captured so this file change can be rolled back in 1 click.'
    )
  }
  if (/^File deletion will be snapshotted/i.test(trimmed)) {
    return t(
      'ztc.org.proposals.impactFileDelete',
      'File deletion will be snapshotted prior to removal and can be rolled back if under 2 MB.'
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
      'Main worktree change (cannot be automatically rolled back).'
    )
  }
  if (/^Snapshot exceeded 2 MB limit/i.test(trimmed)) {
    return t(
      'ztc.org.audit.reasonOversized',
      'File exceeded 2 MB snapshot limit (cannot be automatically rolled back).'
    )
  }
  const backupMatch = /^Backup-and-restore rollback(?:\s+of\s+(.+))?$/i.exec(trimmed)
  if (backupMatch) {
    return backupMatch[1]
      ? t(
          'ztc.org.audit.reasonBackupRollbackOf',
          'Conflict-override rollback of {{auditId}} (previous disk copy backed up).',
          { auditId: backupMatch[1].trim() }
        )
      : t(
          'ztc.org.audit.reasonBackupRollback',
          'Conflict-override rollback (previous disk copy backed up).'
        )
  }
  return trimmed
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
  if (after?.irreversible === true && entry.beforeJson === null) {
    return true
  }
  return isPelagoExecutionGovernanceAction(entry.action) && entry.beforeJson === null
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
  const actionLabel = approvalRequestLabel(record, t) ?? labelGovernanceAction(record.action, t)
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
