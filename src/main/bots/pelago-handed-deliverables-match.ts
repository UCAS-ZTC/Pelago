// Pure path-mention matching, handed-work department grant collection, and prompt formatting.
import { inlineUntrusted } from '../../shared/quoted-text-fence'
import type { Bot } from '../../shared/bot-types'
import {
  PELAGO_ACTIVE_DELEGATION_STATUSES,
  type PelagoDelegationRecord
} from '../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import type { BotRequestRow } from '../runtime/orchestration/db/bot-requests/bot-request-store'
import type { MessageRow } from '../runtime/orchestration/db/orchestration-records'

export type HandedDeliverableWorkItem = {
  /** Direct dispatcher bot; null when dispatched by the human owner or an unavailable bot. */
  dispatcherBot: Bot | null
  /** True only when the human owner dispatched directly (grants any department path named in body). */
  fromOwner: boolean
  /** Task or peer-request body scanned for full department deliverable directory paths. */
  body: string
  /** Short task label shown in `formatSharedDeliverablesSection`. */
  taskLabel: string
}

export type HandedDeliverableDepartmentGrant = {
  department: PelagoDepartmentRecord
  taskLabel: string
}

const ACTIVE_DELEGATION_SET = new Set<string>(PELAGO_ACTIVE_DELEGATION_STATUSES)

// ASCII-only delimiter regex so headless/orcad bundles stay 100% ASCII-clean.
const UNQUOTED_PATH_STOP_RE =
  /[\s"'`<>|)\]},;\uFF0C\u3002\uFF1B\uFF01\uFF1F\uFF09\u3011\u300B\u3001]/
const SENTENCE_DOT_FOLLOW_RE =
  /[\s"'`)\]},;\uFF0C\u3002\uFF1B\uFF01\uFF1F\uFF09\u3011\u300B\u3001]/

function normalizePathNeedle(raw: string): string {
  return raw.trim().replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase()
}

function isAbsoluteNormalized(path: string): boolean {
  return path.startsWith('/') || /^[a-z]:\//.test(path)
}

function readTokenEnd(haystack: string, start: number, quoteChar: string | null): number {
  for (let i = start; i < haystack.length; i += 1) {
    const ch = haystack[i]!
    if (ch === '\r' || ch === '\n') {
      return i
    }
    if (quoteChar !== null) {
      if (ch === quoteChar) {
        return i
      }
      continue
    }
    if (UNQUOTED_PATH_STOP_RE.test(ch)) {
      return i
    }
  }
  return haystack.length
}

/**
 * True when `text` names the full path of `deptDir` (matching either slash style and any casing)
 * without prefix/suffix spoofing or `..` traversal out of `deptDir`.
 */
export function textMentionsDepartmentDeliverablesDir(text: string, deptDir: string): boolean {
  if (!text || !deptDir) {
    return false
  }
  const needle = normalizePathNeedle(deptDir)
  if (!needle || !isAbsoluteNormalized(needle)) {
    return false
  }
  const isPosix = needle.startsWith('/')
  const haystack = text.replaceAll('\\', '/').toLowerCase()
  let from = 0
  while (from <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, from)
    if (idx === -1) {
      return false
    }
    from = idx + 1
    if (idx > 0) {
      const prev = haystack[idx - 1]!
      const leftBlocked = isPosix ? /[a-z0-9_.\-/:]/.test(prev) : /[a-z0-9_.\-/]/.test(prev)
      if (leftBlocked) {
        continue
      }
    }
    const end = idx + needle.length
    if (end === haystack.length) {
      return true
    }
    const next = haystack[end]!
    if (next === '/') {
      const prev = idx > 0 ? haystack[idx - 1]! : ''
      const quoteChar = prev === '"' || prev === "'" || prev === '`' ? prev : null
      const tailEnd = readTokenEnd(haystack, end, quoteChar)
      const tail = haystack.slice(end, tailEnd)
      if (tail.split('/').some((seg) => seg === '..')) {
        continue
      }
      return true
    }
    if (next === '.') {
      const afterDot = end + 1 < haystack.length ? haystack[end + 1]! : ''
      if (afterDot === '' || SENTENCE_DOT_FOLLOW_RE.test(afterDot)) {
        return true
      }
      continue
    }
    if (/[a-z0-9_-]/.test(next)) {
      continue
    }
    return true
  }
  return false
}

function isOwnerOriginBotRequestRecord(rawRecord: string): boolean {
  try {
    const parsed: unknown = JSON.parse(rawRecord)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return false
    }
    const rec = parsed as Record<string, unknown>
    if (
      rec.fromPairedComputer !== undefined ||
      rec.fromPairedServer !== undefined ||
      rec.fromComputer !== undefined
    ) {
      return false
    }
    const checkAskers = (list: unknown): boolean =>
      !Array.isArray(list) ||
      (list.length > 0 &&
        list.every(
          (entry) =>
            Boolean(entry) &&
            typeof entry === 'object' &&
            (entry as { kind?: unknown }).kind === 'owner'
        ))
    return checkAskers(rec.askers) && checkAskers(rec.askedBy)
  } catch {
    return false
  }
}

export function collectHandedDeliverableWorkItems(input: {
  botId: string
  bots: readonly Bot[]
  delegations: readonly PelagoDelegationRecord[]
  openIncomingRequests: readonly { request: BotRequestRow; message: MessageRow }[]
}): HandedDeliverableWorkItem[] {
  const botsById = new Map(input.bots.map((entry) => [entry.id, entry]))
  const items: HandedDeliverableWorkItem[] = []
  for (const delegation of input.delegations) {
    if (delegation.assigneeBotId !== input.botId || !ACTIVE_DELEGATION_SET.has(delegation.status)) {
      continue
    }
    const fromOwner = delegation.issuerBotId === null
    const dispatcherBot = delegation.issuerBotId
      ? (botsById.get(delegation.issuerBotId) ?? null)
      : null
    const body = [delegation.body, delegation.acceptanceCriteria].filter(Boolean).join('\n')
    items.push({
      dispatcherBot,
      fromOwner,
      body,
      taskLabel: delegation.title.trim() || delegation.delegationId
    })
  }
  for (const { request, message } of input.openIncomingRequests) {
    if (
      request.to_bot_id !== input.botId ||
      (request.purpose !== 'handoff' && request.purpose !== 'question') ||
      !isOwnerOriginBotRequestRecord(request.record)
    ) {
      continue
    }
    const fromOwner = request.from_bot_id === null
    const dispatcherBot = request.from_bot_id
      ? (botsById.get(request.from_bot_id) ?? null)
      : null
    items.push({
      dispatcherBot,
      fromOwner,
      body: message.body,
      taskLabel: message.subject.trim() || request.purpose
    })
  }
  return items
}

export function collectHandedDeliverableDepartments(input: {
  workItems: readonly HandedDeliverableWorkItem[]
  departments: readonly PelagoDepartmentRecord[]
  realBotsRoot: string
  rawBotsRoot?: string | null
  authorizedDepartmentsOf: (
    dispatcher: Bot,
    departments: readonly PelagoDepartmentRecord[]
  ) => readonly PelagoDepartmentRecord[]
  departmentDeliverablesDir: (deptId: string, botsRoot: string) => string
}): HandedDeliverableDepartmentGrant[] {
  if (input.workItems.length === 0 || input.departments.length === 0) {
    return []
  }
  const grantedByDeptId = new Map<string, HandedDeliverableDepartmentGrant>()
  const candidateRoots = [
    input.realBotsRoot,
    ...(input.rawBotsRoot && input.rawBotsRoot !== input.realBotsRoot ? [input.rawBotsRoot] : [])
  ]
  for (const item of input.workItems) {
    if (!item.body.trim()) {
      continue
    }
    const allowedDepts = item.fromOwner
      ? input.departments
      : item.dispatcherBot
        ? input.authorizedDepartmentsOf(item.dispatcherBot, input.departments)
        : []
    for (const dept of allowedDepts) {
      if (grantedByDeptId.has(dept.deptId)) {
        continue
      }
      let matched = false
      for (const root of candidateRoots) {
        try {
          if (textMentionsDepartmentDeliverablesDir(item.body, input.departmentDeliverablesDir(dept.deptId, root))) {
            matched = true
            break
          }
        } catch {
          // Skip invalid department id defensively.
        }
      }
      if (matched) {
        grantedByDeptId.set(dept.deptId, { department: dept, taskLabel: item.taskLabel })
      }
    }
  }
  return [...grantedByDeptId.values()]
}

export function formatSharedDeliverablesSection(
  zones: readonly { label: string; rootPath: string; writable: boolean; forTask?: string }[]
): string {
  if (zones.length === 0) {
    return ''
  }
  const writable = zones.filter((z) => z.writable)
  const readonly = zones.filter((z) => !z.writable)
  const lines: string[] = [
    '### Shared Deliverable Workspaces (Cross-Employee Handoff)',
    'Write reports, drafts, tables, and handoff files into these authorized shared folders (by absolute path via `write_file` / `edit_file`) so teammates and superiors can read them directly via `read_file` / `list_files` / `grep` / `extract_grounded`:'
  ]
  for (const zone of writable) {
    const taskSuffix = zone.forTask ? ` (for: ${inlineUntrusted(zone.forTask, 120)})` : ''
    lines.push(
      `- **${inlineUntrusted(zone.label)}**${taskSuffix} [read/write]: \`${inlineUntrusted(zone.rootPath)}\``
    )
  }
  for (const zone of readonly) {
    lines.push(`- **${inlineUntrusted(zone.label)}** [read-only]: \`${inlineUntrusted(zone.rootPath)}\``)
  }
  return lines.join('\n')
}

export function appendSharedDeliverablesSection(
  base: string | null,
  zones: readonly { label: string; rootPath: string; writable: boolean; forTask?: string }[]
): string | null {
  const section = formatSharedDeliverablesSection(zones)
  if (!section) {
    return base
  }
  const trimmed = base?.trim()
  return trimmed ? `${trimmed}\n\n${section}` : section
}
