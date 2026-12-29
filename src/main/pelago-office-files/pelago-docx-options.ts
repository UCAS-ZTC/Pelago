// Parses and validates optional leading Word layout settings from Markdown frontmatter.
import { OfficeInputError } from './pelago-office-xml'

export type DocxAlign = 'left' | 'center' | 'right' | 'justify'
export type DocxHeadingAlign = 'left' | 'center'
export type DocxPaper = 'A4' | 'Letter'
export type DocxOrientation = 'portrait' | 'landscape'

export type DocxPageSpec = {
  paper: DocxPaper
  orientation: DocxOrientation
  widthTwips: number
  heightTwips: number
}

export type DocxLayoutOptions = {
  hasSettings: boolean
  fontSizePt: number
  lineSpacing: number
  spaceAfterPt: number
  firstLineIndentChars: number
  align: DocxAlign
  headingAlign: DocxHeadingAlign
  marginsCm: number
  marginTwips: number
  page: DocxPageSpec
  header?: string
  footer?: string
  pageNumbers: boolean
  contentWidthTwips: number
  contentHeightTwips: number
}

export const DOCX_FONT_SIZE_RANGE = [8, 36] as const
export const DOCX_LINE_SPACING_RANGE = [1, 3] as const
export const DOCX_SPACE_AFTER_RANGE = [0, 72] as const
export const DOCX_FIRST_LINE_INDENT_RANGE = [0, 8] as const
export const DOCX_MARGINS_RANGE = [0.5, 6] as const
export const MAX_HEADER_FOOTER_CHARS = 200

export const DOCX_OPTION_KEYS = [
  'font_size',
  'line_spacing',
  'space_after',
  'first_line_indent',
  'align',
  'heading_align',
  'margins',
  'page',
  'header',
  'footer',
  'page_numbers'
] as const

const ALLOWED_KEYS: ReadonlySet<string> = new Set(DOCX_OPTION_KEYS)
const ALLOWED_ALIGN: ReadonlySet<string> = new Set(['left', 'center', 'right', 'justify'])
const ALLOWED_HEADING_ALIGN: ReadonlySet<string> = new Set(['left', 'center'])

const PAPER_PORTRAIT_TWIPS: Readonly<Record<DocxPaper, readonly [number, number]>> = {
  A4: [11_906, 16_838],
  Letter: [12_240, 15_840]
}

const DEFAULT_MARGIN_TWIPS = 1_440
const FENCE_RE = /^---[ \t]*$/
const KV_LINE_RE = /^([A-Za-z][A-Za-z0-9_-]*)[ \t]*:(?:[ \t]+(.*)|[ \t]*)$/
const NUMBER_RE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/

export const DEFAULT_DOCX_LAYOUT: DocxLayoutOptions = {
  hasSettings: false,
  fontSizePt: 11,
  lineSpacing: 1.25,
  spaceAfterPt: 6,
  firstLineIndentChars: 0,
  align: 'left',
  headingAlign: 'left',
  marginsCm: 2.54,
  marginTwips: DEFAULT_MARGIN_TWIPS,
  page: {
    paper: 'A4',
    orientation: 'portrait',
    widthTwips: PAPER_PORTRAIT_TWIPS.A4[0],
    heightTwips: PAPER_PORTRAIT_TWIPS.A4[1]
  },
  pageNumbers: false,
  contentWidthTwips: PAPER_PORTRAIT_TWIPS.A4[0] - 2 * DEFAULT_MARGIN_TWIPS,
  contentHeightTwips: PAPER_PORTRAIT_TWIPS.A4[1] - 2 * DEFAULT_MARGIN_TWIPS
}

function unquoteText(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    const inner = trimmed.slice(1, -1)
    if (!/(?<!\\)"/.test(inner)) {
      return inner.replace(/\\(["\\])/g, '$1').trim()
    }
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    const inner = trimmed.slice(1, -1)
    if (!inner.includes("'")) {
      return inner.trim()
    }
  }
  return trimmed
}

function parseNumberOption(
  key: string,
  raw: string,
  unit: string,
  range: readonly [number, number],
  example: string
): number {
  const trimmed = raw.trim()
  if (!NUMBER_RE.test(trimmed)) {
    throw new OfficeInputError(
      `Word layout "${key}" must be a number (${unit}) between ${range[0]} and ${range[1]}, for example "${key}: ${example}" (got "${trimmed}").`
    )
  }
  const value = Number(trimmed)
  if (!Number.isFinite(value) || value < range[0] || value > range[1]) {
    throw new OfficeInputError(
      `Word layout "${key}" is ${trimmed}, outside the allowed range ${range[0]}-${range[1]} (${unit}). Example: "${key}: ${example}".`
    )
  }
  return value
}

function parsePageOption(raw: string): DocxPageSpec {
  const tokens = unquoteText(raw).toLowerCase().split(/\s+/).filter(Boolean)
  let paper: DocxPaper | undefined
  let orientation: DocxOrientation | undefined
  for (const token of tokens) {
    if (token === 'a4' && !paper) {
      paper = 'A4'
    } else if (token === 'letter' && !paper) {
      paper = 'Letter'
    } else if ((token === 'portrait' || token === 'landscape') && !orientation) {
      orientation = token
    } else {
      throw new OfficeInputError(
        `Word layout "page" does not support "${raw.trim()}". Use A4 or Letter with portrait or landscape, for example "page: A4 portrait" or "page: A4 landscape".`
      )
    }
  }
  if (!paper && !orientation) {
    throw new OfficeInputError(
      'Word layout "page" is empty. Use A4 or Letter with portrait or landscape, for example "page: A4 portrait".'
    )
  }
  const resolvedPaper = paper ?? 'A4'
  const resolvedOrient = orientation ?? 'portrait'
  const [pw, ph] = PAPER_PORTRAIT_TWIPS[resolvedPaper]
  return {
    paper: resolvedPaper,
    orientation: resolvedOrient,
    widthTwips: resolvedOrient === 'landscape' ? ph : pw,
    heightTwips: resolvedOrient === 'landscape' ? pw : ph
  }
}

function parseHeaderFooterText(key: 'header' | 'footer', raw: string): string {
  const text = unquoteText(raw)
  if (!text) {
    throw new OfficeInputError(
      `Word layout "${key}" cannot be empty. Provide a single line of text or remove the "${key}" line.`
    )
  }
  if (text.length > MAX_HEADER_FOOTER_CHARS) {
    throw new OfficeInputError(
      `Word layout "${key}" has ${text.length} characters; at most ${MAX_HEADER_FOOTER_CHARS} characters are allowed.`
    )
  }
  return text
}

function parseBooleanOption(key: string, raw: string): boolean {
  const lowered = unquoteText(raw).toLowerCase()
  if (lowered === 'true') {
    return true
  }
  if (lowered === 'false') {
    return false
  }
  throw new OfficeInputError(
    `Word layout "${key}" must be true or false (got "${raw.trim()}").`
  )
}

/** Splits optional leading `---` key:value settings from Markdown; leaves ordinary `---` rules untouched. */
export function parseDocxFrontmatter(source: string): {
  layout: DocxLayoutOptions
  body: string
} {
  const start = source.charCodeAt(0) === 0xfeff ? 1 : 0
  const firstNewline = source.indexOf('\n', start)
  if (firstNewline === -1) {
    return { layout: DEFAULT_DOCX_LAYOUT, body: source }
  }
  const firstLine = source.slice(start, firstNewline).replace(/\r$/, '')
  if (!FENCE_RE.test(firstLine)) {
    return { layout: DEFAULT_DOCX_LAYOUT, body: source }
  }
  const entries: { key: string; rawValue: string }[] = []
  let cursor = firstNewline + 1
  let closingEnd = -1
  while (cursor <= source.length) {
    const nextNewline = source.indexOf('\n', cursor)
    const lineEnd = nextNewline === -1 ? source.length : nextNewline
    const line = source.slice(cursor, lineEnd).replace(/\r$/, '')
    if (FENCE_RE.test(line)) {
      closingEnd = nextNewline === -1 ? source.length : nextNewline + 1
      break
    }
    const match = KV_LINE_RE.exec(line)
    if (!match) {
      return { layout: DEFAULT_DOCX_LAYOUT, body: source }
    }
    entries.push({ key: match[1]!, rawValue: match[2] ?? '' })
    if (nextNewline === -1) {
      break
    }
    cursor = nextNewline + 1
  }
  if (closingEnd === -1 || entries.length === 0) {
    return { layout: DEFAULT_DOCX_LAYOUT, body: source }
  }

  const seen = new Set<string>()
  const unknown: string[] = []
  const values = new Map<string, string>()
  for (const { key, rawValue } of entries) {
    if (!ALLOWED_KEYS.has(key)) {
      if (!unknown.includes(key)) {
        unknown.push(key)
      }
      continue
    }
    if (seen.has(key)) {
      throw new OfficeInputError(`Word layout option "${key}" is listed more than once.`)
    }
    seen.add(key)
    values.set(key, rawValue)
  }
  if (unknown.length > 0) {
    throw new OfficeInputError(
      `Unknown Word layout option ${unknown.map((k) => `"${k}"`).join(', ')}. Supported options: ${DOCX_OPTION_KEYS.join(', ')}.`
    )
  }

  const fontSizePt = values.has('font_size')
    ? parseNumberOption('font_size', values.get('font_size')!, 'pt', DOCX_FONT_SIZE_RANGE, '12')
    : DEFAULT_DOCX_LAYOUT.fontSizePt
  const lineSpacing = values.has('line_spacing')
    ? parseNumberOption('line_spacing', values.get('line_spacing')!, 'line spacing multiplier', DOCX_LINE_SPACING_RANGE, '1.5')
    : DEFAULT_DOCX_LAYOUT.lineSpacing
  const spaceAfterPt = values.has('space_after')
    ? parseNumberOption('space_after', values.get('space_after')!, 'pt', DOCX_SPACE_AFTER_RANGE, '6')
    : DEFAULT_DOCX_LAYOUT.spaceAfterPt
  const firstLineIndentChars = values.has('first_line_indent')
    ? parseNumberOption('first_line_indent', values.get('first_line_indent')!, 'characters', DOCX_FIRST_LINE_INDENT_RANGE, '2')
    : DEFAULT_DOCX_LAYOUT.firstLineIndentChars

  let align: DocxAlign = DEFAULT_DOCX_LAYOUT.align
  if (values.has('align')) {
    const val = unquoteText(values.get('align')!).toLowerCase()
    if (!ALLOWED_ALIGN.has(val)) {
      throw new OfficeInputError(
        `Word layout "align" does not support "${values.get('align')!.trim()}". Use one of: left, center, right, justify.`
      )
    }
    align = val as DocxAlign
  }

  let headingAlign: DocxHeadingAlign = DEFAULT_DOCX_LAYOUT.headingAlign
  if (values.has('heading_align')) {
    const val = unquoteText(values.get('heading_align')!).toLowerCase()
    if (!ALLOWED_HEADING_ALIGN.has(val)) {
      throw new OfficeInputError(
        `Word layout "heading_align" does not support "${values.get('heading_align')!.trim()}". Use left or center.`
      )
    }
    headingAlign = val as DocxHeadingAlign
  }

  const marginsCm = values.has('margins')
    ? parseNumberOption('margins', values.get('margins')!, 'cm', DOCX_MARGINS_RANGE, '2.5')
    : DEFAULT_DOCX_LAYOUT.marginsCm
  const marginTwips = values.has('margins')
    ? Math.round((marginsCm / 2.54) * DEFAULT_MARGIN_TWIPS)
    : DEFAULT_MARGIN_TWIPS
  const page = values.has('page') ? parsePageOption(values.get('page')!) : DEFAULT_DOCX_LAYOUT.page
  const header = values.has('header') ? parseHeaderFooterText('header', values.get('header')!) : undefined
  const footer = values.has('footer') ? parseHeaderFooterText('footer', values.get('footer')!) : undefined
  const pageNumbers = values.has('page_numbers')
    ? parseBooleanOption('page_numbers', values.get('page_numbers')!)
    : false

  return {
    layout: {
      hasSettings: true,
      fontSizePt,
      lineSpacing,
      spaceAfterPt,
      firstLineIndentChars,
      align,
      headingAlign,
      marginsCm,
      marginTwips,
      page,
      ...(header ? { header } : {}),
      ...(footer ? { footer } : {}),
      pageNumbers,
      contentWidthTwips: page.widthTwips - 2 * marginTwips,
      contentHeightTwips: page.heightTwips - 2 * marginTwips
    },
    body: source.slice(closingEnd)
  }
}
