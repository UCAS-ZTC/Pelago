// Deterministic hard-fact extractor and 4-part anchored summary code-level finalizer.
import type { ModelFabricIrMessage } from '../model-fabric/model-fabric-ir-types'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'

export const ANCHORED_CHECKPOINT_SECTIONS = [
  '1. Goal & Constraints',
  '2. Completed Progress',
  '3. Modified Files & Hard Facts',
  '4. Pending & Next Steps'
] as const

export const MAX_CONSTRAINTS_LINES = 25
export const MAX_HARD_FACTS_LINES = 30
const MAX_LINE_CHARS = 180

export type ExtractedHardFactKind = 'path' | 'symbol' | 'branch' | 'error' | 'commit'

export type ExtractedHardFact = {
  kind: ExtractedHardFactKind
  value: string
  line: string
}

// Strictly ASCII-only regex literals (\uXXXX escapes for CJK/Unicode so headless orcad stays ASCII-clean).
const BACKTICK_RE = /`([^`\n]{2,160})`/g
const FILE_PATH_RE =
  /(?:[A-Za-z]:\\[^\s`'"<>|*?]+|(?:\/|\.{1,2}\/|src\/|tests\/|config\/|packages\/|mobile\/|cloud\/)[A-Za-z0-9._/\\-]+\.[A-Za-z0-9]{1,8})/g
const BRANCH_CTX_RE =
  /\b(?:branch|checkout|switch|rebase|merge|worktree)\s+[`'"]?([A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+|swarm-[A-Za-z0-9._-]+)[`'"]?/gi
const BRANCH_PREFIX_RE =
  /\b(?:feat|fix|chore|refactor|docs|release|hotfix|swarm|origin)\/[A-Za-z0-9._/-]{2,80}\b/g
const ERROR_CODE_RE =
  /\b(?:ERR_[A-Z0-9_]{2,40}|E[A-Z]{3,16}|TS\d{4,5}|HTTP\s+[45]\d{2}|exit\s+code\s+[1-9]\d*|STREAM_INACTIVITY_TIMEOUT|upstream_html_response|upstream_stream_reset|malformed_sse)\b/g
const HEX_COMMIT_RE = /\b([0-9a-f]{7,40})\b/g
const SYMBOL_RE = /^[A-Za-z_$][A-Za-z0-9_$]{2,80}(?:\(\))?$/
export const OPEN_FACT_CUE_RE =
  /(?:^|[^A-Za-z0-9_/-])(?:still|pending|waiting|blocked|in progress|unmerged|not yet|unverified|todo|wip)(?:$|[^A-Za-z0-9_/-])|\u672a\u5b8c\u6210|\u5f85|\u8fdb\u884c\u4e2d|\u963b\u585e|\u5c1a\u672a/i
export const RETIRED_FACT_CUE_RE =
  /(?:^|[^A-Za-z0-9_/-])(?:merged|shipped|released|landed|closed|completed|finished|resolved|retired|superseded|deleted|obsolete|done)(?:$|[^A-Za-z0-9_/-])|\u5df2\u5408\u5e76|\u5df2\u5b8c\u6210|\u5df2\u5173\u95ed|\u5df2\u53d1\u5e03|\u5df2\u5220\u9664|\u5df2\u89e3\u51b3/i

function clipLine(raw: string): string {
  const one = raw.replace(/\s+/g, ' ').trim()
  return one.length > MAX_LINE_CHARS ? `${one.slice(0, MAX_LINE_CHARS - 1)}...` : one
}

function isCommitHash(token: string): boolean {
  return /^[0-9a-f]{7,40}$/.test(token) && /[0-9]/.test(token) && /[a-f]/.test(token)
}

function looksLikeSymbol(token: string): boolean {
  return (
    SYMBOL_RE.test(token) &&
    (/[a-z][A-Z]/.test(token) || token.includes('_') || token.endsWith('()'))
  )
}

function looksLikeFilePath(token: string): boolean {
  if (token.startsWith('http://') || token.startsWith('https://')) {
    return false
  }
  return /^[A-Za-z]:\\/.test(token) || (token.includes('/') && /\.[A-Za-z0-9]{1,8}$/.test(token))
}

function addFact(map: Map<string, ExtractedHardFact>, fact: ExtractedHardFact): void {
  const clean = fact.value.trim().replace(/[),.;:]+$/, '')
  if (clean.length < 2 || clean.length > 160) {
    return
  }
  map.delete(clean)
  map.set(clean, { ...fact, value: clean, line: clipLine(fact.line) })
}

/** Deterministically extracts file paths, symbols, git branches, commits, and error codes from text. */
export function extractHardFactsFromText(text: string): ExtractedHardFact[] {
  const map = new Map<string, ExtractedHardFact>()
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim()
    if (!line) {
      continue
    }
    for (const m of line.matchAll(FILE_PATH_RE)) {
      addFact(map, { kind: 'path', value: m[0], line })
    }
    for (const m of line.matchAll(BRANCH_CTX_RE)) {
      if (m[1]) {
        addFact(map, { kind: 'branch', value: m[1], line })
      }
    }
    for (const m of line.matchAll(BRANCH_PREFIX_RE)) {
      addFact(map, { kind: 'branch', value: m[0], line })
    }
    for (const m of line.matchAll(ERROR_CODE_RE)) {
      addFact(map, { kind: 'error', value: m[0], line })
    }
    for (const m of line.matchAll(BACKTICK_RE)) {
      const span = m[1]!.trim()
      if (looksLikeFilePath(span)) {
        addFact(map, { kind: 'path', value: span, line })
      } else if (isCommitHash(span)) {
        addFact(map, { kind: 'commit', value: span, line })
      } else if (looksLikeSymbol(span)) {
        addFact(map, { kind: 'symbol', value: span, line })
      }
    }
    for (const m of line.matchAll(HEX_COMMIT_RE)) {
      if (m[1] && isCommitHash(m[1]) && /\b(?:commit|sha|rev|head|merged)\b/i.test(line)) {
        addFact(map, { kind: 'commit', value: m[1], line })
      }
    }
  }
  return Array.from(map.values())
}

/** Extracts deterministic hard facts directly from evicted IR messages (including tool call args & errors). */
export function extractHardFactsFromMessages(
  messages: readonly ModelFabricIrMessage[]
): ExtractedHardFact[] {
  const chunks: string[] = []
  const direct: ExtractedHardFact[] = []
  for (const msg of messages) {
    for (const part of msg.parts) {
      if (part.kind === 'text') {
        chunks.push(part.text)
      } else if (part.kind === 'tool_call') {
        try {
          const parsed = JSON.parse(part.argsJson) as Record<string, unknown>
          for (const key of ['path', 'filePath', 'file', 'cwd', 'branch']) {
            const v = parsed[key]
            if (typeof v === 'string' && v.trim().length >= 2) {
              direct.push({
                kind: key === 'branch' ? 'branch' : 'path',
                value: v.trim(),
                line: `[tool:${part.name}] ${key}=${v.trim()}`
              })
            }
          }
        } catch {
          chunks.push(part.argsJson)
        }
      } else if (part.kind === 'tool_result') {
        chunks.push(part.text.slice(0, part.isError ? 2_000 : 1_000))
      }
    }
  }
  const merged = new Map<string, ExtractedHardFact>()
  for (const f of direct) {
    addFact(merged, f)
  }
  for (const f of extractHardFactsFromText(chunks.join('\n'))) {
    addFact(merged, f)
  }
  return Array.from(merged.values())
}

function isFactRetired(fact: ExtractedHardFact, completedLines: readonly string[]): boolean {
  if (OPEN_FACT_CUE_RE.test(fact.line)) {
    return false
  }
  return completedLines.some(
    (line) => line.includes(fact.value) && !OPEN_FACT_CUE_RE.test(line) && RETIRED_FACT_CUE_RE.test(line)
  )
}

function classifyHeadingIndex(rawTitle: string): number {
  const lower = rawTitle
    .replace(/^[0-9]+[.)]\s*/, '')
    .replace(/[:\uff1a]\s*$/, '')
    .trim()
    .toLowerCase()
  if (lower.includes('goal') || lower.includes('constraint') || lower.includes('active work')) {
    return 0
  }
  if (lower.includes('completed') || lower.includes('progress') || lower.includes('decision')) {
    return 1
  }
  if (lower.includes('modified') || lower.includes('hard fact') || lower.includes('files')) {
    return 2
  }
  if (lower.includes('pending') || lower.includes('next step') || lower.includes('todo')) {
    return 3
  }
  return -1
}

function parseFourSections(text: string): { buckets: string[][]; extra: string[] } {
  const buckets: string[][] = [[], [], [], []]
  const extra: string[] = []
  let active = -1
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '')
    const h = /^##\s+(.+)$/.exec(line)
    if (h?.[1]) {
      active = classifyHeadingIndex(h[1])
      if (active === -1) {
        extra.push(`### ${h[1].trim()}`)
      }
      continue
    }
    if (active >= 0) {
      buckets[active]!.push(line)
    } else if (line.trim()) {
      extra.push(line)
    }
  }
  return { buckets, extra }
}

function trimEdges(lines: readonly string[]): string[] {
  let start = 0
  let end = lines.length
  while (start < end && !lines[start]!.trim()) {
    start += 1
  }
  while (end > start && !lines[end - 1]!.trim()) {
    end -= 1
  }
  return lines.slice(start, end)
}

function isNoneOnly(lines: readonly string[]): boolean {
  return lines.length === 1 && /^(?:[-*]\s+)?none\b/i.test(lines[0]!.trim())
}

/** Deterministic code-level finalizer enforcing the 4-part skeleton & conserving dropped hard facts. */
export function finalizeSummary(
  draft: string,
  options: {
    evictedMessages?: readonly ModelFabricIrMessage[]
    previousSummary?: string | null
    extraFacts?: readonly string[]
    extraConstraints?: readonly string[]
    vaultSecrets?: readonly string[]
  } = {}
): string {
  const cleanedDraft = draft.replace(/<analysis>[\s\S]*?<\/analysis>/gi, '').trim()
  const { buckets, extra } = parseFourSections(cleanedDraft)
  const sections = buckets.map((b) => trimEdges(b))
  if (extra.length > 0 && sections[3]!.length === 0) {
    sections[3] = trimEdges(extra)
  }

  const completedLines = sections[1]!
  const fullText = sections.flat().join('\n')
  const priorFacts = options.previousSummary ? extractHardFactsFromText(options.previousSummary) : []
  const evictedFacts = options.evictedMessages
    ? extractHardFactsFromMessages(options.evictedMessages)
    : []

  const factsOut = isNoneOnly(sections[2]!) ? [] : [...sections[2]!]
  const addFactLine = (line: string, token?: string): void => {
    const normalized = line.trim().startsWith('-') ? line.trim() : `- ${line.trim()}`
    if (
      (token && (fullText.includes(token) || factsOut.some((l) => l.includes(token)))) ||
      factsOut.some((l) => l.trim() === normalized) ||
      factsOut.length >= MAX_HARD_FACTS_LINES
    ) {
      return
    }
    factsOut.push(normalized)
  }

  for (const extraFact of options.extraFacts ?? []) {
    addFactLine(extraFact, /`([^`\n]+)`/.exec(extraFact)?.[1])
  }
  for (const fact of [...priorFacts, ...evictedFacts]) {
    if (!isFactRetired(fact, completedLines)) {
      addFactLine(`- ${fact.kind}: \`${fact.value}\``, fact.value)
    }
  }
  sections[2] = factsOut.slice(0, MAX_HARD_FACTS_LINES)

  const goalOut = isNoneOnly(sections[0]!) ? [] : [...sections[0]!]
  const untrustedConstraintRe =
    /^[-*\s"]*(?:\[Tool Result:|\[Tool:|\[(?:Orca|Pelago):|\[Background job|\[Completed background|(?:USER|ASSISTANT|TOOL|TOOL_RESULT|CONTEXT_DATA):)|<{3,}|>{3,}/i
  for (const c of options.extraConstraints ?? []) {
    const cleaned = c.replace(/[\r\n\p{Cc}]+/gu, ' ').trim()
    if (!cleaned || untrustedConstraintRe.test(cleaned)) {
      continue
    }
    const normalized = cleaned.startsWith('-') ? cleaned : `- ${cleaned}`
    const stripped = normalized.replace(/^-\s*"?|"?$/g, '')
    if (
      stripped &&
      !fullText.includes(stripped) &&
      !goalOut.some((l) => l.trim() === normalized) &&
      goalOut.length < MAX_CONSTRAINTS_LINES
    ) {
      goalOut.push(normalized)
    }
  }
  sections[0] = goalOut.slice(0, MAX_CONSTRAINTS_LINES)

  const rendered = ANCHORED_CHECKPOINT_SECTIONS.map((heading, idx) => {
    const body = sections[idx]!.length > 0 ? sections[idx]!.join('\n') : 'None'
    return `## ${heading}\n${body}`
  }).join('\n\n')
  return scrubDirectToolText(rendered, options.vaultSecrets ?? [])
}
