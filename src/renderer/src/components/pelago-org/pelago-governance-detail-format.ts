// Pure detail-hint & shell workspace-change extractors for pelago-governance-format.ts.
import type { Translate } from '@/i18n/use-translate'
import { formatAutomationLimitsChangesList } from '../../../../shared/ztc-bots/pelago-automation-limits-approval-copy'
import type { PelagoGovernanceAction } from '../../../../shared/ztc-bots/pelago-governance-contract'
import { skillAudienceChangeWords } from './pelago-skill-audience-words'

const QUOTED_TOKEN_RE = /"([^"\n]{1,64})"/
/** The summary of a suggested note, as `pelago-combat-memory-proposals.ts` writes it. */
const SUGGESTED_NOTE_RE = /^Suggest department memory for ([^:]+): (.+)$/
const GENERIC_TARGET_IDS = new Set([
  'global',
  'shared',
  'shared_soul',
  'shared_defaults',
  'shared_memory'
])

export type GovernanceDetailInput = {
  action: PelagoGovernanceAction
  targetId?: string | null
  summary?: string | null
  payloadJson?: string | null
  beforeJson?: string | null
  afterJson?: string | null
}

export function parseGovernanceJsonObject(
  raw: string | null | undefined
): Record<string, unknown> | null {
  if (!raw?.trim()) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function readNestedObject(
  obj: Record<string, unknown> | null,
  key: string
): Record<string, unknown> | null {
  const value = obj?.[key]
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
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

function departmentName(...snapshots: (Record<string, unknown> | null)[]): string | null {
  const [payload, ...others] = snapshots
  const names = [payload?.name, ...others.map((entry) => readNestedObject(entry, 'department')?.name)]
  return names.map((name) => cleanSnippet(name)).find((name) => name !== null) ?? null
}

function extractQuotedName(summary: string): string | null {
  const match = QUOTED_TOKEN_RE.exec(summary)
  return match?.[1]?.trim() || null
}

export function extractGovernanceDetailHint(
  record: GovernanceDetailInput,
  strippedSummary: string,
  t: Translate
): string | null {
  const payload = parseGovernanceJsonObject(record.payloadJson)
  const after = parseGovernanceJsonObject(record.afterJson)
  const before = parseGovernanceJsonObject(record.beforeJson)
  const target = meaningfulTarget(record.targetId)

  switch (record.action) {
    case 'shared_soul.set':
      return cleanSnippet(payload?.text) ?? cleanSnippet(after?.text) ?? 'SOUL.md'
    case 'shared_defaults.set': {
      const defaultsObj = readNestedObject(payload, 'defaults') ?? readNestedObject(after, 'defaults')
      const keys = defaultsObj ? Object.keys(defaultsObj).slice(0, 3) : []
      return skillAudienceChangeWords(strippedSummary, t) ?? (keys.join(', ') || null)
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
    case 'bot.private_memory.write':
    case 'bot.private_skill.write':
    case 'bot.org.assign': {
      const name =
        cleanSnippet(payload?.targetBotName) ??
        cleanSnippet(payload?.name) ??
        cleanSnippet(payload?.botName) ??
        cleanSnippet(after?.name) ??
        extractQuotedName(strippedSummary) ??
        /^(?:Configure(?:d)?|Write|Updated)\s+([^\s(:]+)/i.exec(strippedSummary)?.[1] ??
        /^(?:Update org assignment for|Assigned)\s+([^\s(:]+)/i.exec(strippedSummary)?.[1] ??
        target
      const targetLabel =
        cleanSnippet(payload?.targetLabel, 48) ?? cleanSnippet(after?.targetLabel, 48)
      if (
        (record.action === 'bot.private_memory.write' ||
          record.action === 'bot.private_skill.write') &&
        name &&
        targetLabel
      ) {
        return `${name} · ${targetLabel}`
      }
      const role =
        cleanSnippet(payload?.role) ??
        cleanSnippet(readNestedObject(after, 'org')?.role) ??
        cleanSnippet(readNestedObject(payload, 'org')?.role)
      return record.action === 'bot.org.assign' && name && role ? `${name} (${role})` : name
    }
    case 'department.memory.set': {
      const [, place, note] = SUGGESTED_NOTE_RE.exec(strippedSummary) ?? []
      const deptName =
        departmentName(payload, after, before) ??
        place ??
        extractQuotedName(strippedSummary) ??
        target
      const factSnippet = cleanSnippet(payload?.op === 'append' ? payload.text : note, 44)
      return deptName && factSnippet ? `${deptName} · ${factSnippet}` : deptName
    }
    case 'department.upsert':
    case 'department.delete':
    case 'department.assign':
      return departmentName(payload, after, before) ?? extractQuotedName(strippedSummary) ?? target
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
    case 'company_tool.save':
      return cleanSnippet(readNestedObject(payload, 'draft')?.name) ?? target
    case 'automation.limits.update': {
      const name = cleanSnippet(payload?.automationName) ?? extractQuotedName(strippedSummary) ?? target
      const detail = payload ? formatAutomationLimitsChangesList(payload, t) : null
      return name && detail ? `${name} · ${detail}` : (name ?? detail)
    }
    case 'automation.emergency_stop':
      return cleanSnippet(payload?.reason, 72) ?? target
    case 'automation.emergency_resume': {
      const heldCount = typeof payload?.heldCount === 'number' ? payload.heldCount : 0
      const mode = payload?.resumeHeldMode
      const heldPart =
        heldCount > 0 && mode === 'sequential'
          ? t(
              'automations.emergencyStop.proposalCatchUpHeld',
              'Catch up {{count}} held items one by one',
              { count: heldCount }
            )
          : heldCount > 0 && mode === 'discard'
            ? t('automations.emergencyStop.proposalSkipHeld', 'Skip {{count}} held items', {
                count: heldCount
              })
            : null
      const reasonPart = cleanSnippet(payload?.reason, 48)
      return [heldPart, reasonPart].filter(Boolean).join(' · ') || target
    }
    case 'approval.matter_request':
      return cleanSnippet(payload?.displayTarget, 72) ?? cleanSnippet(payload?.what, 72) ?? target
    case 'im.outbound_file_blocked': {
      const fileName = cleanSnippet(after?.fileName, 64) ?? extractQuotedName(strippedSummary) ?? target
      const category = cleanSnippet(after?.category, 32)
      return fileName && category ? `${fileName} (${category})` : fileName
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
      return branch && subj ? `${branch} · ${subj}` : (branch ?? cleanSnippet(payload?.command, 56) ?? target)
    }
    case 'exec.server':
      return target
    case 'exec.shell':
      return cleanSnippet(payload?.command, 64) ?? cleanSnippet(after?.command, 64) ?? target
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
      return host && label ? `${host} · ${label}` : (host ?? label ?? target)
    }
    case 'exec.browser_action': {
      const host =
        cleanSnippet(payload?.domain, 48) ??
        cleanSnippet(after?.domain, 48) ??
        cleanSnippet(payload?.url, 64) ??
        cleanSnippet(after?.url, 64)
      const firstPreviewLine = cleanSnippet(payload?.argsPreview, 48)
      const elLabel = cleanSnippet(after?.elementLabel, 48) ?? cleanSnippet(after?.ref, 16) ?? firstPreviewLine
      if (host && elLabel) {
        return `${host} · ${elLabel}`
      }
      return host ?? elLabel ?? target
    }
    case 'exec.a2a_invoke': {
      const peerName =
        cleanSnippet(payload?.peerName, 48) ??
        cleanSnippet(after?.peerName, 48) ??
        cleanSnippet(payload?.peerId, 48) ??
        cleanSnippet(after?.peerId, 48)
      const skill = cleanSnippet(payload?.skillId, 40) ?? cleanSnippet(after?.skillId, 40)
      const host = cleanSnippet(payload?.domain, 40) ?? cleanSnippet(after?.endpointHost, 40)
      const taskId = cleanSnippet(after?.remoteTaskId, 32)
      const failedTag = after?.isError === true ? '[Failed]' : null
      const parts = [peerName, skill, host, taskId, failedTag].filter(Boolean)
      return parts.length > 0 ? parts.join(' · ') : target
    }
  }
}

export { extractShellWorkspaceChanges } from './pelago-governance-shell-changes'
