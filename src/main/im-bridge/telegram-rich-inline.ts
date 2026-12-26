// Telegram Bot API 10.1 RichText inline parser & GFM table/length helpers.

export const MAX_RICH_TABLE_COLS = 20
const MAX_INLINE_DEPTH = 8
const TABLE_CELL_BR_RE = /<br\s*\/?>/gi

export type RichText =
  | string
  | RichText[]
  | { type: 'bold'; text: RichText }
  | { type: 'italic'; text: RichText }
  | { type: 'underline'; text: RichText }
  | { type: 'strikethrough'; text: RichText }
  | { type: 'spoiler'; text: RichText }
  | { type: 'code'; text: RichText }
  | { type: 'url'; text: RichText; url: string }

export type TableAlign = 'left' | 'center' | 'right'

export type RichBlockTableCell = {
  text: RichText
  is_header?: true
  align: TableAlign
  valign: 'top' | 'middle' | 'bottom'
}

export type InputRichBlockListItem = {
  blocks: InputRichBlock[]
  has_checkbox?: true
  is_checked?: true
  value?: number
  type?: '1'
}

export type InputRichBlock =
  | { type: 'paragraph'; text: RichText }
  | { type: 'heading'; text: RichText; size: number }
  | { type: 'pre'; text: RichText; language?: string }
  | { type: 'divider' }
  | { type: 'list'; items: InputRichBlockListItem[] }
  | { type: 'blockquote'; blocks: InputRichBlock[] }
  | {
      type: 'table'
      cells: RichBlockTableCell[][]
      is_bordered?: true
      is_striped?: true
    }

export type InputRichMessage = {
  blocks: InputRichBlock[]
  is_rtl?: boolean
  skip_entity_detection?: boolean
}

export function richTextCharCount(rt: RichText): number {
  if (typeof rt === 'string') {
    return rt.length
  }
  if (Array.isArray(rt)) {
    let total = 0
    for (const part of rt) {
      total += richTextCharCount(part)
    }
    return total
  }
  return richTextCharCount(rt.text)
}

export function richBlockStats(block: InputRichBlock): { chars: number; blocks: number } {
  switch (block.type) {
    case 'divider':
      return { chars: 1, blocks: 1 }
    case 'paragraph':
    case 'heading':
    case 'pre':
      return { chars: richTextCharCount(block.text), blocks: 1 }
    case 'blockquote': {
      let chars = 0
      let blocks = 1
      for (const child of block.blocks) {
        const s = richBlockStats(child)
        chars += s.chars
        blocks += s.blocks
      }
      return { chars, blocks }
    }
    case 'list': {
      let chars = 0
      let blocks = 1
      for (const item of block.items) {
        blocks += 1
        for (const child of item.blocks) {
          const s = richBlockStats(child)
          chars += s.chars
          blocks += s.blocks
        }
      }
      return { chars, blocks }
    }
    case 'table': {
      let chars = 0
      let blocks = 1 + block.cells.length
      for (const row of block.cells) {
        for (const cell of row) {
          chars += richTextCharCount(cell.text)
        }
      }
      return { chars, blocks }
    }
  }
}

export function splitMarkdownTableRow(line: string): string[] {
  let s = line.trim()
  if (s.startsWith('|')) {
    s = s.slice(1)
  }
  if (s.endsWith('|') && !s.endsWith('\\|')) {
    s = s.slice(0, -1)
  }
  const cells: string[] = []
  let cur = ''
  let inCode = false
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i]!
    if (ch === '\\' && !inCode && s[i + 1] === '|') {
      cur += '|'
      i += 1
      continue
    }
    if (ch === '`') {
      inCode = !inCode
      cur += ch
      continue
    }
    if (ch === '|' && !inCode) {
      cells.push(cur.trim())
      cur = ''
      continue
    }
    cur += ch
  }
  cells.push(cur.trim())
  return cells
}

export function parseMarkdownTableAlignments(line: string): TableAlign[] | null {
  const trimmed = line.trim()
  if (!trimmed || !trimmed.includes('-')) {
    return null
  }
  const cols = splitMarkdownTableRow(trimmed)
  if (cols.length === 0) {
    return null
  }
  const out: TableAlign[] = []
  for (const col of cols) {
    if (!/^:?-{1,}:?$/.test(col)) {
      return null
    }
    const left = col.startsWith(':')
    const right = col.endsWith(':')
    out.push(left && right ? 'center' : right ? 'right' : 'left')
  }
  return out
}

export function buildRichTableCell(
  rawText: string,
  align: TableAlign,
  isHeader: boolean
): RichBlockTableCell {
  const clean = rawText.replace(TABLE_CELL_BR_RE, '\n')
  const text = parseInlineRichText(clean, 0)
  return isHeader
    ? { text, is_header: true, align, valign: 'top' }
    : { text, align, valign: 'top' }
}

/** Parses inline Markdown (`code`, **bold**, *italic*, ~~strike~~, [label](url)) into RichText. */
export function parseInlineRichText(input: string, depth = 0): RichText {
  if (!input || depth >= MAX_INLINE_DEPTH) {
    return input
  }
  const out: RichText[] = []
  let plain = ''
  const flush = () => {
    if (plain.length > 0) {
      out.push(plain)
      plain = ''
    }
  }
  let i = 0
  while (i < input.length) {
    const ch = input[i]!
    if (ch === '\\' && i + 1 < input.length && /[\\`*_{}[\]()#+\-.!~|=]/.test(input[i + 1]!)) {
      plain += input[i + 1]!
      i += 2
      continue
    }
    if (ch === '`') {
      const end = input.indexOf('`', i + 1)
      if (end > i + 1) {
        flush()
        out.push({ type: 'code', text: input.slice(i + 1, end) })
        i = end + 1
        continue
      }
    }
    if (ch === '[') {
      const m = /^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/.exec(input.slice(i))
      if (m) {
        flush()
        out.push({ type: 'url', text: parseInlineRichText(m[1]!, depth + 1), url: m[2]! })
        i += m[0].length
        continue
      }
    }
    if (ch === '*' && input[i + 1] === '*') {
      const end = input.indexOf('**', i + 2)
      if (end > i + 2) {
        flush()
        out.push({ type: 'bold', text: parseInlineRichText(input.slice(i + 2, end), depth + 1) })
        i = end + 2
        continue
      }
    }
    if (ch === '~' && input[i + 1] === '~') {
      const end = input.indexOf('~~', i + 2)
      if (end > i + 2) {
        flush()
        out.push({
          type: 'strikethrough',
          text: parseInlineRichText(input.slice(i + 2, end), depth + 1)
        })
        i = end + 2
        continue
      }
    }
    if (ch === '*' && input[i + 1] !== '*') {
      const end = input.indexOf('*', i + 1)
      if (end > i + 1) {
        flush()
        out.push({ type: 'italic', text: parseInlineRichText(input.slice(i + 1, end), depth + 1) })
        i = end + 1
        continue
      }
    }
    plain += ch
    i += 1
  }
  flush()
  if (out.length === 0) {
    return ''
  }
  return out.length === 1 ? out[0]! : out
}
