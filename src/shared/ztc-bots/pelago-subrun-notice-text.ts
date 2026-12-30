// Parser for Pelago's own async model-subtask wake messages, so chats show them in plain language
// without internal subtask IDs or model paths on the collapsed row, while keeping older records readable.
import { nextFence, type PelagoNoticeText } from './pelago-notice-text'

/** Host-only `memorySource` written on async model subtask completion/restart wakes. */
export const MODEL_SUBRUN_UPDATE_SOURCE = 'Model subtask update'

export type ModelSubrunNoticeOutcome = 'completed' | 'failed' | 'timeout' | 'mixed' | 'restarted'

export type ParsedModelSubrunItem = {
  runId: string
  status: string
  model?: string
  tier?: string
  task?: string
  modifiedFiles: string[]
  body: string
}

export type ParsedModelSubrunNotice = {
  outcome: ModelSubrunNoticeOutcome
  headerLabel: string
  items: ParsedModelSubrunItem[]
}

const SUBRUN_HEADER_RE =
  /^\[Pelago Model Subtask Update \u00b7 (completed|failed|timeout|mixed|restarted) \u00b7 ([^\]]+)\]/
const SUBTASK_LINE_RE =
  /^Subtask\s+(\S+)\s+\u00b7\s+(\S+)(?:\s+\u00b7\s+(.+?))?(?:\s+\[([^\]]+)\])?\s*$/
const SINGLE_LABEL_RE = /^(\S+)\s+\(([^)]+)\)$/

function parseHeaderItemMeta(label: string, fallbackStatus: string): ParsedModelSubrunItem {
  const m = SINGLE_LABEL_RE.exec(label)
  return {
    runId: m?.[1] ?? label,
    status: fallbackStatus,
    ...(m?.[2] ? { model: m[2].trim() } : {}),
    modifiedFiles: [],
    body: ''
  }
}

/** Parses both current and legacy `[Pelago Model Subtask Update ...]` wake messages into structured items. */
export function parseModelSubrunNotice(text: string): ParsedModelSubrunNotice | null {
  const lines = text.split('\n')
  const header = SUBRUN_HEADER_RE.exec(lines[0] ?? '')
  if (!header) {
    return null
  }
  const outcome = header[1]! as ModelSubrunNoticeOutcome
  const headerLabel = header[2]!.trim()
  const items: ParsedModelSubrunItem[] = []
  let current: ParsedModelSubrunItem | null = null
  let idx = 1

  while (idx < lines.length) {
    const line = lines[idx]!
    const subMatch = SUBTASK_LINE_RE.exec(line)
    if (subMatch) {
      current = {
        runId: subMatch[1]!,
        status: subMatch[2]!,
        ...(subMatch[3]?.trim() ? { model: subMatch[3].trim() } : {}),
        ...(subMatch[4]?.trim() ? { tier: subMatch[4].trim() } : {}),
        modifiedFiles: [],
        body: ''
      }
      items.push(current)
      idx += 1
      continue
    }
    if (current && line.startsWith('Task: ')) {
      current.task = line.slice('Task: '.length).trim()
      idx += 1
      continue
    }
    if (current && line.startsWith('Modified files: ')) {
      current.modifiedFiles = line
        .slice('Modified files: '.length)
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
      idx += 1
      continue
    }
    if (/^<{3,}$/.test(line)) {
      const fence = nextFence(lines, idx)
      if (fence) {
        if (!current) {
          current = parseHeaderItemMeta(headerLabel, outcome === 'mixed' ? 'completed' : outcome)
          items.push(current)
        }
        current.body = current.body ? `${current.body}\n\n${fence.text}` : fence.text
        idx = fence.next
        continue
      }
    }
    idx += 1
  }

  if (items.length === 0 && headerLabel) {
    items.push(parseHeaderItemMeta(headerLabel, outcome === 'mixed' ? 'completed' : outcome))
  }

  return { outcome, headerLabel, items }
}

export function readModelSubrunNotice(text: string): PelagoNoticeText | null {
  const parsed = parseModelSubrunNotice(text)
  if (!parsed) {
    return null
  }
  const kind = parsed.outcome === 'completed' ? 'result' : 'unfinished'
  const blocks = parsed.items
    .map((item) => item.body || item.task || '')
    .filter(Boolean)
  return {
    kind,
    names: [],
    text: blocks.join('\n\n')
  }
}
