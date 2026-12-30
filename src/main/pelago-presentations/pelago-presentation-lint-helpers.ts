// Contrast, CJK-aware text overflow math & safe SVG/media validation helpers for Layer 2 preflight linter.
import type {
  PelagoPresentationLintIssue,
  PelagoPresentationMediaSpec,
  PelagoPresentationSlideSpec
} from '../../shared/pelago-presentations/pelago-presentation-types'

const CJK_OR_WIDE_RE = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/
const UNSAFE_SVG_TAG_RE = /<(?:script|foreignObject|iframe|object|embed)\b/i
const UNSAFE_SVG_DTD_RE = /<!(?:DOCTYPE|ENTITY|ELEMENT|ATTLIST)\b/i
const UNSAFE_SVG_PI_RE = /<\?(?!xml(?:\s|\?>))[\s\S]*?\?>|<\?xml-stylesheet\b/i
const UNSAFE_SVG_EVENT_RE = /\son[a-z]+\s*=/i
const UNSAFE_SVG_SCHEME_BODY = '(?:https?:|file:|ftps?:|smb:|dav:|javascript:|vbscript:|data:text\\/html|data:image\\/svg\\+xml|\\/\\/|\\\\\\\\)'
const UNSAFE_SVG_URI_RE = new RegExp(
  `(?:(?:xlink:)?href|src|action|formaction)\\s*=\\s*(?:["']\\s*${UNSAFE_SVG_SCHEME_BODY}|${UNSAFE_SVG_SCHEME_BODY})`,
  'i'
)
const UNSAFE_SVG_CSS_RE = new RegExp(
  `@import\\b|url\\(\\s*["']?\\s*${UNSAFE_SVG_SCHEME_BODY}`,
  'i'
)
const UNSAFE_MEDIA_PATH_RE = /(?:^|[\\/])\.\.(?:$|[\\/])|\p{Cc}|^[\\/]{2}/u
const ALLOWED_MEDIA_EXT_RE = /\.(?:png|jpe?g|svg)$/i

function decodeXmlEntitiesOnce(raw: string): string {
  return raw
    .replace(/&#x([0-9a-f]+);?/gi, (_m, hex: string) => {
      const cp = Number.parseInt(hex, 16)
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''
    })
    .replace(/&#([0-9]+);?/g, (_m, dec: string) => {
      const cp = Number.parseInt(dec, 10)
      return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''
    })
    .replace(/&colon;/gi, ':')
    .replace(/&tab;/gi, '\t')
    .replace(/&newline;/gi, '\n')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
}

function stripControlChars(raw: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i)
    if (code >= 0x20 && code !== 0x7f) {
      out += raw[i]!
    } else if (code === 0x09 || code === 0x0a || code === 0x0d) {
      out += raw[i]!
    }
  }
  return out
}

function normalizeSvgForInspection(svg: string): string {
  const decoded = decodeXmlEntitiesOnce(decodeXmlEntitiesOnce(svg))
  // Collapse whitespace/control chars right after attribute `=` or inside `url(` so `h\tttp:` cannot evade checks.
  return stripControlChars(decoded)
    .replace(/(\b(?:(?:xlink:)?href|src|action|formaction)\s*=\s*["']?)([^"'>]+)/gi, (_m, prefix: string, val: string) =>
      `${prefix}${val.replace(/[\t\r\n ]+/g, '')}`
    )
    .replace(/(url\(\s*["']?)([^)"']+)/gi, (_m, prefix: string, val: string) =>
      `${prefix}${val.replace(/[\t\r\n ]+/g, '')}`
    )
}

/** Validates inline or workspace SVG markup against XXE, SSRF, protocol-relative URLs, entity obfuscation & XSS. */
export function validateSafeSvgContent(svg: string): string | null {
  if (!/^\s*(?:<\?xml(?:\s[^?]*)?\?>\s*)?<svg\b/i.test(svg)) {
    return 'SVG must start with a valid <svg> root element (no <?xml-stylesheet?> or arbitrary preamble).'
  }
  const normalized = normalizeSvgForInspection(svg)
  for (const sample of [svg, normalized]) {
    if (
      UNSAFE_SVG_PI_RE.test(sample) ||
      UNSAFE_SVG_DTD_RE.test(sample) ||
      UNSAFE_SVG_TAG_RE.test(sample) ||
      UNSAFE_SVG_EVENT_RE.test(sample) ||
      UNSAFE_SVG_URI_RE.test(sample) ||
      UNSAFE_SVG_CSS_RE.test(sample)
    ) {
      return 'SVG contains unsafe markup (DOCTYPE/ENTITY, xml-stylesheet, script, event handler, or external/protocol-relative URI).'
    }
  }
  return null
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace(/^#/, '')
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16)
  ]
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

/** Computes WCAG 2.1 contrast ratio between two 6-digit hex colors (1..21). */
export function computeContrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA)
  const l2 = relativeLuminance(hexB)
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

function visualCharUnits(text: string): number {
  let units = 0
  for (const ch of text) {
    units += CJK_OR_WIDE_RE.test(ch) ? 1 : 0.54
  }
  return units
}

export function estimateLinesInBox(text: string, widthIn: number, fontPt: number): number {
  const usablePt = Math.max(24, widthIn * 72 - 16)
  const capacityUnits = Math.max(4, usablePt / Math.max(8, fontPt))
  let total = 0
  for (const line of text.split(/\r?\n/)) {
    total += Math.max(1, Math.ceil(visualCharUnits(line) / capacityUnits))
  }
  return total
}

export function estimateOverflowRatio(
  lines: readonly string[],
  boxWIn: number,
  boxHIn: number,
  fontPt: number,
  lineHeightFactor = 1.32
): number {
  if (lines.length === 0) {
    return 0
  }
  const usableH = Math.max(12, boxHIn * 72 - 12)
  let totalLines = 0
  for (const entry of lines) {
    totalLines += estimateLinesInBox(entry, boxWIn, fontPt)
  }
  const neededPt = totalLines * fontPt * lineHeightFactor + Math.max(0, lines.length - 1) * 5
  return neededPt / usableH
}

export function countSlideWords(slide: PelagoPresentationSlideSpec): number {
  const parts: string[] = [slide.title]
  if (slide.subtitle) {
    parts.push(slide.subtitle)
  }
  for (const b of slide.bullets ?? []) {
    parts.push(b)
  }
  for (const b of slide.leftColumn?.bullets ?? []) {
    parts.push(b)
  }
  for (const b of slide.rightColumn?.bullets ?? []) {
    parts.push(b)
  }
  for (const k of slide.kpis ?? []) {
    parts.push(k.label, k.value, k.delta ?? '', k.detail ?? '')
  }
  for (const t of slide.timeline ?? []) {
    parts.push(t.date, t.title, t.detail ?? '')
  }
  if (slide.quote) {
    parts.push(slide.quote.text, slide.quote.attribution)
  }
  const combined = parts.join(' ').trim()
  if (!combined) {
    return 0
  }
  const latinWords = combined
    .replace(/[\u2e80-\u9fff\uf900-\ufaff]/g, ' ')
    .split(/\s+/)
    .filter(Boolean).length
  const cjkChars = (combined.match(/[\u2e80-\u9fff\uf900-\ufaff]/g) ?? []).length
  return latinWords + Math.ceil(cjkChars / 2)
}

/** Validates embedded SVG or local image media inputs against XXE, XSS, external fetches, and path traversal. */
export function validateSafePresentationMedia(
  media: PelagoPresentationMediaSpec,
  slideId: string,
  issues: PelagoPresentationLintIssue[]
): void {
  if (media.kind === 'svg') {
    if (!media.svg && !media.path) {
      issues.push({
        severity: 'error',
        code: 'media_missing_source',
        message: `Slide "${slideId}" SVG media must specify inline "svg" or a safe workspace "path".`,
        slideId,
        field: 'media'
      })
      return
    }
    if (media.svg) {
      const svgError = validateSafeSvgContent(media.svg)
      if (svgError) {
        issues.push({
          severity: 'error',
          code: 'unsafe_svg',
          message: `Slide "${slideId}" contains unsafe SVG: ${svgError}`,
          slideId,
          field: 'media'
        })
      }
    }
  }
  if (media.path) {
    // A full path may name a shared folder; which folders the employee may read is checked when the file is opened.
    if (UNSAFE_MEDIA_PATH_RE.test(media.path)) {
      issues.push({
        severity: 'error',
        code: 'unsafe_media_path',
        message: `Slide "${slideId}" media path "${media.path}" leaves its folder with ".." or names a network share.`,
        slideId,
        field: 'media'
      })
    } else if (!ALLOWED_MEDIA_EXT_RE.test(media.path)) {
      issues.push({
        severity: 'error',
        code: 'unsupported_media_ext',
        message: `Slide "${slideId}" media path "${media.path}" must be a .png, .jpg or .svg file.`,
        slideId,
        field: 'media'
      })
    }
  }
}
