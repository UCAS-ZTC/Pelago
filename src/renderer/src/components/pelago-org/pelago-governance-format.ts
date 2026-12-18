// Pure localized formatters for governance proposal/audit actions, human-readable summaries, and JSON snapshots.
import type { Translate } from '@/i18n/use-translate'
import type { PelagoGovernanceAction } from '../../../../shared/ztc-bots/pelago-governance-contract'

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
  'pipeline.gate_approval': 'Approve SOP Pipeline Gate'
}

const APPROVED_PREFIX_RE = /^\[Approved\s+([^\]]+)\]\s*/i
const BACKEND_ENGLISH_TEMPLATE_RE =
  /^(?:Update|Updated|Create|Created|Set|Edit|Edited|Undo|Undid|Upsert|Upserted|Enable|Enabled|Disable|Disabled|Delete|Deleted|Configure|Configured|Assign|Assigned|Approve|Approved|Toggle|Toggled|Remove|Removed|Save|Saved|Modify|Modified)\b/i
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
    case 'department.upsert':
    case 'department.delete':
    case 'department.assign':
    case 'department.memory.set': {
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
  }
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
