// Word (.docx) style/geometry parsing, word counting, and layout height estimation.
import { decodeXmlEntities, extractXmlAttr, scanXmlElements } from './pelago-ooxml-xml-scan'

export type StyleProps = {
  basedOn?: string
  szHalfPt?: number
  before?: number
  after?: number
  line?: number
  lineRule?: string
  indLeft?: number
  indRight?: number
  firstLine?: number
  firstLineChars?: number
  jc?: string
  mono?: boolean
}

export type ResolvedStyle = {
  szHalfPt: number
  before: number
  after: number
  line: number
  lineRule: string
  indLeft: number
  indRight: number
  firstLine: number
  firstLineChars: number
  jc?: string
  mono: boolean
}

export const DEFAULT_PAGE_W = 11_906
export const DEFAULT_PAGE_H = 16_838
export const DEFAULT_MARGIN = 1_440
const DEFAULT_IMAGE_HEIGHT_TWIPS = 2_880

const PPR_PROP_TAGS = new Set(['spacing', 'ind', 'jc', 'rPr'])
const SZ_TAGS = new Set(['sz'])
const EXTENT_TAGS = new Set(['extent'])
const APP_TAGS = new Set(['Application', 'Pages'])
const SECT_CHILD_TAGS = new Set(['pgSz', 'pgMar'])
const STYLE_ROOT_TAGS = new Set(['docDefaults', 'style'])
const STYLE_INNER_TAGS = new Set(['basedOn', 'pPr', 'rPr'])

// All regexes stay ASCII-only (\uXXXX escapes) for headless orcad bundle compliance.
const WORD_APP_RE = /microsoft[^<]{0,30}word/i
const WIDE_CHAR_RE =
  /[\u1100-\u115F\u2E80-\u303E\u3041-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/
const CJK_WORD_CHAR_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu
const NON_CJK_WORD_RE =
  /(?:(?!\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul})[\p{L}\p{N}])+(?:[.,'/\u2019-](?:(?!\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul})[\p{L}\p{N}])+)*/gu

const BUILTIN_STYLE_FALLBACKS: Readonly<Record<string, StyleProps>> = {
  title: { szHalfPt: 44, before: 0, after: 280 },
  heading1: { szHalfPt: 36, before: 360, after: 160 },
  heading2: { szHalfPt: 30, before: 300, after: 120 },
  heading3: { szHalfPt: 26, before: 240, after: 100 },
  heading4: { szHalfPt: 23, before: 200, after: 80 },
  heading5: { szHalfPt: 22, before: 160, after: 60 },
  heading6: { szHalfPt: 22, before: 140, after: 60 },
  tabletext: { szHalfPt: 20, before: 40, after: 40, line: 264, lineRule: 'auto' },
  codeblock: { szHalfPt: 19, line: 260, lineRule: 'auto', mono: true },
  listparagraph: { after: 60, indLeft: 420 },
  quote: { indLeft: 360 }
}

export function attrInt(attrs: string, name: string): number | undefined {
  const raw = extractXmlAttr(attrs, `w:${name}`) ?? extractXmlAttr(attrs, name)
  if (!raw) { return undefined }
  const n = Number.parseInt(raw, 10)
  return Number.isFinite(n) ? n : undefined
}

export function attrStr(attrs: string, name: string): string | null {
  return extractXmlAttr(attrs, `w:${name}`) ?? extractXmlAttr(attrs, name)
}

export function parseWordAppPages(appXml: string | null | undefined): number | null {
  if (!appXml) { return null }
  let app = ''
  let pages: number | null = null
  scanXmlElements(appXml, APP_TAGS, (el) => {
    const val = el.inner ? decodeXmlEntities(el.inner).trim() : ''
    if (el.localName === 'Application') { app = val }
    else if (el.localName === 'Pages') {
      const n = Number.parseInt(val, 10)
      if (Number.isInteger(n) && n >= 1 && n <= 100_000) { pages = n }
    }
  })
  return pages !== null && WORD_APP_RE.test(app) ? pages : null
}

export function parsePropsFromPPr(pPrXml: string): StyleProps {
  const props: StyleProps = {}
  scanXmlElements(pPrXml, PPR_PROP_TAGS, (el) => {
    if (el.localName === 'spacing') {
      props.before = attrInt(el.attrs, 'before') ?? props.before
      props.after = attrInt(el.attrs, 'after') ?? props.after
      props.line = attrInt(el.attrs, 'line') ?? props.line
      props.lineRule = attrStr(el.attrs, 'lineRule') ?? props.lineRule
    } else if (el.localName === 'ind') {
      props.indLeft = attrInt(el.attrs, 'left') ?? props.indLeft
      props.indRight = attrInt(el.attrs, 'right') ?? props.indRight
      props.firstLine = attrInt(el.attrs, 'firstLine') ?? props.firstLine
      props.firstLineChars = attrInt(el.attrs, 'firstLineChars') ?? props.firstLineChars
    } else if (el.localName === 'jc') {
      const val = attrStr(el.attrs, 'val')?.toLowerCase()
      if (val) { props.jc = val === 'both' ? 'justify' : val }
    } else if (el.localName === 'rPr' && el.inner) {
      scanXmlElements(el.inner, SZ_TAGS, (sz) => {
        props.szHalfPt = attrInt(sz.attrs, 'val') ?? props.szHalfPt
      })
    }
  })
  return props
}

export function parseDocxStyles(stylesXml: string | null | undefined): {
  defaults: ResolvedStyle
  resolve: (styleId: string | undefined) => ResolvedStyle
} {
  const defaults: ResolvedStyle = {
    szHalfPt: 22, before: 0, after: 120, line: 276, lineRule: 'auto',
    indLeft: 0, indRight: 0, firstLine: 0, firstLineChars: 0, mono: false
  }
  const styleMap = new Map<string, StyleProps>()
  if (stylesXml) {
    scanXmlElements(stylesXml, STYLE_ROOT_TAGS, (el) => {
      if (!el.inner) { return true }
      if (el.localName === 'docDefaults') {
        scanXmlElements(el.inner, STYLE_INNER_TAGS, (child) => {
          if (!child.inner) { return true }
          if (child.localName === 'pPr') {
            const p = parsePropsFromPPr(child.inner)
            if (p.before !== undefined) { defaults.before = p.before }
            if (p.after !== undefined) { defaults.after = p.after }
            if (p.line !== undefined) { defaults.line = p.line }
            if (p.lineRule !== undefined) { defaults.lineRule = p.lineRule }
            if (p.firstLine !== undefined) { defaults.firstLine = p.firstLine }
            if (p.firstLineChars !== undefined) { defaults.firstLineChars = p.firstLineChars }
            if (p.jc !== undefined) { defaults.jc = p.jc }
          } else if (child.localName === 'rPr') {
            scanXmlElements(child.inner, SZ_TAGS, (sz) => {
              const v = attrInt(sz.attrs, 'val')
              if (v && v > 0) { defaults.szHalfPt = v }
            })
          }
          return true
        })
      } else if (el.localName === 'style') {
        const type = attrStr(el.attrs, 'type')
        const id = attrStr(el.attrs, 'styleId')
        if (!id || (type && type !== 'paragraph')) { return true }
        const entry: StyleProps = /code|mono/i.test(id) ? { mono: true } : {}
        scanXmlElements(el.inner, STYLE_INNER_TAGS, (child) => {
          if (child.localName === 'basedOn') { entry.basedOn = attrStr(child.attrs, 'val') ?? undefined }
          else if (child.localName === 'pPr' && child.inner) { Object.assign(entry, parsePropsFromPPr(child.inner)) }
          else if (child.localName === 'rPr' && child.inner) {
            if (/consolas|courier|monospace/i.test(child.inner)) { entry.mono = true }
            scanXmlElements(child.inner, SZ_TAGS, (sz) => {
              const v = attrInt(sz.attrs, 'val')
              if (v && v > 0) { entry.szHalfPt = v }
            })
          }
        })
        styleMap.set(id.toLowerCase(), entry)
      }
      return true
    })
  }
  const cache = new Map<string, ResolvedStyle>()
  const resolve = (styleId: string | undefined): ResolvedStyle => {
    if (!styleId) { return defaults }
    const key = styleId.trim().toLowerCase()
    const cached = cache.get(key)
    if (cached) { return cached }
    const chain: StyleProps[] = []
    const visited = new Set<string>()
    let cursor: string | undefined = key
    while (cursor && !visited.has(cursor) && chain.length < 12) {
      visited.add(cursor)
      const found = styleMap.get(cursor) ?? BUILTIN_STYLE_FALLBACKS[cursor]
      if (!found) { break }
      chain.push(found)
      cursor = found.basedOn?.toLowerCase()
    }
    const merged: ResolvedStyle = { ...defaults }
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      const s = chain[i]!
      if (s.szHalfPt !== undefined) { merged.szHalfPt = s.szHalfPt }
      if (s.before !== undefined) { merged.before = s.before }
      if (s.after !== undefined) { merged.after = s.after }
      if (s.line !== undefined) { merged.line = s.line }
      if (s.lineRule !== undefined) { merged.lineRule = s.lineRule }
      if (s.indLeft !== undefined) { merged.indLeft = s.indLeft }
      if (s.indRight !== undefined) { merged.indRight = s.indRight }
      if (s.firstLine !== undefined) { merged.firstLine = s.firstLine }
      if (s.firstLineChars !== undefined) { merged.firstLineChars = s.firstLineChars }
      if (s.jc !== undefined) { merged.jc = s.jc }
      if (s.mono !== undefined) { merged.mono = s.mono }
    }
    cache.set(key, merged)
    return merged
  }
  return { defaults, resolve }
}

export function detectPaperName(w: number, h: number): string {
  const near = (a: number, b: number) => Math.abs(a - b) <= 140
  if (near(w, 11_906) && near(h, 16_838)) { return 'A4' }
  if (near(w, 16_838) && near(h, 11_906)) { return 'A4 landscape' }
  if (near(w, 12_240) && near(h, 15_840)) { return 'Letter' }
  if (near(w, 15_840) && near(h, 12_240)) { return 'Letter landscape' }
  if (near(w, 12_240) && near(h, 20_160)) { return 'Legal' }
  return `${Math.round((w / 1_440) * 25.4)}x${Math.round((h / 1_440) * 25.4)}mm`
}

export function parseSectGeometry(sectInner: string): {
  w: number; h: number; top: number; bottom: number; left: number; right: number
} {
  let w = DEFAULT_PAGE_W; let h = DEFAULT_PAGE_H
  let top = DEFAULT_MARGIN; let bottom = DEFAULT_MARGIN
  let left = DEFAULT_MARGIN; let right = DEFAULT_MARGIN
  scanXmlElements(sectInner, SECT_CHILD_TAGS, (el) => {
    if (el.localName === 'pgSz') {
      const pw = attrInt(el.attrs, 'w'); const ph = attrInt(el.attrs, 'h')
      if (pw && pw > 0) { w = pw }
      if (ph && ph > 0) { h = ph }
      if (attrStr(el.attrs, 'orient') === 'landscape' && w < h) { const t = w; w = h; h = t }
    } else if (el.localName === 'pgMar') {
      top = attrInt(el.attrs, 'top') ?? top; bottom = attrInt(el.attrs, 'bottom') ?? bottom
      left = attrInt(el.attrs, 'left') ?? left; right = attrInt(el.attrs, 'right') ?? right
    }
  })
  return { w, h, top, bottom, left, right }
}

export function countWordsInText(text: string): { cjk: number; latin: number } {
  return {
    cjk: text.match(CJK_WORD_CHAR_RE)?.length ?? 0,
    latin: text.match(NON_CJK_WORD_RE)?.length ?? 0
  }
}

export function estimateTextHeight(args: {
  text: string; availWidth: number; style: ResolvedStyle; maxRunSz?: number; imageHeightTwips: number
}): number {
  const szTwips = (args.maxRunSz ?? args.style.szHalfPt) * 10
  const singleLine = szTwips * (WIDE_CHAR_RE.test(args.text) ? 1.3 : 1.22)
  const lineH =
    args.style.lineRule === 'exact'
      ? Math.max(szTwips * 0.9, args.style.line)
      : args.style.lineRule === 'atLeast'
        ? Math.max(singleLine, args.style.line)
        : singleLine * (args.style.line / 240)
  const effectiveW = Math.max(1_200, args.availWidth * 0.96)
  const latinCharW = szTwips * (args.style.mono ? 0.6 : 0.52)
  let lines = 0
  if (args.text.trim().length > 0) {
    const firstIndent = Math.max(0, args.style.firstLine)
    const subs = args.text.split('\n')
    for (let i = 0; i < subs.length; i += 1) {
      let w = i === 0 ? firstIndent : 0
      for (const ch of subs[i]!) {
        w += ch === '\t' ? 420 : ch.length > 1 || WIDE_CHAR_RE.test(ch) ? szTwips : latinCharW
      }
      lines += Math.max(1, Math.ceil(w / effectiveW))
    }
  } else if (args.imageHeightTwips === 0) {
    lines = 1
  }
  return args.style.before + lines * lineH + args.imageHeightTwips + args.style.after
}

export function isDrawingImage(localName: string, inner: string | null): boolean {
  if (!inner) { return false }
  if (localName === 'pict') { return /imagedata|shape/i.test(inner) }
  return /blip|pic\b|chart/i.test(inner) || !/txbx/i.test(inner)
}

export function extractExtentHeightTwips(inner: string | null, maxHeight: number): number {
  if (!inner) { return DEFAULT_IMAGE_HEIGHT_TWIPS }
  let cy: number | undefined
  scanXmlElements(inner, EXTENT_TAGS, (el) => {
    const val = extractXmlAttr(el.attrs, 'cy')
    const n = val ? Number.parseInt(val, 10) : Number.NaN
    if (Number.isFinite(n) && n > 0) { cy = n; return false }
    return true
  })
  return cy ? Math.min(maxHeight, Math.max(360, Math.round(cy / 635))) : DEFAULT_IMAGE_HEIGHT_TWIPS
}
