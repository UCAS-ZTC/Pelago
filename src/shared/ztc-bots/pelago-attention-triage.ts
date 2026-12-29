// Pure 3-tier attention triage (attention / items / quiet), HEARTBEAT_OK suppression & tidyGist summaries.
// 100% ASCII-safe regexes (\uXXXX escapes) and zero Electron imports so headless runtime & orcad stay clean.

export type PelagoAttentionTier = 'attention' | 'items' | 'quiet'

const MD_LINK_RE = /!?\[([^\]]*)\]\([^)]*\)/g
const MD_LEAD_RE = /^(?:#{1,6}\s+|>\s*|[-*+\u2022]\s+|\d+[.)]\s+|\[[ xX]\]\s+)+/
const MD_EMPHASIS_RE = /\*\*|__|`/g
const MD_RULE_RE = /^(?:-{3,}|\*{3,}|_{3,}|```.*)$/
const MD_TABLE_SPLIT_RE = /^\|?[\s:|-]+\|?$/

const GIST_LEAD_IN_RE = /[:\uFF1A]$/
// Strips spoken openers in EN/ZH: "Heads up:", "Quick update:", "FYI:", "有条新的：", "汇报一下：", "先说结论："
const GIST_FILLER_RE =
  /^(?:\u6709(?:\u4E00)?[\u6761\u4E2A\u4EF6]?\u65B0\u7684?(?:\u6D88\u606F|\u90AE\u4EF6|\u52A8\u6001|\u60C5\u51B5)?|\u65B0\u6D88\u606F|\u597D\u7684|\u55EF+|\u6536\u5230|\u7B80\u5355(?:\u8BF4|\u8BB2)|\u603B\u7ED3(?:\u4E00\u4E0B)?|\u6C47\u62A5(?:\u4E00\u4E0B)?|\u5148\u8BF4\u7ED3\u8BBA|\u7ED3\u8BBA|heads[ -]up|quick update|update|fyi|note|ok(?:ay)?|sure|alright)[ \t]*[:\uFF1A,\uFF0C][ \t]*/i
// Collapses inline self-corrections ("昨天...不对，今天" / "yesterday... no wait, today") to the corrected words.
const GIST_CORRECTION_RE =
  /[^ \t\uFF0C,\u3002.\u3001\uFF1B;\uFF1A:\uFF08(]{0,8}(?:\.{2,}|\u2026+|\u2014\u2014?|[,\uFF0C])[ \t]*(?:\u4E0D\u5BF9|\u54E6\u4E0D|\u5662\u4E0D|\u66F4\u6B63\u4E00\u4E0B|\u66F4\u6B63|no wait|i mean)[ \t]*[,\uFF0C\u3001:\uFF1A]?[ \t]*/gi

const NO_OUTPUT_SENTINEL_RE = /^(?:\(no output\)|no[_ -]?output|\[no output\]|none)$/i
const HEARTBEAT_OK_RE =
  /(?:^|[\s:([]|\[)(?:HEARTBEAT_OK|PATROL_OK|CHECKIN_OK|NO_ACTION_NEEDED)(?:[\s.,!)\]]|$)/i
const SILENT_PATROL_RE =
  /^(?:all clear(?:[.\s!]*nothing to report)?|routine (?:heartbeat|check[- ]?in|patrol)(?:\s+ok|\s+passed|\s+clear)?|\u4F8B\u884C\u5DE1\u68C0(?:\u6B63\u5E38|\u65E0\u5F02\u5E38|\u901A\u8FC7)?|\u5FC3\u8DF3\u6B63\u5E38|\u65E0\u5F02\u5E38|\u6682\u65E0\u9700\u5904\u7406\u4E8B\u9879)[.\u3002!\uFF01\s]*$/i

/** True when a patrol/briefing/bot text is a routine HEARTBEAT_OK or silent all-clear with nothing for the founder. */
export function isQuietHeartbeatText(text: string | null | undefined): boolean {
  const normalized = (text ?? '').trim().replace(/\s+/g, ' ')
  if (!normalized) {
    return false
  }
  return (
    NO_OUTPUT_SENTINEL_RE.test(normalized) ||
    HEARTBEAT_OK_RE.test(normalized) ||
    SILENT_PATROL_RE.test(normalized)
  )
}

/** True when a scheduled briefing markdown payload has no actionable content (empty or HEARTBEAT_OK). */
export function isQuietScheduledBriefing(markdown: string | null | undefined): boolean {
  const raw = (markdown ?? '').trim()
  if (!raw) {
    return true
  }
  const stripped = raw
    .split(/\r?\n/)
    .map((line) => line.replace(MD_LEAD_RE, '').replace(MD_EMPHASIS_RE, '').trim())
    .filter((line) => line.length > 0 && !MD_RULE_RE.test(line))
  if (stripped.length === 0) {
    return true
  }
  return stripped.every((line) => isQuietHeartbeatText(line))
}

function clipText(value: string, maxLen: number): string {
  if (value.length <= maxLen) {
    return value
  }
  return `${value.slice(0, Math.max(1, maxLen - 1)).trimEnd()}\u2026`
}

function extractSummaryLines(text: string | null | undefined, skipTitle: string, limit: number): string[] {
  const out: string[] = []
  const skipLower = skipTitle.trim().toLowerCase()
  for (const rawLine of (text ?? '').replace(/\r/g, '').split('\n')) {
    let line = rawLine.trim()
    if (!line || MD_RULE_RE.test(line) || MD_TABLE_SPLIT_RE.test(line)) {
      continue
    }
    line = line
      .replace(MD_LEAD_RE, '')
      .replace(MD_LINK_RE, '$1')
      .replace(MD_EMPHASIS_RE, '')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^\|+|\|+$/g, '')
      .trim()
    if (!line || (skipLower && line.toLowerCase() === skipLower)) {
      continue
    }
    out.push(line)
    if (out.length >= limit) {
      break
    }
  }
  return out
}

/** An employee's note may name a task or a request by the id Pelago gave it; it means nothing to the reader. */
const GIST_RECORD_ID_RE = /[ \t]*[(\uFF08]?\b[DP]-[0-9a-f]{8,32}\b[)\uFF09]?[ \t]*/gi

/** Distills verbose agent/briefing prose into a crisp single-line summary without markdown or filler openers. */
export function tidyAttentionGist(
  text: string | null | undefined,
  skipTitle = '',
  maxLen = 160
): string {
  const lines = extractSummaryLines(text, skipTitle, 2)
  if (lines.length === 0) {
    return ''
  }
  let line = GIST_LEAD_IN_RE.test(lines[0]!) && lines.length > 1 ? lines[1]! : lines[0]!
  for (let i = 0; i < 2; i += 1) {
    const rest = line.replace(GIST_FILLER_RE, '')
    if (rest === line || !rest.trim()) {
      break
    }
    line = rest
  }
  line = line
    .replace(GIST_CORRECTION_RE, '')
    .replace(GIST_RECORD_ID_RE, ' ')
    .replace(/\.{3,}/g, '\u2026')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[\s\u2026:\uFF1A,\uFF0C;\uFF1B\u3001]+$/, '')
    .trim()
    .replace(/ \uFF0C/g, '\uFF0C')
    .replace(/ \u3002/g, '\u3002')
  return clipText(line, maxLen)
}

export type TriageItemShape = {
  id: string
  tier?: PelagoAttentionTier
}

export type PartitionedAttentionTriage<T extends TriageItemShape> = {
  attention: T[]
  items: T[]
  quiet: T[]
  snoozedCount: number
  settledCount: number
}

/**
 * Splits items into 3 crisp founder tiers while preserving snoozed items and settled `items`.
 * Critical invariant: `attention` items are NEVER hidden by Settle-All (`settledIds`).
 */
export function partitionAttentionTriage<T extends TriageItemShape>(
  allItems: readonly T[],
  options: {
    settledItemIds?: ReadonlySet<string>
    snoozedUntilById?: ReadonlyMap<string, number>
    now?: number
  } = {}
): PartitionedAttentionTriage<T> {
  const now = options.now ?? Date.now()
  const settledIds = options.settledItemIds
  const snoozedMap = options.snoozedUntilById
  const attention: T[] = []
  const items: T[] = []
  const quiet: T[] = []
  let snoozedCount = 0
  let settledCount = 0

  for (const entry of allItems) {
    const snoozedUntil = snoozedMap?.get(entry.id)
    if (typeof snoozedUntil === 'number' && snoozedUntil > now) {
      snoozedCount += 1
      continue
    }
    const tier = entry.tier ?? 'attention'
    if (tier === 'quiet') {
      quiet.push(entry)
      continue
    }
    if (tier === 'attention') {
      attention.push(entry)
      continue
    }
    if (settledIds?.has(entry.id)) {
      settledCount += 1
      continue
    }
    items.push(entry)
  }

  return { attention, items, quiet, snoozedCount, settledCount }
}
