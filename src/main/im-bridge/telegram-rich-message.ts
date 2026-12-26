// Outbound Markdown -> Telegram Bot API 10.1 InputRichMessage converter with entity-safe table/long-text splitting.
import {
  buildRichTableCell,
  MAX_RICH_TABLE_COLS,
  parseInlineRichText,
  parseMarkdownTableAlignments,
  richBlockStats,
  splitMarkdownTableRow,
  type InputRichBlock,
  type InputRichBlockListItem,
  type InputRichMessage,
  type RichBlockTableCell
} from './telegram-rich-inline'

export type { InputRichBlock, InputRichMessage, RichText } from './telegram-rich-inline'
export { MAX_RICH_TABLE_COLS } from './telegram-rich-inline'

export const MAX_RICH_MESSAGE_CHARS = 32_000
export const MAX_RICH_MESSAGE_BLOCKS = 450

const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)/
const HEADING_RE = /^ {0,3}(#{1,6})\s+(.+?)(?:\s+#+\s*)?$/
const HR_RE = /^ {0,3}(?:-\s*-+\s*-|\*\s*\*+\s*\*|_\s*_+\s*_)[ \t\-*_]*$/
const LIST_ITEM_RE = /^ {0,3}(?:([-*+])|(\d{1,9})[.)])\s+(.*)$/
const TASK_PREFIX_RE = /^\[( |x|X)\]\s+(.*)$/
const BLOCKQUOTE_RE = /^ {0,3}>\s?(.*)$/

function isTableStart(lines: readonly string[], idx: number): boolean {
  if (idx + 1 >= lines.length || !lines[idx]!.includes('|')) {
    return false
  }
  const aligns = parseMarkdownTableAlignments(lines[idx + 1]!)
  if (!aligns) {
    return false
  }
  const headers = splitMarkdownTableRow(lines[idx]!)
  return headers.length === aligns.length && (headers.length > 1 || lines[idx + 1]!.includes('|'))
}

function startsSpecialBlock(lines: readonly string[], idx: number): boolean {
  const line = lines[idx]!
  return (
    FENCE_OPEN_RE.test(line) ||
    HEADING_RE.test(line) ||
    HR_RE.test(line) ||
    isTableStart(lines, idx) ||
    BLOCKQUOTE_RE.test(line) ||
    LIST_ITEM_RE.test(line)
  )
}

function parseMarkdownBlocks(text: string): InputRichBlock[] {
  const norm = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  if (!norm.trim()) {
    return []
  }
  const lines = norm.split('\n')
  const blocks: InputRichBlock[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]!
    if (!line.trim()) {
      i += 1
      continue
    }
    const fence = FENCE_OPEN_RE.exec(line)
    if (fence) {
      const marker = fence[1]!
      const lang = fence[2] ?? ''
      const closeRe = new RegExp(`^ {0,3}${marker[0]}{${marker.length},}\\s*$`)
      const bodyStart = i + 1
      let j = bodyStart
      while (j < lines.length && !closeRe.test(lines[j]!)) {
        j += 1
      }
      const body = lines.slice(bodyStart, j).join('\n')
      i = j < lines.length ? j + 1 : lines.length
      if (body.length > 0) {
        blocks.push(lang ? { type: 'pre', text: body, language: lang } : { type: 'pre', text: body })
      }
      continue
    }
    if (HR_RE.test(line)) {
      blocks.push({ type: 'divider' })
      i += 1
      continue
    }
    const heading = HEADING_RE.exec(line)
    if (heading) {
      blocks.push({
        type: 'heading',
        size: heading[1]!.length,
        text: parseInlineRichText(heading[2]!.trim())
      })
      i += 1
      continue
    }
    if (isTableStart(lines, i)) {
      const headers = splitMarkdownTableRow(lines[i]!)
      const aligns = parseMarkdownTableAlignments(lines[i + 1]!)!
      const rawLines = [lines[i]!, lines[i + 1]!]
      const bodyRows: string[][] = []
      let j = i + 2
      while (j < lines.length && lines[j]!.trim() && lines[j]!.includes('|')) {
        rawLines.push(lines[j]!)
        bodyRows.push(splitMarkdownTableRow(lines[j]!))
        j += 1
      }
      i = j
      if (headers.length > MAX_RICH_TABLE_COLS) {
        blocks.push({ type: 'pre', text: rawLines.join('\n') })
      } else {
        const rows: RichBlockTableCell[][] = [
          headers.map((h, col) => buildRichTableCell(h, aligns[col]!, true))
        ]
        for (const r of bodyRows) {
          rows.push(
            aligns.map((align, col) => buildRichTableCell(r[col] ?? '', align, false))
          )
        }
        blocks.push({ type: 'table', cells: rows, is_bordered: true, is_striped: true })
      }
      continue
    }
    if (BLOCKQUOTE_RE.test(line)) {
      const inner: string[] = []
      while (i < lines.length) {
        const q = BLOCKQUOTE_RE.exec(lines[i]!)
        if (!q) {
          break
        }
        inner.push(q[1] ?? '')
        i += 1
      }
      const subText = inner.join('\n').trim()
      if (subText) {
        blocks.push({
          type: 'blockquote',
          blocks: [{ type: 'paragraph', text: parseInlineRichText(subText) }]
        })
      }
      continue
    }
    const firstList = LIST_ITEM_RE.exec(line)
    if (firstList) {
      const ordered = Boolean(firstList[2])
      const items: InputRichBlockListItem[] = []
      while (i < lines.length) {
        const m = LIST_ITEM_RE.exec(lines[i]!)
        if (!m || Boolean(m[2]) !== ordered) {
          break
        }
        let body = (m[3] ?? '').trim()
        const task = TASK_PREFIX_RE.exec(body)
        const item: InputRichBlockListItem = { blocks: [] }
        if (task) {
          item.has_checkbox = true
          if (task[1] === 'x' || task[1] === 'X') {
            item.is_checked = true
          }
          body = task[2]!.trim()
        }
        if (ordered && m[2]) {
          item.value = Number.parseInt(m[2], 10)
          item.type = '1'
        }
        if (body) {
          item.blocks.push({ type: 'paragraph', text: parseInlineRichText(body) })
          items.push(item)
        }
        i += 1
      }
      if (items.length > 0) {
        blocks.push({ type: 'list', items })
      }
      continue
    }
    const para: string[] = [line]
    i += 1
    while (i < lines.length && lines[i]!.trim() && !startsSpecialBlock(lines, i)) {
      para.push(lines[i]!)
      i += 1
    }
    blocks.push({ type: 'paragraph', text: parseInlineRichText(para.join('\n')) })
  }
  return blocks
}

function splitPlainAtNewline(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) {
    return [text]
  }
  const chunks: string[] = []
  let rest = text
  while (rest.length > maxChars) {
    let cut = rest.lastIndexOf('\n', maxChars)
    if (cut < Math.floor(maxChars * 0.4)) {
      cut = maxChars
    }
    chunks.push(rest.slice(0, cut))
    rest = rest.slice(cut).replace(/^\n/, '')
  }
  if (rest.length > 0) {
    chunks.push(rest)
  }
  return chunks
}

function splitOversizedBlock(block: InputRichBlock, maxChars: number): InputRichBlock[] {
  if (block.type === 'pre' && typeof block.text === 'string' && block.text.length > maxChars) {
    return splitPlainAtNewline(block.text, maxChars).map((chunk) =>
      block.language
        ? { type: 'pre' as const, text: chunk, language: block.language }
        : { type: 'pre' as const, text: chunk }
    )
  }
  if (block.type === 'paragraph' && typeof block.text === 'string' && block.text.length > maxChars) {
    return splitPlainAtNewline(block.text, maxChars).map((chunk) => ({
      type: 'paragraph' as const,
      text: chunk
    }))
  }
  if (block.type === 'table' && block.cells.length > 2) {
    const header = block.cells[0]!
    const out: InputRichBlock[] = []
    let currentRows: RichBlockTableCell[][] = [header]
    let curChars = richBlockStats({ type: 'table', cells: [header] }).chars
    for (let r = 1; r < block.cells.length; r += 1) {
      const row = block.cells[r]!
      const rowChars = richBlockStats({ type: 'table', cells: [row] }).chars
      if (currentRows.length > 1 && curChars + rowChars > maxChars) {
        out.push({ type: 'table', cells: currentRows, is_bordered: true, is_striped: true })
        currentRows = [header, row]
        curChars = richBlockStats({ type: 'table', cells: currentRows }).chars
      } else {
        currentRows.push(row)
        curChars += rowChars
      }
    }
    if (currentRows.length > 1) {
      out.push({ type: 'table', cells: currentRows, is_bordered: true, is_striped: true })
    }
    return out
  }
  return [block]
}

export function shouldSendAsRichMessage(text: string): boolean {
  const blocks = parseMarkdownBlocks(text)
  return blocks.some((b) => b.type !== 'paragraph' || typeof b.text !== 'string')
}

export function markdownToRichMessages(
  text: string,
  limits?: { maxChars?: number; maxBlocks?: number }
): InputRichMessage[] {
  const maxChars = Math.max(256, limits?.maxChars ?? MAX_RICH_MESSAGE_CHARS)
  const maxBlocks = Math.max(10, limits?.maxBlocks ?? MAX_RICH_MESSAGE_BLOCKS)
  const rawBlocks = parseMarkdownBlocks(text)
  if (rawBlocks.length === 0) {
    return []
  }
  const expanded: InputRichBlock[] = []
  for (const block of rawBlocks) {
    const stats = richBlockStats(block)
    if (stats.chars > maxChars || stats.blocks > maxBlocks) {
      expanded.push(...splitOversizedBlock(block, maxChars))
    } else {
      expanded.push(block)
    }
  }
  const messages: InputRichMessage[] = []
  let current: InputRichBlock[] = []
  let curChars = 0
  let curBlocks = 0
  for (const block of expanded) {
    const stats = richBlockStats(block)
    if (
      current.length > 0 &&
      (curChars + stats.chars > maxChars || curBlocks + stats.blocks > maxBlocks)
    ) {
      messages.push({ blocks: current })
      current = []
      curChars = 0
      curBlocks = 0
    }
    current.push(block)
    curChars += stats.chars
    curBlocks += stats.blocks
  }
  if (current.length > 0) {
    messages.push({ blocks: current })
  }
  return messages
}

export function markdownToRichMessage(text: string): InputRichMessage | null {
  return markdownToRichMessages(text)[0] ?? null
}
