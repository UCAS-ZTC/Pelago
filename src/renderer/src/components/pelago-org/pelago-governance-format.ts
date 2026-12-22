// Pure localized formatters for governance proposal/audit actions, human-readable summaries, and JSON snapshots.
import type { Translate } from '@/i18n/use-translate'
import {
  isPelagoExecutionGovernanceAction,
  isPelagoIrreversibleGovernanceAction,
  type PelagoGovernanceAction,
  type PelagoGovernanceAuditRecord,
  type PelagoGovernanceProposalRecord
} from '../../../../shared/ztc-bots/pelago-governance-contract'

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
  'exec.file_write': 'Write Project / Shared File',
  'exec.file_delete': 'Delete File',
  'exec.git_commit': 'Commit Code Branch',
  'exec.shell': 'Run Terminal Command',
  'exec.mcp_tool': 'Call External MCP Tool',
  'exec.web_access': 'Controlled Web Access',
  'exec.vault_proxy': 'Controlled Vault Proxy'
}

const APPROVED_PREFIX_RE = /^\[Approved\s+([^\]]+)\]\s*/i
const BACKEND_ENGLISH_TEMPLATE_RE =
  /^(?:Update|Updated|Create|Created|Set|Edit|Edited|Undo|Undid|Upsert|Upserted|Enable|Enabled|Disable|Disabled|Delete|Deleted|Configure|Configured|Assign|Assigned|Approve|Approved|Toggle|Toggled|Remove|Removed|Save|Saved|Modify|Modified|Write|Written|Run|Ran|Call|Called|Execute|Executed|Commit|Committed|Fetch|Fetched|Search|Searched|Web\s+search|Proxy|Proxied)\b/i
const QUOTED_TOKEN_RE = /"([^"\n]{1,64})"/
const GENERIC_TARGET_IDS = new Set(['global', 'shared', 'shared_soul', 'shared_defaults', 'shared_memory'])

export type GovernanceDisplayInput = {
  action: PelagoGovernanceAction
  targetId?: string | null
  summary?: string | null
  payloadJson?: string | null
  beforeJson?: string | null
  afterJson?: string | null
}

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

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw?.trim()) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>
    }
    return null
  } catch {
    return null
  }
}

function readNestedObject(
  obj: Record<string, unknown> | null,
  key: string
): Record<string, unknown> | null {
  const value = obj?.[key]
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  return null
}

function cleanSnippet(value: unknown, maxLen = 48): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const firstLine = value
    .split(/\r?\n/)
    .map((line) => line.replace(/^#+\s*/, '').trim())
    .find((line) => line.length > 0)
  if (!firstLine) {
    return null
  }
  return firstLine.length > maxLen ? `${firstLine.slice(0, maxLen - 1)}…` : firstLine
}

function meaningfulTarget(targetId: string | null | undefined): string | null {
  const trimmed = targetId?.trim() ?? ''
  if (!trimmed || GENERIC_TARGET_IDS.has(trimmed.toLowerCase())) {
    return null
  }
  return trimmed
}

function extractQuotedName(summary: string): string | null {
  const match = QUOTED_TOKEN_RE.exec(summary)
  return match?.[1]?.trim() || null
}

function extractDetailHint(
  record: GovernanceDisplayInput,
  strippedSummary: string,
  t: Translate
): string | null {
  const payload = parseJsonObject(record.payloadJson)
  const after = parseJsonObject(record.afterJson)
  const before = parseJsonObject(record.beforeJson)
  const target = meaningfulTarget(record.targetId)

  switch (record.action) {
    case 'shared_soul.set': {
      const snippet = cleanSnippet(payload?.text) ?? cleanSnippet(after?.text)
      return snippet ?? 'SOUL.md'
    }
    case 'shared_defaults.set': {
      const defaultsObj = readNestedObject(payload, 'defaults') ?? readNestedObject(after, 'defaults')
      const keys = defaultsObj ? Object.keys(defaultsObj).slice(0, 3) : []
      return keys.length > 0 ? keys.join(', ') : null
    }
    case 'shared_memory.edit':
    case 'shared_memory.undo': {
      return (
        cleanSnippet(payload?.topic) ??
        cleanSnippet(payload?.heading) ??
        cleanSnippet(payload?.title) ??
        cleanSnippet(payload?.text) ??
        cleanSnippet(payload?.content) ??
        extractQuotedName(strippedSummary) ??
        target
      )
    }
    case 'event_rule.upsert':
    case 'event_rule.toggle':
    case 'event_rule.delete': {
      const ruleName =
        cleanSnippet(payload?.name) ??
        cleanSnippet(readNestedObject(after, 'rule')?.name) ??
        cleanSnippet(readNestedObject(before, 'rule')?.name) ??
        extractQuotedName(strippedSummary) ??
        target
      if (record.action === 'event_rule.toggle') {
        const enabledVal =
          typeof payload?.enabled === 'boolean'
            ? payload.enabled
            : typeof readNestedObject(after, 'rule')?.enabled === 'boolean'
              ? (readNestedObject(after, 'rule')?.enabled as boolean)
              : null
        if (enabledVal !== null) {
          const stateText = enabledVal
            ? t('ztc.org.summary.enabled', 'Enable')
            : t('ztc.org.summary.disabled', 'Disable')
          return ruleName ? `${ruleName} (${stateText})` : stateText
        }
      }
      return ruleName
    }
    case 'bot.create':
    case 'bot.configure':
    case 'bot.org.assign': {
      const name =
        cleanSnippet(payload?.name) ??
        cleanSnippet(payload?.botName) ??
        cleanSnippet(after?.name) ??
        extractQuotedName(strippedSummary) ??
        /^Configure(?:d)?\s+([^\s(:]+)/i.exec(strippedSummary)?.[1] ??
        /^(?:Update org assignment for|Assigned)\s+([^\s(:]+)/i.exec(strippedSummary)?.[1] ??
        target
      const role =
        cleanSnippet(payload?.role) ??
        cleanSnippet(readNestedObject(after, 'org')?.role) ??
        cleanSnippet(readNestedObject(payload, 'org')?.role)
      if (record.action === 'bot.org.assign' && name && role) {
        return `${name} (${role})`
      }
      return name
    }
    case 'department.memory.set': {
      const deptName =
        cleanSnippet(payload?.name) ??
        cleanSnippet(readNestedObject(after, 'department')?.name) ??
        cleanSnippet(readNestedObject(before, 'department')?.name) ??
        extractQuotedName(strippedSummary) ??
        target
      const factSnippet =
        payload?.op === 'append' ? cleanSnippet(payload?.text, 44) : null
      return deptName && factSnippet ? `${deptName} · ${factSnippet}` : deptName
    }
    case 'department.upsert':
    case 'department.delete':
    case 'department.assign': {
      return (
        cleanSnippet(payload?.name) ??
        cleanSnippet(readNestedObject(after, 'department')?.name) ??
        cleanSnippet(readNestedObject(before, 'department')?.name) ??
        extractQuotedName(strippedSummary) ??
        target
      )
    }
    case 'group_meta.set': {
      const kind = cleanSnippet(payload?.kind) ?? cleanSnippet(after?.kind)
      return kind && target ? `${target} (${kind})` : (target ?? kind)
    }
    case 'pipeline.upsert':
    case 'pipeline.toggle':
    case 'pipeline.delete':
    case 'pipeline.gate_approval': {
      return (
        cleanSnippet(readNestedObject(payload, 'definition')?.name) ??
        cleanSnippet(payload?.name) ??
        cleanSnippet(readNestedObject(after, 'pipeline')?.name) ??
        cleanSnippet(readNestedObject(before, 'pipeline')?.name) ??
        extractQuotedName(strippedSummary) ??
        target
      )
    }
    case 'exec.file_write':
    case 'exec.file_delete': {
      return (
        cleanSnippet(payload?.displayPath, 64) ??
        cleanSnippet(after?.displayPath, 64) ??
        cleanSnippet(before?.displayPath, 64) ??
        target
      )
    }
    case 'exec.git_commit': {
      const branch = cleanSnippet(after?.branch, 40) ?? cleanSnippet(before?.branch, 40)
      const subj = cleanSnippet(after?.commitSubject, 48)
      if (branch && subj) {
        return `${branch} · ${subj}`
      }
      return branch ?? cleanSnippet(payload?.command, 56) ?? target
    }
    case 'exec.shell': {
      return cleanSnippet(payload?.command, 64) ?? cleanSnippet(after?.command, 64) ?? target
    }
    case 'exec.mcp_tool': {
      const srv = cleanSnippet(payload?.mcpServer, 32) ?? cleanSnippet(after?.server, 32)
      const tool = cleanSnippet(payload?.mcpTool, 40) ?? cleanSnippet(after?.tool, 40)
      return srv && tool ? `${srv}/${tool}` : target
    }
    case 'exec.web_access': {
      return (
        cleanSnippet(payload?.url, 72) ??
        cleanSnippet(payload?.query, 64) ??
        cleanSnippet(payload?.domain, 48) ??
        cleanSnippet(after?.url, 72) ??
        cleanSnippet(after?.query, 64) ??
        cleanSnippet(after?.domain, 48) ??
        target
      )
    }
    case 'exec.vault_proxy': {
      const method = cleanSnippet(payload?.httpMethod, 12) ?? cleanSnippet(after?.httpMethod, 12)
      const label =
        cleanSnippet(payload?.vaultEntryLabel, 36) ?? cleanSnippet(after?.vaultEntryLabel, 36)
      const host =
        cleanSnippet(payload?.domain, 48) ??
        cleanSnippet(after?.domain, 48) ??
        cleanSnippet(payload?.url, 64) ??
        cleanSnippet(after?.url, 64)
      if (method && host && label) {
        return `${method} ${host} · ${label}`
      }
      if (host && label) {
        return `${host} · ${label}`
      }
      return host ?? label ?? target
    }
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
  const payload = parseJsonObject(proposal.payloadJson)
  return payload?.irreversible === true
}

export function extractExecutionProposalPreview(
  proposal: Pick<PelagoGovernanceProposalRecord, 'payloadJson'> &
    Partial<Pick<PelagoGovernanceProposalRecord, 'action'>>
): string | null {
  const payload = parseJsonObject(proposal.payloadJson)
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
      : t(
          'ztc.org.audit.reasonIrreversible',
          'Irreversible external or terminal execution action.'
        )
  }
  if (/^Terminal commands may have arbitrary side effects/i.test(trimmed)) {
    return irreversibleBannerShown
      ? null
      : t('ztc.org.proposals.impactShell', 'Terminal commands cannot be automatically rolled back.')
  }
  if (/^External MCP\/extension side effects/i.test(trimmed)) {
    return irreversibleBannerShown
      ? null
      : t(
          'ztc.org.proposals.impactMcp',
          'External MCP or extension calls cannot be automatically rolled back.'
        )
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
  return trimmed
}

export function isAuditEntryIrreversible(entry: PelagoGovernanceAuditRecord): boolean {
  if (isPelagoIrreversibleGovernanceAction(entry.action)) {
    return true
  }
  const before = parseJsonObject(entry.beforeJson)
  if (before?.irreversible === true) {
    return true
  }
  const after = parseJsonObject(entry.afterJson)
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
  const actionLabel = labelGovernanceAction(record.action, t)
  const raw = record.summary?.trim() ?? ''
  const approvedMatch = APPROVED_PREFIX_RE.exec(raw)
  const approvedProposalId = approvedMatch?.[1]?.trim() ?? null
  const stripped = approvedMatch ? raw.slice(approvedMatch[0].length).trim() : raw
  const detailHint = extractDetailHint(record, stripped, t)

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
