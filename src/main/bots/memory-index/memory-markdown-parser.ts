// Read-only Markdown MEMORY.md parser & `memory-chronology` temporal ordering extractor (100% ASCII-safe regexes).
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { ZTC_SHARED_MEMORY_SEED_INTROS } from '../../../shared/ztc-bots/ztc-shared-seed-templates'
import type { MemoryMarkdownSource, ParsedMemoryEntry } from './memory-index-types'

const SHARED_MEMORY_BOILERPLATE_SET = new Set(
  ZTC_SHARED_MEMORY_SEED_INTROS.map((line) => line.trim())
)
const HTML_COMMENT_ONLY_RE = /^<!--[\s\S]*-->$/

const ISO_DATE_TIME_RE =
  /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?:[T\s]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?)?\b/
const CJK_DATE_RE =
  /(20\d{2})\u5e74(0?[1-9]|1[0-2])\u6708(0?[1-9]|[12]\d|3[01])\u65e5/
const HEADING_RE = /^(#{1,6})\s+(.+?)\s*$/
const BULLET_RE = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/

/** Extracts a deterministic UTC epoch timestamp from an explicit ISO or CJK date token if present. */
export function extractMemoryChronologyTimestamp(text: string): number | null {
  const iso = ISO_DATE_TIME_RE.exec(text)
  if (iso) {
    const year = Number(iso[1])
    const month = Number(iso[2]) - 1
    const day = Number(iso[3])
    const hour = iso[4] ? Number(iso[4]) : 0
    const minute = iso[5] ? Number(iso[5]) : 0
    const second = iso[6] ? Number(iso[6]) : 0
    const ts = Date.UTC(year, month, day, hour, minute, second)
    if (Number.isFinite(ts)) {
      return ts
    }
  }
  const cjk = CJK_DATE_RE.exec(text)
  if (cjk) {
    const ts = Date.UTC(Number(cjk[1]), Number(cjk[2]) - 1, Number(cjk[3]), 0, 0, 0)
    if (Number.isFinite(ts)) {
      return ts
    }
  }
  return null
}

function hashContent(input: string): string {
  return createHash('sha256').update(input).digest('hex').slice(0, 24)
}

/**
 * Parses a Markdown `MEMORY.md` string into discrete searchable facts/paragraphs while preserving
 * section headings, line spans, and `memory-chronology` temporal metadata.
 */
export function parseMemoryMarkdownContent(
  source: Pick<MemoryMarkdownSource, 'sourceId' | 'scope' | 'filePath' | 'fallbackTimestampMs'>,
  markdown: string
): ParsedMemoryEntry[] {
  const normalized = markdown.replace(/\r\n/g, '\n')
  const lines = normalized.split('\n')
  const entries: ParsedMemoryEntry[] = []
  const baseFallbackTs = source.fallbackTimestampMs ?? 0
  let currentSection = 'General'
  let sectionTimestamp: number | null = null
  let pendingLines: string[] = []
  let pendingStart = 1
  let lineOrder = 0

  const flushPending = (endLine: number) => {
    const text = pendingLines.join('\n').trim()
    pendingLines = []
    if (
      !text ||
      text.length < 3 ||
      SHARED_MEMORY_BOILERPLATE_SET.has(text) ||
      HTML_COMMENT_ONLY_RE.test(text)
    ) {
      return
    }
    lineOrder += 1
    const explicitTs = extractMemoryChronologyTimestamp(text) ?? sectionTimestamp
    const timestampMs = explicitTs ?? baseFallbackTs + lineOrder
    const timestampSource: 'explicit' | 'inferred' = explicitTs !== null ? 'explicit' : 'inferred'
    const contentHash = hashContent(`${currentSection}\n${text}`)
    const entryId = `${source.sourceId}:L${pendingStart}:${contentHash.slice(0, 12)}`
    entries.push({
      entryId,
      sourceId: source.sourceId,
      scope: source.scope,
      filePath: source.filePath,
      section: currentSection,
      lineStart: pendingStart,
      lineEnd: endLine,
      content: text,
      contentHash,
      timestampMs,
      timestampSource,
      lineOrder
    })
  }

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1
    const raw = lines[i]!
    const trimmed = raw.trim()
    if (!trimmed) {
      flushPending(lineNo - 1)
      continue
    }
    const heading = HEADING_RE.exec(trimmed)
    if (heading) {
      flushPending(lineNo - 1)
      currentSection = heading[2]!.trim()
      sectionTimestamp = extractMemoryChronologyTimestamp(currentSection)
      continue
    }
    const bullet = BULLET_RE.exec(raw)
    if (bullet) {
      flushPending(lineNo - 1)
      pendingStart = lineNo
      pendingLines = [bullet[1]!.trim()]
      continue
    }
    if (pendingLines.length === 0) {
      pendingStart = lineNo
    }
    pendingLines.push(trimmed)
  }
  flushPending(lines.length)
  return entries
}

/** Strictly read-only loader for a Markdown `MEMORY.md` source (never creates or modifies files). */
export async function loadMemoryMarkdownSourceReadOnly(
  source: MemoryMarkdownSource
): Promise<ParsedMemoryEntry[]> {
  if (typeof source.contentOverride === 'string') {
    return parseMemoryMarkdownContent(source, source.contentOverride)
  }
  try {
    const [text, fileStat] = await Promise.all([
      readFile(source.filePath, 'utf8'),
      stat(source.filePath).catch(() => null)
    ])
    return parseMemoryMarkdownContent(
      {
        ...source,
        fallbackTimestampMs: source.fallbackTimestampMs ?? Math.floor(fileStat?.mtimeMs ?? 0)
      },
      text
    )
  } catch {
    return []
  }
}

/** Sorts entries deterministically by `memory-chronology` (timestamp + source file line order). */
export function sortMemoryEntriesChronologically<
  T extends { timestampMs: number; lineOrder?: number; lineStart: number }
>(entries: readonly T[], direction: 'asc' | 'desc' = 'desc'): T[] {
  const sign = direction === 'asc' ? 1 : -1
  return [...entries].sort((a, b) => {
    if (a.timestampMs !== b.timestampMs) {
      return (a.timestampMs - b.timestampMs) * sign
    }
    const orderA = a.lineOrder ?? a.lineStart
    const orderB = b.lineOrder ?? b.lineStart
    return (orderA - orderB) * sign
  })
}
